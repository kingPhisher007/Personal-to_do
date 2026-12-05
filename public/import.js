/* Upload a file: pick or paste Markdown, see what it becomes, then save it. */
(() => {
  'use strict';
  const CB = window.CB;
  if (!CB || !CB.D) return;
  const { $, h, icon, api, toast, D } = CB;

  const KINDS = [['', 'Work it out for me'], ['goal', 'Goal'], ['budget', 'Budget'], ['tasks', 'Tasks'], ['habits', 'Habits'], ['week', 'Week plan'], ['logbook', 'Logbook'], ['note', 'Note'], ['checklist', 'Checklist'], ['clipboard', 'Clipboard entry']];
  const LABEL = Object.fromEntries(KINDS);
  const SECTION = { goal: 'plan', budget: 'budget', tasks: 'plan', habits: 'plan', week: 'plan', logbook: 'diary', note: 'notes', checklist: 'clip', clipboard: 'clip' };
  const PLAN_TAB = { goal: 'goals', tasks: 'today', habits: 'habits', week: 'week' };

  const TEMPLATES = {
    goal: `# Goal: Learn DevOps
start: today
per day: 2h
days: weekdays

## Linux basics
- Users and permissions (2h)
- Services and logs (2h)
- Shell scripting (2d)

## Containers
- Docker images (3h)
- Docker Compose (2h)
`,
    budget: `# Budget: This month
period: month
start: today
total: 2500
savings: 500

## Categories
- Food: 700
- Transport: 400
- Entertainment: 200
- Others: 300

## Spending
| Date | Amount | Category | Note |
|---|---|---|---|
| today | 45 | Food | Lunch |

## Money in
- today | 100 | Gift
`,
    tasks: `# Tasks
## Today
- [ ] Check the backups 30m
- [x] Reply to emails 15m

## Tomorrow
- [ ] Update the firewall notes 1h

## Saturday
- [ ] Clean up the lab half day
`,
    habits: `# Habits
- 35 push-ups (every day, 10m)
- Read (weekdays, 30m)
- Gym (Mon, Wed, Fri, 1h)
- Review the week (Sun, 45m)
`,
    week: `# Week of next week
Focus: Finish the Linux basics
By Sunday I can: manage users and read logs
## Monday
- [ ] Users and groups 2h
## Saturday
- [ ] Practice lab 3h
`,
    logbook: `# Logbook
## today
mood: 4
tags: work, study

What happened today.

### Wins
- Fixed the printer

### Tomorrow
- Start the new topic
`,
    note: `# Note: Meeting notes

## Decisions
- **Backups** run every night

| Who | Does what |
|---|---|
| Me | Test the restore |
`,
    checklist: `# Checklist: Packing
- [ ] Laptop charger
- [ ] Network cable
- [x] Notebook
`,
  };

  const AI_PROMPT = `Turn what I give you into Markdown for my planner app. Reply with only the Markdown, in a code block. Use the layouts below, each starting with its "# " heading. You may put several in one file.\n\n${Object.values(TEMPLATES).join('\n---\n\n')}\nRules: times look like (30m), (2h) or (3d). Dates look like 2026-12-31, today, tomorrow or a weekday name. Money is a plain number in Ghana cedis. Replace the example content with mine.\n\nHere is my content:\n`;

  const I = { text: '', name: '', type: '', hint: '', data: null, choices: {}, busy: false, run: 0 };
  const dlg = $('#dlgImport');
  const picker = h('input', { type: 'file', accept: '.md,.markdown,.mdown,.txt,text/markdown,text/plain', class: 'hidden' });
  document.body.append(picker);

  async function take(file) {
    if (!file) return;
    if (file.size > 800000) return toast('That file is too big. Use a Markdown or text file under 400,000 characters.', { err: true });
    const text = await file.text();
    if (text.includes('\u0000')) return toast('That is not a text file. Use .md or .txt (Word and PDF files cannot be read).', { err: true });
    I.text = text; I.name = file.name;
    preview();
  }
  picker.addEventListener('change', () => { take(picker.files[0]); picker.value = ''; });

  const payload = () => ({ markdown: I.text, filename: I.name, type: I.type || null, hint: I.hint || null, today: D.today() });

  async function preview() {
    if (!I.text.trim()) return toast('Choose a file or paste some text first', { err: true });
    const run = ++I.run;
    I.busy = true; I.data = null; paint();
    try {
      const d = await api('/api/md/preview', { method: 'POST', body: payload() });
      if (run !== I.run) return;
      I.data = d;
      I.choices = Object.fromEntries(d.blocks.map((b, i) => [i, { include: !b.error, target: b.suggest || null }]));
    } catch (e) { if (run === I.run) toast(e.message, { err: true }); }
    if (run === I.run) { I.busy = false; paint(); }
  }

  async function save(btn) {
    btn.disabled = true;
    try {
      const r = await api('/api/md/apply', { method: 'POST', body: { ...payload(), choices: I.choices } });
      const first = r.kinds[0];
      dlg.close();
      CB.reload('import');
      if (CB.P && PLAN_TAB[first]) CB.P.tab = PLAN_TAB[first];
      CB.setSection(SECTION[first]);
      toast(`Added: ${r.done.join(', ')}${r.warnings.length ? '. ' + r.warnings.join(' ') : ''}`, { ms: r.warnings.length ? 9000 : 4000 });
    } catch (e) { btn.disabled = false; toast(e.message, { err: true }); }
  }

  function download(kind) {
    const url = URL.createObjectURL(new Blob([TEMPLATES[kind]], { type: 'text/markdown' }));
    const a = h('a', { href: url, download: `${kind}-template.md` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function block(b, i) {
    const ch = I.choices[i];
    const box = h('input', { type: 'checkbox', onchange: (e) => { ch.include = e.target.checked; el.classList.toggle('off', !ch.include); count(); } });
    box.checked = ch.include; box.disabled = !!b.error;
    let rows = null;
    if (b.markdown) rows = h('div', { class: 'imp-rows' }, CB.markdown(b.markdown));
    else if (b.rows && b.rows.length) {
      let grp = null;
      rows = h('div', { class: 'imp-rows' }, b.rows.flatMap((r) => {
        const out = [];
        if ((r.group || null) !== grp) { grp = r.group || null; if (grp) out.push(h('div', { class: 'imp-grp' }, grp)); }
        out.push(h('div', { class: 'imp-line' + (r.done ? ' done' : '') }, h('span', {}, r.text), h('span', { class: 'imp-meta' }, r.meta || '')));
        return out;
      }));
    }
    let target = null;
    const list = b.kind === 'goal' ? I.data.goals.map((g) => [g.id, g.title]) : b.kind === 'budget' ? I.data.budgets.map((x) => [x.id, `${x.name} (${D.short(x.start)} to ${D.short(x.end)})`]) : [];
    if (!b.error && list.length) {
      target = h('select', { 'aria-label': 'Where it goes', onchange: (e) => { ch.target = e.target.value ? Number(e.target.value) : null; } },
        h('option', { value: '' }, b.kind === 'goal' ? 'Make a new goal' : 'Make a new budget'), list.map(([id, name]) => h('option', { value: id }, `Add to: ${name}`)));
      target.value = ch.target ? String(ch.target) : '';
    }
    const el = h('section', { class: 'imp-block' + (ch.include ? '' : ' off') },
      h('label', { class: 'imp-head' }, box, h('div', {}, h('b', {}, h('span', { class: 'imp-tag' }, LABEL[b.kind]), b.title), h('small', {}, b.summary))),
      b.error ? h('p', { class: 'imp-err', role: 'alert' }, b.error) : null,
      b.warnings.length ? h('ul', { class: 'imp-warn' }, b.warnings.map((w) => h('li', {}, w))) : null,
      target, rows);
    return el;
  }

  function count() {
    const n = Object.values(I.choices).filter((c) => c.include).length;
    const btn = $('#impSave');
    if (btn) { btn.disabled = !n; btn.textContent = n > 1 ? `Add all ${n}` : 'Add to the app'; }
  }

  function paint() {
    const type = h('select', { id: 'impType', onchange: (e) => { I.type = e.target.value; if (I.data || I.busy) preview(); } }, KINDS.map(([v, l]) => h('option', { value: v }, l)));
    type.value = I.type;
    const body = [h('h2', {}, 'Upload a file')];
    const asType = h('div', { class: 'imp-row' }, h('label', {}, 'Read it as', type));
    const foot = [h('button', { type: 'button', class: 'btn', onclick: () => dlg.close() }, 'Cancel')];
    if (I.busy) body.push(asType, h('p', {}, 'Reading…'));
    else if (I.data) {
      body.push(h('p', {}, h('b', {}, I.name || 'Pasted text'), '. Check what it will become. Nothing is saved yet.'), asType, ...I.data.blocks.map(block));
      foot.push(h('button', { type: 'button', class: 'btn', onclick: () => { I.data = null; paint(); } }, 'Back'),
        h('button', { type: 'button', class: 'btn primary', id: 'impSave', onclick: (e) => save(e.currentTarget) }, 'Add to the app'));
    } else {
      const drop = h('div', {
        class: 'imp-drop', role: 'button', tabindex: '0', onclick: () => picker.click(),
        onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); picker.click(); } },
      }, icon('upload'), h('b', {}, 'Choose a Markdown or text file'), h('small', {}, 'or drop it here'));
      const area = h('textarea', { placeholder: 'Or paste Markdown here', 'aria-label': 'Markdown text', oninput: (e) => { I.text = e.target.value; I.name = ''; } });
      area.value = I.name ? '' : I.text;
      const tpl = h('select', { 'aria-label': 'Download a template', onchange: (e) => { if (e.target.value) download(e.target.value); e.target.value = ''; } },
        h('option', { value: '' }, 'Download a template…'), Object.keys(TEMPLATES).map((k) => h('option', { value: k }, LABEL[k])));
      body.push(drop, area, asType,
        h('p', {}, h('small', {}, 'A file can hold several things: start each with a heading such as “# Goal: …”, “# Budget: …” or “# Habits”. If you have messy notes, copy the prompt for an AI chat and it will lay them out.')),
        h('div', { class: 'imp-row' }, h('label', {}, tpl), h('button', { type: 'button', class: 'btn sm', onclick: () => navigator.clipboard.writeText(AI_PROMPT).then(() => toast('Prompt copied. Paste it into an AI chat, then add your content.', { ms: 4000 }), () => toast('Could not copy', { err: true })) }, 'Copy AI prompt')));
      foot.push(h('button', { type: 'button', class: 'btn primary', onclick: preview }, 'Preview'));
    }
    dlg.replaceChildren(h('div', { class: 'imp-body' }, body), h('div', { class: 'imp-foot' }, foot));
    if (I.data) count();
  }

  CB.openImport = (hint = '') => {
    Object.assign(I, { text: '', name: '', type: '', hint, data: null, choices: {}, busy: false });
    I.run++;
    paint();
    if (!dlg.open) dlg.showModal();
  };

  // files dropped on the dialog are read here, not saved as clipboard entries
  for (const ev of ['dragenter', 'dragover', 'dragleave', 'drop']) {
    dlg.addEventListener(ev, (e) => {
      e.preventDefault(); e.stopPropagation();
      const zone = dlg.querySelector('.imp-drop');
      if (zone) zone.classList.toggle('over', ev === 'dragenter' || ev === 'dragover');
      if (ev === 'drop') take(e.dataTransfer && e.dataTransfer.files[0]);
    });
  }
  dlg.addEventListener('paste', (e) => e.stopPropagation());

  const btn = $('#importBtn');
  btn.append(icon('upload'));
  btn.addEventListener('click', () => {
    const hint = { budget: 'budget', diary: 'logbook', notes: 'note' }[CB.section] || (CB.section === 'plan' && CB.P ? { goals: 'goal', habits: 'habits', today: 'tasks', week: 'week', weekend: 'tasks' }[CB.P.tab] : '');
    CB.openImport(hint || '');
  });

  CB.cmds.push(() => [{ group: 'Upload', icon: 'upload', label: 'Upload a file (Markdown)', run: () => CB.openImport('') }]);
})();
