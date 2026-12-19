/* The dock: sections along the bottom, plus Missed (with its count) and pop-ups for Today and a new entry. */
(() => {
  'use strict';
  const CB = window.CB;
  if (!CB || !CB.setSection) return;
  const { $, h, icon } = CB;
  const APPS = [['clip', 'Clipboard', 'inbox', '255,114,94'], ['notes', 'Notes', 'file', '255,178,56'], ['plan', 'Plan', 'target', '76,196,136'],
    ['budget', 'Budget', 'wallet', '74,158,255'], ['report', 'Report', 'chart', '167,139,250'], ['diary', 'Logbook', 'book', '236,112,190'], ['missed', 'Missed', 'flag', '217,119,6']];
  const app = $('#app');
  const button = (id, label, ic, tint, onclick) => h('button', { type: 'button', style: `--tint:${tint}`, dataset: { id }, 'aria-label': label, onclick }, h('i', {}, icon(ic)), h('span', {}, label));
  const compose = (on) => {
    app.classList.toggle('composing', on);
    if (on) $('#newText').focus(); else $('#newText').blur();
  };
  const dock = h('nav', { class: 'dock', 'aria-label': 'Dock' },
    APPS.map(([id, label, ic, tint]) => button(id, label, ic, tint, () => { compose(false); CB.setSection(id); paint(); })),
    h('span', { class: 'sep' }),
    button('today', 'Today', 'calendar', '110,118,142', () => { compose(false); $('#menuBtn').click(); }),
    button('new', 'New', 'plus', '30,32,44', () => {
      const open = !app.classList.contains('composing');
      if (open && CB.section !== 'clip') CB.setSection('clip');
      compose(open); paint();
    }));
  const shade = h('div', { class: 'compose-shade', onclick: () => compose(false) });
  app.append(dock);
  $('#main').append(shade);
  function paint() {
    for (const b of dock.querySelectorAll('button')) b.setAttribute('aria-current', String(b.dataset.id === CB.section));
    const m = dock.querySelector('[data-id="missed"]');
    const n = CB.missedCount || 0;
    let badge = m.querySelector('.badge');
    if (!n) { if (badge) badge.remove(); return; }
    if (!badge) { badge = h('b', { class: 'badge' }); m.firstChild.append(badge); }
    badge.textContent = n > 99 ? '99+' : String(n);
  }
  CB.on('data', paint);
  CB.on('missed', paint);
  CB.on('section', paint);
  // close the pop-up once the entry is saved (the box empties), or on Escape
  $('#composer').addEventListener('submit', () => setTimeout(() => { if (!$('#newText').value.trim()) compose(false); }, 400));
  $('#newText').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) setTimeout(() => { if (!$('#newText').value) compose(false); }, 400); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') compose(false); });
  CB.use({ id: 'dock', start: paint, stop: () => compose(false), show() {} });
  new MutationObserver(paint).observe($('#side'), { childList: true });
})();
