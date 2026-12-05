'use strict';
/* Budgets: a week, a month or a year of money, with savings held back, categories with limits and a spending log.
 * Money is stored as NUMERIC(14,2) (cedis). Dates are plain "YYYY-MM-DD" strings, like the planner.
 */

/* ---------- small helpers ---------- */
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
const isDay = (s) => parseDay(s) !== null;
const fmtDay = (t) => new Date(t).toISOString().slice(0, 10);
const addDays = (s, n) => fmtDay(parseDay(s) + n * 864e5);

function httpError(status, msg) { const e = new Error(msg); e.status = status; return e; }
const bad = (msg) => httpError(400, msg);
const needDay = (v, name = 'Date') => { if (!isDay(v)) throw bad(`${name} is not a valid date`); return v; };

const text = (v, max, { required = false, name = 'Text' } = {}) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (required && !s) throw bad(`${name} cannot be empty`);
  if (s.length > max) throw bad(`${name} is too long`);
  return s;
};

// Accepts 12, "12.5", "1,200.50". Returns a number rounded to 2 decimals.
function money(v, name, { min = 0, max = 1e9, positive = false } = {}) {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[,\s]/g, ''));
  if (!Number.isFinite(n)) throw bad(`${name} must be an amount`);
  const r = Math.round(n * 100) / 100;
  if (positive && r <= 0) throw bad(`${name} must be more than zero`);
  if (r < min || r > max) throw bad(`${name} is out of range`);
  return r;
}
const limitOrNull = (v) => (v === null || v === undefined || v === '' ? null : money(v, 'The limit'));

const PERIODS = ['week', 'month', 'year'];
const needPeriod = (p) => { if (!PERIODS.includes(p)) throw bad('Pick week, month or year'); return p; };

