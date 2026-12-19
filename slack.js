/* Slack notifications (v3.0) through a Slack incoming webhook.
 * The webhook link lives only in the SLACK_WEBHOOK_URL environment variable: never in the database, never in backups.
 * Kinds, each with its own switch (kept in app_meta 'slack'):
 *   morning    today's plan and what still waits for a decision, at the morning hour
 *   evening    what is still open today, at the evening hour, before it turns into missed
 *   overspend  straight away when a budget or a category goes over
 *   share      straight away when someone opens one of your share links
 * Times use APP_TZ (default Africa/Accra). Render's free plan sleeps when idle, so a timed message goes out
 * the next time the app is awake inside that part of the day. */
const missed = require('./missed');

const TZ = process.env.APP_TZ || 'Africa/Accra';
const WEBHOOK = (process.env.SLACK_WEBHOOK_URL || '').trim();
const WEBHOOK_OK = /^https:\/\/hooks\.slack\.com\/(services|workflows|triggers)\/[\w/-]+$/.test(WEBHOOK);
const APP_URL = (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, '');
const DEFAULTS = { morning: true, morningHour: 7, evening: true, eveningHour: 20, overspend: true, share: false };

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const hrs = (m) => (m == null ? '' : m < 60 ? ` (${m} min)` : ` (${Math.round((m / 60) * 10) / 10} h)`);
const cedi = (n) => `GH₵${Number(n).toFixed(2)}`;

function localNow() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

