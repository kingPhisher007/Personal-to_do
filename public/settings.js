/* Slack notifications: which messages to send and when. The webhook link itself is set on the server (SLACK_WEBHOOK_URL). */
(() => {
  'use strict';
  const CB = window.CB;
  if (!CB) return;
  const { $, h, icon, api, toast, fail } = CB;

  const KINDS = [
    ['morning', 'Morning summary', "Today's plan, habits, and anything missed that waits for you."],
    ['evening', 'Evening check', 'What is still open today, before it turns into missed. Not sent when everything is done.'],
    ['overspend', 'Over budget', 'Straight away when a budget or a category goes over.'],
    ['share', 'Share link opened', 'When someone opens a link you shared.'],
  ];
  const hourLabel = (n) => `${String(n).padStart(2, '0')}:00`;

  async function open() {
    let st;
    try { st = await api('/api/slack'); } catch (e) { fail(e); return; }
    const s = { ...st.settings };
    const dlg = h('dialog', { class: 'dlg share sl-dlg', 'aria-label': 'Slack notifications' });
    const save = async (patch) => {
      try { const r = await api('/api/slack', { method: 'PUT', body: { ...s, ...patch } }); Object.assign(s, r.settings); } catch (e) { fail(e); paint(); }
    };
    const hourPick = (key) => {
      const sel = h('select', { 'aria-label': 'Time', onchange: () => save({ [key]: Number(sel.value) }) },
        Array.from({ length: 24 }, (_, i) => h('option', { value: String(i), selected: s[key] === i }, hourLabel(i))));
      return sel;
    };
    const test = (kind, label) => h('button', { type: 'button', class: 'btn sm', disabled: !st.connected, onclick: async (e) => {
      e.target.disabled = true;
      try { await api('/api/slack/test', { method: 'POST', body: { kind } }); toast('Sent. Check Slack.'); } catch (x) { fail(x); } finally { e.target.disabled = false; }
    } }, label);

    function paint() {
      const status = st.connected
        ? h('p', { class: 'sl-status ok' }, icon('check', 'sm'), `Connected. Times follow ${st.tz}.`)
        : h('div', { class: 'sl-status off' },
          h('p', {}, h('b', {}, st.configured ? 'The webhook link on the server does not look like a Slack link.' : 'Not connected yet.')),
          h('ol', {},
            h('li', {}, 'In Slack, create an app at api.slack.com/apps (From scratch), turn on Incoming Webhooks, and add one for the channel you want.'),
            h('li', {}, 'Copy the webhook link (it starts with https://hooks.slack.com/).'),
            h('li', {}, 'On Render, open the ClipMate service, go to Environment, and add SLACK_WEBHOOK_URL with that link. Save; the app restarts.')));
      const rows = KINDS.map(([key, label, help]) => {
        const sw = h('input', { type: 'checkbox', role: 'switch', checked: !!s[key], onchange: () => save({ [key]: sw.checked }) });
        return h('div', { class: 'sl-row' },
          h('label', { class: 'sl-lbl' }, sw, h('span', {}, h('b', {}, label), h('small', {}, help))),
          key === 'morning' ? hourPick('morningHour') : key === 'evening' ? hourPick('eveningHour') : null);
      });
      dlg.replaceChildren(h('div', { class: 's-body' },
        h('h2', {}, icon('bell'), 'Slack notifications'),
        status,
        h('div', { class: 'sl-rows' }, rows),
        h('p', { class: 'muted tiny' }, "On Render's free plan the app sleeps when nobody uses it. A timed message then goes out the next time it wakes up during that part of the day."),
        h('div', { class: 'wd-actions' }, test('', 'Send a test'), test('morning', 'Send the morning summary now'),
          h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'btn primary', onclick: () => dlg.close() }, 'Done'))));
    }
    paint();
    dlg.addEventListener('close', () => dlg.remove());
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    document.body.append(dlg);
    dlg.showModal();
  }

  const b = $('#slackBtn');
  if (b) { b.append(icon('bell')); b.addEventListener('click', open); }
  CB.cmds.push(() => [{ group: 'App', icon: 'bell', label: 'Slack notifications', run: open }]);
})();
