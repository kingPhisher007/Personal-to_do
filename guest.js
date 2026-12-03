/* Guest access (v1.8): one extra login that only sees entries marked "Show to guest",
 * may edit their text and tick boxes, and has every change recorded so the owner can revert it. */
'use strict';
const crypto = require('crypto');
const { promisify } = require('util');
const scrypt = promisify(crypto.scrypt);

const GUEST_USER = 'guest';
const SESSION_MS = 12 * 36e5; // guests use machines you do not trust: short sessions
const VISIBLE = 'i.guest_visible AND i.trashed_at IS NULL AND (i.expires_at IS NULL OR i.expires_at > NOW())';

const lines = (t) => String(t || '').split('\n').map((l) => l.trim()).filter(Boolean);
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

async function initSchema(pool) {
  await pool.query(`
    ALTER TABLE items ADD COLUMN IF NOT EXISTS guest_visible BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE items ADD COLUMN IF NOT EXISTS guest_edited_at TIMESTAMPTZ;
    ALTER TABLE items ADD COLUMN IF NOT EXISTS guest_unseen BOOLEAN NOT NULL DEFAULT FALSE;
    CREATE TABLE IF NOT EXISTS item_history (
      id SERIAL PRIMARY KEY,
      item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      author TEXT NOT NULL,
      old_text TEXT NOT NULL, new_text TEXT NOT NULL,
      old_done_lines JSONB NOT NULL DEFAULT '[]'::jsonb, new_done_lines JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS item_history_item_idx ON item_history(item_id);
  `);
}

