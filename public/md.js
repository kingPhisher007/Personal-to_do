/* A small, safe Markdown reader: builds page elements one by one, never inserts raw HTML. */
(() => {
  'use strict';
  const CB = window.CB;
  if (!CB) return;
  const { h } = CB;

  const INLINE = /(`[^`]+`)|(\*\*[^*]+\*\*|__[^_]+__)|(\*[^*\s][^*]*\*)|(~~[^~]+~~)|\[([^\]]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<)]+)/g;
  const link = (url, label) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer nofollow' }, label);
  function inline(s) {
    const out = [];
    let at = 0;
    for (const m of s.matchAll(INLINE)) {
      if (m.index > at) out.push(s.slice(at, m.index));
      if (m[1]) out.push(h('code', {}, m[1].slice(1, -1)));
      else if (m[2]) out.push(h('strong', {}, inline(m[2].slice(2, -2))));
      else if (m[3]) out.push(h('em', {}, inline(m[3].slice(1, -1))));
      else if (m[4]) out.push(h('del', {}, inline(m[4].slice(2, -2))));
      else if (m[5]) out.push(/^(https?:|mailto:)/i.test(m[6]) ? link(m[6], m[5]) : m[5]);
      else out.push(link(m[7], m[7]));
      at = m.index + m[0].length;
    }
    if (at < s.length) out.push(s.slice(at));
    return out;
  }

  const ITEM = /^(\s*)([-*+]|\d{1,3}[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/;
  const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

  CB.markdown = (src) => {
    const lines = String(src || '').replace(/\r\n?/g, '\n').split('\n');
    const root = h('div', { class: 'md' });
    let i = 0;
    const special = (l) => /^\s*(```|~~~)|^ {0,3}#{1,6}\s|^\s*>|^\s*\|.*\|\s*$|^\s*([-*_])(\s*\2){2,}\s*$/.test(l) || ITEM.test(l);
    while (i < lines.length) {
      const l = lines[i];
      let m;
      if (!l.trim()) { i++; continue; }
      if ((m = l.match(/^\s*(```|~~~)/))) {
        const code = [];
        for (i++; i < lines.length && !lines[i].trim().startsWith(m[1]); i++) code.push(lines[i]);
        i++;
        root.append(h('pre', {}, h('code', {}, code.join('\n'))));
      } else if ((m = l.match(/^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/))) { root.append(h(`h${m[1].length}`, {}, inline(m[2]))); i++; }
      else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { root.append(h('hr')); i++; }
      else if (/^\s*>/.test(l)) {
        const q = [];
        for (; i < lines.length && /^\s*>/.test(lines[i]); i++) q.push(lines[i].replace(/^\s*>\s?/, ''));
        root.append(h('blockquote', {}, inline(q.join(' '))));
      } else if (/^\s*\|.*\|\s*$/.test(l)) {
        const rows = [];
        for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) rows.push(lines[i]);
        const headed = rows.length > 1 && /^[\s|:-]+$/.test(rows[1]);
        const tr = (r, tag) => h('tr', {}, cells(r).map((c) => h(tag, {}, inline(c))));
        root.append(h('div', { class: 'md-table' }, h('table', {}, headed ? h('thead', {}, tr(rows[0], 'th')) : null, h('tbody', {}, rows.slice(headed ? 2 : 0).map((r) => tr(r, 'td'))))));
      } else if (ITEM.test(l)) {
        const stack = [];
        for (; i < lines.length && (m = lines[i].match(ITEM)); i++) {
          const ind = m[1].length;
          const ordered = /\d/.test(m[2]);
          while (stack.length && ind < stack[stack.length - 1].ind) stack.pop();
          if (!stack.length || ind > stack[stack.length - 1].ind + 1) {
            const list = h(ordered ? 'ol' : 'ul');
            const parent = stack.length ? stack[stack.length - 1].list.lastElementChild : root;
            parent.append(list);
            stack.push({ ind, list });
          }
          const box = m[3] === undefined ? null : h('span', { class: 'md-box' + (m[3] === ' ' ? '' : ' on'), role: 'img', 'aria-label': m[3] === ' ' ? 'not done' : 'done' }, m[3] === ' ' ? '' : '✓');
          stack[stack.length - 1].list.append(h('li', { class: box ? 'md-task' : null }, box, inline(m[4])));
        }
      } else {
        const p = [l];
        for (i++; i < lines.length && lines[i].trim() && !special(lines[i]); i++) p.push(lines[i]);
        root.append(h('p', {}, p.flatMap((x, n) => (n ? [h('br'), ...inline(x)] : inline(x)))));
      }
    }
    return root;
  };
})();