function create({ pool, getMeta, setMeta }) {
  async function settings() {
    let s = {};
    try { s = JSON.parse((await getMeta('slack')) || '{}'); } catch { /* bad value: use defaults */ }
    return { ...DEFAULTS, ...s };
  }

  async function send(text) {
    if (!WEBHOOK_OK) return { ok: false, error: 'Slack is not connected. Add SLACK_WEBHOOK_URL on Render first.' };
    try {
      const r = await fetch(WEBHOOK, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(8000) });
      if (!r.ok) return { ok: false, error: `Slack answered ${r.status}. Check the webhook link.` };
      await setMeta('slack_last_ok', new Date().toISOString());
      return { ok: true };
    } catch (e) {
      return { ok: false, error: 'Could not reach Slack just now.' };
    }
  }
  const link = APP_URL ? `\n<${APP_URL}|Open ClipMate>` : '';

  async function morningText(day) {
    const [tasks, m] = await Promise.all([
      pool.query('SELECT title, mins, habit_id FROM plan_tasks WHERE day = $1 AND done = FALSE AND dropped_at IS NULL ORDER BY habit_id NULLS FIRST, id', [day]),
      missed.collect(pool, day),
    ]);
    const work = tasks.rows.filter((t) => !t.habit_id), habits = tasks.rows.filter((t) => t.habit_id);
    const lines = [`*Good morning. Here is ${day}.*`];
    lines.push(work.length ? `*Today (${work.length}):*\n${work.slice(0, 10).map((t) => `• ${esc(t.title)}${hrs(t.mins)}`).join('\n')}${work.length > 10 ? `\n…and ${work.length - 10} more` : ''}` : 'Nothing planned for today.');
    if (habits.length) lines.push(`*Habits:* ${habits.map((t) => esc(t.title)).join(', ')}`);
    if (m.count) {
      const bits = [m.tasks.length && `${m.tasks.length} task${m.tasks.length > 1 ? 's' : ''}`, m.habits.length && `${m.habits.length} habit day${m.habits.length > 1 ? 's' : ''}`, m.budget.length && `${m.budget.length} budget overspend${m.budget.length > 1 ? 's' : ''}`].filter(Boolean);
      lines.push(`:warning: *Missed, waiting for your decision:* ${bits.join(', ')}.${m.tasks.length ? `\n${m.tasks.slice(0, 5).map((t) => `• ${esc(t.title)} (due ${t.day})`).join('\n')}` : ''}`);
    }
    return lines.join('\n\n') + link;
  }

  async function eveningText(day) {
    const r = await pool.query('SELECT title, mins FROM plan_tasks WHERE day = $1 AND done = FALSE AND dropped_at IS NULL ORDER BY id', [day]);
    if (!r.rows.length) return null; // all done: no message
    return `*Still open today (${r.rows.length}).* Tick them off or move them before midnight, or they become missed.\n${r.rows.slice(0, 12).map((t) => `• ${esc(t.title)}${hrs(t.mins)}`).join('\n')}${link}`;
  }

  // timed messages: check every few minutes, and once at start (the free plan may have been asleep)
  let busy = false;
  async function tick() {
    if (busy || !WEBHOOK_OK) return;
    busy = true;
    try {
      const s = await settings();
      const { day, hour } = localNow();
      if (s.morning && hour >= s.morningHour && hour < Math.max(s.morningHour + 1, s.eveningHour) && (await getMeta('slack_sent_morning')) !== day) {
        await setMeta('slack_sent_morning', day); // mark first, so two quick ticks never send twice
        await send(await morningText(day));
      }
      if (s.evening && hour >= s.eveningHour && (await getMeta('slack_sent_evening')) !== day) {
        await setMeta('slack_sent_evening', day);
        const t = await eveningText(day);
        if (t) await send(t);
      }
    } catch (e) {
      console.error('slack tick failed:', e.message);
    } finally { busy = false; }
  }

  // after spending is added: tell once per new overspend (or when it grows)
  async function checkOverspend() {
    if (!WEBHOOK_OK) return;
    try {
      const s = await settings();
      if (!s.overspend) return;
      const { day } = localNow();
      const items = await missed.budgetOverspends((q, v) => pool.query(q, v), day);
      let told = {};
      try { told = JSON.parse((await getMeta('slack_told_over')) || '{}'); } catch { /* start fresh */ }
      const fresh = items.filter((o) => !(told[o.key] >= o.over - 0.005));
      if (!fresh.length) return;
      for (const o of fresh) told[o.key] = o.over;
      await setMeta('slack_told_over', JSON.stringify(told));
      await send(`:money_with_wings: *Over budget.*\n${fresh.map((o) => `• ${esc(o.label)}: ${cedi(o.over)} over`).join('\n')}\nNote why in ClipMate's Missed screen.${link}`);
    } catch (e) { console.error('slack overspend check failed:', e.message); }
  }

  async function shareOpened(what) {
    if (!WEBHOOK_OK) return;
    try { if ((await settings()).share) await send(`:link: Someone opened your share link${what ? ` for “${esc(String(what).slice(0, 80))}”` : ''}.`); } catch { /* never block the share page */ }
  }

  function mount(app) {
    const wrap = (fn) => async (req, res, next) => { try { await fn(req, res); } catch (e) { if (e.status) return res.status(e.status).json({ error: e.message }); next(e); } };
    app.get('/api/slack', wrap(async (req, res) => {
      res.json({ connected: WEBHOOK_OK, configured: !!WEBHOOK, tz: TZ, settings: await settings(), last_ok: await getMeta('slack_last_ok') });
    }));
    app.put('/api/slack', wrap(async (req, res) => {
      const b = req.body || {};
      const cur = await settings();
      const hour = (v, d) => (Number.isInteger(v) && v >= 0 && v <= 23 ? v : d);
      const next = {
        morning: typeof b.morning === 'boolean' ? b.morning : cur.morning,
        morningHour: hour(b.morningHour, cur.morningHour),
        evening: typeof b.evening === 'boolean' ? b.evening : cur.evening,
        eveningHour: hour(b.eveningHour, cur.eveningHour),
        overspend: typeof b.overspend === 'boolean' ? b.overspend : cur.overspend,
        share: typeof b.share === 'boolean' ? b.share : cur.share,
      };
      if (next.eveningHour <= next.morningHour) { const e = new Error('The evening message has to come after the morning one.'); e.status = 400; throw e; }
      await setMeta('slack', JSON.stringify(next));
      res.json({ settings: next });
    }));
    app.post('/api/slack/test', wrap(async (req, res) => {
      const what = (req.body || {}).kind;
      const { day } = localNow();
      const text = what === 'morning' ? await morningText(day) : what === 'evening' ? (await eveningText(day)) || 'Nothing is open today, so the evening message would not be sent.' : `:white_check_mark: ClipMate can reach this Slack channel.${link}`;
      const r = await send(text);
      res.status(r.ok ? 200 : 400).json(r.ok ? { ok: true } : { error: r.error });
    }));
  }

  return { mount, tick, checkOverspend, shareOpened, enabled: WEBHOOK_OK };
}

module.exports = { create };
