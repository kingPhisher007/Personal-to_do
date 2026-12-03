/* Notes (v1.9): as many notes as you like, each with a title and a body. Separate from the logbook. */
'use strict';

const COLS = 'id, title, body, version, updated_at';
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
const title = (v) => String(v ?? '').slice(0, 300);

async function initSchema(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS notes (
      id SERIAL PRIMARY KEY,
      uid TEXT NOT NULL UNIQUE DEFAULT md5(random()::text || clock_timestamp()::text),
      title TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      version INTEGER NOT NULL DEFAULT 1,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      deleted_at TIMESTAMPTZ
    );
  `);
}

function mount(app, { pool, notify }) {
  const id = (req) => Number(req.params.id) || 0;

  app.get('/api/notes', wrap(async (req, res) => {
    await pool.query("DELETE FROM notes WHERE deleted_at < NOW() - INTERVAL '30 days'");
    const q = String(req.query.q || '').trim().slice(0, 200);
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    const { rows } = await pool.query(
      `SELECT id, title, left(body, 140) AS snip, updated_at FROM notes
        WHERE deleted_at IS NULL AND ($1 = '' OR title ILIKE $2 OR body ILIKE $2) ORDER BY updated_at DESC, id DESC`, [q, like]);
    res.json({ notes: rows });
  }));

  app.get('/api/notes/:id', wrap(async (req, res) => {
    const n = (await pool.query(`SELECT ${COLS} FROM notes WHERE id = $1 AND deleted_at IS NULL`, [id(req)])).rows[0];
    if (!n) return res.status(404).json({ error: 'That note no longer exists' });
    res.json(n);
  }));

  app.post('/api/notes', wrap(async (req, res) => {
    const n = (await pool.query(`INSERT INTO notes (title, body) VALUES ($1, $2) RETURNING ${COLS}`, [title(req.body?.title), String(req.body?.body ?? '')])).rows[0];
    notify('notes');
    res.status(201).json(n);
  }));

  // The version stops one device silently overwriting what another saved.
  app.patch('/api/notes/:id', wrap(async (req, res) => {
    const b = req.body || {};
    const n = (await pool.query(
      `UPDATE notes SET title = $3, body = $4, version = version + 1, updated_at = NOW()
        WHERE id = $1 AND version = $2 AND deleted_at IS NULL RETURNING ${COLS}`,
      [id(req), Number(b.version) || 0, title(b.title), String(b.body ?? '')])).rows[0];
    if (!n) return res.status(409).json({ error: 'This note was changed or deleted on another device' });
    notify('notes');
    res.json(n);
  }));

  app.delete('/api/notes/:id', wrap(async (req, res) => {
    await pool.query('UPDATE notes SET deleted_at = NOW() WHERE id = $1', [id(req)]);
    notify('notes');
    res.json({ ok: true });
  }));

  app.post('/api/notes/:id/restore', wrap(async (req, res) => {
    await pool.query('UPDATE notes SET deleted_at = NULL WHERE id = $1', [id(req)]);
    notify('notes');
    res.json({ ok: true });
  }));
}

async function exportCount(client) {
  return (await client.query('SELECT COUNT(*)::int AS n FROM notes WHERE deleted_at IS NULL')).rows[0].n;
}

async function* exportLines(client) {
  const { rows } = await client.query('SELECT uid, title, body, created_at, updated_at, deleted_at FROM notes ORDER BY id');
  for (const r of rows) yield { type: 'note', ...r };
}

async function importLine(client, o, added) {
  if (typeof o.uid !== 'string' || !/^[\w-]{8,64}$/.test(o.uid)) return;
  const at = (v) => (v && !Number.isNaN(new Date(v).getTime()) ? new Date(v) : null);
  const r = await client.query(
    `INSERT INTO notes (uid, title, body, created_at, updated_at, deleted_at) VALUES ($1,$2,$3,COALESCE($4, NOW()),COALESCE($5, NOW()),$6) ON CONFLICT (uid) DO NOTHING`,
    [o.uid, title(o.title), String(o.body ?? ''), at(o.created_at), at(o.updated_at), at(o.deleted_at)]);
  if (r.rowCount && !o.deleted_at) added.notes = (added.notes || 0) + 1;
}

module.exports = { initSchema, mount, exportCount, exportLines, importLine };
