/* Notes: a list on one side, the note on the other. Saved as you type. */
(() => {
  'use strict';
  const CB = window.CB;
  if (!CB || !CB.D) return;
  const { $, h, icon, api, toast, fail, arm } = CB;

  const N = { read: CB.store.get('noteRead', '0') === '1', list: [], q: '', cur: null, dirty: false, saving: null, timer: null, conflict: false, built: false };
  const root = () => $('#notesMain');
  const name = (n) => n.title.trim() || (n.snip || n.body || '').trim().split('\n')[0].slice(0, 60) || 'Untitled note';

  async function load() {
    try {
      const q = N.q;
      const d = await api(`/api/notes?q=${encodeURIComponent(q)}`);
      if (q !== N.q) return;
      N.list = d.notes;
      paintList();
    } catch (e) { fail(e); }
  }

  function paintList() {
    const el = $('#ntList');
    if (!el) return;
    el.replaceChildren(...(N.list.length ? N.list.map((n) => h('button', { type: 'button', class: 'nt-item' + (N.cur && N.cur.id === n.id ? ' on' : ''), onclick: () => open(n.id) },
      h('b', {}, name(n)), h('small', {}, `${new Date(n.updated_at).toLocaleDateString()}  ${n.snip.replace(/\s+/g, ' ')}`)))
      : [h('p', { class: 'nt-none' }, N.q ? 'No note matches.' : 'No notes yet.')]));
  }

  const status = (t) => { const el = $('#ntStatus'); if (el) el.textContent = t; };

  // One save at a time; anything typed meanwhile is sent by the next pass. Resolves true when nothing is left unsaved.
  function save() {
    clearTimeout(N.timer);
    if (N.saving) return N.saving.then(() => save());
    if (!N.dirty || !N.cur) return Promise.resolve(true);
    if (N.conflict) return Promise.resolve(false);
    const note = N.cur;
    N.dirty = false;
    status('Saving…');
    N.saving = api(`/api/notes/${note.id}`, { method: 'PATCH', body: { title: note.title, body: note.body, version: note.version } })
      .then((r) => { note.version = r.version; if (!N.dirty) status('Saved'); return true; })
      .catch((e) => {
        N.dirty = true;
        if (e.status === 409) { N.conflict = true; paintEditor(); } else { status('Not saved. Retrying…'); N.timer = setTimeout(save, 4000); }
        return false;
      })
      .finally(() => { N.saving = null; });
    return N.saving;
  }

  function typed(key, value) {
    N.cur[key] = value;
    N.dirty = true;
    status('Typing…');
    clearTimeout(N.timer);
    N.timer = setTimeout(save, 700);
  }

  async function open(id) {
    if (!(await save())) return toast('Save or resolve this note first', { err: true });
    try {
      N.cur = await api(`/api/notes/${id}`);
      N.dirty = false; N.conflict = false;
      paintEditor(); paintList();
    } catch (e) { fail(e); load(); }
  }

  async function add(body) {
    if (!(await save())) return toast('Save or resolve this note first', { err: true });
    try {
      N.cur = await api('/api/notes', { method: 'POST', body: body || {} });
      N.read = false;
      N.dirty = false; N.conflict = false; N.q = '';
      if ($('#ntSearch')) $('#ntSearch').value = '';
      paintEditor(); load();
      const t = $('#ntTitle'); if (t) t.focus();
    } catch (e) { fail(e); }
  }

  const close = () => { clearTimeout(N.timer); N.cur = null; N.dirty = false; N.conflict = false; paintEditor(); load(); };

  async function remove() {
    const id = N.cur.id;
    await save();
    try {
      await api(`/api/notes/${id}`, { method: 'DELETE' });
      close();
      toast('Note deleted', { ms: 6000, action: { label: 'Undo', run: () => api(`/api/notes/${id}/restore`, { method: 'POST' }).then(load, fail) } });
    } catch (e) { fail(e); }
  }

  function paintEditor() {
    const el = $('#ntEditor');
    if (!el) return;
    root().classList.toggle('nt-open', !!N.cur);
    if (!N.cur) return el.replaceChildren(h('p', { class: 'nt-none' }, 'Pick a note, or start a new one.'));
    const t = h('input', { id: 'ntTitle', type: 'text', maxlength: '300', placeholder: 'Title', 'aria-label': 'Note title', oninput: (e) => typed('title', e.target.value) });
    const b = h('textarea', { class: 'ws-ta', id: 'ntBody', placeholder: 'Write here', 'aria-label': 'Note', oninput: (e) => typed('body', e.target.value) });
    t.value = N.cur.title; b.value = N.cur.body;
    el.replaceChildren(
      h('div', { class: 'nt-bar' },
        h('button', { type: 'button', class: 'btn sm nt-back', onclick: async () => { if (await save()) close(); } }, 'All notes'),
        h('span', { id: 'ntStatus', role: 'status' }, N.conflict ? 'Not saved' : 'Saved'),
        h('button', { type: 'button', class: 'btn sm', 'aria-pressed': String(N.read), onclick: () => { N.read = !N.read; CB.store.set('noteRead', N.read ? '1' : '0'); save(); paintEditor(); } }, N.read ? 'Edit' : 'Read'),
        h('button', { type: 'button', class: 'btn sm', onclick: () => navigator.clipboard.writeText(N.cur.body).then(() => toast('Copied'), () => toast('Could not copy', { err: true })) }, 'Copy'),
        arm(h('button', { type: 'button', class: 'btn sm danger' }, icon('trash', 'sm'), 'Delete'), remove)),
      N.conflict ? h('div', { class: 'nt-warn', role: 'alert' }, h('span', {}, 'This note was changed or deleted on another device.'),
        h('button', { type: 'button', class: 'btn sm', onclick: () => { const mine = { title: `${N.cur.title} (my copy)`, body: N.cur.body }; N.dirty = false; N.conflict = false; add(mine); } }, 'Keep mine as a new note'),
        arm(h('button', { type: 'button', class: 'btn sm' }, 'Discard mine'), () => { const id = N.cur.id; close(); open(id); }, 'Discard?')) : '',
      t, N.read ? h('div', { id: 'ntRead' }, CB.markdown(N.cur.body)) : b);
  }

  function build() {
    if (N.built) return;
    N.built = true;
    let wait = null;
    root().replaceChildren(
      h('div', { class: 'nt-side' },
        h('button', { type: 'button', class: 'btn primary wide', onclick: () => add() }, icon('plus', 'sm'), 'New note'),
        h('button', { type: 'button', class: 'btn wide', onclick: () => CB.openImport('note') }, icon('upload', 'sm'), 'Upload a file'),
        h('input', { id: 'ntSearch', type: 'search', placeholder: 'Search notes', 'aria-label': 'Search notes', oninput: (e) => { N.q = e.target.value.trim(); clearTimeout(wait); wait = setTimeout(load, 250); } }),
        h('div', { id: 'ntList', class: 'nt-list' })),
      h('div', { id: 'ntEditor', class: 'nt-editor' }));
    paintEditor();
  }

  async function sync() {
    await load();
    if (!N.cur || N.dirty || N.saving) return;
    const cur = N.cur;
    try {
      const fresh = await api(`/api/notes/${cur.id}`);
      if (N.cur === cur && !N.dirty && fresh.version > cur.version) { N.cur = fresh; paintEditor(); }
    } catch (e) { if (e.status === 404 && N.cur === cur && !N.dirty) close(); }
  }

  CB.cmds.push(() => [
    { group: 'Go to', icon: 'file', label: 'Notes', run: () => CB.setSection('notes') },
    { group: 'Notes', icon: 'plus', label: 'Notes: new note', run: () => { CB.setSection('notes'); add(); } },
  ]);
  window.addEventListener('beforeunload', (e) => { if (N.dirty || N.saving) e.preventDefault(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });

  CB.use({
    id: 'notes',
    start() { build(); load(); },
    stop() { clearTimeout(N.timer); Object.assign(N, { list: [], q: '', cur: null, dirty: false, conflict: false, built: false }); root().replaceChildren(); root().classList.remove('nt-open'); },
    show() { build(); sync(); },
    refresh(types) { if (N.built && (types.has('') || types.has('open') || types.has('import') || types.has('notes'))) sync(); },
  });
})();
