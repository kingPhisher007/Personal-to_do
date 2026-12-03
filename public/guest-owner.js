/* Owner side of guest access: share switch, "edited by guest" mark, history with revert, and the guest password. */
(() => {
  'use strict';
  const CB = window.CB;
  const { $, h, icon, api, toast, fail, arm, iconBtn } = CB;

  async function setVisible(it, visible) {
    try {
      await api(`/api/items/${it.id}/guest`, { method: 'PUT', body: { visible } });
      it.guest_visible = visible;
      CB.redraw();
      toast(visible ? 'The guest can now see and edit this' : 'Hidden from the guest');
    } catch (e) { fail(e); }
  }

  // Line-by-line difference: [sign, line] where sign is ' ', '-' or '+'.
  function diff(a, b) {
    const x = a.split('\n'), y = b.split('\n');
    if (x.length * y.length > 400000) return [...x.map((l) => ['-', l]), ...y.map((l) => ['+', l])];
    const t = Array.from({ length: x.length + 1 }, () => new Array(y.length + 1).fill(0));
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) t[i][j] = x[i] === y[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
    const out = [];
    let i = 0, j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { out.push([' ', x[i]]); i++; j++; }
      else if (i < x.length && (j >= y.length || t[i + 1][j] >= t[i][j + 1])) out.push(['-', x[i++]]);
      else out.push(['+', y[j++]]);
    }
    return out;
  }

  function changes(v) {
    if (v.old_text !== v.new_text) return diff(v.old_text, v.new_text);
    const was = new Set(v.old_done_lines), is = new Set(v.new_done_lines);
    return [...[...is].filter((l) => !was.has(l)).map((l) => ['+', `Ticked: ${l}`]), ...[...was].filter((l) => !is.has(l)).map((l) => ['-', `Unticked: ${l}`])];
  }

  const dlg = () => $('#dlgGuest');
  const show = (...nodes) => {
    dlg().replaceChildren(h('div', { class: 's-body' }, nodes.flat(), h('div', { class: 's-actions' }, h('button', { type: 'button', class: 'btn', onclick: () => dlg().close() }, 'Done'))));
    if (!dlg().open) dlg().showModal();
  };

  async function openHistory(it) {
    try {
      const { history } = await api(`/api/items/${it.id}/history`);
      const revert = async (v) => {
        try {
          await api(`/api/items/${it.id}/history/${v.id}/revert`, { method: 'POST' });
          toast('Reverted');
          CB.reload();
          openHistory(it);
        } catch (e) { fail(e); }
      };
      show(h('h2', {}, 'Edit history'),
        h('p', { class: 'sub' }, history.length ? 'Newest first. Revert puts the entry back to how it was just before that change, undoing later changes too.' : 'No guest changes yet.'),
        history.map((v) => h('div', { class: 'g-ver' },
          h('div', { class: 'g-head' },
            h('b', {}, v.author === 'guest' ? 'Guest edited' : 'You reverted'),
            h('span', {}, new Date(v.created_at).toLocaleString()),
            arm(h('button', { type: 'button', class: 'btn sm' }, 'Revert'), () => revert(v), 'Revert?')),
          h('pre', { class: 'g-diff' }, changes(v).map(([s, l]) => h('span', { class: s === '+' ? 'add' : s === '-' ? 'del' : '' }, `${s} ${l}\n`))))));
      if (it.guest_unseen) { it.guest_unseen = false; await api(`/api/items/${it.id}/seen`, { method: 'POST' }); CB.redraw(); }
    } catch (e) { fail(e); }
  }

  async function openSettings() {
    try {
      const s = await api('/api/guest-settings');
      const save = async (body, msg) => {
        try { await api('/api/guest-settings', { method: 'PUT', body }); toast(msg); openSettings(); } catch (e) { fail(e); }
      };
      const pw = h('input', { type: 'password', autocomplete: 'new-password', minlength: '8', placeholder: 'At least 8 characters', 'aria-label': 'Guest password' });
      show(h('h2', {}, 'Guest access'),
        h('p', { class: 'sub' }, `Log in with username "${s.username}" and the password you set here. The guest sees only entries you switch on with the eye button (${s.visible} right now).`),
        h('p', {}, h('b', {}, s.enabled ? 'Guest access is ON.' : 'Guest access is OFF.')),
        h('form', { class: 'g-form', onsubmit: (e) => { e.preventDefault(); save({ password: pw.value, enabled: true }, 'Guest password saved. Guest access is on.'); } },
          h('label', { class: 'field' }, h('span', {}, s.has_password ? 'New guest password' : 'Guest password'), pw),
          h('button', { type: 'submit', class: 'btn primary' }, s.has_password ? 'Change password' : 'Set password and turn on')),
        s.has_password ? h('button', { type: 'button', class: 'btn', onclick: () => save({ enabled: !s.enabled }, s.enabled ? 'Guest access is off' : 'Guest access is on') }, s.enabled ? 'Turn guest access off' : 'Turn guest access on') : null);
    } catch (e) { fail(e); }
  }

  CB.G = {
    pills(it) {
      return [
        it.guest_visible ? h('span', { class: 'pill' }, icon('eye', 'sm'), 'Guest') : null,
        it.guest_edited_at ? h('button', { type: 'button', class: 'pill g-pill' + (it.guest_unseen ? ' new' : ''), onclick: (e) => { e.stopPropagation(); openHistory(it); } },
          it.guest_unseen ? 'Edited by guest' : 'History') : null,
      ];
    },
    buttons: (it) => [iconBtn('eye', it.guest_visible ? 'Hide from guest' : 'Show to guest', () => setVisible(it, !it.guest_visible), 'act-more' + (it.guest_visible ? ' on' : ''))],
    menu: (it) => [
      { label: it.guest_visible ? 'Hide from guest' : 'Show to guest', icon: 'eye', onSelect: () => setVisible(it, !it.guest_visible) },
      ...(it.guest_edited_at ? [{ label: 'Edit history', icon: 'undo', onSelect: () => openHistory(it) }] : []),
    ],
  };
  CB.cmds.push(() => [{ group: 'App', icon: 'users', label: 'Guest access', run: openSettings }]);
  $('#guestBtn').append(icon('users'));
  $('#guestBtn').addEventListener('click', openSettings);
})();
