/* Missed: everything that was due and did not get done stays here until you decide what happens to it.
 *   tasks   Done (late), Today, Pick a day, or Drop with a reason
 *   habits  Did it, or Skip with a reason
 *   budget  Note why it went over (it comes back if it goes further over)
 * A bar sits above every screen while anything waits, and the dock shows the count. */
(() => {
  'use strict';
  const CB = window.CB;
  if (!CB || !CB.D) return;
  const { $, h, icon, api, toast, fail } = CB;
  const D = CB.D;

  const M = (CB.M = { data: null, log: null, loading: false, again: false, busy: new Set() });
  const root = () => $('#missedMain');
  const bar = () => $('#missBar');
  const MAX_MOVES = 5;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
  const cedi = (n) => `GH₵${Number(n).toFixed(2)}`;
  const ago = (day) => { const n = D.diff(day, D.today()); return n <= 1 ? 'yesterday' : `${n} days ago`; };
  const when = (day) => `${D.wd(day)} ${D.short(day)}, ${ago(day)}`;
  const mins = (m) => (m == null ? '' : m < 60 ? `${m} min` : `${Math.round((m / 60) * 10) / 10} h`);

  async function load() {
    if (M.loading) { M.again = true; return; }
    M.loading = true;
    try {
      const [d, log] = await Promise.all([api(`/api/missed?today=${D.today()}`), api('/api/missed/log?days=14')]);
      M.data = d; M.log = log;
      CB.missedCount = d.count;
      CB.emit('missed', d.count);
      paintBar();
      if (CB.section === 'missed') render();
    } catch (e) { if (e.message !== 'Logged out') console.warn(e); } finally {
      M.loading = false;
      if (M.again) { M.again = false; load(); }
    }
  }

  /* ---------- the bar above every screen ---------- */
  function paintBar() {
    const b = bar();
    const d = M.data;
    if (!d || !d.count || CB.section === 'missed') { b.classList.add('hidden'); return; }
    const parts = [d.tasks.length && plural(d.tasks.length, 'task'), d.habits.length && plural(d.habits.length, 'habit day'), d.budget.length && plural(d.budget.length, 'budget overspend')].filter(Boolean);
    b.replaceChildren(icon('flag', 'sm'), h('span', {}, h('b', {}, `${d.count} missed`), ` · ${parts.join(', ')} waiting for your decision`),
      h('button', { type: 'button', class: 'btn sm primary', onclick: () => CB.setSection('missed') }, 'Decide now'));
    b.classList.remove('hidden');
  }

  /* ---------- actions ---------- */
  async function act(key, fn, okMsg, undo) {
    if (M.busy.has(key)) return;
    M.busy.add(key); render();
    try { await fn(); if (okMsg) toast(okMsg, undo ? { action: { label: 'Undo', run: undo }, ms: 5000 } : {}); await load(); } catch (e) { fail(e); } finally { M.busy.delete(key); render(); }
  }
  const doneTask = (t, label) => act(`t${t.id}`, () => api(`/api/plan/tasks/${t.id}`, { method: 'PATCH', body: { done: true } }), label,
    () => api(`/api/plan/tasks/${t.id}`, { method: 'PATCH', body: { done: false } }).then(load).catch(fail));
  const moveTask = (t, to) => act(`t${t.id}`, () => api('/api/plan/move', { method: 'POST', body: { ids: [t.id], to } }), `Moved to ${to === D.today() ? 'today' : D.short(to)}`);
  const fitAll = (ids) => act('fit', async () => {
    const r = await api('/api/plan/fit', { method: 'POST', body: { ids, from: D.today() } });
    toast(r.moved ? `${plural(r.moved, 'task')} placed in the nearest free time` : 'Nothing could be moved');
  });

  function reasonDialog({ title, lead, chips, cta, danger }, onSave) {
    const ta = h('textarea', { rows: '3', maxlength: '1000', placeholder: 'Why? Be honest, it is just for you.', required: true });
    const err = h('p', { class: 'login-err', role: 'alert' });
    const btn = h('button', { type: 'submit', class: `btn ${danger ? 'danger' : 'primary'}` }, cta);
    const form = h('form', { class: 'wd-form', onsubmit: async (e) => {
      e.preventDefault();
      const v = ta.value.trim();
      if (v.length < 3) { err.textContent = 'Write a short reason first.'; ta.focus(); return; }
      btn.disabled = true;
      try { await onSave(v); dlg.close(); } catch (x) { err.textContent = x.message; btn.disabled = false; }
    } },
    h('p', { class: 'muted' }, lead),
    h('label', { class: 'field' }, h('span', {}, 'Reason'), ta),
    chips && chips.length ? h('div', { class: 'ms-chips' }, chips.map((c) => h('button', { type: 'button', class: 'chip-btn', onclick: () => { ta.value = c; ta.focus(); } }, c))) : null,
    err,
    h('div', { class: 'wd-actions' }, h('button', { type: 'button', class: 'btn', onclick: () => dlg.close() }, 'Cancel'), btn));
    const dlg = h('dialog', { class: 'dlg ws-dlg', 'aria-label': title });
    dlg.append(h('div', { class: 'wd-body' }, h('h2', {}, title), form));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
    ta.focus();
  }
  const CHIPS = ['Ran out of time', 'Not needed any more', 'Something urgent came up', 'I avoided it'];

  function dropTask(t) {
    reasonDialog({ title: 'Drop this task?', lead: `“${t.title}” was due ${when(t.day)}. It leaves your plan, and your reason is kept under Decided lately.`, chips: CHIPS, cta: 'Drop it', danger: true },
      async (note) => {
        await api('/api/missed/drop', { method: 'POST', body: { id: t.id, note, today: D.today() } });
        toast('Dropped', { action: { label: 'Undo', run: () => api('/api/missed/undrop', { method: 'POST', body: { id: t.id } }).then(load).catch(fail) }, ms: 5000 });
        load();
      });
  }
  function skipHabit(t) {
    reasonDialog({ title: 'Skip this habit day?', lead: `${t.title} on ${when(t.day)}. It stays a missed day in your streaks, with your reason.`, chips: ['Rest day', 'Was sick', 'Travelling', 'I forgot'], cta: 'Skip it' },
      async (note) => { await api('/api/missed/drop', { method: 'POST', body: { id: t.id, note, today: D.today() } }); toast('Skipped'); load(); });
  }
  function noteBudget(b) {
    reasonDialog({ title: 'Why did this go over?', lead: `${b.label} is ${cedi(b.over)} over${b.ended ? ', and the period has ended' : ''}. If it goes further over, it comes back here.`, chips: ['Planned extra spend', 'Emergency', 'Limit was too low', 'Impulse buy'], cta: 'Save note' },
      async (note) => { await api('/api/missed/ack', { method: 'POST', body: { key: b.key, note, today: D.today() } }); toast('Noted'); load(); });
  }
  function pickDay(t) {
    const input = h('input', { type: 'date', value: D.today(), min: D.today(), required: true });
    const dlg = h('dialog', { class: 'dlg ws-dlg', 'aria-label': 'Move to a day' });
    const form = h('form', { class: 'wd-form', onsubmit: (e) => { e.preventDefault(); if (input.value) { dlg.close(); moveTask(t, input.value); } } },
      h('p', { class: 'muted' }, `Moves used: ${t.moved} of ${MAX_MOVES}.`),
      h('label', { class: 'field' }, h('span', {}, 'Day'), input),
      h('div', { class: 'wd-actions' }, h('button', { type: 'button', class: 'btn', onclick: () => dlg.close() }, 'Cancel'), h('button', { type: 'submit', class: 'btn primary' }, 'Move here')));
    dlg.append(h('div', { class: 'wd-body' }, h('h2', {}, t.title), form));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  }

  /* ---------- the screen ---------- */
  const btn = (label, onclick, cls = '', ic = null, disabled = false) => h('button', { type: 'button', class: `btn sm ${cls}`.trim(), onclick, disabled }, ic ? icon(ic, 'sm') : null, label);

  function taskRow(t) {
    const busy = M.busy.has(`t${t.id}`);
    const locked = t.moved >= MAX_MOVES;
    const meta = [`Due ${when(t.day)}`, t.goal ? t.goal : null, t.mins ? mins(t.mins) : null, locked ? 'moved 5 of 5, cannot move again' : t.moved ? `moved ${t.moved} of ${MAX_MOVES}` : null].filter(Boolean).join(' · ');
    return h('li', { class: 'ms-row' + (busy ? ' busy' : '') },
      h('div', { class: 'ms-text' }, h('b', {}, t.title), h('small', { class: locked ? 'warn' : '' }, meta)),
      h('div', { class: 'ms-acts' },
        btn('Done', () => doneTask(t, 'Marked done'), '', 'check', busy),
        btn('Today', () => moveTask(t, D.today()), '', null, busy || locked),
        btn('Pick day', () => pickDay(t), '', 'calendar', busy || locked),
        btn('Drop…', () => dropTask(t), 'danger', null, busy)));
  }
  function habitRow(t) {
    const busy = M.busy.has(`t${t.id}`);
    return h('li', { class: 'ms-row' + (busy ? ' busy' : '') },
      h('div', { class: 'ms-text' }, h('b', {}, t.title), h('small', {}, when(t.day))),
      h('div', { class: 'ms-acts' }, btn('Did it', () => doneTask(t, 'Ticked'), '', 'check', busy), btn('Skip…', () => skipHabit(t), '', null, busy)));
  }
  function budgetRow(b) {
    return h('li', { class: 'ms-row' },
      h('div', { class: 'ms-text' }, h('b', {}, b.label), h('small', { class: 'warn' }, `${cedi(b.over)} over${b.ended ? ' · period ended' : ''}`)),
      h('div', { class: 'ms-acts' }, btn('Open budget', () => CB.setSection('budget')), btn('Note why…', () => noteBudget(b), 'primary')));
  }
  const card = (title, ic, sub, rows, foot) => h('section', { class: 'ws-card ms-card' },
    h('div', { class: 'card-head' }, h('h3', {}, icon(ic, 'sm'), title)), sub ? h('p', { class: 'muted tiny' }, sub) : null, h('ul', { class: 'ms-list' }, rows), foot || null);

  function render() {
    const el = root();
    const d = M.data;
    if (!d) { el.replaceChildren(h('p', { class: 'muted loading' }, 'Loading what you missed…')); return; }
    const head = h('header', { class: 'ms-head' },
      h('h2', {}, icon('flag'), 'Missed'),
      h('p', { class: 'muted' }, d.count ? `${plural(d.count, 'thing')} waiting. Nothing leaves this list until you decide what happens to it.` : 'Nothing missed. Everything due so far is done or decided.'));
    const out = [head];
    if (d.tasks.length) {
      const movable = d.tasks.filter((t) => t.moved < MAX_MOVES).map((t) => t.id);
      const total = d.tasks.reduce((n, t) => n + (t.mins || 30), 0);
      out.push(card(`Tasks (${d.tasks.length})`, 'tasks', `About ${mins(total)} of work from earlier days. Each move counts towards the limit of ${MAX_MOVES}.`, d.tasks.map(taskRow),
        movable.length > 1 ? h('div', { class: 'card-foot' }, btn('Fit all into free time', () => fitAll(movable), '', 'target', M.busy.has('fit'))) : null));
    }
    if (d.habits.length) out.push(card(`Habit days (${d.habits.length})`, 'flame', 'Unticked days from the last two weeks.', d.habits.map(habitRow)));
    if (d.budget.length) out.push(card(`Over budget (${d.budget.length})`, 'wallet', null, d.budget.map(budgetRow)));
    if (!d.count) out.push(h('div', { class: 'empty ms-empty' }, icon('check'), h('h2', {}, 'All clear'), h('p', {}, 'When something you planned slips past its day, it shows up here.')));
    const log = M.log;
    if (log && (log.dropped.length || log.acks.length)) {
      const items = [
        ...log.dropped.map((x) => ({ at: x.at, title: x.title, what: x.habit_id ? `Skipped habit day ${D.short(x.day)}` : `Dropped, was due ${D.short(x.day)}`, note: x.note })),
        ...log.acks.map((x) => ({ at: x.at, title: x.label, what: `${cedi(x.over)} over`, note: x.note })),
      ].sort((a, b) => (a.at < b.at ? 1 : -1));
      out.push(h('section', { class: 'ws-card ms-card ms-log' },
        h('div', { class: 'card-head' }, h('h3', {}, icon('book', 'sm'), 'Decided lately')),
        h('p', { class: 'muted tiny' }, 'The last two weeks, with your reasons.'),
        h('ul', { class: 'ms-list' }, items.map((x) => h('li', { class: 'ms-row' },
          h('div', { class: 'ms-text' }, h('b', {}, x.title), h('small', {}, `${x.what} · “${x.note}”`)))))));
    }
    el.replaceChildren(...out);
  }

  CB.cmds.push(() => [{ group: 'Go to', icon: 'flag', label: `Missed${CB.missedCount ? ` (${CB.missedCount} waiting)` : ''}`, run: () => CB.setSection('missed') }]);
  CB.on('section', () => { paintBar(); if (CB.section === 'missed') render(); });
  CB.on('newday', load);

  CB.use({
    id: 'missed',
    start() { load(); },
    stop() { M.data = null; M.log = null; CB.missedCount = 0; bar().classList.add('hidden'); root().replaceChildren(); },
    show() { render(); load(); },
    refresh(types) { if (types.has('') || types.has('open') || types.has('plan') || types.has('budget') || types.has('import')) load(); },
  });
})();
