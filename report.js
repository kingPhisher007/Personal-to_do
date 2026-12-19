'use strict';
/* Reports: a week (Monday to Sunday), a month or a year, worked out from what is already in the app:
 * planner tasks, habits, goals, week reviews, the logbook and budget spending.
 * Finished periods are saved automatically so you can look back at them as they were.
 */

/* ---------- dates ---------- */
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
function parseDay(s) {
  const m = DAY_RE.exec(String(s || ''));
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  const t = Date.UTC(y, mo - 1, d);
  const dt = new Date(t);
  if (y < 1970 || y > 2200 || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return t;
}
const fmtDay = (t) => new Date(t).toISOString().slice(0, 10);
const addDays = (s, n) => fmtDay(parseDay(s) + n * 864e5);
const diffDays = (a, b) => Math.round((parseDay(b) - parseDay(a)) / 864e5);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MON3 = MONTHS.map((m) => m.slice(0, 3));
const WD3 = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const PERIODS = ['week', 'month', 'year'];
// Weeks start on Monday, like the planner. Months and years are calendar ones.
function rangeFor(period, day) {
  const d = new Date(parseDay(day));
  if (period === 'week') { const s = addDays(day, -((d.getUTCDay() + 6) % 7)); return [s, addDays(s, 6)]; }
  const y = d.getUTCFullYear(), m = d.getUTCMonth();
  if (period === 'month') return [fmtDay(Date.UTC(y, m, 1)), fmtDay(Date.UTC(y, m + 1, 0))];
  return [fmtDay(Date.UTC(y, 0, 1)), fmtDay(Date.UTC(y, 11, 31))];
}
function labelOf(period, start, end) {
  const a = new Date(parseDay(start)), z = new Date(parseDay(end));
  if (period === 'year') return String(a.getUTCFullYear());
  if (period === 'month') return `${MONTHS[a.getUTCMonth()]} ${a.getUTCFullYear()}`;
  return `${a.getUTCDate()} ${MON3[a.getUTCMonth()]} to ${z.getUTCDate()} ${MON3[z.getUTCMonth()]} ${z.getUTCFullYear()}`;
}
// the bars on the chart: seven days, the weeks of a month, or twelve months
function bucketsOf(period, start, end) {
  if (period === 'week') return { labels: WD3, idx: (d) => diffDays(start, d) };
  if (period === 'month') {
    const n = Math.ceil((diffDays(start, end) + 1) / 7);
    const labels = [];
    for (let i = 0; i < n; i++) labels.push(`${i * 7 + 1}-${Math.min(i * 7 + 7, diffDays(start, end) + 1)}`);
    return { labels, idx: (d) => Math.floor(diffDays(start, d) / 7) };
  }
  return { labels: MON3, idx: (d) => Number(d.slice(5, 7)) - 1 };
}

const r2 = (n) => Math.round(n * 100) / 100;
const gh = (n) => 'GH₵' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const hrs = (m) => `${Math.round((m / 60) * 10) / 10}h`;

/* ---------- build one report ---------- */
async function build(pool, period, startDay, today, compare = true) {
  const [start, end] = rangeFor(period, startDay);
  const bk = bucketsOf(period, start, end);
  const zeros = () => bk.labels.map(() => 0);
  const series = { labels: bk.labels, planned: zeros(), done: zeros(), spent: zeros() };
  const bump = (arr, day, v = 1) => { const i = bk.idx(day); if (i >= 0 && i < arr.length) arr[i] = r2(arr[i] + v); };
  const q = (sql, args) => pool.query(sql, args);

  /* plan */
  const [tq, gq] = await Promise.all([
    q(`SELECT id, goal_id, habit_id, title, to_char(day,'YYYY-MM-DD') AS day, done, mins, moved, dropped_at IS NOT NULL AS dropped FROM plan_tasks WHERE day BETWEEN $1 AND $2 ORDER BY day, id`, [start, end]),
    q('SELECT id, title FROM goals'),
  ]);
  const goalName = new Map(gq.rows.map((g) => [g.id, g.title]));
  const real = tq.rows.filter((t) => !t.habit_id);
  const plan = { planned: real.length, done: 0, missed: 0, dropped: 0, todo: 0, plannedMins: 0, doneMins: 0, untimed: 0, rate: null, moved: [] };
  const byGoal = new Map();
  for (const t of real) {
    bump(series.planned, t.day);
    if (t.done) { plan.done++; bump(series.done, t.day); } else if (t.day < today || t.dropped) { plan.missed++; if (t.dropped) plan.dropped++; } else plan.todo++;
    if (t.mins) { plan.plannedMins += t.mins; if (t.done) plan.doneMins += t.mins; } else plan.untimed++;
    const key = t.goal_id || 0;
    if (!byGoal.has(key)) byGoal.set(key, { title: t.goal_id ? goalName.get(t.goal_id) || 'A goal' : 'Other tasks', planned: 0, done: 0, mins: 0 });
    const g = byGoal.get(key);
    g.planned++; if (t.done) { g.done++; g.mins += t.mins || 0; }
  }
  plan.rate = plan.planned ? plan.done / plan.planned : null;
  plan.moved = real.filter((t) => t.moved >= 2).sort((a, b) => b.moved - a.moved).slice(0, 5).map((t) => ({ title: t.title, moved: t.moved }));
  const goals = [...byGoal.values()].sort((a, b) => b.planned - a.planned);

  /* habits */
  const upTo = today < end ? today : end;
  const hq = await q(`SELECT h.id, h.title, to_char(t.occ_day,'YYYY-MM-DD') AS d, t.done FROM habits h JOIN plan_tasks t ON t.habit_id = h.id WHERE t.occ_day <= $1 ORDER BY h.id, t.occ_day`, [upTo]);
  const hmap = new Map();
  for (const r of hq.rows) { if (!hmap.has(r.id)) hmap.set(r.id, { title: r.title, rows: [] }); hmap.get(r.id).rows.push(r); }
  const habits = [];
  for (const h of hmap.values()) {
    const inRange = h.rows.filter((r) => r.d >= start && r.d <= end);
    if (!inRange.length) continue;
    let streak = 0;
    const tail = [...h.rows];
    if (tail.length && tail[tail.length - 1].d === today && !tail[tail.length - 1].done) tail.pop(); // today is not over yet
    for (let i = tail.length - 1; i >= 0 && tail[i].done; i--) streak++;
    let best = 0, run = 0;
    for (const r of inRange) { run = r.done ? run + 1 : 0; if (run > best) best = run; }
    const done = inRange.filter((r) => r.done).length;
    habits.push({ title: h.title, due: inRange.length, done, pct: Math.round((done / inRange.length) * 100), streak, best });
  }
  habits.sort((a, b) => b.pct - a.pct || b.due - a.due);

  /* logbook */
  const dq = await q(`SELECT to_char(day,'YYYY-MM-DD') AS day, body, sections, mood, tags FROM diary WHERE day BETWEEN $1 AND $2 ORDER BY day DESC`, [start, end]);
  const items = [];
  let moodSum = 0, moodN = 0;
  const tagCount = new Map();
  for (const r of dq.rows) {
    const text = (r.body || '').trim() || Object.values(r.sections || {}).map((v) => String(v || '').trim()).filter(Boolean).join(' ');
    if (r.mood != null) { moodSum += r.mood; moodN++; }
    if (!text) continue;
    for (const t of r.tags || []) tagCount.set(t, (tagCount.get(t) || 0) + 1);
    items.push({ day: r.day, mood: r.mood, snip: text.replace(/\s+/g, ' ').slice(0, 160) });
  }
  const log = {
    entries: items.length,
    moodAvg: moodN ? Math.round((moodSum / moodN) * 10) / 10 : null,
    tags: [...tagCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([tag, n]) => ({ tag, n })),
    items: items.slice(0, period === 'week' ? 7 : period === 'month' ? 31 : 12),
  };

  /* week review */
  let review = null;
  if (period === 'week') {
    const r = (await q(`SELECT focus, outcome, review, rating FROM week_notes WHERE week_start = $1`, [start])).rows[0];
    if (r && (r.focus || r.outcome || r.review || r.rating != null)) review = { focus: r.focus, outcome: r.outcome, review: r.review, rating: r.rating };
  } else {
    const r = (await q(`SELECT AVG(rating)::float8 AS avg, COUNT(rating)::int AS n FROM week_notes WHERE week_start BETWEEN $1 AND $2`, [start, end])).rows[0];
    if (r.n) review = { ratingAvg: Math.round(r.avg * 10) / 10, reviewed: r.n };
  }

  /* money */
  const [sq, iq] = await Promise.all([
    q(`SELECT s.amount::float8 AS amount, to_char(s.day,'YYYY-MM-DD') AS day, s.note, COALESCE(c.name, 'No category') AS cat, b.name AS budget
       FROM budget_spend s LEFT JOIN budget_cats c ON c.id = s.cat_id JOIN budgets b ON b.id = s.budget_id WHERE s.day BETWEEN $1 AND $2`, [start, end]),
    q(`SELECT amount::float8 AS amount, to_char(day,'YYYY-MM-DD') AS day, note FROM budget_income WHERE day BETWEEN $1 AND $2 ORDER BY amount DESC`, [start, end]),
  ]);
  const cats = new Map(), budgets = new Map();
  let spent = 0;
  for (const s of sq.rows) {
    spent += s.amount; bump(series.spent, s.day, s.amount);
    const k = s.cat.toLowerCase();
    cats.set(k, { name: cats.get(k) ? cats.get(k).name : s.cat, amount: r2((cats.get(k) ? cats.get(k).amount : 0) + s.amount) });
    budgets.set(s.budget, r2((budgets.get(s.budget) || 0) + s.amount));
  }
  const income = r2(iq.rows.reduce((a, x) => a + x.amount, 0));
  const money = {
    spent: r2(spent), count: sq.rows.length, income,
    perDay: sq.rows.length ? r2(spent / Math.max(1, diffDays(start, upTo) + 1)) : 0,
    cats: [...cats.values()].sort((a, b) => b.amount - a.amount).slice(0, 8),
    biggest: [...sq.rows].sort((a, b) => b.amount - a.amount).slice(0, 3).map((s) => ({ day: s.day, amount: s.amount, note: s.note, cat: s.cat })),
    incomeItems: iq.rows.slice(0, 5).map((x) => ({ day: x.day, amount: x.amount, note: x.note })),
    budgets: [...budgets.entries()].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount),
  };
  series.spent = series.spent.map(r2);

  const report = {
    period, start, end, label: labelOf(period, start, end), today,
    isCurrent: start <= today && today <= end, isComplete: end < today,
    plan, goals, habits, money, log, review, series, compare: null, summary: [], generated_at: new Date().toISOString(),
  };
  if (compare) {
    const prev = await build(pool, period, addDays(start, -1), today, false);
    report.compare = { label: prev.label, planned: prev.plan.planned, done: prev.plan.done, rate: prev.plan.rate, doneMins: prev.plan.doneMins, spent: prev.money.spent, income: prev.money.income, entries: prev.log.entries };
  }
  report.summary = summarize(report);
  return report;
}

