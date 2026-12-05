'use strict';
/* File upload (v2.4): preview what a Markdown file will become, then save it all in one transaction.
 * The file is read again on save, so what you approved is what is written. */
const md = require('./md-parse');
const workspace = require('./workspace');
const budget = require('./budget');

const MAX_CHARS = 400000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
const nice = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function readBody(req) {
  const b = req.body || {};
  if (typeof b.markdown !== 'string' || !b.markdown.trim()) throw bad('The file is empty');
  if (b.markdown.length > MAX_CHARS) throw bad('That file is too big to read (400,000 characters at most)');
  const today = DAY_RE.test(b.today) && md.parseDate(b.today, '2000-01-01') ? b.today : new Date().toISOString().slice(0, 10);
  return { markdown: b.markdown, today, filename: String(b.filename || '').slice(0, 200), type: b.type, hint: b.hint, choices: b.choices && typeof b.choices === 'object' ? b.choices : {} };
}

/* ---------- what a block looks like in the preview ---------- */
function describe(block, today) {
  const d = block.data;
  if (!d) return { summary: '', rows: [] };
  switch (block.kind) {
    case 'goal': return {
      summary: `${plural(d.parts.length, 'part')} from ${nice(d.start)}, ${md.maskWords(d.mask)}, ${md.hm(d.dayMins)} a day, about ${plural(d.estimate, 'day')}`,
      rows: d.parts.map((p) => ({ group: p.grp, text: p.title, meta: md.hm(p.mins), done: p.done })),
    };
    case 'budget': return {
      summary: `A ${d.period} from ${nice(d.start)}: ${md.cedis(d.total)}, savings ${md.cedis(d.savings)}`,
      rows: [
        ...d.cats.map((c) => ({ group: 'Categories', text: c.name, meta: c.limit == null ? 'no limit' : md.cedis(c.limit) })),
        ...d.income.map((s) => ({ group: 'Money in', text: s.note || 'Money in', meta: `${md.cedis(s.amount)}  ${nice(s.day || today)}` })),
        ...d.spend.map((s) => ({ group: 'Spending', text: s.note || s.cat || 'Spending', meta: `${md.cedis(s.amount)}${s.cat ? ' · ' + s.cat : ''}  ${nice(s.day || today)}` })),
      ],
    };
    case 'tasks': return { summary: plural(d.tasks.length, 'task'), rows: d.tasks.map((t) => ({ group: nice(t.day), text: t.title, meta: t.mins ? md.hm(t.mins) : '', done: t.done })) };
    case 'habits': return { summary: plural(d.habits.length, 'habit'), rows: d.habits.map((h) => ({ text: h.title, meta: `${md.maskWords(h.mask)}${h.mins ? ' · ' + md.hm(h.mins) : ''}` })) };
    case 'week': return {
      summary: `Week of ${nice(d.start)}`,
      rows: [
        ...[['Focus', d.focus], ['By Sunday I can', d.outcome], ['Review', d.review], ['Rating', d.rating ? `${d.rating} of 5` : '']].filter((x) => x[1]).map((x) => ({ group: 'Week notes', text: x[1], meta: x[0] })),
        ...d.tasks.map((t) => ({ group: nice(t.day), text: t.title, meta: t.mins ? md.hm(t.mins) : '', done: t.done })),
      ],
    };
    case 'logbook': return { summary: plural(d.days.length, 'day'), rows: d.days.map((e) => ({ text: (e.body || Object.values(e.sections)[0] || e.tags.join(', ')).replace(/\s+/g, ' ').slice(0, 90), meta: nice(e.day) })) };
    case 'note': return { summary: `A note, ${plural(d.body.split('\n').length, 'line')}`, rows: [], markdown: d.body.slice(0, 6000) };
    case 'checklist': return { summary: `A checklist entry with ${plural(d.items, 'item')}`, rows: d.text.split('\n').map((l) => ({ text: l, done: d.done.includes(l) })) };
    default: return { summary: 'A clipboard entry, kept exactly as written', rows: [], markdown: d.text.slice(0, 6000) };
  }
}