function create({ pool, notify, getMeta, setMeta, sign, safeEqual, getCookie, cookieOpts }) {
  /* ---------- password and session ---------- */
  async function settings() {
    const raw = await getMeta('guest_auth');
    return raw ? JSON.parse(raw) : { enabled: false, salt: null, hash: null, version: 0 };
  }
  const hashOf = async (pw, salt) => (await scrypt(String(pw), salt, 32)).toString('base64');

  async function login(username, password, res) {
    const s = await settings();
    if (username !== GUEST_USER || !s.enabled || !s.hash) return false;
    if (!safeEqual(await hashOf(password, s.salt), s.hash)) return false;
    const payload = Buffer.from(JSON.stringify({ g: s.version, exp: Date.now() + SESSION_MS })).toString('base64url');
    res.cookie('guest', `${payload}.${sign(payload)}`, cookieOpts); // no maxAge: gone when the browser closes
    return true;
  }

  async function session(req) {
    const token = getCookie(req, 'guest');
    if (!token || !token.includes('.')) return false;
    const [payload, sig] = token.split('.');
    if (!safeEqual(sig, sign(payload))) return false;
    let d;
    try { d = JSON.parse(Buffer.from(payload, 'base64url').toString()); } catch { return false; }
    if (!Number.isInteger(d.g) || !(d.exp > Date.now())) return false;
    const s = await settings();
    return s.enabled && s.version === d.g; // changing the password or switching off ends every guest session
  }

  /* ---------- routes the guest may use (nothing else is open to them) ---------- */
  function mountGuest(app, { inlineOk }) {
    const requireGuest = wrap(async (req, res, next) => {
      res.set('Cache-Control', 'no-store');
      if (await session(req)) return next();
      res.status(401).json({ error: 'Not logged in' });
    });
    const COLS = 'id, text, done, done_lines, is_task, created_at';

    app.get('/api/guest/items', requireGuest, wrap(async (req, res) => {
      const items = (await pool.query(`SELECT ${COLS} FROM items i WHERE ${VISIBLE} ORDER BY created_at DESC, id DESC`)).rows;
      const files = (await pool.query(`SELECT f.id, f.item_id, f.name, f.size FROM files f JOIN items i ON i.id = f.item_id WHERE ${VISIBLE} ORDER BY f.id`)).rows;
      res.json({ items: items.map((i) => ({ ...i, files: files.filter((f) => f.item_id === i.id) })) });
    }));

    app.patch('/api/guest/items/:id', requireGuest, wrap(async (req, res) => {
      const id = Number(req.params.id) || 0;
      const b = req.body || {};
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const cur = (await client.query(`SELECT ${COLS} FROM items i WHERE id = $1 AND ${VISIBLE} FOR UPDATE`, [id])).rows[0];
        if (!cur) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'That entry is no longer shared' }); }
        if (typeof b.text === 'string' && b.base_text !== cur.text) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: 'This entry changed while you were editing. Copy your text, cancel and try again.' });
        }
        const text = typeof b.text === 'string' ? b.text : cur.text;
        const all = lines(text);
        const wanted = Array.isArray(b.done_lines) ? b.done_lines.filter((l) => typeof l === 'string').map((l) => l.trim()) : cur.done_lines;
        const ticked = [...new Set(wanted)].filter((l) => all.includes(l));
        const changed = text !== cur.text || JSON.stringify([...ticked].sort()) !== JSON.stringify([...cur.done_lines].sort());
        if (changed) {
          await client.query(
            `INSERT INTO item_history (item_id, author, old_text, new_text, old_done_lines, new_done_lines) VALUES ($1, 'guest', $2, $3, $4::jsonb, $5::jsonb)`,
            [id, cur.text, text, JSON.stringify(cur.done_lines), JSON.stringify(ticked)]);
          await client.query('UPDATE items SET text = $2, done_lines = $3::jsonb, done = $4, guest_edited_at = NOW(), guest_unseen = TRUE WHERE id = $1',
            [id, text, JSON.stringify(ticked), all.length > 0 && all.every((l) => ticked.includes(l))]);
        }
        await client.query('COMMIT');
        if (changed) notify('update');
        res.json({ ok: true });
      } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
    }));

    app.get('/api/guest/files/:id', requireGuest, wrap(async (req, res) => {
      const f = (await pool.query(`SELECT f.name, f.mime, f.data FROM files f JOIN items i ON i.id = f.item_id WHERE f.id = $1 AND ${VISIBLE}`, [Number(req.params.id) || 0])).rows[0];
      if (!f) return res.status(404).json({ error: 'Not found' });
      const inline = inlineOk.has(f.mime) && req.query.download !== '1';
      res.set({
        'Content-Type': inlineOk.has(f.mime) ? f.mime : 'application/octet-stream',
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        'Content-Security-Policy': "default-src 'none'; sandbox",
      });
      res.send(f.data);
    }));

    app.use('/api/guest', (req, res) => res.status(404).json({ error: 'Not found' }));
  }

  /* ---------- owner routes (mounted behind the owner login) ---------- */
  function mountOwner(app) {
    const view = async () => {
      const s = await settings();
      const n = (await pool.query(`SELECT COUNT(*)::int AS n FROM items i WHERE ${VISIBLE}`)).rows[0].n;
      return { username: GUEST_USER, enabled: s.enabled, has_password: !!s.hash, visible: n };
    };
    app.get('/api/guest-settings', wrap(async (req, res) => res.json(await view())));
    app.put('/api/guest-settings', wrap(async (req, res) => {
      const b = req.body || {};
      const s = await settings();
      if (b.password !== undefined) {
        if (typeof b.password !== 'string' || b.password.length < 8 || b.password.length > 200) return res.status(400).json({ error: 'Use a guest password of at least 8 characters' });
        s.salt = crypto.randomBytes(16).toString('base64');
        s.hash = await hashOf(b.password, s.salt);
        s.version++;
      }
      if (typeof b.enabled === 'boolean') {
        if (b.enabled && !s.hash) return res.status(400).json({ error: 'Set a guest password first' });
        if (!b.enabled && s.enabled) s.version++;
        s.enabled = b.enabled;
      }
      await setMeta('guest_auth', JSON.stringify(s));
      res.json(await view());
    }));

    app.put('/api/items/:id/guest', wrap(async (req, res) => {
      const r = await pool.query('UPDATE items SET guest_visible = $2 WHERE id = $1 AND trashed_at IS NULL', [Number(req.params.id) || 0, req.body?.visible === true]);
      if (!r.rowCount) return res.status(404).json({ error: 'Not found' });
      notify('update');
      res.json({ ok: true });
    }));

    app.get('/api/items/:id/history', wrap(async (req, res) => {
      const { rows } = await pool.query('SELECT id, author, old_text, new_text, old_done_lines, new_done_lines, created_at FROM item_history WHERE item_id = $1 ORDER BY id DESC LIMIT 200', [Number(req.params.id) || 0]);
      res.json({ history: rows });
    }));

    app.post('/api/items/:id/seen', wrap(async (req, res) => {
      await pool.query('UPDATE items SET guest_unseen = FALSE WHERE id = $1', [Number(req.params.id) || 0]);
      notify('update');
      res.json({ ok: true });
    }));

    // Revert puts the entry back to how it was just before the chosen change. The revert is recorded too, so it can be undone.
    app.post('/api/items/:id/history/:hid/revert', wrap(async (req, res) => {
      const id = Number(req.params.id) || 0;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const cur = (await client.query('SELECT text, done_lines FROM items WHERE id = $1 AND trashed_at IS NULL FOR UPDATE', [id])).rows[0];
        const v = (await client.query('SELECT old_text, old_done_lines FROM item_history WHERE id = $1 AND item_id = $2', [Number(req.params.hid) || 0, id])).rows[0];
        if (!cur || !v) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'That version no longer exists' }); }
        const all = lines(v.old_text);
        await client.query(
          `INSERT INTO item_history (item_id, author, old_text, new_text, old_done_lines, new_done_lines) VALUES ($1, 'you', $2, $3, $4::jsonb, $5::jsonb)`,
          [id, cur.text, v.old_text, JSON.stringify(cur.done_lines), JSON.stringify(v.old_done_lines)]);
        await client.query('UPDATE items SET text = $2, done_lines = $3::jsonb, done = $4, guest_unseen = FALSE WHERE id = $1',
          [id, v.old_text, JSON.stringify(v.old_done_lines), all.length > 0 && all.every((l) => v.old_done_lines.includes(l))]);
        await client.query('COMMIT');
        notify('update');
        res.json({ ok: true });
      } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
    }));
  }

  return { login, session, mountGuest, mountOwner };
}

/* ---------- backup ---------- */
async function* exportLines(client) {
  const { rows } = await client.query(
    `SELECT i.uid AS item_uid, h.author, h.old_text, h.new_text, h.old_done_lines, h.new_done_lines, h.created_at
       FROM item_history h JOIN items i ON i.id = h.item_id WHERE i.expires_at IS NULL OR i.expires_at > NOW() ORDER BY h.id`);
  for (const r of rows) yield { type: 'history', ...r };
}

async function importLine(client, o, itemIds) {
  const itemId = itemIds.get(o.item_uid); // only for entries added by this restore
  if (!itemId) return;
  const arr = (v) => JSON.stringify(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  const at = new Date(o.created_at);
  await client.query(
    `INSERT INTO item_history (item_id, author, old_text, new_text, old_done_lines, new_done_lines, created_at) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7)`,
    [itemId, o.author === 'you' ? 'you' : 'guest', String(o.old_text ?? ''), String(o.new_text ?? ''), arr(o.old_done_lines), arr(o.new_done_lines), Number.isNaN(at.getTime()) ? new Date() : at]);
}

module.exports = { initSchema, create, exportLines, importLine };