function summarize(r) {
  const lines = [];
  const { plan, habits, money, log, compare, review } = r;
  const prevName = r.period === 'week' ? 'last week' : r.period === 'month' ? 'last month' : 'last year';
  if (plan.planned) {
    const pct = Math.round(plan.rate * 100);
    let s = `You finished ${plan.done} of ${plan.planned} planned tasks (${pct}%)`;
    if (plan.missed) s += `, with ${plan.missed} missed${plan.dropped ? ` (${plan.dropped} dropped with a reason)` : ''}`;
    if (compare && compare.planned) {
      const diff = pct - Math.round(compare.rate * 100);
      if (Math.abs(diff) >= 1) s += `, ${diff > 0 ? 'up' : 'down'} ${Math.abs(diff)} points on ${prevName}`;
    }
    lines.push(s + '.');
  }
  if (plan.doneMins) lines.push(`${hrs(plan.doneMins)} of timed work done${plan.plannedMins > plan.doneMins ? ` out of ${hrs(plan.plannedMins)} planned` : ''}.`);
  if (plan.moved.length) lines.push(`"${plan.moved[0].title}" was moved ${plan.moved[0].moved} times. It may need a firmer day or to be split up.`);
  if (habits.length) {
    const best = habits.filter((h) => h.due >= 2)[0];
    if (best) lines.push(`${best.title} was your steadiest habit: ${best.done} of ${best.due} days${best.streak >= 3 ? `, a ${best.streak}-day streak running` : ''}.`);
    const weak = [...habits].filter((h) => h.due >= 2 && h.pct < 60).sort((a, b) => a.pct - b.pct)[0];
    if (weak && weak !== best) lines.push(`${weak.title} needs attention: ${weak.done} of ${weak.due} days.`);
  }
  if (money.spent || money.income) {
    let s = money.spent ? `You spent ${gh(money.spent)} over ${money.count} ${money.count === 1 ? 'record' : 'records'}` : 'You spent nothing';
    const named = money.cats.find((c) => c.name !== 'No category');
    if (named && money.spent) s += `, most of it on ${named.name} (${gh(named.amount)})`;
    if (money.income) s += ` and had ${gh(money.income)} coming in`;
    if (compare && compare.spent > 0 && money.spent) {
      const d = Math.round(((money.spent - compare.spent) / compare.spent) * 100);
      if (Math.abs(d) >= 5) s += `. That is ${Math.abs(d)}% ${d > 0 ? 'more' : 'less'} than ${prevName}`;
    }
    lines.push(s + '.');
  }
  if (log.entries) lines.push(`You wrote ${log.entries} logbook ${log.entries === 1 ? 'entry' : 'entries'}${log.moodAvg != null ? `, average mood ${log.moodAvg} out of 5` : ''}.`);
  if (review && review.rating != null) lines.push(`You rated the week ${review.rating} out of 5.`);
  if (review && review.reviewed) lines.push(`You reviewed ${review.reviewed} ${review.reviewed === 1 ? 'week' : 'weeks'}, averaging ${review.ratingAvg} out of 5.`);
  if (!lines.length) lines.push('Nothing recorded for this period yet.');
  return lines;
}

