/* Budget: a week, a month or a year of money in cedis. Savings are held back, spending comes off what is left,
 * categories have limits, and leftover can roll into the next period. */
(() => {
  'use strict';
  const CB = window.CB;
  if (!CB || !CB.D) return;
  const { $, h, icon, api, toast, fail, arm, store, D } = CB;

  const B = (CB.B = { loaded: false, budgets: [], cats: [], spend: [], income: [], sel: store.get('budgetSel', null), showAll: false, stale: false, focusAdd: false, focusSel: null });

  /* ================= money and periods ================= */
  const r2 = (n) => Math.round(n * 100) / 100;
  const num = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmt = (n) => (n < 0 ? '-' : '') + 'GH₵' + num(Math.abs(r2(n)));
  B.fmt = fmt;
  // "12", "1,200.50", "GH₵ 40" -> number; NaN when it is not an amount
  const parseMoney = (s) => {
    const t = String(s == null ? '' : s).replace(/GH[₵S]|₵|,|\s/gi, '');
    return t !== '' && /^-?\d*\.?\d+$/.test(t) ? r2(Number(t)) : NaN;
  };
  const PERIOD_LABEL = { week: 'week', month: 'month', year: 'year' };

  // A budget starts on the day you pick and runs a full week, month or year from it (26 Nov to 2 Dec, 29 Nov to 28 Dec, ...)
  const pad2 = (n) => String(n).padStart(2, '0');
  function addMonths(day, n) {
    const [y, m, d] = day.split('-').map(Number);
    const t = new Date(y, m - 1 + n, 1);
    const last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
    return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(Math.min(d, last))}`;
  }
  function rangeOf(period, day) {
    if (period === 'week') return [day, D.add(day, 6)];
    return [day, D.add(addMonths(day, period === 'month' ? 1 : 12), -1)];
  }
  const rangeLabel = (s, e) => `${D.short(s)}${s.slice(0, 4) !== e.slice(0, 4) ? ' ' + s.slice(0, 4) : ''} to ${D.short(e)} ${e.slice(0, 4)}`;
  const rangeText = (b) => rangeLabel(b.start_date, b.end_date);
  const clampDay = (b, day) => (day < b.start_date ? b.start_date : day > b.end_date ? b.end_date : day);

  /* ================= numbers for one budget ================= */
  B.stats = (b) => {
    const rows = B.spend.filter((s) => s.budget_id === b.id);
    const spent = r2(rows.reduce((a, s) => a + s.amount, 0));
    const incomeRows = B.income.filter((x) => x.budget_id === b.id);
    const income = r2(incomeRows.reduce((a, x) => a + x.amount, 0));
    // smaller budgets drawn from this one: each reserves what it was given, plus anything it overspent
    const kids = B.budgets.filter((k) => k.parent_id === b.id);
    const given = r2(kids.reduce((a, k) => a + k.total + Math.max(0, -B.stats(k).left), 0));
    const spendable = r2(b.total + b.carry_in + income - b.savings);
    const used = r2(spent + given);
    const left = r2(spendable - used);
    const pct = spendable > 0 ? (used / spendable) * 100 : used > 0 ? 100 : 0;
    const today = D.today();
    const daysLeft = today > b.end_date ? 0 : today < b.start_date ? D.diff(b.start_date, b.end_date) + 1 : D.diff(today, b.end_date) + 1;
    const byCat = new Map();
    for (const s of rows) byCat.set(s.cat_id, r2((byCat.get(s.cat_id) || 0) + s.amount));
    return { rows, incomeRows, income, kids, given, used, spent, spendable, left, pct, daysLeft, perDay: left > 0 && daysLeft > 0 ? left / daysLeft : null, byCat };
  };
  // colour of the bar: calm while there is plenty, warmer as it runs down, red when nearly gone or over
  B.tone = (st) => (st.left < 0 || st.pct >= 90 ? 'bad' : st.pct >= 70 ? 'warn' : 'ok');
  const catsOf = (b) => B.cats.filter((c) => c.budget_id === b.id);
  B.current = () => {
    const t = D.today();
    const covers = (b) => b.start_date <= t && t <= b.end_date;
    const picked = B.budgets.find((b) => b.id === Number(B.sel));
    return (picked && covers(picked) ? picked : B.budgets.find(covers)) || null; // the one you last looked at, if it covers today
  };
  B.selected = () => B.budgets.find((b) => b.id === Number(B.sel)) || B.current() || B.budgets[0] || null;

  /* ================= loading ================= */
  async function load() {
    try {
      const d = await api('/api/budget');
      B.budgets = d.budgets; B.cats = d.cats; B.spend = d.spend; B.income = d.income || [];
      B.loaded = true;
      if (B.sel != null && !B.budgets.some((b) => b.id === Number(B.sel))) B.sel = null;
      safeRender();
      CB.emit('data');
    } catch (e) { if (e.message !== 'Logged out') console.warn(e); }
  }
  const select = (id) => { B.sel = id; store.set('budgetSel', String(id)); B.showAll = false; render(); CB.renderSide(); };

  /* ================= small UI helpers ================= */
  function dialog(title, body) {
    const dlg = h('dialog', { class: 'dlg ws-dlg', 'aria-label': title });
    dlg.append(h('div', { class: 'wd-body' }, h('h2', {}, title), body));
    dlg.addEventListener('close', () => dlg.remove());
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    document.body.append(dlg);
    dlg.showModal();
    return dlg;
  }
  const textIn = (o) => h('input', { type: 'text', class: 'b-in', autocomplete: 'off', ...o });
  const moneyIn = (v, label, ph = '0.00') => textIn({ inputmode: 'decimal', value: v == null || v === '' ? '' : String(v), placeholder: ph, 'aria-label': label });
  const field = (label, el, hint) => h('label', { class: 'field' }, h('span', {}, label), el, hint ? h('small', { class: 'muted tiny' }, hint) : null);
  const bar = (pct, tone) => h('div', { class: `bar ${tone}`, role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.min(100, Math.round(pct))) },
    h('i', { style: `width:${Math.max(0, Math.min(100, pct))}%` }));
  const sortSpend = () => B.spend.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : b.id - a.id));

  /* ================= new budget (also used to roll leftover over) ================= */
  const DEFAULT_CATS = ['Food', 'Transport', 'Entertainment', 'Others'];

  function budgetDialog(from, parent) {
    const rolling = !!from;
    const fromSt = rolling ? B.stats(from) : null;
    // a budget drawn from a bigger one: the parent is given, or (rolling a week over) kept while the new period still starts inside it
    const nextStart = rolling ? D.add(from.end_date, 1) : null;
    let par = parent || null;
    let dropped = false;
    if (rolling && from.parent_id) {
      const pb = B.budgets.find((x) => x.id === from.parent_id);
      if (pb && nextStart <= pb.end_date) par = pb; else if (pb) dropped = true;
    }
    const parSt = par ? B.stats(par) : null;
    const allowed = par ? (par.period === 'year' ? ['month', 'week'] : ['week']) : ['week', 'month', 'year'];
    const period = h('select', { 'aria-label': 'For a' }, allowed.map((p) => h('option', { value: p }, p[0].toUpperCase() + p.slice(1))));
    period.value = rolling ? from.period : par ? allowed[0] : 'month';
    // a fair share of what the bigger budget still has to give
    const share = (pd) => (parSt && parSt.left > 0 ? Math.floor(parSt.left / Math.max(1, Math.ceil(parSt.daysLeft / (pd === 'week' ? 7 : 30)))) : '');
    if (rolling) period.disabled = true;
    const startDay = h('input', { type: 'date', class: 'b-in', value: rolling ? nextStart : par ? clampDay(par, D.today()) : D.today(), required: true, 'aria-label': 'Starting' });
    if (rolling) startDay.disabled = true;
    const name = textIn({ maxlength: '120', placeholder: 'Name (optional)', 'aria-label': 'Name' });
    const total = moneyIn(rolling ? from.total : par ? share(period.value) : '', 'Money you have');
    const draw = h('p', { class: 'b-sum' });
    const savings = moneyIn(rolling ? from.savings : '', 'Savings');
    const range = h('p', { class: 'muted tiny' });
    const sum = h('p', { class: 'b-sum' });
    const err = h('p', { class: 'form-err', role: 'alert' });
    const carry = rolling ? r2(fromSt.left) : 0;

    const rows = [];
    const catBox = h('div', { class: 'b-catrows' });
    const addRow = (n = '', l = '') => {
      const nm = textIn({ maxlength: '60', value: n, placeholder: 'Category', 'aria-label': 'Category name' });
      const lm = moneyIn(l, 'Limit', 'Limit');
      const row = { nm, lm, el: null };
      row.el = h('div', { class: 'b-catrow' }, nm, lm,
        h('button', { type: 'button', class: 'icon-btn sm', 'aria-label': 'Remove category', onclick: () => { rows.splice(rows.indexOf(row), 1); row.el.remove(); recalc(); } }, icon('x', 'sm')));
      lm.addEventListener('input', recalc);
      rows.push(row); catBox.append(row.el);
    };
    if (rolling) for (const c of catsOf(from)) addRow(c.name, c.limit == null ? '' : c.limit);
    else if (par && catsOf(par).length) for (const c of catsOf(par)) addRow(c.name, '');
    else for (const c of DEFAULT_CATS) addRow(c, '');

    function recalc() {
      const [s, e] = rangeOf(period.value, startDay.value || D.today());
      range.textContent = `${PERIOD_LABEL[period.value][0].toUpperCase() + PERIOD_LABEL[period.value].slice(1)} runs ${rangeLabel(s, e)}`;
      const t = parseMoney(total.value || 0), sv = parseMoney(savings.value || 0);
      const spendable = (Number.isNaN(t) ? 0 : t) + carry - (Number.isNaN(sv) ? 0 : sv);
      const limits = r2(rows.reduce((a, r) => { const v = parseMoney(r.lm.value); return a + (Number.isNaN(v) ? 0 : v); }, 0));
      sum.replaceChildren(`You can spend ${fmt(spendable)}`, rolling ? ` (includes ${fmt(carry)} carried over)` : '',
        limits ? `. Limits add up to ${fmt(limits)}` : '', limits > spendable ? ' (more than you can spend).' : '.');
      sum.classList.toggle('warn', limits > spendable);
      if (par) {
        const after = r2(parSt.left - (Number.isNaN(t) ? 0 : t));
        draw.textContent = after < 0 ? `${par.name} only has ${fmt(parSt.left)} left to give, so this is ${fmt(-after)} more than it has.` : `Drawn from ${par.name}, which has ${fmt(parSt.left)} left to give. ${fmt(after)} will be left in it.`;
        draw.classList.toggle('warn', after < 0);
      }
    }
    for (const el of [period, startDay, total, savings]) el.addEventListener('input', recalc);

    const form = h('form', { class: 'wd-form', onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = '';
      const t = parseMoney(total.value || 0), sv = parseMoney(savings.value || 0);
      if (Number.isNaN(t) || t < 0) { err.textContent = 'Enter the money you have as a number, like 2500.'; total.focus(); return; }
      if (Number.isNaN(sv) || sv < 0) { err.textContent = 'Enter savings as a number, or leave it empty.'; savings.focus(); return; }
      const cats = [];
      for (const r of rows) {
        const n = r.nm.value.trim();
        if (!n && !r.lm.value.trim()) continue;
        if (!n) { err.textContent = 'Give each limit a category name.'; r.nm.focus(); return; }
        const lim = r.lm.value.trim() === '' ? null : parseMoney(r.lm.value);
        if (Number.isNaN(lim)) { err.textContent = `The limit for ${n} is not an amount.`; r.lm.focus(); return; }
        cats.push({ name: n, limit: lim });
      }
      try {
        const out = await api('/api/budget/budgets', { method: 'POST', body: { period: period.value, start: startDay.value, name: name.value.trim(), total: t, savings: sv, carry_in: carry, cats, rolled_from: rolling ? from.id : null, parent_id: par ? par.id : null } });
        B.budgets.push(out.budget); B.cats.push(...out.cats);
        B.budgets.sort((a, b) => (a.start_date < b.start_date ? 1 : a.start_date > b.start_date ? -1 : b.id - a.id));
        dlg.close();
        select(out.budget.id);
        toast(rolling ? `Rolled ${fmt(carry)} into ${out.budget.name}` : 'Budget created');
      } catch (ex) { err.textContent = ex.message; }
    } },
      dropped ? h('p', { class: 'muted tiny' }, 'The new period starts after the budget it was drawn from, so it will stand on its own.') : null,
      rolling ? h('p', { class: 'muted' }, carry >= 0 ? `${fmt(carry)} is left in ${from.name}. It moves into the new budget as extra money.` : `You overspent ${from.name} by ${fmt(-carry)}. That comes off the new budget.`) : null,
      h('div', { class: 'wd-row' }, field('Budget for a', period), field('Starting', startDay, null)),
      range,
      field('Name', name),
      h('div', { class: 'wd-row' }, field(rolling ? 'New money for this period (GH₵)' : par ? `Money for this ${period.value} (GH₵)` : 'Money you have (GH₵)', total), field('Savings to set aside (GH₵)', savings)),
      h('div', { class: 'field' }, h('span', {}, 'Categories and their limits (GH₵)'), catBox,
        h('button', { type: 'button', class: 'btn sm', onclick: () => { addRow(); rows[rows.length - 1].nm.focus(); } }, icon('plus', 'sm'), 'Add category')),
      par ? draw : null, sum, err,
      h('div', { class: 'wd-actions' }, h('button', { type: 'button', class: 'btn', onclick: () => dlg.close() }, 'Cancel'), h('button', { type: 'submit', class: 'btn primary' }, rolling ? 'Start next budget' : 'Create budget')));
    const dlg = dialog(rolling ? `Roll over to the next ${PERIOD_LABEL[from.period]}` : par ? `Draw from ${par.name}` : 'New budget', form);
    recalc();
    total.focus();
  }

  /* ================= edit one budget ================= */
  function editBudgetDialog(b) {
    const name = textIn({ maxlength: '120', value: b.name, required: true, 'aria-label': 'Name' });
    const total = moneyIn(b.total, 'Money you have');
    const carry = moneyIn(b.carry_in, 'Carried over');
    const savings = moneyIn(b.savings, 'Savings');
    const start = h('input', { type: 'date', class: 'b-in', value: b.start_date, required: true, 'aria-label': 'Start day' });
    const runs = h('small', { class: 'muted tiny' });
    const showRuns = () => { if (start.value) { const [s, e] = rangeOf(b.period, start.value); runs.textContent = `Runs ${rangeLabel(s, e)}`; } };
    start.addEventListener('input', showRuns); showRuns();
    const err = h('p', { class: 'form-err', role: 'alert' });
    const del = h('button', { type: 'button', class: 'btn danger' }, icon('trash', 'sm'), 'Delete budget');
    arm(del, async () => {
      try { await api(`/api/budget/budgets/${b.id}`, { method: 'DELETE' }); dlg.close(); await load(); toast('Budget deleted'); } catch (ex) { err.textContent = ex.message; }
    }, 'Delete it and its spending?');
    const form = h('form', { class: 'wd-form', onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      const t = parseMoney(total.value), sv = parseMoney(savings.value === '' ? 0 : savings.value), cr = parseMoney(carry.value === '' ? 0 : carry.value);
      if (Number.isNaN(t) || t < 0) { err.textContent = 'Enter the money you have as a number.'; return; }
      if (Number.isNaN(sv) || sv < 0) { err.textContent = 'Enter savings as a number.'; return; }
      if (Number.isNaN(cr)) { err.textContent = 'Carried over must be a number.'; return; }
      try {
        const out = await api(`/api/budget/budgets/${b.id}`, { method: 'PATCH', body: { name: name.value.trim(), total: t, savings: sv, carry_in: cr, start: start.value } });
        Object.assign(b, out);
        dlg.close(); render(); CB.renderSide();
      } catch (ex) { err.textContent = ex.message; }
    } },
      field('Name', name),
      h('label', { class: 'field' }, h('span', {}, `Start day (a ${b.period} runs from it)`), start, runs),
      h('div', { class: 'wd-row' }, field('Money you have (GH₵)', total), field('Savings to set aside (GH₵)', savings)),
      field('Carried over from the last budget (GH₵)', carry, 'Normally filled in by Roll over. Change it only to correct a mistake.'),
      err,
      h('div', { class: 'wd-actions between' }, del, h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', onclick: () => dlg.close() }, 'Cancel'), h('button', { type: 'submit', class: 'btn primary' }, 'Save')));
    const dlg = dialog('Edit budget', form);
    total.focus();
  }

  /* ================= categories ================= */
  function catDialog(b, cat) {
    const name = textIn({ maxlength: '60', value: cat ? cat.name : '', required: true, placeholder: 'e.g. Data, Church, Gym', 'aria-label': 'Category name' });
    const lim = moneyIn(cat && cat.limit != null ? cat.limit : '', 'Limit', 'No limit');
    const err = h('p', { class: 'form-err', role: 'alert' });
    const form = h('form', { class: 'wd-form', onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      const n = name.value.trim();
      if (!n) { name.focus(); return; }
      const l = lim.value.trim() === '' ? null : parseMoney(lim.value);
      if (Number.isNaN(l)) { err.textContent = 'The limit must be an amount, or leave it empty for no limit.'; return; }
      try {
        if (cat) { Object.assign(cat, await api(`/api/budget/cats/${cat.id}`, { method: 'PATCH', body: { name: n, limit: l } })); }
        else B.cats.push(await api(`/api/budget/budgets/${b.id}/cats`, { method: 'POST', body: { name: n, limit: l } }));
        dlg.close(); render(); CB.renderSide();
      } catch (ex) { err.textContent = ex.message; }
    } },
      field('Category', name), field('Limit for this budget (GH₵)', lim, 'Leave empty if this category has no limit.'), err,
      h('div', { class: 'wd-actions between' },
        cat ? arm(h('button', { type: 'button', class: 'btn danger' }, icon('trash', 'sm'), 'Delete'), async () => {
          try { await api(`/api/budget/cats/${cat.id}`, { method: 'DELETE' }); dlg.close(); await load(); toast('Category deleted. Its spending is kept.'); } catch (ex) { err.textContent = ex.message; }
        }, 'Delete it?') : h('span'),
        h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', onclick: () => dlg.close() }, 'Cancel'), h('button', { type: 'submit', class: 'btn primary' }, cat ? 'Save' : 'Add')));
    const dlg = dialog(cat ? 'Edit category' : 'New category', form);
    name.focus();
  }

  /* ================= spending ================= */
  const catSelect = (b, value) => {
    const sel = h('select', { class: 'b-in', 'aria-label': 'Category' },
      catsOf(b).map((c) => h('option', { value: c.id }, c.name)), h('option', { value: '' }, 'No category'));
    sel.value = value == null ? (catsOf(b)[0] ? String(catsOf(b)[0].id) : '') : String(value);
    return sel;
  };

  function spendDialog(s) {
    const b = B.budgets.find((x) => x.id === s.budget_id);
    if (!b) return;
    const amount = moneyIn(s.amount, 'Amount');
    const note = textIn({ maxlength: '300', value: s.note, placeholder: 'What was it for?', 'aria-label': 'Note' });
    const day = h('input', { type: 'date', class: 'b-in', value: s.day, min: b.start_date, max: b.end_date, required: true, 'aria-label': 'Date' });
    const cat = catSelect(b, s.cat_id);
    const err = h('p', { class: 'form-err', role: 'alert' });
    const form = h('form', { class: 'wd-form', onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      const a = parseMoney(amount.value);
      if (Number.isNaN(a) || a <= 0) { err.textContent = 'Enter the amount spent.'; return; }
      try {
        Object.assign(s, await api(`/api/budget/spend/${s.id}`, { method: 'PATCH', body: { amount: a, note: note.value.trim(), day: day.value, cat_id: cat.value === '' ? null : Number(cat.value) } }));
        sortSpend(); dlg.close(); render(); CB.renderSide();
      } catch (ex) { err.textContent = ex.message; }
    } },
      h('div', { class: 'wd-row' }, field('Amount (GH₵)', amount), field('Date', day)),
      field('Category', cat), field('Note', note), err,
      h('div', { class: 'wd-actions between' },
        arm(h('button', { type: 'button', class: 'btn danger' }, icon('trash', 'sm'), 'Delete'), async () => {
          try { await api(`/api/budget/spend/${s.id}`, { method: 'DELETE' }); B.spend = B.spend.filter((x) => x.id !== s.id); dlg.close(); render(); CB.renderSide(); toast('Removed. The money is back in your budget.'); } catch (ex) { err.textContent = ex.message; }
        }, 'Delete it?'),
        h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', onclick: () => dlg.close() }, 'Cancel'), h('button', { type: 'submit', class: 'btn primary' }, 'Save')));
    const dlg = dialog('Edit spending', form);
    amount.focus();
  }

  function addForm(b) {
    const amount = moneyIn('', 'Amount spent', 'Amount, e.g. 25');
    amount.classList.add('b-amount');
    const cat = catSelect(b, null);
    const note = textIn({ maxlength: '300', placeholder: 'What was it for?', 'aria-label': 'Note' });
    const day = h('input', { type: 'date', class: 'b-in', value: clampDay(b, D.today()), min: b.start_date, max: b.end_date, 'aria-label': 'Date' });
    const err = h('p', { class: 'form-err', role: 'alert' });
    const form = h('form', { class: 'b-add', autocomplete: 'off', onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      const a = parseMoney(amount.value);
      if (Number.isNaN(a) || a <= 0) { err.textContent = 'Enter the amount you spent, like 25 or 12.50.'; amount.focus(); return; }
      const before = B.stats(b);
      try {
        const row = await api('/api/budget/spend', { method: 'POST', body: { budget_id: b.id, cat_id: cat.value === '' ? null : Number(cat.value), amount: a, note: note.value.trim(), day: day.value || clampDay(b, D.today()) } });
        B.spend.push(row); sortSpend();
        const st = B.stats(b);
        const c = B.cats.find((x) => x.id === row.cat_id);
        let msg = `${fmt(a)} spent. ${st.left < 0 ? `${fmt(-st.left)} over budget` : `${fmt(st.left)} left`}.`;
        if (c && c.limit != null && (st.byCat.get(c.id) || 0) > c.limit) msg += ` ${c.name} is over its limit.`;
        else if (before.left >= 0 && st.left < 0) msg += ' You are over budget.';
        B.focusAdd = true;
        render(true); CB.renderSide();
        toast(msg, { err: st.left < 0 });
      } catch (ex) { err.textContent = ex.message; }
    } },
      h('div', { class: 'b-add-row' }, h('span', { class: 'b-cur', 'aria-hidden': 'true' }, 'GH₵'), amount, cat),
      h('div', { class: 'b-add-row' }, note, day, h('button', { type: 'submit', class: 'btn primary' }, icon('plus', 'sm'), 'Add')),
      err);
    return form;
  }

  /* ================= the page ================= */
  function summary(b, st) {
    const tone = B.tone(st);
    const alreadyRolled = B.budgets.some((x) => x.rolled_from === b.id);
    const ended = D.today() > b.end_date;
    const parent = B.budgets.find((x) => x.id === b.parent_id);
    const childP = b.period === 'year' ? 'month' : b.period === 'month' ? 'week' : null;
    const kidPeriods = [...new Set(st.kids.map((k) => k.period))];
    const kidWord = kidPeriods.length === 1 ? `${kidPeriods[0]}s` : 'smaller budgets';
    const lines = [['Money you have', fmt(b.total)]];
    if (b.carry_in) lines.push(['Carried over', fmt(b.carry_in)]);
    if (st.income) lines.push(['Extra money in', fmt(st.income)]);
    lines.push(['Savings set aside', fmt(b.savings)], ['You can spend', fmt(st.spendable)], [st.given ? 'Spent directly' : 'Spent so far', fmt(st.spent)]);
    if (st.given) lines.push([`Given to ${kidWord}`, fmt(st.given)]);
    return h('section', { class: `ws-card b-sum-card ${tone}` },
      h('div', { class: 'card-head' },
        h('h3', {}, icon('wallet', 'sm'), b.name),
        h('span', { class: 'muted tiny' }, `${b.period[0].toUpperCase() + b.period.slice(1)} · ${rangeText(b)}`),
        h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn sm', onclick: () => editBudgetDialog(b) }, icon('pencil', 'sm'), 'Edit')),
      parent ? h('p', { class: 'b-sub b-parent' }, 'Drawn from ', h('button', { type: 'button', class: 'link-btn', onclick: () => select(parent.id) }, parent.name),
        `, which has ${fmt(B.stats(parent).left)} left to give.`) : null,
      h('div', { class: 'b-left' },
        h('span', { class: 'b-left-lbl' }, st.left < 0 ? 'Over budget by' : 'Left to spend'),
        h('b', { class: 'b-left-amt' }, fmt(Math.abs(st.left)))),
      bar(st.pct, tone),
      h('p', { class: 'b-sub' }, `${Math.round(st.pct)}% of ${fmt(st.spendable)} used`,
        st.perDay != null ? ` · about ${fmt(st.perDay)} a day for ${st.daysLeft} more ${st.daysLeft === 1 ? 'day' : 'days'}` : '',
        ended ? ' · this budget has ended' : ''),
      h('dl', { class: 'b-facts' }, lines.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v)))),
      h('div', { class: 'card-foot' },
        childP ? h('button', { type: 'button', class: 'btn', onclick: () => budgetDialog(null, b) }, icon('plus', 'sm'), `Draw a ${childP} from this ${b.period}`) : null,
        alreadyRolled ? h('span', { class: 'muted tiny' }, 'The leftover was rolled into the next budget.')
          : h('button', { type: 'button', class: 'btn' + (ended ? ' primary' : ''), onclick: () => budgetDialog(b) }, icon('arrow', 'sm'), `Roll leftover into next ${PERIOD_LABEL[b.period]}`)));
  }

  // the smaller budgets drawn from this one
  function kidsCard(b, st) {
    if (!st.kids.length) return null;
    const list = h('div', { class: 'b-cats' });
    for (const k of [...st.kids].sort((x, y) => (x.start_date < y.start_date ? -1 : 1))) {
      const ks = B.stats(k);
      const tone = B.tone(ks);
      list.append(h('button', { type: 'button', class: 'b-cat' + (ks.left < 0 ? ' over' : ''), onclick: () => select(k.id), title: 'Open this budget' },
        h('span', { class: 'b-cat-top' }, h('b', {}, k.name), h('span', { class: 'b-cat-amt' }, `${fmt(k.total)} drawn`)),
        bar(ks.pct, tone),
        h('span', { class: 'b-cat-note' }, ks.left < 0 ? `${fmt(-ks.left)} over` : `${fmt(ks.left)} left of ${fmt(ks.spendable)}`)));
    }
    return h('section', { class: 'ws-card' }, h('div', { class: 'card-head' }, h('h3', {}, 'Drawn from this budget'), h('span', { class: 'muted tiny' }, `${fmt(st.given)} given out`)), list);
  }

  /* ================= money in ================= */
  function incomeDialog(x) {
    const b = B.budgets.find((y) => y.id === x.budget_id);
    if (!b) return;
    const amount = moneyIn(x.amount, 'Amount');
    const note = textIn({ maxlength: '300', value: x.note, placeholder: 'Where did it come from?', 'aria-label': 'Source' });
    const day = h('input', { type: 'date', class: 'b-in', value: x.day, min: b.start_date, max: b.end_date, required: true, 'aria-label': 'Date' });
    const err = h('p', { class: 'form-err', role: 'alert' });
    const form = h('form', { class: 'wd-form', onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      const a = parseMoney(amount.value);
      if (Number.isNaN(a) || a <= 0) { err.textContent = 'Enter the amount received.'; return; }
      try {
        Object.assign(x, await api(`/api/budget/income/${x.id}`, { method: 'PATCH', body: { amount: a, note: note.value.trim(), day: day.value } }));
        dlg.close(); render(); CB.renderSide();
      } catch (ex) { err.textContent = ex.message; }
    } },
      h('div', { class: 'wd-row' }, field('Amount (GH₵)', amount), field('Date', day)), field('Where from', note), err,
      h('div', { class: 'wd-actions between' },
        arm(h('button', { type: 'button', class: 'btn danger' }, icon('trash', 'sm'), 'Delete'), async () => {
          try { await api(`/api/budget/income/${x.id}`, { method: 'DELETE' }); B.income = B.income.filter((y) => y.id !== x.id); dlg.close(); render(); CB.renderSide(); toast('Removed'); } catch (ex) { err.textContent = ex.message; }
        }, 'Delete it?'),
        h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn', onclick: () => dlg.close() }, 'Cancel'), h('button', { type: 'submit', class: 'btn primary' }, 'Save')));
    const dlg = dialog('Edit money in', form);
    amount.focus();
  }

  function incomeCard(b, st) {
    const amount = moneyIn('', 'Amount received', 'Amount, e.g. 500');
    amount.classList.add('b-amount');
    const note = textIn({ maxlength: '300', placeholder: 'Where from? e.g. Salary, gift, side job', 'aria-label': 'Where from' });
    const day = h('input', { type: 'date', class: 'b-in', value: clampDay(b, D.today()), min: b.start_date, max: b.end_date, 'aria-label': 'Date received' });
    const err = h('p', { class: 'form-err', role: 'alert' });
    const form = h('form', { class: 'b-add b-inc', autocomplete: 'off', onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      const a = parseMoney(amount.value);
      if (Number.isNaN(a) || a <= 0) { err.textContent = 'Enter the amount you received, like 500.'; amount.focus(); return; }
      try {
        const row = await api('/api/budget/income', { method: 'POST', body: { budget_id: b.id, amount: a, note: note.value.trim(), day: day.value || clampDay(b, D.today()) } });
        B.income.push(row); B.income.sort((x, y) => (x.day < y.day ? 1 : x.day > y.day ? -1 : y.id - x.id));
        B.focusSel = '.b-inc .b-amount';
        render(true); CB.renderSide();
        toast(`${fmt(a)} added. You can spend ${fmt(B.stats(b).spendable)} now.`);
      } catch (ex) { err.textContent = ex.message; }
    } },
      h('div', { class: 'b-add-row' }, h('span', { class: 'b-cur', 'aria-hidden': 'true' }, 'GH₵'), amount, day),
      h('div', { class: 'b-add-row' }, note, h('button', { type: 'submit', class: 'btn primary' }, icon('plus', 'sm'), 'Add')),
      err);
    const card = h('section', { class: 'ws-card' },
      h('div', { class: 'card-head' }, h('h3', {}, 'Money in'), h('span', { class: 'muted tiny' }, st.income ? `${fmt(st.income)} so far this ${b.period}` : 'Salary, gifts or anything that arrives during the period')), form);
    if (st.incomeRows.length) {
      const ul = h('ul', { class: 'b-rows' });
      for (const x of st.incomeRows.slice(0, 20)) ul.append(h('li', {}, h('button', { type: 'button', class: 'b-row', title: 'Edit', onclick: () => incomeDialog(x) },
        h('span', { class: 'b-chip in' }, `${D.wd(x.day)} ${D.short(x.day)}`), h('span', { class: 'b-note' }, x.note || ''), h('b', { class: 'b-amt' }, '+' + fmt(x.amount)))));
      card.append(ul);
    }
    return card;
  }

  function categories(b, st) {
    const cats = catsOf(b);
    const limits = r2(cats.reduce((a, c) => a + (c.limit || 0), 0));
    const card = h('section', { class: 'ws-card' },
      h('div', { class: 'card-head' }, h('h3', {}, 'Categories'), h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn sm', onclick: () => catDialog(b) }, icon('plus', 'sm'), 'Add category')));
    if (!cats.length) card.append(h('p', { class: 'muted' }, 'No categories yet. Add one, like Food or Transport, and give it a limit.'));
    const list = h('div', { class: 'b-cats' });
    const row = (c, spent, onclick) => {
      const lim = c ? c.limit : null;
      const over = lim != null && spent > lim;
      const pct = lim ? (spent / lim) * 100 : 0;
      const tone = over || pct >= 90 ? 'bad' : pct >= 70 ? 'warn' : 'ok';
      return h('button', { type: 'button', class: 'b-cat' + (over ? ' over' : ''), onclick, title: c ? 'Edit this category' : 'Spending with no category' },
        h('span', { class: 'b-cat-top' }, h('b', {}, c ? c.name : 'No category'),
          h('span', { class: 'b-cat-amt' }, lim != null ? `${fmt(spent)} of ${fmt(lim)}` : `${fmt(spent)} spent`)),
        lim != null ? bar(pct, tone) : null,
        lim != null ? h('span', { class: 'b-cat-note' }, over ? `${fmt(spent - lim)} over the limit` : `${fmt(lim - spent)} left`) : h('span', { class: 'b-cat-note' }, 'No limit'));
    };
    for (const c of cats) list.append(row(c, st.byCat.get(c.id) || 0, () => catDialog(b, c)));
    const loose = st.byCat.get(null) || 0;
    if (loose) list.append(row(null, loose, () => toast('This spending has no category. Open an entry below to give it one.')));
    card.append(list);
    if (limits > 0) {
      const un = r2(st.spendable - limits);
      card.append(h('p', { class: 'b-sum' + (un < 0 ? ' warn' : '') },
        un < 0 ? `Limits add up to ${fmt(limits)}, which is ${fmt(-un)} more than you can spend.` : `Limits add up to ${fmt(limits)}. ${fmt(un)} of your spending money is not given to a category yet.`));
    }
    return card;
  }

  function log(b, st) {
    const card = h('section', { class: 'ws-card' }, h('div', { class: 'card-head' }, h('h3', {}, 'Spending'), h('span', { class: 'muted tiny' }, `${st.rows.length} ${st.rows.length === 1 ? 'record' : 'records'}`)));
    if (!st.rows.length) { card.append(h('p', { class: 'muted' }, 'Nothing spent yet. Add what you spend above and it comes off what is left.')); return card; }
    const rows = B.showAll ? st.rows : st.rows.slice(0, 40);
    const catName = (id) => { const c = B.cats.find((x) => x.id === id); return c ? c.name : 'No category'; };
    let day = null;
    let ul = null;
    for (const s of rows) {
      if (s.day !== day) {
        day = s.day;
        const total = r2(st.rows.filter((x) => x.day === day).reduce((a, x) => a + x.amount, 0));
        card.append(h('div', { class: 'b-day' }, h('span', {}, `${D.wd(day)} ${D.short(day)}`), h('span', {}, fmt(total))));
        ul = h('ul', { class: 'b-rows' });
        card.append(ul);
      }
      ul.append(h('li', {}, h('button', { type: 'button', class: 'b-row', title: 'Edit', onclick: () => spendDialog(s) },
        h('span', { class: 'b-chip' }, catName(s.cat_id)), h('span', { class: 'b-note' }, s.note || ''), h('b', { class: 'b-amt' }, fmt(s.amount)))));
    }
    if (st.rows.length > rows.length) card.append(h('button', { type: 'button', class: 'link-btn', onclick: () => { B.showAll = true; render(); } }, `Show all ${st.rows.length}`));
    return card;
  }

  function picker() {
    const cur = B.selected();
    const opts = [];
    const walk = (b, depth) => {
      opts.push(h('option', { value: b.id }, `${depth ? '\u00A0\u00A0'.repeat(depth) + '↳ ' : ''}${b.name} (${b.period})`));
      for (const k of B.budgets.filter((x) => x.parent_id === b.id).sort((x, y) => (x.start_date < y.start_date ? -1 : 1))) walk(k, depth + 1);
    };
    for (const b of B.budgets.filter((x) => !B.budgets.some((p) => p.id === x.parent_id))) walk(b, 0);
    const sel = h('select', { class: 'b-pick', 'aria-label': 'Choose a budget', onchange: () => select(Number(sel.value)) }, opts);
    if (cur) sel.value = String(cur.id);
    return sel;
  }

  const typing = () => {
    const el = $('#budgetMain');
    const a = document.activeElement;
    return !!(a && el.contains(a) && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT') && (a.value || '') !== '');
  };
  function safeRender() {
    if (CB.section !== 'budget') return;
    if (typing()) { B.stale = true; return; }
    render();
  }
  $('#budgetMain').addEventListener('focusout', () => { if (B.stale) setTimeout(() => { if (!typing()) { B.stale = false; render(); } }, 0); });

  function render(force) {
    const el = $('#budgetMain');
    if (CB.section !== 'budget' && !force) return;
    B.stale = false;
    const ae = document.activeElement;
    const hadSel = ae && el.contains(ae) && ae.classList.contains('b-amount') ? (ae.closest('.b-inc') ? '.b-inc .b-amount' : '.b-add:not(.b-inc) .b-amount') : null;
    if (!B.loaded) { el.replaceChildren(h('p', { class: 'muted', style: 'padding:20px' }, 'Loading…')); return; }
    const head = h('div', { class: 'b-head' }, h('h2', {}, 'Budget'), B.budgets.length ? picker() : null, h('span', { class: 'spacer' }),
      h('button', { type: 'button', class: 'btn', onclick: () => CB.openImport('budget') }, icon('upload', 'sm'), 'Upload'),
      h('button', { type: 'button', class: 'btn primary', onclick: () => budgetDialog() }, icon('plus', 'sm'), 'New budget'));
    const b = B.selected();
    if (!b) {
      el.replaceChildren(head, h('section', { class: 'ws-card b-empty' },
        h('h3', {}, 'Plan your money'),
        h('p', { class: 'muted' }, 'Make a budget for a week, a month or a year. Enter what you have, set some aside as savings, split the rest into categories with limits, and log what you spend. The bar shows how much is left as it runs down.'),
        h('div', { class: 'card-foot' }, h('button', { type: 'button', class: 'btn primary', onclick: () => budgetDialog() }, icon('plus', 'sm'), 'Create your first budget'))));
      return;
    }
    const st = B.stats(b);
    el.replaceChildren(...[head, summary(b, st), kidsCard(b, st), h('section', { class: 'ws-card' }, h('div', { class: 'card-head' }, h('h3', {}, 'Add spending')), addForm(b)), incomeCard(b, st), categories(b, st), log(b, st)].filter(Boolean));
    const want = B.focusSel || (B.focusAdd ? '.b-add:not(.b-inc) .b-amount' : null) || hadSel;
    B.focusSel = null; B.focusAdd = false;
    if (want) { const a = el.querySelector(want); if (a) a.focus(); }
  }
  B.render = render;

  /* ================= wiring ================= */
  CB.cmds.push(() => [
    { group: 'Budget', icon: 'plus', label: 'Budget: add money in', run: () => { B.focusSel = '.b-inc .b-amount'; CB.setSection('budget'); render(true); } },
    { group: 'Budget', icon: 'plus', label: 'Budget: add spending', run: () => { B.focusAdd = true; CB.setSection('budget'); render(true); } },
    { group: 'Budget', icon: 'wallet', label: 'Budget: new budget', run: () => { CB.setSection('budget'); budgetDialog(); } },
  ]);

  CB.on('newday', () => { if (CB.section === 'budget') render(); CB.renderSide(); });

  CB.use({
    id: 'budget',
    start() { load(); },
    stop() { Object.assign(B, { loaded: false, budgets: [], cats: [], spend: [], income: [] }); $('#budgetMain').replaceChildren(); },
    show() { render(true); },
    refresh(types) { if (types.has('') || types.has('open') || types.has('import') || types.has('budget')) load(); },
  });
})();