/* ---------- saving ---------- */
async function saveGoal(c, d, target, today) {
  let goalId, dayMins = d.dayMins, from = d.start, pos = 0;
  if (target) {
    const g = (await c.query('SELECT id, day_mins FROM goals WHERE id = $1 FOR UPDATE', [target])).rows[0];
    if (!g) throw bad('The goal you picked no longer exists');
    goalId = g.id; dayMins = g.day_mins; from = today;
    const n = (await c.query('SELECT COUNT(*)::int AS n, COALESCE(MAX(position), 0)::int AS p FROM topics WHERE goal_id = $1', [goalId])).rows[0];
    pos = n.p;
    if (n.n + d.parts.length > 80) throw bad(`A goal holds 80 parts at most. This one has ${n.n} and the file adds ${d.parts.length}.`);
  } else {
    if (d.parts.length > 80) throw bad(`A goal holds 80 parts at most and "${d.title}" has ${d.parts.length}. Split the file into two goals.`);
    goalId = (await c.query('INSERT INTO goals (title, start_date, days, weekends, notes, day_mins, days_mask) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
      [d.title, d.start, d.days || d.estimate, (d.mask & 96) !== 0, d.notes, d.dayMins, d.mask])).rows[0].id;
  }
  const ticked = [];
  for (const p of d.parts) {
    const id = (await c.query('INSERT INTO topics (goal_id, title, days, position, mins, grp) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
      [goalId, p.title, Math.max(1, Math.ceil(p.mins / dayMins)), ++pos, p.mins, p.grp])).rows[0].id;
    if (p.done) ticked.push(id);
  }
  await workspace.reflow(c, goalId, from, false);
  if (ticked.length) await c.query('UPDATE plan_tasks SET done = TRUE, done_at = NOW() WHERE topic_id = ANY($1::int[])', [ticked]);
  // without a written length, the goal lasts exactly as long as its plan
  if (!target && !d.days) {
    await c.query('UPDATE goals SET days = LEAST(366, GREATEST(1, COALESCE((SELECT MAX(day) FROM plan_tasks WHERE goal_id = $1) - start_date + 1, days))) WHERE id = $1', [goalId]);
  }
  return `${plural(d.parts.length, 'goal part')}`;
}

async function saveBudget(c, d, target, warnings) {
  let id, start, end;
  if (target) {
    const b = (await c.query(`SELECT id, to_char(start_date,'YYYY-MM-DD') AS s, to_char(end_date,'YYYY-MM-DD') AS e FROM budgets WHERE id = $1 FOR UPDATE`, [target])).rows[0];
    if (!b) throw bad('The budget you picked no longer exists');
    id = b.id; start = b.s; end = b.e;
  } else {
    [start, end] = budget.rangeOf(d.period, d.start);
    const income = d.income.filter((x) => !x.day || (x.day >= start && x.day <= end)).reduce((a, x) => a + x.amount, 0);
    if (d.savings > d.total + income) throw bad('In the budget, savings are more than the money you have');
    id = (await c.query('INSERT INTO budgets (name, period, start_date, end_date, total, savings, carry_in) VALUES ($1,$2,$3,$4,$5,$6,0) RETURNING id',
      [d.name || budget.defaultName(d.period, start, end), d.period, start, end, d.total, d.savings])).rows[0].id;
  }
  const catIds = new Map();
  let pos = (await c.query('SELECT COALESCE(MAX(position) + 1, 0)::int AS p FROM budget_cats WHERE budget_id = $1', [id])).rows[0].p;
  const cats = d.cats.length || target ? d.cats : ['Food', 'Transport', 'Entertainment', 'Others'].map((name) => ({ name, limit: null }));
  for (const cat of cats) {
    const have = (await c.query('SELECT id, lim FROM budget_cats WHERE budget_id = $1 AND lower(name) = lower($2)', [id, cat.name])).rows[0];
    if (have) {
      catIds.set(cat.name.toLowerCase(), have.id);
      if (cat.limit != null) await c.query('UPDATE budget_cats SET lim = $2 WHERE id = $1', [have.id, cat.limit]);
    } else {
      catIds.set(cat.name.toLowerCase(), (await c.query('INSERT INTO budget_cats (budget_id, name, lim, position) VALUES ($1,$2,$3,$4) RETURNING id', [id, cat.name, cat.limit, pos++])).rows[0].id);
    }
  }
  (await c.query('SELECT id, name FROM budget_cats WHERE budget_id = $1', [id])).rows.forEach((r) => catIds.set(r.name.toLowerCase(), r.id));
  let added = 0, repeat = 0, outside = 0;
  for (const [table, list] of [['budget_spend', d.spend], ['budget_income', d.income]]) {
    // lines already in the budget before this upload are not added again; identical lines inside one file all count
    const before = new Map();
    (await c.query(`SELECT to_char(day,'YYYY-MM-DD') AS day, amount::float8 AS amount, note FROM ${table} WHERE budget_id = $1`, [id])).rows
      .forEach((r) => { const k = `${r.day}|${r.amount}|${r.note}`; before.set(k, (before.get(k) || 0) + 1); });
    for (const x of list) {
      let day = x.day;
      if (!day) { const t = d.today; day = t >= start && t <= end ? t : start; }
      if (day < start || day > end) { outside++; continue; }
      const k = `${day}|${x.amount}|${x.note}`;
      if (before.get(k) > 0) { before.set(k, before.get(k) - 1); repeat++; continue; }
      if (table === 'budget_spend') await c.query('INSERT INTO budget_spend (budget_id, cat_id, amount, note, day) VALUES ($1,$2,$3,$4,$5)', [id, catIds.get((x.cat || x.note).toLowerCase()) || null, x.amount, x.note, day]);
      else await c.query('INSERT INTO budget_income (budget_id, amount, note, day) VALUES ($1,$2,$3,$4)', [id, x.amount, x.note, day]);
      added++;
    }
  }
  if (outside) warnings.push(`${plural(outside, 'money record')} dated outside ${start} to ${end} left out.`);
  if (repeat) warnings.push(`${plural(repeat, 'money record')} already in that budget, not added twice.`);
  return `budget (${plural(cats.length, 'category').replace('categorys', 'categories')}, ${plural(added, 'record')})`;
}