// A budget starts on the day you pick and runs a full week, month or year from it:
// Wednesday 26 Nov to Tuesday 2 Dec, 29 Nov to 28 Dec, 29 Nov 2026 to 28 Nov 2027. The next one starts the day after.
function addMonths(day, n) {
  const d = new Date(parseDay(day));
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n + 1, 0)).getUTCDate();
  return fmtDay(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, Math.min(d.getUTCDate(), last)));
}
function rangeOf(period, day) {
  if (period === 'week') return [day, addDays(day, 6)];
  return [day, addDays(addMonths(day, period === 'month' ? 1 : 12), -1)];
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function defaultName(period, start, end) {
  const a = new Date(parseDay(start)), z = new Date(parseDay(end));
  const m = (d) => MONTHS[d.getUTCMonth()].slice(0, 3);
  const from = `${a.getUTCDate()} ${m(a)}${a.getUTCFullYear() !== z.getUTCFullYear() ? ' ' + a.getUTCFullYear() : ''}`;
  return `${from} to ${z.getUTCDate()} ${m(z)} ${z.getUTCFullYear()}`;
}

/* ---------- schema ---------- */
const UID = "TEXT NOT NULL UNIQUE DEFAULT md5(random()::text || clock_timestamp()::text)";

async function initSchema(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS budgets (
      id SERIAL PRIMARY KEY,
      uid ${UID},
      name TEXT NOT NULL,
      period TEXT NOT NULL CHECK (period IN ('week','month','year')),
      start_date DATE NOT NULL,
      end_date DATE NOT NULL,
      total NUMERIC(14,2) NOT NULL DEFAULT 0,
      savings NUMERIC(14,2) NOT NULL DEFAULT 0,
      carry_in NUMERIC(14,2) NOT NULL DEFAULT 0,
      rolled_from INTEGER REFERENCES budgets(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS budget_cats (
      id SERIAL PRIMARY KEY,
      uid ${UID},
      budget_id INTEGER NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      lim NUMERIC(14,2),
      position INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS budget_cats_name_idx ON budget_cats (budget_id, lower(name));
    CREATE TABLE IF NOT EXISTS budget_spend (
      id SERIAL PRIMARY KEY,
      uid ${UID},
      budget_id INTEGER NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
      cat_id INTEGER REFERENCES budget_cats(id) ON DELETE SET NULL,
      amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
      note TEXT NOT NULL DEFAULT '',
      day DATE NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS budget_spend_budget_idx ON budget_spend (budget_id, day);
    ALTER TABLE budgets ADD COLUMN IF NOT EXISTS parent_id INTEGER REFERENCES budgets(id) ON DELETE SET NULL;
    CREATE TABLE IF NOT EXISTS budget_income (
      id SERIAL PRIMARY KEY,
      uid ${UID},
      budget_id INTEGER NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
      amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
      note TEXT NOT NULL DEFAULT '',
      day DATE NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS budget_income_budget_idx ON budget_income (budget_id, day);
  `);
}

const BUDGET_COLS = `id, uid, name, period, to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date,
  total::float8 AS total, savings::float8 AS savings, carry_in::float8 AS carry_in, rolled_from, parent_id, created_at`;
const CAT_COLS = 'id, budget_id, name, lim::float8 AS "limit", position';
const INCOME_COLS = `id, budget_id, amount::float8 AS amount, note, to_char(day, 'YYYY-MM-DD') AS day, created_at`;
const RANK = { week: 0, month: 1, year: 2 };
const SPEND_COLS = `id, budget_id, cat_id, amount::float8 AS amount, note, to_char(day, 'YYYY-MM-DD') AS day, created_at`;

function mount(app, { pool, notify }) {
  const wrap = (fn) => async (req, res, next) => {
    try { await fn(req, res); } catch (e) {
      if (e.status) return res.status(e.status).json({ error: e.message });
      next(e);
    }
  };
  const tx = async (fn) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally { client.release(); }
  };
  const idOf = (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw httpError(404, 'Not found'); return n; };
  const dupName = (e) => (e && e.code === '23505' ? bad('You already have a category with that name') : e);

  // Money you have must cover what you set aside.
  const checkMoney = (total, carry, savings, income = 0) => {
    if (total + carry + income < 0) throw bad('The money for this period is below zero. Raise the total.');
    if (savings > total + carry + income) throw bad('Savings cannot be more than the money you have.');
  };

  app.get('/api/budget', wrap(async (req, res) => {
    const [budgets, cats, spend, income] = await Promise.all([
      pool.query(`SELECT ${BUDGET_COLS} FROM budgets ORDER BY start_date DESC, id DESC`),
      pool.query(`SELECT ${CAT_COLS} FROM budget_cats ORDER BY budget_id, position, id`),
      pool.query(`SELECT ${SPEND_COLS} FROM budget_spend ORDER BY day DESC, id DESC`),
      pool.query(`SELECT ${INCOME_COLS} FROM budget_income ORDER BY day DESC, id DESC`),
    ]);
    res.json({ budgets: budgets.rows, cats: cats.rows, spend: spend.rows, income: income.rows });
  }));

  app.post('/api/budget/budgets', wrap(async (req, res) => {
    const b = req.body || {};
    const period = needPeriod(b.period);
    const [start, end] = rangeOf(period, needDay(b.start, 'The start date'));
    const total = money(b.total, 'The total');
    const savings = money(b.savings ?? 0, 'Savings');
    const carry = money(b.carry_in ?? 0, 'The amount carried over', { min: -1e9 });
    checkMoney(total, carry, savings);
    const name = text(b.name, 120) || defaultName(period, start, end);
    const list = Array.isArray(b.cats) ? b.cats.slice(0, 40) : [];
    const out = await tx(async (c) => {
      let rolledFrom = null;
      if (b.rolled_from != null) {
        rolledFrom = idOf(b.rolled_from);
        const src = await c.query('SELECT id FROM budgets WHERE id = $1', [rolledFrom]);
        if (!src.rowCount) throw bad('The budget to roll over from no longer exists');
        const done = await c.query('SELECT 1 FROM budgets WHERE rolled_from = $1', [rolledFrom]);
        if (done.rowCount) throw httpError(409, 'The leftover from that budget was already rolled over');
      }
      let parentId = null;
      if (b.parent_id != null) {
        parentId = idOf(b.parent_id);
        const p = (await c.query(`SELECT name, period, to_char(start_date,'YYYY-MM-DD') AS s, to_char(end_date,'YYYY-MM-DD') AS e FROM budgets WHERE id = $1`, [parentId])).rows[0];
        if (!p) throw bad('The budget to draw from no longer exists');
        if (RANK[period] >= RANK[p.period]) throw bad(`A ${period} budget can only be drawn from a longer one`);
        if (start < p.s || start > p.e) throw bad(`That ${period} starts outside ${p.name}`);
      }
      const r = await c.query(
        `INSERT INTO budgets (name, period, start_date, end_date, total, savings, carry_in, rolled_from, parent_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${BUDGET_COLS}`,
        [name, period, start, end, total, savings, carry, rolledFrom, parentId]);
      const budget = r.rows[0];
      const cats = [];
      let pos = 0;
      for (const it of list) {
        const cname = text(it && it.name, 60, { required: true, name: 'The category name' });
        try {
          const cr = await c.query(`INSERT INTO budget_cats (budget_id, name, lim, position) VALUES ($1,$2,$3,$4) RETURNING ${CAT_COLS}`, [budget.id, cname, limitOrNull(it.limit), pos++]);
          cats.push(cr.rows[0]);
        } catch (e) { throw dupName(e); }
      }
      return { budget, cats };
    });
    notify('budget');
    res.json(out);
  }));

  app.patch('/api/budget/budgets/:id', wrap(async (req, res) => {
    const id = idOf(req.params.id);
    const b = req.body || {};
    const out = await tx(async (c) => {
      const cur = (await c.query(`SELECT ${BUDGET_COLS} FROM budgets WHERE id = $1 FOR UPDATE`, [id])).rows[0];
      if (!cur) throw httpError(404, 'Not found');
      const name = b.name !== undefined ? text(b.name, 120, { required: true, name: 'The name' }) : cur.name;
      const total = b.total !== undefined ? money(b.total, 'The total') : cur.total;
      const savings = b.savings !== undefined ? money(b.savings, 'Savings') : cur.savings;
      const carry = b.carry_in !== undefined ? money(b.carry_in, 'The amount carried over', { min: -1e9 }) : cur.carry_in;
      const income = (await c.query('SELECT COALESCE(SUM(amount), 0)::float8 AS n FROM budget_income WHERE budget_id = $1', [id])).rows[0].n;
      checkMoney(total, carry, savings, income);
      // moving the start day moves the whole period (a week, month or year from it)
      let start = cur.start_date, end = cur.end_date;
      if (b.start !== undefined && b.start !== cur.start_date) {
        [start, end] = rangeOf(cur.period, needDay(b.start, 'The start date'));
        const out = await c.query('SELECT (SELECT COUNT(*) FROM budget_spend WHERE budget_id = $1 AND (day < $2 OR day > $3))::int + (SELECT COUNT(*) FROM budget_income WHERE budget_id = $1 AND (day < $2 OR day > $3))::int AS n', [id, start, end]);
        if (out.rows[0].n) throw bad(`${out.rows[0].n} spending or money-in record(s) are dated outside ${start} to ${end}. Change their dates first.`);
        const kids = await c.query(`SELECT 1 FROM budgets WHERE parent_id = $1 AND (start_date < $2 OR start_date > $3) LIMIT 1`, [id, start, end]);
        if (kids.rowCount) throw bad('A smaller budget drawn from this one would start outside the new dates.');
        if (cur.parent_id) {
          const par = (await c.query(`SELECT 1 FROM budgets WHERE id = $1 AND start_date <= $2 AND end_date >= $2`, [cur.parent_id, start])).rowCount;
          if (!par) throw bad('The new start day is outside the budget this was drawn from.');
        }
      }
      return (await c.query(`UPDATE budgets SET name=$2, total=$3, savings=$4, carry_in=$5, start_date=$6, end_date=$7 WHERE id=$1 RETURNING ${BUDGET_COLS}`, [id, name, total, savings, carry, start, end])).rows[0];
    });
    notify('budget');
    res.json(out);
  }));

  app.delete('/api/budget/budgets/:id', wrap(async (req, res) => {
    await pool.query('DELETE FROM budgets WHERE id = $1', [idOf(req.params.id)]);
    notify('budget');
    res.json({ ok: true });
  }));

  /* ----- categories ----- */
  app.post('/api/budget/budgets/:id/cats', wrap(async (req, res) => {
    const id = idOf(req.params.id);
    const b = req.body || {};
    const name = text(b.name, 60, { required: true, name: 'The category name' });
    const lim = limitOrNull(b.limit);
    const exists = await pool.query('SELECT 1 FROM budgets WHERE id = $1', [id]);
    if (!exists.rowCount) throw httpError(404, 'Not found');
    try {
      const r = await pool.query(
        `INSERT INTO budget_cats (budget_id, name, lim, position) VALUES ($1,$2,$3, COALESCE((SELECT MAX(position) + 1 FROM budget_cats WHERE budget_id = $1), 0)) RETURNING ${CAT_COLS}`,
        [id, name, lim]);
      notify('budget');
      res.json(r.rows[0]);
    } catch (e) { throw dupName(e); }
  }));

  app.patch('/api/budget/cats/:id', wrap(async (req, res) => {
    const id = idOf(req.params.id);
    const b = req.body || {};
    const cur = (await pool.query(`SELECT ${CAT_COLS} FROM budget_cats WHERE id = $1`, [id])).rows[0];
    if (!cur) throw httpError(404, 'Not found');
    const name = b.name !== undefined ? text(b.name, 60, { required: true, name: 'The category name' }) : cur.name;
    const lim = b.limit !== undefined ? limitOrNull(b.limit) : cur.limit;
    try {
      const r = await pool.query(`UPDATE budget_cats SET name=$2, lim=$3 WHERE id=$1 RETURNING ${CAT_COLS}`, [id, name, lim]);
      notify('budget');
      res.json(r.rows[0]);
    } catch (e) { throw dupName(e); }
  }));

  app.delete('/api/budget/cats/:id', wrap(async (req, res) => {
    await pool.query('DELETE FROM budget_cats WHERE id = $1', [idOf(req.params.id)]); // spending stays, shown as uncategorised
    notify('budget');
    res.json({ ok: true });
  }));

  /* ----- spending ----- */
  async function checkSpend(c, budgetId, b, cur) {
    const bud = (await c.query(`SELECT to_char(start_date,'YYYY-MM-DD') AS s, to_char(end_date,'YYYY-MM-DD') AS e FROM budgets WHERE id = $1`, [budgetId])).rows[0];
    if (!bud) throw httpError(404, 'Not found');
    const amount = b.amount !== undefined ? money(b.amount, 'The amount', { positive: true }) : cur.amount;
    const day = b.day !== undefined ? needDay(b.day) : cur.day;
    if (day < bud.s || day > bud.e) throw bad(`That date is outside this budget (${bud.s} to ${bud.e})`);
    const note = b.note !== undefined ? text(b.note, 300) : cur.note;
    let catId = b.cat_id !== undefined ? (b.cat_id === null ? null : idOf(b.cat_id)) : cur.cat_id;
    if (catId != null) {
      const ok = await c.query('SELECT 1 FROM budget_cats WHERE id = $1 AND budget_id = $2', [catId, budgetId]);
      if (!ok.rowCount) throw bad('That category is not part of this budget');
    }
    return { amount, day, note, catId };
  }

  app.post('/api/budget/spend', wrap(async (req, res) => {
    const b = req.body || {};
    const budgetId = idOf(b.budget_id);
    const row = await tx(async (c) => {
      const v = await checkSpend(c, budgetId, { ...b, amount: b.amount ?? '', day: b.day ?? '' }, { amount: null, day: null, note: '', cat_id: null });
      return (await c.query(`INSERT INTO budget_spend (budget_id, cat_id, amount, note, day) VALUES ($1,$2,$3,$4,$5) RETURNING ${SPEND_COLS}`, [budgetId, v.catId, v.amount, v.note, v.day])).rows[0];
    });
    notify('budget');
    res.json(row);
  }));

  app.patch('/api/budget/spend/:id', wrap(async (req, res) => {
    const id = idOf(req.params.id);
    const row = await tx(async (c) => {
      const cur = (await c.query(`SELECT ${SPEND_COLS} FROM budget_spend WHERE id = $1 FOR UPDATE`, [id])).rows[0];
      if (!cur) throw httpError(404, 'Not found');
      const v = await checkSpend(c, cur.budget_id, req.body || {}, cur);
      return (await c.query(`UPDATE budget_spend SET cat_id=$2, amount=$3, note=$4, day=$5 WHERE id=$1 RETURNING ${SPEND_COLS}`, [id, v.catId, v.amount, v.note, v.day])).rows[0];
    });
    notify('budget');
    res.json(row);
  }));

  app.delete('/api/budget/spend/:id', wrap(async (req, res) => {
    await pool.query('DELETE FROM budget_spend WHERE id = $1', [idOf(req.params.id)]);
    notify('budget');
    res.json({ ok: true });
  }));

  /* ----- money in (salary, gifts, anything that arrives during the period) ----- */
  app.post('/api/budget/income', wrap(async (req, res) => {
    const b = req.body || {};
    const budgetId = idOf(b.budget_id);
    const row = await tx(async (c) => {
      const v = await checkSpend(c, budgetId, { ...b, amount: b.amount ?? '', day: b.day ?? '' }, { amount: null, day: null, note: '', cat_id: null });
      return (await c.query(`INSERT INTO budget_income (budget_id, amount, note, day) VALUES ($1,$2,$3,$4) RETURNING ${INCOME_COLS}`, [budgetId, v.amount, v.note, v.day])).rows[0];
    });
    notify('budget');
    res.json(row);
  }));

  app.patch('/api/budget/income/:id', wrap(async (req, res) => {
    const id = idOf(req.params.id);
    const row = await tx(async (c) => {
      const cur = (await c.query(`SELECT ${INCOME_COLS} FROM budget_income WHERE id = $1 FOR UPDATE`, [id])).rows[0];
      if (!cur) throw httpError(404, 'Not found');
      const v = await checkSpend(c, cur.budget_id, { ...(req.body || {}), cat_id: undefined }, cur);
      return (await c.query(`UPDATE budget_income SET amount=$2, note=$3, day=$4 WHERE id=$1 RETURNING ${INCOME_COLS}`, [id, v.amount, v.note, v.day])).rows[0];
    });
    notify('budget');
    res.json(row);
  }));

  app.delete('/api/budget/income/:id', wrap(async (req, res) => {
    await pool.query('DELETE FROM budget_income WHERE id = $1', [idOf(req.params.id)]);
    notify('budget');
    res.json({ ok: true });
  }));
}

/* ---------- backup and restore ---------- */
async function* exportLines(client) {
  const budgets = await client.query('SELECT id, uid, name, period, start_date, end_date, total, savings, carry_in, rolled_from, parent_id, created_at FROM budgets ORDER BY id');
  const bUid = new Map(budgets.rows.map((b) => [b.id, b.uid]));
  for (const b of budgets.rows) {
    yield { type: 'budget', uid: b.uid, name: b.name, period: b.period, start_date: b.start_date, end_date: b.end_date, total: Number(b.total), savings: Number(b.savings), carry_in: Number(b.carry_in), rolled_from_uid: b.rolled_from ? bUid.get(b.rolled_from) || null : null, parent_uid: b.parent_id ? bUid.get(b.parent_id) || null : null, created_at: b.created_at };
  }
  const cats = await client.query('SELECT id, uid, budget_id, name, lim, position, created_at FROM budget_cats ORDER BY budget_id, position, id');
  const cUid = new Map(cats.rows.map((c) => [c.id, c.uid]));
  for (const c of cats.rows) yield { type: 'budget_cat', uid: c.uid, budget_uid: bUid.get(c.budget_id), name: c.name, limit: c.lim == null ? null : Number(c.lim), position: c.position, created_at: c.created_at };
  const spend = await client.query('SELECT uid, budget_id, cat_id, amount, note, day, created_at FROM budget_spend ORDER BY id');
  const income = await client.query('SELECT uid, budget_id, amount, note, day, created_at FROM budget_income ORDER BY id');
  for (const i of income.rows) yield { type: 'budget_income', uid: i.uid, budget_uid: bUid.get(i.budget_id), amount: Number(i.amount), note: i.note, day: i.day, created_at: i.created_at };
  for (const s of spend.rows) yield { type: 'budget_spend', uid: s.uid, budget_uid: bUid.get(s.budget_id), cat_uid: s.cat_id ? cUid.get(s.cat_id) || null : null, amount: Number(s.amount), note: s.note, day: s.day, created_at: s.created_at };
}

async function exportCounts(client) {
  const q = async (sql) => (await client.query(sql)).rows[0].n;
  return { budgets: await q('SELECT COUNT(*)::int AS n FROM budgets'), budget_spend: await q('SELECT COUNT(*)::int AS n FROM budget_spend') };
}

const UID_OK = (s) => typeof s === 'string' && /^[\w-]{8,64}$/.test(s);
const asDate = (v) => { if (v == null) return null; const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d; };
const num = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n * 100) / 100 : null; };

// Returns true when the line was one of ours.
async function importLine(client, o, ctx) {
  ctx.budgetIds = ctx.budgetIds || new Map();
  ctx.budgetCatIds = ctx.budgetCatIds || new Map();
  const add = (k) => { ctx.added[k] = (ctx.added[k] || 0) + 1; };
  const skip = (k) => { ctx.skipped[k] = (ctx.skipped[k] || 0) + 1; };
  switch (o.type) {
    case 'budget': {
      if (!UID_OK(o.uid) || !PERIODS.includes(o.period) || !isDay(o.start_date) || !isDay(o.end_date)) return true;
      const total = num(o.total, 0, 1e9), savings = num(o.savings, 0, 1e9), carry = num(o.carry_in ?? 0, -1e9, 1e9);
      if (total == null || savings == null || carry == null) return true;
      const rolled = o.rolled_from_uid ? ctx.budgetIds.get(o.rolled_from_uid) || null : null;
      const parent = o.parent_uid ? ctx.budgetIds.get(o.parent_uid) || null : null;
      const r = await client.query(
        `INSERT INTO budgets (uid, name, period, start_date, end_date, total, savings, carry_in, rolled_from, parent_id, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,COALESCE($11, NOW()))
         ON CONFLICT (uid) DO UPDATE SET uid = EXCLUDED.uid RETURNING id, (xmax = 0) AS fresh`,
        [o.uid, String(o.name || 'Budget').slice(0, 120), o.period, o.start_date, o.end_date, total, savings, carry, rolled, parent, asDate(o.created_at)]);
      ctx.budgetIds.set(o.uid, r.rows[0].id);
      if (r.rows[0].fresh) add('budgets'); else skip('budgets');
      return true;
    }
    case 'budget_cat': {
      const bid = ctx.budgetIds.get(o.budget_uid);
      if (!UID_OK(o.uid) || !bid) return true;
      const name = String(o.name || '').trim().slice(0, 60);
      if (!name) return true;
      await client.query(
        `INSERT INTO budget_cats (uid, budget_id, name, lim, position, created_at) VALUES ($1,$2,$3,$4,$5,COALESCE($6, NOW())) ON CONFLICT DO NOTHING`,
        [o.uid, bid, name, o.limit == null ? null : num(o.limit, 0, 1e9), Number(o.position) || 0, asDate(o.created_at)]);
      const found = await client.query('SELECT id FROM budget_cats WHERE uid = $1 OR (budget_id = $2 AND lower(name) = lower($3)) ORDER BY (uid = $1) DESC LIMIT 1', [o.uid, bid, name]);
      if (found.rowCount) ctx.budgetCatIds.set(o.uid, found.rows[0].id);
      return true;
    }
    case 'budget_income': {
      const bid = ctx.budgetIds.get(o.budget_uid);
      const amount = num(o.amount, 0.01, 1e9);
      if (!UID_OK(o.uid) || !bid || amount == null || !isDay(o.day)) return true;
      const r = await client.query(
        `INSERT INTO budget_income (uid, budget_id, amount, note, day, created_at) VALUES ($1,$2,$3,$4,$5,COALESCE($6, NOW())) ON CONFLICT DO NOTHING`,
        [o.uid, bid, amount, String(o.note || '').slice(0, 300), o.day, asDate(o.created_at)]);
      if (r.rowCount) add('incomes'); else skip('incomes');
      return true;
    }
    case 'budget_spend': {
      const bid = ctx.budgetIds.get(o.budget_uid);
      const amount = num(o.amount, 0.01, 1e9);
      if (!UID_OK(o.uid) || !bid || amount == null || !isDay(o.day)) return true;
      const cid = o.cat_uid ? ctx.budgetCatIds.get(o.cat_uid) || null : null;
      const r = await client.query(
        `INSERT INTO budget_spend (uid, budget_id, cat_id, amount, note, day, created_at) VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7, NOW())) ON CONFLICT DO NOTHING`,
        [o.uid, bid, cid, amount, String(o.note || '').slice(0, 300), o.day, asDate(o.created_at)]);
      if (r.rowCount) add('spends'); else skip('spends');
      return true;
    }
    default:
      return false;
  }
}

module.exports = { initSchema, mount, exportLines, exportCounts, importLine, rangeOf, defaultName };
