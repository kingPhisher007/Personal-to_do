/* Missed items (v3.0): what was due and did not get done, kept in front of you until you decide.
 *   tasks   planner and goal tasks whose day has passed: do it, move it, or drop it with a reason
 *   habits  habit days you did not tick (from the day v3 started, last 14 days): did it, or skip with a reason
 *   budget  a budget or a category that went over: note why (it comes back if it goes further over)
 * Nothing here deletes data. A dropped task keeps its row, marked with when and why. */
const { isDay, addDays } = require('./workspace');

const HABIT_WINDOW = 14;
const todayUtc = () => new Date().toISOString().slice(0, 10);
const r2 = (n) => Math.round(n * 100) / 100;

function httpError(status, msg) { const e = new Error(msg); e.status = status; return e; }
const bad = (msg) => httpError(400, msg);
const reasonOf = (v) => {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  if (s.length < 3) throw bad('Write a short reason first (at least 3 letters).');
  return s.slice(0, 1000);
};

async function initSchema(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS miss_acks (
      key TEXT PRIMARY KEY,
      label TEXT NOT NULL DEFAULT '',
      over NUMERIC(14,2) NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  // habits only count as missed from the day this version first ran, so old unticked days do not flood the list
  await pool.query("INSERT INTO app_meta (key, value) VALUES ('missed_since', $1) ON CONFLICT (key) DO NOTHING", [todayUtc()]);
}

/* ---------- budget overspend, worked out the same way as the Budget page ---------- */
async function budgetOverspends(q, today) {
  const [budgets, cats, spend, income] = await Promise.all([
    q(`SELECT id, uid, name, to_char(end_date, 'YYYY-MM-DD') AS end_date, total::float8 AS total, savings::float8 AS savings, carry_in::float8 AS carry_in, parent_id FROM budgets`),
    q('SELECT id, uid, budget_id, name, lim::float8 AS lim FROM budget_cats'),
    q('SELECT budget_id, cat_id, amount::float8 AS amount FROM budget_spend'),
    q('SELECT budget_id, amount::float8 AS amount FROM budget_income'),
  ]);
  const B = budgets.rows;
  const memo = new Map();
  const leftOf = (b) => {
    if (memo.has(b.id)) return memo.get(b.id);
    memo.set(b.id, 0); // guards against a loop in bad data
    const spent = spend.rows.filter((s) => s.budget_id === b.id).reduce((a, s) => a + s.amount, 0);
    const inc = income.rows.filter((x) => x.budget_id === b.id).reduce((a, x) => a + x.amount, 0);
    const given = B.filter((k) => k.parent_id === b.id).reduce((a, k) => a + k.total + Math.max(0, -leftOf(k)), 0);
    const left = r2(b.total + b.carry_in + inc - b.savings - spent - given);
    memo.set(b.id, left);
    return left;
  };
  const recent = addDays(today, -30);
  const out = [];
  for (const b of B) {
    if (b.end_date < recent) continue; // long finished: not something to act on now
    const left = leftOf(b);
    if (left < 0) out.push({ key: `budget:${b.uid}`, kind: 'budget', label: b.name, over: r2(-left), ended: b.end_date < today });
    for (const c of cats.rows.filter((x) => x.budget_id === b.id && x.lim != null)) {
      const spent = r2(spend.rows.filter((s) => s.cat_id === c.id).reduce((a, s) => a + s.amount, 0));
      if (spent > c.lim) out.push({ key: `cat:${c.uid}`, kind: 'cat', label: `${c.name} in ${b.name}`, over: r2(spent - c.lim), ended: b.end_date < today });
    }
  }
  return out;
}

/* ---------- everything that waits for a decision ---------- */
async function collect(pool, today) {
  const q = (sql, v) => pool.query(sql, v);
  const since = (await q("SELECT value FROM app_meta WHERE key = 'missed_since'")).rows[0]?.value || today;
  const habitFrom = [since, addDays(today, -HABIT_WINDOW)].sort()[1];
  const [tasks, habits, over, acks] = await Promise.all([
    q(`SELECT t.id, t.title, to_char(t.day, 'YYYY-MM-DD') AS day, t.mins, t.moved, t.goal_id, g.title AS goal
         FROM plan_tasks t LEFT JOIN goals g ON g.id = t.goal_id
        WHERE t.done = FALSE AND t.dropped_at IS NULL AND t.habit_id IS NULL AND t.day < $1
        ORDER BY t.day, t.id LIMIT 500`, [today]),
    q(`SELECT t.id, t.title, to_char(t.day, 'YYYY-MM-DD') AS day, t.habit_id
         FROM plan_tasks t JOIN habits h ON h.id = t.habit_id
        WHERE t.done = FALSE AND t.dropped_at IS NULL AND t.day < $1 AND t.day >= $2
        ORDER BY t.day, t.id LIMIT 500`, [today, habitFrom]),
    budgetOverspends(q, today),
    q('SELECT key, over::float8 AS over FROM miss_acks'),
  ]);
  const acked = new Map(acks.rows.map((a) => [a.key, a.over]));
  const budget = over.filter((o) => !(acked.has(o.key) && acked.get(o.key) >= o.over - 0.005));
  return { today, tasks: tasks.rows, habits: habits.rows, budget, count: tasks.rows.length + habits.rows.length + budget.length };
}

function mount(app, { pool, notify }) {
  const wrap = (fn) => async (req, res, next) => {
    try { await fn(req, res); } catch (e) { if (e.status) return res.status(e.status).json({ error: e.message }); next(e); }
  };
  const todayOf = (v) => (isDay(v) ? v : todayUtc());
  const idIn = (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw bad('Which task?'); return n; };

  app.get('/api/missed', wrap(async (req, res) => { res.json(await collect(pool, todayOf(req.query.today))); }));

  // drop a missed task, or skip a missed habit day, with a reason
  app.post('/api/missed/drop', wrap(async (req, res) => {
    const b = req.body || {};
    const id = idIn(b.id);
    const note = reasonOf(b.note);
    const today = todayOf(b.today);
    const r = await pool.query(
      `UPDATE plan_tasks SET dropped_at = NOW(), miss_note = $2 WHERE id = $1 AND done = FALSE AND dropped_at IS NULL AND day < $3
       RETURNING id, title, habit_id`, [id, note, today]);
    if (!r.rowCount) throw bad('That task is not missed any more. It may be done, moved or already dropped.');
    notify('plan');
    res.json({ ok: true, task: r.rows[0] });
  }));

  // take a drop back (Undo)
  app.post('/api/missed/undrop', wrap(async (req, res) => {
    const id = idIn((req.body || {}).id);
    await pool.query('UPDATE plan_tasks SET dropped_at = NULL, miss_note = NULL WHERE id = $1', [id]);
    notify('plan');
    res.json({ ok: true });
  }));

  // note why a budget or category went over
  app.post('/api/missed/ack', wrap(async (req, res) => {
    const b = req.body || {};
    const key = typeof b.key === 'string' && /^(budget|cat):[\w-]{8,64}$/.test(b.key) ? b.key : null;
    if (!key) throw bad('Which budget?');
    const note = reasonOf(b.note);
    const items = await budgetOverspends((s, v) => pool.query(s, v), todayOf(b.today));
    const it = items.find((x) => x.key === key);
    if (!it) throw bad('That budget is not over any more.');
    await pool.query(
      `INSERT INTO miss_acks (key, label, over, note) VALUES ($1, $2, $3, $4)
       ON CONFLICT (key) DO UPDATE SET label = EXCLUDED.label, over = EXCLUDED.over, note = EXCLUDED.note, created_at = NOW()`,
      [key, it.label, it.over, note]);
    notify('plan');
    res.json({ ok: true });
  }));

  // what you decided lately, with your reasons
  app.get('/api/missed/log', wrap(async (req, res) => {
    const days = Math.min(365, Math.max(1, Number(req.query.days) || 30));
    const [dropped, acks] = await Promise.all([
      pool.query(`SELECT id, title, habit_id, to_char(day, 'YYYY-MM-DD') AS day, miss_note AS note, dropped_at AS at
                    FROM plan_tasks WHERE dropped_at > NOW() - make_interval(days => $1::int) ORDER BY dropped_at DESC LIMIT 200`, [days]),
      pool.query(`SELECT key, label, over::float8 AS over, note, created_at AS at FROM miss_acks
                   WHERE created_at > NOW() - make_interval(days => $1::int) ORDER BY created_at DESC LIMIT 100`, [days]),
    ]);
    res.json({ dropped: dropped.rows, acks: acks.rows });
  }));
}

async function* exportLines(client) {
  const r = await client.query('SELECT key, label, over::float8 AS over, note, created_at FROM miss_acks ORDER BY created_at');
  for (const a of r.rows) yield { type: 'miss_ack', ...a };
}

async function importLine(client, o) {
  if (o.type !== 'miss_ack') return false;
  if (typeof o.key !== 'string' || !/^(budget|cat):[\w-]{8,64}$/.test(o.key)) return true;
  await client.query(
    `INSERT INTO miss_acks (key, label, over, note, created_at) VALUES ($1, $2, $3, $4, COALESCE($5::timestamptz, NOW())) ON CONFLICT (key) DO NOTHING`,
    [o.key, String(o.label || '').slice(0, 300), Number(o.over) || 0, String(o.note || '').slice(0, 1000), o.created_at || null]);
  return true;
}

module.exports = { initSchema, mount, collect, budgetOverspends, exportLines, importLine };