async function saveTasks(c, tasks, warnings) {
  let added = 0, repeat = 0;
  for (const t of tasks) {
    const have = await c.query('SELECT 1 FROM plan_tasks WHERE day = $1 AND lower(title) = lower($2) AND goal_id IS NULL AND habit_id IS NULL LIMIT 1', [t.day, t.title]);
    if (have.rowCount) { repeat++; continue; }
    await c.query(`INSERT INTO plan_tasks (title, note, day, mins, done, done_at) VALUES ($1,$2,$3,$4,$5, CASE WHEN $5::boolean THEN NOW() END)`, [t.title, t.note.slice(0, 20000), t.day, t.mins, t.done]);
    added++;
  }
  if (repeat) warnings.push(`${plural(repeat, 'task')} already on that day, not added twice.`);
  return plural(added, 'task');
}

async function saveHabits(c, habits, today, warnings) {
  let added = 0, repeat = 0;
  for (const h of habits) {
    if ((await c.query('SELECT 1 FROM habits WHERE lower(title) = lower($1) LIMIT 1', [h.title])).rowCount) { repeat++; continue; }
    await c.query('INSERT INTO habits (title, mins, days_mask, start_date) VALUES ($1,$2,$3,$4)', [h.title, h.mins, h.mask, today]);
    added++;
  }
  await workspace.ensureHabits(c, today);
  if (repeat) warnings.push(`${plural(repeat, 'habit')} you already have, not added twice.`);
  return plural(added, 'habit');
}

// Adds to what is already written; never replaces it.
const join = (old, add, sep = '\n\n') => (!add || (old || '').includes(add) ? old || '' : old ? `${old}${sep}${add}` : add);

async function saveWeek(c, d, warnings) {
  if (d.focus || d.outcome || d.review || d.rating) {
    const cur = (await c.query('SELECT focus, outcome, review, rating FROM week_notes WHERE week_start = $1 FOR UPDATE', [d.start])).rows[0] || {};
    await c.query(
      `INSERT INTO week_notes (week_start, focus, outcome, review, rating) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (week_start) DO UPDATE SET focus = EXCLUDED.focus, outcome = EXCLUDED.outcome, review = EXCLUDED.review, rating = EXCLUDED.rating, updated_at = NOW()`,
      [d.start, join(cur.focus, d.focus, '; ').slice(0, 400), join(cur.outcome, d.outcome, '; ').slice(0, 600), join(cur.review, d.review).slice(0, 20000), d.rating || cur.rating || null]);
  }
  const t = d.tasks.length ? await saveTasks(c, d.tasks, warnings) : null;
  return `week notes${t ? ' and ' + t : ''}`;
}

async function saveLogbook(c, days) {
  for (const e of days) {
    const cur = (await c.query('SELECT body, sections, mood, tags FROM diary WHERE day = $1 FOR UPDATE', [e.day])).rows[0] || { body: '', sections: {}, mood: null, tags: [] };
    const sections = { ...(cur.sections || {}) };
    for (const [k, v] of Object.entries(e.sections)) sections[k] = join(sections[k], v).slice(0, 20000);
    const tags = workspace.cleanTags([...(cur.tags || []), ...e.tags]);
    await c.query(
      `INSERT INTO diary (day, body, sections, mood, tags) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (day) DO UPDATE SET body = EXCLUDED.body, sections = EXCLUDED.sections, mood = EXCLUDED.mood, tags = EXCLUDED.tags, updated_at = NOW()`,
      [e.day, join(cur.body, e.body).slice(0, 100000), JSON.stringify(sections), cur.mood || e.mood, JSON.stringify(tags)]);
  }
  return plural(days.length, 'logbook day');
}

async function saveNote(c, d, warnings) {
  if ((await c.query('SELECT 1 FROM notes WHERE title = $1 AND body = $2 AND deleted_at IS NULL LIMIT 1', [d.title, d.body])).rowCount) {
    warnings.push('That exact note already exists, not added twice.');
    return '0 notes';
  }
  await c.query('INSERT INTO notes (title, body) VALUES ($1,$2)', [d.title, d.body]);
  return '1 note';
}

