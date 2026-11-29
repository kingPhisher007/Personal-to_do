/* Report: a week (Monday to Sunday), a month or a year, worked out from the plan, habits, budget and logbook.
 * Finished periods are also saved automatically, and any period can be printed or saved as a PDF. */
(() => {
  'use strict';
  const CB = window.CB;
  if (!CB || !CB.D) return;
  const { $, h, icon, api, toast, fail, arm, store, D } = CB;

  const R = (CB.R = {
    period: ['week', 'month', 'year'].includes(store.get('reportPeriod', 'week')) ? store.get('reportPeriod', 'week') : 'week',
    anchor: D.today(), data: null, view: null, saved: null, savedBusy: false, loading: false, err: '', token: 0, timer: null,
  });

  /* ================= helpers ================= */
  const gh = (n) => (n < 0 ? '-' : '') + 'GH₵' + Number(Math.abs(n)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const hours = (m) => `${Math.round((m / 60) * 10) / 10}h`;
  const pct = (n) => `${Math.round(n)}%`;
  const PERIOD_NAME = { week: 'Weekly', month: 'Monthly', year: 'Yearly' };
  const when = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); };

  // move the day we look at by one week, month or year
  function shift(period, day, dir) {
    if (period === 'week') return D.add(D.weekStart(day), 7 * dir);
    const [y, m] = day.split('-').map(Number);
    const d = period === 'month' ? new Date(y, m - 1 + dir, 1, 12) : new Date(y + dir, 0, 1, 12);
    return D.iso(d);
  }
  const bar = (p, tone) => h('div', { class: `bar ${tone || 'ok'}`, role: 'img', 'aria-label': pct(p) }, h('i', { style: `width:${Math.max(0, Math.min(100, p))}%` }));
  const tile = (label, value, sub) => h('div', { class: 'rp-tile' }, h('span', { class: 'rp-tl' }, label), h('b', {}, value), sub ? h('small', { class: 'muted tiny' }, sub) : null);
  const card = (title, note, ...kids) => h('section', { class: 'ws-card rp-card' }, h('div', { class: 'card-head' }, h('h3', {}, title), note ? h('span', { class: 'muted tiny' }, note) : null), ...kids);
  const toneOf = (p) => (p >= 75 ? 'ok' : p >= 50 ? 'warn' : 'bad');

  /* ================= loading ================= */
  async function load() {
    if (R.view) return;
    const token = ++R.token;
    R.loading = true; R.err = '';
    if (CB.section === 'report') render();
    try {
      const d = await api(`/api/report?period=${R.period}&start=${R.anchor}&today=${D.today()}`);
      if (token !== R.token) return;
      R.data = d;
    } catch (e) { if (token === R.token) R.err = e.message; }
    if (token === R.token) { R.loading = false; if (CB.section === 'report') render(); }
  }
  async function loadSaved() {
    R.savedBusy = true;
    if (CB.section === 'report') render();
    try { R.saved = (await api(`/api/report/saved?today=${D.today()}`)).saved; } catch (e) { if (!R.saved) R.saved = []; }
    R.savedBusy = false;
    if (CB.section === 'report') render();
  }
  async function openSaved(id) {
    try {
      const d = await api(`/api/report/saved/${id}`);
      R.token++; R.view = { id: d.id, saved_at: d.saved_at, manual: d.manual }; R.data = d.report; R.loading = false; R.err = '';
      render(); window.scrollTo({ top: 0 });
    } catch (e) { fail(e); }
  }
  function backToLive() { R.view = null; R.data = null; load(); }

  /* ================= print and PDF ================= */
  function printReport() {
    if (!R.data) return;
    const title = document.title;
    document.title = `${PERIOD_NAME[R.data.period]} report ${R.data.label}`;
    document.body.classList.add('printing-report');
    const done = () => { document.body.classList.remove('printing-report'); document.title = title; window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(() => window.print(), 50);
    setTimeout(done, 60000); // in case afterprint never fires
  }

  /* ================= pieces of the page ================= */
  function head() {
    const d = R.data;
    const seg = h('div', { class: 'rp-seg', role: 'group', 'aria-label': 'Report period' },
      ['week', 'month', 'year'].map((p) => h('button', { type: 'button', class: p === R.period && !R.view ? 'on' : '', 'aria-pressed': String(p === R.period && !R.view), disabled: !!R.view,
        onclick: () => { R.period = p; store.set('reportPeriod', p); load(); } }, p[0].toUpperCase() + p.slice(1))));
    const nav = R.view ? null : h('div', { class: 'rp-nav' },
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Previous ${R.period}`, onclick: () => { R.anchor = shift(R.period, R.anchor, -1); load(); } }, icon('left')),
      h('button', { type: 'button', class: 'btn sm', onclick: () => { R.anchor = D.today(); load(); } }, `This ${R.period}`),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Next ${R.period}`, onclick: () => { R.anchor = shift(R.period, R.anchor, 1); load(); } }, icon('right')));
    return h('div', { class: 'b-head rp-head rp-noprint' }, h('h2', {}, 'Report'), seg, nav, h('span', { class: 'spacer' }),
      R.view ? null : h('button', { type: 'button', class: 'btn', disabled: !d, onclick: async () => {
        try { await api('/api/report/saved', { method: 'POST', body: { period: d.period, start: d.start, today: D.today() } }); toast('Copy saved'); loadSaved(); } catch (e) { fail(e); }
      } }, 'Save a copy'),
      h('button', { type: 'button', class: 'btn primary', disabled: !d, onclick: printReport }, 'Print / PDF'));
  }

  function title(d) {
    const state = d.isCurrent ? 'so far, still running' : d.isComplete ? 'finished' : 'not started yet';
    return h('section', { class: 'ws-card rp-title' },
      R.view ? h('div', { class: 'rp-banner rp-noprint' }, h('span', {}, `Saved copy from ${when(R.view.saved_at)}${R.view.manual ? ', saved by you' : ', saved automatically'}. It shows the period as it was then.`),
        h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn sm', onclick: backToLive }, 'Back to live report'),
        arm(h('button', { type: 'button', class: 'btn sm danger' }, 'Delete copy'), async () => {
          try { await api(`/api/report/saved/${R.view.id}`, { method: 'DELETE' }); toast('Copy deleted'); backToLive(); loadSaved(); } catch (e) { fail(e); }
        }, 'Delete it?')) : null,
      h('p', { class: 'rp-kicker' }, `${PERIOD_NAME[d.period]} report`),
      h('h2', { class: 'rp-label' }, d.label),
      h('p', { class: 'muted tiny' }, R.view ? '' : state),
      h('ul', { class: 'rp-sum' }, d.summary.map((l) => h('li', {}, l))));
  }

  function chart(labels, values, tops, fmtTip, cls) {
    const max = Math.max(1, ...tops, ...values);
    return h('div', { class: `rp-chart ${cls || ''}`, role: 'img', 'aria-label': 'Chart' },
      labels.map((lb, i) => h('div', { class: 'rp-col', title: fmtTip(i) },
        h('div', { class: 'rp-bars' },
          tops[i] !== values[i] ? h('i', { class: 'rp-plan', style: `height:${(tops[i] / max) * 100}%` }) : null,
          h('i', { class: 'rp-done', style: `height:${(values[i] / max) * 100}%` })),
        h('span', { class: 'rp-lb' }, lb))));
  }

  function tasks(d) {
    const p = d.plan;
    if (!p.planned && !d.goals.length) return card('Tasks', null, h('p', { class: 'muted' }, 'No tasks were planned in this period.'));
    const rate = p.rate == null ? 0 : p.rate * 100;
    const out = [
      h('div', { class: 'rp-tiles' },
        tile('Planned', String(p.planned)), tile('Done', String(p.done), pct(rate)), tile('Missed', String(p.missed)), tile(d.isComplete ? 'Left undone' : 'Still to do', String(d.isComplete ? 0 : p.todo)),
        tile('Timed work done', hours(p.doneMins), p.plannedMins ? `of ${hours(p.plannedMins)} planned` : null)),
      bar(rate, toneOf(rate)),
      chart(d.series.labels, d.series.done, d.series.planned, (i) => `${d.series.labels[i]}: ${d.series.done[i]} of ${d.series.planned[i]} done`),
      h('p', { class: 'muted tiny rp-legend' }, h('i', { class: 'rp-dot plan' }), 'Planned ', h('i', { class: 'rp-dot done' }), 'Done'),
    ];
    if (p.untimed) out.push(h('p', { class: 'muted tiny' }, `${p.untimed} ${p.untimed === 1 ? 'task has' : 'tasks have'} no time set, so ${p.untimed === 1 ? 'it is' : 'they are'} left out of the hours.`));
    if (d.goals.length) {
      out.push(h('h4', {}, 'By goal'));
      for (const g of d.goals) {
        const gp = g.planned ? (g.done / g.planned) * 100 : 0;
        out.push(h('div', { class: 'rp-row' }, h('span', { class: 'rp-name' }, g.title), h('span', { class: 'rp-val' }, `${g.done} of ${g.planned}${g.mins ? ` · ${hours(g.mins)}` : ''}`)), bar(gp, toneOf(gp)));
      }
    }
    if (p.moved.length) {
      out.push(h('h4', {}, 'Moved most'));
      out.push(h('ul', { class: 'rp-list' }, p.moved.map((m) => h('li', {}, h('span', {}, m.title), h('b', {}, `${m.moved} times`)))));
    }
    return card('Tasks', `${p.done} of ${p.planned} done`, ...out);
  }

  function habits(d) {
    if (!d.habits.length) return null;
    return card('Habits', 'days done out of days due', ...d.habits.flatMap((x) => [
      h('div', { class: 'rp-row' }, h('span', { class: 'rp-name' }, x.title),
        h('span', { class: 'rp-val' }, `${x.done} of ${x.due} · ${pct(x.pct)}${x.streak ? ` · ${x.streak}-day streak` : ''}`)),
      bar(x.pct, toneOf(x.pct)),
    ]));
  }

  function money(d) {
    const m = d.money;
    if (!m.spent && !m.income) return null;
    const net = m.income - m.spent;
    const out = [
      h('div', { class: 'rp-tiles' }, tile('Spent', gh(m.spent), `${m.count} ${m.count === 1 ? 'record' : 'records'}`), tile('Money in', gh(m.income)), tile('Money in minus spent', gh(net)), tile('Spent per day', gh(m.perDay))),
    ];
    if (m.spent) out.push(chart(d.series.labels, d.series.spent, d.series.spent, (i) => `${d.series.labels[i]}: ${gh(d.series.spent[i])} spent`, 'money'));
    if (m.cats.length) {
      out.push(h('h4', {}, 'Where it went'));
      const top = m.cats[0].amount || 1;
      for (const c of m.cats) out.push(h('div', { class: 'rp-row' }, h('span', { class: 'rp-name' }, c.name), h('span', { class: 'rp-val' }, `${gh(c.amount)} · ${pct((c.amount / m.spent) * 100)}`)), bar((c.amount / top) * 100, 'ok'));
    }
    if (m.biggest.length) {
      out.push(h('h4', {}, 'Biggest spends'));
      out.push(h('ul', { class: 'rp-list' }, m.biggest.map((s) => h('li', {}, h('span', {}, `${D.short(s.day)} · ${s.note || s.cat}`), h('b', {}, gh(s.amount))))));
    }
    if (m.incomeItems.length) {
      out.push(h('h4', {}, 'Money in'));
      out.push(h('ul', { class: 'rp-list' }, m.incomeItems.map((s) => h('li', {}, h('span', {}, `${D.short(s.day)} · ${s.note || 'Money in'}`), h('b', {}, '+' + gh(s.amount))))));
    }
    return card('Money', 'across all budgets', ...out);
  }

  function logbook(d) {
    const l = d.log;
    if (!l.entries && l.moodAvg == null) return null;
    const out = [h('div', { class: 'rp-tiles' }, tile('Entries', String(l.entries)), tile('Average mood', l.moodAvg == null ? 'none set' : `${l.moodAvg} of 5`))];
    if (l.tags.length) out.push(h('p', { class: 'rp-tags' }, l.tags.map((t) => h('span', { class: 'b-chip' }, `${t.tag} ${t.n}`))));
    if (l.items.length) out.push(h('ul', { class: 'rp-list rp-log' }, l.items.map((x) => h('li', {}, h('b', {}, `${D.wd(x.day)} ${D.short(x.day)}`), h('span', {}, x.snip)))));
    return card('Logbook', null, ...out);
  }

  function review(d) {
    const r = d.review;
    if (!r) return null;
    if (d.period !== 'week') return card('Week reviews', null, h('p', {}, `You reviewed ${r.reviewed} ${r.reviewed === 1 ? 'week' : 'weeks'}, averaging ${r.ratingAvg} out of 5.`));
    const rows = [['Focus', r.focus], ['Outcome', r.outcome], ['Review', r.review]].filter((x) => x[1]);
    return card('Your week review', r.rating != null ? `rated ${r.rating} of 5` : null, ...rows.map(([k, v]) => h('p', { class: 'rp-note' }, h('b', {}, k + ': '), v)));
  }

  function savedList() {
    const card_ = h('section', { class: 'ws-card rp-card rp-noprint' }, h('div', { class: 'card-head' }, h('h3', {}, 'Saved reports'),
      h('span', { class: 'muted tiny' }, 'Each finished week, month and year is kept as it was')));
    if (R.savedBusy && !R.saved) { card_.append(h('p', { class: 'muted' }, 'Checking for finished periods…')); return card_; }
    if (!R.saved || !R.saved.length) { card_.append(h('p', { class: 'muted' }, 'Nothing saved yet. Finished weeks appear here by themselves, and "Save a copy" keeps one right now.')); return card_; }
    const ul = h('ul', { class: 'rp-saved' });
    for (const s of R.saved) {
      ul.append(h('li', {}, h('button', { type: 'button', class: 'b-row', onclick: () => openSaved(s.id), title: 'Open this saved report' },
        h('span', { class: 'b-chip' }, s.period), h('span', { class: 'b-note' }, `${s.start === s.end ? s.start : `${D.short(s.start)} to ${D.short(s.end)} ${s.end.slice(0, 4)}`} · ${s.headline || ''}`), h('small', { class: 'muted tiny' }, s.manual ? 'saved by you' : 'auto'))));
    }
    card_.append(ul);
    return card_;
  }

  /* ================= the page ================= */
  function render() {
    const el = $('#reportMain');
    if (CB.section !== 'report') return;
    const kids = [head()];
    if (R.err) kids.push(h('p', { class: 'form-err', role: 'alert' }, R.err));
    if (!R.data) kids.push(h('p', { class: 'muted', style: 'padding:20px' }, 'Working it out…'));
    else {
      const d = R.data;
      kids.push(title(d), tasks(d), habits(d), money(d), logbook(d), review(d));
    }
    kids.push(savedList());
    el.replaceChildren(...kids.filter(Boolean));
    el.classList.toggle('rp-loading', R.loading && !!R.data);
  }

  /* ================= wiring ================= */
  CB.cmds.push(() => [
    { group: 'Go to', icon: 'chart', label: 'Report: this week', run: () => { R.period = 'week'; R.anchor = D.today(); R.view = null; CB.setSection('report'); } },
    { group: 'Go to', icon: 'chart', label: 'Report: this month', run: () => { R.period = 'month'; R.anchor = D.today(); R.view = null; CB.setSection('report'); } },
  ]);

  CB.use({
    id: 'report',
    start() {},
    stop() { Object.assign(R, { data: null, view: null, saved: null, loading: false }); const el = $('#reportMain'); if (el) el.replaceChildren(); },
    show() { if (!R.view) { R.anchor = R.anchor || D.today(); R.data = null; load(); } else render(); if (!R.saved) loadSaved(); },
    // numbers change when anything is ticked, spent or written: refresh the live report shortly after
    refresh() {
      if (CB.section !== 'report' || R.view) return;
      clearTimeout(R.timer);
      R.timer = setTimeout(load, 800);
    },
  });
})();
