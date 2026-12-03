/* What a guest sees: shared entries only. Checks for changes every 5 seconds. */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const h = (tag, props, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? '' : v);
    }
    n.append(...kids.flat().filter((c) => c != null && c !== false));
    return n;
  };
  let items = [], editing = null, last = '';

  async function api(path, method = 'GET', body) {
    const res = await fetch(path, { method, credentials: 'same-origin', cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    if (res.status === 401) { location.replace('/'); throw new Error('Logged out'); }
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || 'Something went wrong');
    return d;
  }
  const say = (t) => { $('#msg').textContent = t; };

  async function load(force) {
    if (editing && !force) return; // never redraw under someone who is typing
    try {
      const d = await api('/api/guest/items');
      const sig = JSON.stringify(d.items);
      if (!force && (editing || sig === last)) return;
      last = sig; items = d.items; draw();
    } catch (e) { say(e.message); }
  }

  async function save(it, body) {
    try { await api(`/api/guest/items/${it.id}`, 'PATCH', body); editing = null; say(''); await load(true); }
    catch (e) { say(e.message); }
  }

  function card(it) {
    if (editing && editing.id === it.id) {
      const ta = h('textarea', { rows: '8', 'aria-label': 'Entry text' });
      ta.value = editing.text;
      ta.addEventListener('input', () => { editing.text = ta.value; });
      return h('article', { class: 'g-card' }, ta, h('div', { class: 'g-row' },
        h('button', { type: 'button', class: 'btn primary sm', onclick: () => save(it, { text: editing.text, base_text: editing.base }) }, 'Save'),
        h('button', { type: 'button', class: 'btn sm', onclick: () => { editing = null; say(''); load(true); } }, 'Cancel')));
    }
    const body = it.is_task
      ? it.text.split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
        const box = h('input', { type: 'checkbox' });
        box.checked = it.done_lines.includes(line);
        box.addEventListener('change', () => save(it, { done_lines: box.checked ? [...it.done_lines, line] : it.done_lines.filter((x) => x !== line) }));
        return h('label', { class: 'g-task' }, box, h('span', {}, line));
      })
      : h('div', { class: 'g-text' }, it.text);
    return h('article', { class: 'g-card' }, body,
      it.files.map((f) => h('a', { class: 'g-file', href: `/api/guest/files/${f.id}?download=1`, download: f.name }, f.name)),
      h('div', { class: 'g-row' },
        h('button', { type: 'button', class: 'btn sm', onclick: () => { editing = { id: it.id, text: it.text, base: it.text }; draw(); } }, 'Edit'),
        h('button', { type: 'button', class: 'btn sm', onclick: () => navigator.clipboard.writeText(it.text).then(() => say('Copied'), () => say('Could not copy')) }, 'Copy')));
  }

  function draw() {
    $('#list').replaceChildren(...(items.length ? items.map(card) : [h('p', {}, 'Nothing is shared with the guest right now.')]));
  }

  $('#out').addEventListener('click', async () => { await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {}); location.replace('/'); });
  load(true);
  setInterval(() => { if (!document.hidden) load(false); }, 5000);
})();