async function saveItem(c, text, isTask, done, warnings) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if ((await c.query('SELECT 1 FROM items WHERE text = $1 AND is_task = $2 AND trashed_at IS NULL LIMIT 1', [text, isTask])).rowCount) {
    warnings.push('That exact entry is already in the clipboard, not added twice.');
    return isTask ? '0 checklists' : '0 clipboard entries';
  }
  const all = isTask && lines.length > 0 && lines.every((l) => done.includes(l));
  await c.query('INSERT INTO items (text, is_task, done, done_lines) VALUES ($1,$2,$3,$4)', [text, isTask, all, JSON.stringify(done)]);
  return isTask ? '1 checklist' : '1 clipboard entry';
}

/* ---------- routes ---------- */
function mount(app, { pool, notify }) {
  const wrap = (fn) => async (req, res, next) => {
    try { await fn(req, res); } catch (e) { if (e.status) return res.status(e.status).json({ error: e.message }); next(e); }
  };

  app.post('/api/md/preview', wrap(async (req, res) => {
    const b = readBody(req);
    const dayMins = await workspace.getDayMins(pool);
    const blocks = md.parse(b.markdown, { ...b, dayMins });
    if (!blocks.length) throw bad('The file is empty');
    const goals = (await pool.query('SELECT id, title FROM goals WHERE NOT archived ORDER BY id DESC')).rows;
    const budgets = (await pool.query(`SELECT id, name, to_char(start_date,'YYYY-MM-DD') AS start, to_char(end_date,'YYYY-MM-DD') AS "end" FROM budgets ORDER BY start_date DESC, id DESC LIMIT 40`)).rows;
    res.json({
      goals, budgets,
      blocks: blocks.map((bl) => {
        const warnings = [...bl.warnings];
        let suggest = null;
        if (bl.kind === 'budget' && bl.data && budgets.some((x) => x.name === bl.data.name && x.start === bl.data.start)) warnings.unshift('You already have this budget. Pick "Add to" below if you do not want a second one.');
        if (bl.kind === 'goal' && bl.data && goals.some((g) => g.title.toLowerCase() === bl.data.title.toLowerCase())) warnings.unshift('You already have a goal with this name. Pick "Add to" below if you do not want a second one.');
        if (bl.kind === 'budget' && bl.data) {
          // a file with only spending, and no total of its own, belongs in a budget you already have
          const records = [...bl.data.spend, ...bl.data.income];
          if (!bl.data.totalGiven && records.length) {
            const hit = budgets.find((x) => records.every((r) => (r.day || b.today) >= x.start && (r.day || b.today) <= x.end));
            if (hit) suggest = hit.id;
          }
        }
        return { kind: bl.kind, title: bl.data && bl.kind === 'budget' ? bl.data.name || 'Budget' : bl.data && bl.data.title ? bl.data.title : bl.title, error: bl.error, warnings, suggest, ...describe(bl, b.today) };
      }),
    });
  }));

  app.post('/api/md/apply', wrap(async (req, res) => {
    const b = readBody(req);
    const dayMins = await workspace.getDayMins(pool);
    const blocks = md.parse(b.markdown, { ...b, dayMins });
    const picked = blocks.map((bl, i) => ({ bl, ch: b.choices[i] || {} })).filter(({ bl, ch }) => bl.data && ch.include !== false);
    if (!picked.length) throw bad('Nothing is ticked to import');
    const warnings = [];
    const done = [];
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const { bl, ch } of picked) {
        const d = bl.data;
        const target = Number.isInteger(ch.target) && ch.target > 0 ? ch.target : null;
        if (bl.kind === 'goal') done.push(await saveGoal(client, d, target, b.today));
        else if (bl.kind === 'budget') done.push(await saveBudget(client, { ...d, today: b.today }, target, warnings));
        else if (bl.kind === 'tasks') done.push(await saveTasks(client, d.tasks, warnings));
        else if (bl.kind === 'habits') done.push(await saveHabits(client, d.habits, b.today, warnings));
        else if (bl.kind === 'week') done.push(await saveWeek(client, d, warnings));
        else if (bl.kind === 'logbook') done.push(await saveLogbook(client, d.days));
        else if (bl.kind === 'note') done.push(await saveNote(client, d, warnings));
        else if (bl.kind === 'checklist') done.push(await saveItem(client, d.text, true, d.done, warnings));
        else done.push(await saveItem(client, d.text, false, [], warnings));
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally { client.release(); }
    notify('import');
    res.json({ done, warnings, kinds: picked.map((p) => p.bl.kind) });
  }));
}

module.exports = { mount };