const hasData = (r) => r.plan.planned > 0 || r.habits.length > 0 || r.money.spent > 0 || r.money.income > 0 || r.log.entries > 0;

/* ---------- saved copies of finished periods ---------- */
const CAPS = { week: 26, month: 12, year: 5 };
let inflight = null;

async function initSchema(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS report_snapshots (
      id SERIAL PRIMARY KEY,
      uid TEXT NOT NULL UNIQUE DEFAULT md5(random()::text || clock_timestamp()::text),
      period TEXT NOT NULL CHECK (period IN ('week','month','year')),
      start_date DATE NOT NULL,
      end_date DATE NOT NULL,
      data JSONB NOT NULL,
      manual BOOLEAN NOT NULL DEFAULT FALSE,
      saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (period, start_date)
    );
  `);
}

// Saves every finished week, month and year that has anything in it and has no saved copy yet.
function ensureSnapshots(pool, today) {
  if (inflight) return inflight;
  inflight = (async () => {
    const first = (await pool.query(
      `SELECT to_char(LEAST((SELECT MIN(day) FROM plan_tasks WHERE day <= $1), (SELECT MIN(day) FROM budget_spend), (SELECT MIN(day) FROM budget_income), (SELECT MIN(day) FROM diary)), 'YYYY-MM-DD') AS d`, [today])).rows[0].d;
    if (!first) return;
    for (const period of PERIODS) {
      const starts = [];
      let [s, e] = rangeFor(period, first);
      while (e < today) { starts.push(s); [s, e] = rangeFor(period, addDays(e, 1)); }
      for (const st of starts.slice(-CAPS[period])) {
        const have = await pool.query('SELECT 1 FROM report_snapshots WHERE period = $1 AND start_date = $2', [period, st]);
        if (have.rowCount) continue;
        const r = await build(pool, period, st, today, true);
        if (!hasData(r)) continue;
        await pool.query('INSERT INTO report_snapshots (period, start_date, end_date, data) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [period, r.start, r.end, JSON.stringify(r)]);
      }
    }
  })().finally(() => { inflight = null; });
  return inflight;
}

/* ---------- routes ---------- */
const httpError = (status, msg) => { const e = new Error(msg); e.status = status; return e; };
const todayOf = (v) => (parseDay(v) !== null ? v : fmtDay(Date.now()));

function mount(app, { pool }) {
  const wrap = (fn) => async (req, res, next) => {
    try { await fn(req, res); } catch (e) {
      if (e.status) return res.status(e.status).json({ error: e.message });
      next(e);
    }
  };
  const needPeriod = (p) => { if (!PERIODS.includes(p)) throw httpError(400, 'Pick week, month or year'); return p; };
  const needStart = (v, today) => { if (v === undefined || v === '') return today; if (parseDay(v) === null) throw httpError(400, 'That date is not valid'); return v; };
  const idOf = (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw httpError(404, 'Not found'); return n; };
  const meta = (r) => ({ id: r.id, period: r.period, start: r.start, end: r.end, saved_at: r.saved_at, manual: r.manual });
  const SNAP = `id, period, to_char(start_date,'YYYY-MM-DD') AS start, to_char(end_date,'YYYY-MM-DD') AS "end", saved_at, manual`;

  // the live report for any period
  app.get('/api/report', wrap(async (req, res) => {
    const today = todayOf(req.query.today);
    const period = needPeriod(req.query.period || 'week');
    res.json(await build(pool, period, needStart(req.query.start, today), today, true));
  }));

  // list of saved copies (saves any finished periods that were missed)
  app.get('/api/report/saved', wrap(async (req, res) => {
    await ensureSnapshots(pool, todayOf(req.query.today));
    const r = await pool.query(`SELECT ${SNAP}, data->'summary'->>0 AS headline FROM report_snapshots ORDER BY end_date DESC, period`);
    res.json({ saved: r.rows });
  }));

  app.get('/api/report/saved/:id', wrap(async (req, res) => {
    const r = await pool.query(`SELECT ${SNAP}, data FROM report_snapshots WHERE id = $1`, [idOf(req.params.id)]);
    if (!r.rowCount) throw httpError(404, 'Not found');
    res.json({ ...meta(r.rows[0]), report: r.rows[0].data });
  }));

  // save a copy now (also for the period still running)
  app.post('/api/report/saved', wrap(async (req, res) => {
    const b = req.body || {};
    const today = todayOf(b.today);
    const period = needPeriod(b.period);
    const rep = await build(pool, period, needStart(b.start, today), today, true);
    const r = await pool.query(
      `INSERT INTO report_snapshots (period, start_date, end_date, data, manual) VALUES ($1,$2,$3,$4,TRUE)
       ON CONFLICT (period, start_date) DO UPDATE SET data = EXCLUDED.data, end_date = EXCLUDED.end_date, manual = TRUE, saved_at = NOW()
       RETURNING ${SNAP}`, [period, rep.start, rep.end, JSON.stringify(rep)]);
    res.json(meta(r.rows[0]));
  }));

  app.delete('/api/report/saved/:id', wrap(async (req, res) => {
    await pool.query('DELETE FROM report_snapshots WHERE id = $1', [idOf(req.params.id)]);
    res.json({ ok: true });
  }));

  // finished periods get saved even if nobody opens the app: check now and then
  const tick = () => ensureSnapshots(pool, fmtDay(Date.now())).catch((e) => console.warn('report snapshots:', e.message));
  setTimeout(tick, 15000).unref();
  setInterval(tick, 6 * 3600 * 1000).unref();
}

/* ---------- backup and restore ---------- */
async function* exportLines(client) {
  const r = await client.query('SELECT uid, period, start_date, end_date, data, manual, saved_at FROM report_snapshots ORDER BY id');
  for (const s of r.rows) yield { type: 'report_snapshot', uid: s.uid, period: s.period, start_date: s.start_date, end_date: s.end_date, data: s.data, manual: s.manual, saved_at: s.saved_at };
}

async function importLine(client, o, ctx) {
  if (o.type !== 'report_snapshot') return false;
  const ok = typeof o.uid === 'string' && /^[\w-]{8,64}$/.test(o.uid) && PERIODS.includes(o.period) && parseDay(String(o.start_date).slice(0, 10)) !== null && parseDay(String(o.end_date).slice(0, 10)) !== null
    && o.data && typeof o.data === 'object' && JSON.stringify(o.data).length < 400000;
  if (!ok) return true;
  const saved = new Date(o.saved_at);
  const r = await client.query(
    'INSERT INTO report_snapshots (uid, period, start_date, end_date, data, manual, saved_at) VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7, NOW())) ON CONFLICT DO NOTHING',
    [o.uid, o.period, String(o.start_date).slice(0, 10), String(o.end_date).slice(0, 10), JSON.stringify(o.data), !!o.manual, Number.isNaN(saved.getTime()) ? null : saved]);
  ctx.added.reports = (ctx.added.reports || 0) + (r.rowCount ? 1 : 0);
  return true;
}

module.exports = { initSchema, mount, exportLines, importLine, ensureSnapshots, build };
