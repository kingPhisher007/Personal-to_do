'use strict';
/* Reads a Markdown (or plain text) file and works out what is in it: goals, budgets, tasks, habits,
 * week notes, logbook days, notes and checklists. Pure functions: nothing here touches the database.
 * It is forgiving on purpose. Whatever it cannot place is reported as a warning, never silently invented. */

const KINDS = ['goal', 'budget', 'tasks', 'habits', 'week', 'logbook', 'note', 'checklist', 'clipboard'];

/* ---------- dates ---------- */
const toT = (s) => Date.parse(`${s}T00:00:00Z`);
const fmt = (t) => new Date(t).toISOString().slice(0, 10);
const addDays = (s, n) => fmt(toT(s) + n * 864e5);
const dowMon = (s) => (new Date(toT(s)).getUTCDay() + 6) % 7;
const monday = (s) => addDays(s, -dowMon(s));
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DOW = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DOW_WORD = '(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)';
const MON_WORD = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

function makeDay(y, m, d) {
  const t = Date.UTC(y, m - 1, d);
  const x = new Date(t);
  return y >= 1970 && y <= 2200 && x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? fmt(t) : null;
}

// The whole string must be a date. `lean` says which year to pick when none is written: 'future' or 'past'.
function parseDate(str, today, lean = 'future') {
  let s = String(str || '').trim().toLowerCase().replace(/[,.]/g, ' ').replace(/(\d)(st|nd|rd|th)\b/g, '$1').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (s === 'today') return today;
  if (s === 'tomorrow') return addDays(today, 1);
  if (s === 'yesterday') return addDays(today, -1);
  if (s === 'next week') return addDays(monday(today), 7);
  if (s === 'weekend' || s === 'this weekend') return dowMon(today) === 6 ? today : addDays(monday(today), 5);
  if (s === 'next weekend') return addDays(monday(today), 12);
  const wd = s.match(new RegExp(`^(next )?(${DOW_WORD})$`));
  if (wd) {
    let n = (DOW.indexOf(wd[2].slice(0, 3)) - dowMon(today) + 7) % 7;
    if (wd[1] && n === 0) n = 7;
    return addDays(today, n);
  }
  s = s.replace(new RegExp(`^${DOW_WORD} `), '');
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return makeDay(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); // day first, as written in Ghana
  if (m) return makeDay(+m[3], +m[2], +m[1]);
  let d, mon, y;
  m = s.match(new RegExp(`^(\\d{1,2}) (${MON_WORD})(?: (\\d{4}))?$`));
  if (m) { d = +m[1]; mon = m[2]; y = m[3]; } else {
    m = s.match(new RegExp(`^(${MON_WORD}) (\\d{1,2})(?: (\\d{4}))?$`));
    if (!m) return null;
    mon = m[1]; d = +m[2]; y = m[3];
  }
  const mi = MON.indexOf(mon.slice(0, 3)) + 1;
  if (y) return makeDay(+y, mi, d);
  const yr = +today.slice(0, 4);
  let out = makeDay(yr, mi, d);
  if (!out) return null;
  if (lean === 'future' && toT(out) < toT(today) - 180 * 864e5) out = makeDay(yr + 1, mi, d);
  if (lean === 'past' && toT(out) > toT(today)) out = makeDay(yr - 1, mi, d);
  return out;
}

/* ---------- durations ---------- */
const DUR = '(?:half(?: a)? day|(?:whole|full|a|one) day|\\d+\\s?h(?:ours?|rs?)?\\s?\\d{1,2}\\s?(?:m(?:in(?:ute)?s?)?)?|\\d+(?:\\.\\d+)?\\s?(?:minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|wks?))';

function durMins(s, dayMins, perWeek) {
  s = s.toLowerCase().trim();
  if (/^half/.test(s)) return Math.round(dayMins / 2);
  if (/^(whole|full|a|one) day$/.test(s)) return dayMins;
  let m = s.match(/^(\d+)\s?h(?:ours?|rs?)?\s?(\d{1,2})\s?(?:m(?:in(?:ute)?s?)?)?$/);
  if (m) return +m[1] * 60 + +m[2];
  m = s.match(/^(\d+(?:\.\d+)?)\s?([a-z]+)$/);
  if (!m) return null;
  const n = +m[1], u = m[2][0];
  const v = u === 'm' ? n : u === 'h' ? n * 60 : u === 'd' ? n * dayMins : n * perWeek * dayMins;
  return Math.round(v);
}

// "Shell scripting (3h)", "Docker - 2 days", "Gym 1h" -> { title, mins }
function splitDuration(str, dayMins = 480, perWeek = 5) {
  const s = str.trim();
  const tries = [
    new RegExp(`^(.*?)\\s*[([]\\s*(?:~|about )?(${DUR})\\s*[)\\]]$`, 'i'),
    new RegExp(`^(.*?)(?:\\s*[-–—:|,]\\s*|\\s+(?:for\\s+)?)(?:~|about )?(${DUR})$`, 'i'),
  ];
  for (const re of tries) {
    const m = s.match(re);
    if (m && m[1].trim()) {
      const mins = durMins(m[2], dayMins, perWeek);
      if (mins) return { title: m[1].replace(/[\s\-–—:|,]+$/, '').trim(), mins };
    }
  }
  return { title: s, mins: null };
}

/* ---------- days of the week ---------- */
function parseMask(str) {
  const s = String(str || '').toLowerCase().trim().replace(/\bonly\b/g, '').trim();
  if (!s) return null;
  if (/^(every ?day|daily|all (week|days))$/.test(s)) return 127;
  if (/^(week ?days|workdays|monday to friday)$/.test(s)) return 31;
  if (/^weekends?( too)?$/.test(s)) return 96;
  let mask = 0;
  for (const part of s.replace(/\bevery\b/g, '').split(/\s*(?:,|&|\+|\/|\band\b)\s*|\s+(?!to\b|-)(?<!\bto\s)(?<!-\s)/).filter(Boolean)) {
    const r = part.match(new RegExp(`^(${DOW_WORD})s?(?:\\s*(?:-|–|to)\\s*(${DOW_WORD})s?)?$`));
    if (!r) return null;
    const a = DOW.indexOf(r[1].slice(0, 3));
    const b = r[2] ? DOW.indexOf(r[2].slice(0, 3)) : a;
    for (let i = a; ; i = (i + 1) % 7) { mask |= 1 << i; if (i === b) break; }
  }
  return mask || null;
}
function maskWords(mask) {
  if (mask === 127) return 'every day';
  if (mask === 31) return 'weekdays';
  if (mask === 96) return 'weekends';
  return DOW.filter((_, i) => (mask >> i) & 1).map((d) => d[0].toUpperCase() + d.slice(1)).join(', ');
}

/* ---------- money ---------- */
const CUR = '(?:gh\\s?[₵¢c]|ghs|[₵¢]|cedis?)';
function parseMoney(s) {
  const m = String(s || '').trim().match(new RegExp(`^${CUR}?\\s*(\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)\\s*${CUR}?$`, 'i'));
  if (!m) return null;
  const n = Math.round(Number(m[1].replace(/,/g, '')) * 100) / 100;
  return n <= 1e9 ? n : null;
}
// "Food: GH₵600", "Food - 600", "Food (600)", "Food 600" -> { name, amount }
function splitMoney(str) {
  const re = new RegExp(`^(.*?)(?:\\s*[:=|\\-–—]\\s*|\\s+\\(\\s*|\\s+)((?:${CUR}\\s*)?\\d[\\d,]*(?:\\.\\d+)?(?:\\s*${CUR})?)\\s*\\)?$`, 'i');
  const m = str.trim().match(re);
  if (m) { const amount = parseMoney(m[2]); if (amount != null && m[1].trim()) return { name: m[1].trim(), amount }; }
  return { name: str.trim().replace(/\s*[:=\-–—]$/, ''), amount: null };
}
const cedis = (n) => `GH₵${n.toLocaleString('en-GB', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

/* ---------- reading the lines ---------- */
const plain = (s) => String(s)
  .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/\[([^\]]+)\]\((?:[^()]|\([^()]*\))*\)/g, '$1')
  .replace(/(\*\*|__)(.+?)\1/g, '$2')
  .replace(/(^|[\s(])[*_]([^*_]+)[*_](?=$|[\s).,:;!?])/g, '$1$2')
  .replace(/~~(.+?)~~/g, '$1')
  .replace(/`([^`]*)`/g, '$1')
  .trim();

function tokenize(md) {
  const out = [];
  let fence = null;
  for (const raw of md.split('\n')) {
    const f = raw.match(/^\s*(```+|~~~+)/);
    if (fence) { out.push({ t: 'code', raw }); if (f && f[1].startsWith(fence)) fence = null; continue; }
    if (f) { fence = f[1].slice(0, 3); out.push({ t: 'code', raw }); continue; }
    let m;
    if (!raw.trim()) out.push({ t: 'blank', raw });
    else if ((m = raw.match(/^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/))) out.push({ t: 'h', level: m[1].length, text: plain(m[2]), raw });
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(raw)) out.push({ t: 'rule', raw });
    else if ((m = raw.match(/^(\s*)(?:[-*+•]|\d{1,3}[.)])\s+(?:\[([ xX])\]\s*)?(.*)$/))) out.push({ t: 'li', indent: m[1].replace(/\t/g, '    ').length, check: m[2] === undefined ? null : m[2] !== ' ', text: plain(m[3]), raw });
    else if ((m = raw.match(/^\s*\[([ xX])\]\s+(.*)$/))) out.push({ t: 'li', indent: 0, check: m[1] !== ' ', text: plain(m[2]), raw });
    else if (/^\s*\|.*\|\s*$/.test(raw)) {
      if (/^\s*\|[\s:|-]+\|\s*$/.test(raw)) { const p = out[out.length - 1]; if (p && p.t === 'row') p.header = true; continue; }
      out.push({ t: 'row', cells: raw.trim().slice(1, -1).split('|').map((c) => plain(c)), raw });
    } else out.push({ t: 'p', text: plain(raw.replace(/^\s*>\s?/, '')), raw });
  }
  return out;
}

// Give every table row the names of its columns.
function labelTables(tokens) {
  let head = null;
  for (const k of tokens) {
    if (k.t !== 'row') { head = null; continue; }
    if (k.header) { head = k.cells.map((c) => c.toLowerCase()); continue; }
    k.head = head || [];
  }
  return tokens;
}
const col = (row, re) => { const i = row.head.findIndex((h) => re.test(h)); return i >= 0 ? (row.cells[i] || '').trim() : ''; };
const keyValue = (s) => { const m = s.match(/^([A-Za-z][A-Za-z ]{1,24}?)\s*[:=]\s*(.*)$/); return m ? [m[1].trim().toLowerCase(), m[2].trim()] : null; };
const raws = (tokens) => tokens.map((k) => k.raw).join('\n').replace(/^\n+|\s+$/g, '');

/* ---------- splitting a file into blocks ---------- */
const PREFIX = /^(goal|budget|tasks|task list|to-?do(?: list)?|habits|routine|week|weekly plan|logbook|log book|diary|journal|note|checklist|check list|clipboard)(?:\s*(?:[:|]|\s[-–—])\s*(.*)|\s+(of\s+.+|for\s+.+))?$/i;
const KIND_OF = (w) => {
  w = w.toLowerCase();
  if (w.startsWith('goal')) return 'goal';
  if (w.startsWith('budget')) return 'budget';
  if (/^(task|to)/.test(w)) return 'tasks';
  if (/^(habit|routine)/.test(w)) return 'habits';
  if (w.startsWith('week')) return 'week';
  if (/^(log|diary|journal)/.test(w)) return 'logbook';
  if (w.startsWith('note')) return 'note';
  if (w.startsWith('check')) return 'checklist';
  return 'clipboard';
};
function readPrefix(text) {
  const m = text.match(PREFIX);
  if (!m) return null;
  const kind = KIND_OF(m[1]);
  let title = (m[2] || m[3] || '').trim();
  // "Budget for December" keeps its words; "Note: x" keeps x
  return { kind, title };
}

function guessKind(tokens, title, today) {
  const text = tokens.map((k) => k.raw).join('\n');
  const head = `${title}\n${tokens.filter((k) => k.t === 'h').map((k) => k.text).join('\n')}`;
  const items = tokens.filter((k) => k.t === 'li');
  const checks = items.filter((k) => k.check !== null);
  const dated = tokens.filter((k) => k.t === 'h' && parseDate(k.text, today));
  const money = /\bbudget\b|\bsavings?\b|\bexpenses?\b|\bspending\b/i.test(head + '\n' + text) && (text.match(new RegExp(`${CUR}\\s*\\d|(?:total|savings?|income|salary)\\W{0,4}\\d|\\|\\s*\\d+(?:\\.\\d+)?\\s*\\|`, 'gi')) || []).length >= 2;
  if (money) return 'budget';
  if (dated.length && checks.length === 0 && items.length < tokens.filter((k) => k.t === 'p').length + 1) return 'logbook';
  if (/\bhabits?\b|\broutine\b/i.test(head)) return 'habits';
  if (/\bgoals?\b|roadmap|\blearn|\bstudy|syllabus|curriculum|course|\bphase\b|\bmodule\b|training|\bweek \d/i.test(head) && (items.length || tokens.some((k) => k.t === 'h' && k.level > 1))) return 'goal';
  if (checks.length >= 2 && checks.length >= items.length * 0.6) return dated.length ? 'tasks' : 'checklist';
  if (/\bto-?do\b|\btasks?\b/i.test(head) && items.length) return 'tasks';
  return 'note';
}

function splitBlocks(tokens, { force, hint, fileTitle, fm, today }) {
  const first = tokens.findIndex((k) => k.t !== 'blank');
  const lead = tokens[first] && tokens[first].t === 'h' && tokens[first].level === 1 ? tokens[first] : null;
  const one = (kind, explicit) => {
    let body = tokens;
    let title = fm.title || '';
    if (lead) {
      const p = readPrefix(lead.text);
      title = title || (p ? p.title : lead.text);
      body = tokens.slice(first + 1);
    }
    return [{ kind, title: title || fileTitle, titled: !!(title), tokens: body, all: tokens, explicit }];
  };
  if (force) return one(force, true);

  const starts = [];
  tokens.forEach((k, i) => { if (k.t === 'h' && k.level === 1) { const p = readPrefix(k.text); if (p) starts.push({ i, ...p }); } });
  if (!starts.length) {
    const fmKind = fm.type ? KIND_OF(String(fm.type)) : null;
    const kind = fmKind || hint || guessKind(tokens, lead ? lead.text : fileTitle, today);
    return one(kind, !!fmKind);
  }
  const blocks = [];
  const before = tokens.slice(0, starts[0].i);
  if (before.some((k) => k.t === 'li' || k.t === 'p' || k.t === 'row')) blocks.push({ kind: 'note', title: fileTitle, tokens: before, all: before });
  starts.forEach((s, n) => {
    const part = tokens.slice(s.i + 1, n + 1 < starts.length ? starts[n + 1].i : tokens.length);
    blocks.push({ kind: s.kind, title: s.title, titled: !!s.title, tokens: part, all: [tokens[s.i], ...part], explicit: true, headText: tokens[s.i].text });
  });
  return blocks;
}

/* ---------- goals ---------- */
const NOTE_HEAD = /^(notes?|resources?|overview|about|why|links|references?|description|summary|introduction)\b/i;

function readGoal(b, ctx) {
  const warnings = [];
  let dayMins = ctx.dayMins;
  let start = ctx.today;
  let length = null;
  let mask = 31;
  const notes = [];
  const meta = (k, v) => {
    if (/^(start|starts|start date|from|begin)$/.test(k)) { const d = parseDate(v, ctx.today); if (d) start = d; else warnings.push(`Start date "${v}" was not understood; using today.`); return true; }
    if (/^(per day|time per day|daily|daily time|hours per day)$/.test(k)) { const x = durMins(v.replace(/\s*(a|per) day$/i, ''), ctx.dayMins, 5) || (/^\d+(\.\d+)?$/.test(v) ? Math.round(+v * 60) : null); if (x >= 30 && x <= 1440) dayMins = x; else warnings.push(`Time per day "${v}" was not understood.`); return true; }
    if (/^(days|study days|on)$/.test(k)) { const x = parseMask(v); if (x) { mask = x; return true; } if (/^\d+$/.test(v)) { length = +v; return true; } return false; }
    if (/^(length|duration|lasts|goal length)$/.test(k)) { const m = v.match(/^(\d+)\s*(days?|weeks?|months?)?$/i); if (m) { length = +m[1] * (/^w/i.test(m[2] || '') ? 7 : /^mo/i.test(m[2] || '') ? 30 : 1); return true; } return false; }
    return false;
  };
  for (const [k, v] of Object.entries(ctx.fm)) meta(k, v);

  // meta lines sit above the first heading; read them first so "per day" applies to every part
  const body = [];
  let seenHead = false;
  for (const k of b.tokens) {
    if (k.t === 'h') seenHead = true;
    if (!seenHead && (k.t === 'p' || (k.t === 'li' && k.check === null))) { const kv = keyValue(k.text); if (kv && meta(kv[0], kv[1])) continue; }
    body.push(k);
  }
  const perWeek = mask.toString(2).replace(/0/g, '').length;
  const heads = body.filter((k) => k.t === 'h').map((k) => k.level);
  const top = heads.length ? Math.min(...heads) : 0;

  // sections: what comes before the first heading, then one per top heading
  const sections = [{ head: null, tokens: [] }];
  for (const k of body) {
    if (k.t === 'h' && k.level === top) sections.push({ head: k.text, tokens: [] });
    else sections[sections.length - 1].tokens.push(k);
  }

  const parts = [];
  const addPart = (rawTitle, grp, done, fallback) => {
    const sp = splitDuration(rawTitle, dayMins, perWeek);
    if (!sp.title) return null;
    const p = { title: sp.title.slice(0, 200), mins: Math.max(5, sp.mins || fallback || dayMins), grp: grp ? grp.slice(0, 80) : null, done: !!done, timed: !!(sp.mins || fallback), subs: [] };
    parts.push(p);
    return p;
  };

  for (const s of sections) {
    const sh = s.head ? splitDuration(s.head, dayMins, perWeek) : null;
    if (sh && NOTE_HEAD.test(sh.title)) { notes.push(`${sh.title}\n${raws(s.tokens)}`); continue; }
    const hasItems = s.tokens.some((k) => k.t === 'li' || (k.t === 'row' && !k.header));
    if (s.head && !hasItems && !s.tokens.some((k) => k.t === 'h')) {
      addPart(s.head, null, false);
      const extra = raws(s.tokens).trim();
      if (extra) notes.push(`${sh.title}\n${extra}`);
      continue;
    }
    let grp = sh ? sh.title : null;
    let base = null;
    let last = null;
    let pendingHead = null; // a smaller heading with no list under it is a part of its own
    const flushHead = () => { if (pendingHead) { addPart(pendingHead, sh ? sh.title : null, false); pendingHead = null; } };
    for (const k of s.tokens) {
      if (k.t === 'h') { flushHead(); pendingHead = k.text; grp = splitDuration(k.text, dayMins, perWeek).title; base = null; last = null; continue; }
      if (k.t === 'li') {
        pendingHead = null;
        if (base === null || k.indent < base) base = k.indent;
        if (k.indent > base + 1 && last) { last.subs.push(k.text); continue; }
        const kv = keyValue(k.text);
        if (!s.head && kv && meta(kv[0], kv[1])) continue;
        last = addPart(k.text, grp, k.check === true);
      } else if (k.t === 'row' && !k.header) {
        pendingHead = null;
        const name = col(k, /part|topic|task|title|name|what|item|module|subject/) || k.cells[0];
        const time = col(k, /time|duration|length|days|hours/);
        const t = time ? (durMins(time, dayMins, perWeek) || (/^\d+$/.test(time) ? +time * (k.head.some((h) => /hour/.test(h)) ? 60 : dayMins) : null)) : null;
        last = addPart(name, grp, false, t);
      } else if (k.t === 'p') {
        const kv = keyValue(k.text);
        if (!(kv && meta(kv[0], kv[1]))) notes.push(k.text);
      } else if (k.t === 'code') notes.push(k.raw);
    }
    flushHead();
  }
  const subNotes = parts.filter((p) => p.subs.length).map((p) => `${p.title}: ${p.subs.join('; ')}`);
  let noteText = [...notes, ...subNotes].join('\n').trim();
  if (noteText.length > 4000) { noteText = noteText.slice(0, 3990) + '\n(cut)'; warnings.push('The notes were too long for a goal and were cut. Import the file as a note too if you want all of it.'); }
  if (!parts.length) return { error: 'No parts found. List them with "- " bullets or "## " headings.', warnings };

  const title = (b.title || 'Goal').slice(0, 200);
  // how long it takes if parts are laid one after another on the chosen days
  let day = start, free = dayMins, guard = 0;
  const has = (d) => (mask >> dowMon(d)) & 1;
  while (!has(day)) day = addDays(day, 1);
  const next = () => { do day = addDays(day, 1); while (!has(day) && guard++ < 5000); free = dayMins; };
  for (const p of parts) {
    let rem = p.mins;
    if (rem <= dayMins && free < rem) next();
    if (rem > dayMins && free < dayMins) next();
    while (rem > 0 && guard++ < 5000) { if (free <= 0) next(); const take = Math.min(rem, free); rem -= take; free -= take; }
  }
  const need = Math.round((toT(day) - toT(start)) / 864e5) + 1;
  if (need > 366) return { error: `These parts need about ${need} days, more than a goal can hold (366). Shorten the times or split the file into two goals.`, warnings };
  if (length != null && (length < 1 || length > 366)) { warnings.push('The goal length was out of range, so it was worked out from the parts.'); length = null; }
  if (length != null && need > length) warnings.push(`The parts need about ${need} days but the length says ${length}. The goal will show as running late.`);
  const untimed = parts.filter((p) => !p.timed).length;
  if (untimed) warnings.push(`${untimed} part(s) have no time written, so each gets one full day (${hm(dayMins)}). Add times like (3h) or (2d) to change that.`);
  return { data: { title, start, days: length, estimate: need, dayMins, mask, notes: noteText, parts }, warnings };
}
const hm = (m) => (m < 60 ? `${m}m` : m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`);

/* ---------- budget ---------- */
function readBudget(b, ctx) {
  const warnings = [];
  const d = { name: b.titled ? b.title : '', period: null, start: null, total: null, savings: 0, cats: [], spend: [], income: [] };
  if (/^(for|of)\s/i.test(d.name)) d.name = d.name.replace(/^(for|of)\s+/i, '');
  const meta = (k, v) => {
    if (/^(period|type of budget)$/.test(k) || (k === 'type' && /week|month|year/i.test(v))) { const m = v.match(/week|month|year/i); if (m) d.period = m[0].toLowerCase(); return !!m; }
    if (/^(start|starts|start date|start day|from)$/.test(k)) { const x = parseDate(v, ctx.today); if (x) d.start = x; else warnings.push(`Start date "${v}" was not understood.`); return true; }
    if (/^(total|total money|money|amount|budget|total income|income|salary|money i have|available)$/.test(k)) { const n = parseMoney(v); if (n != null) { d.total = n; return true; } return false; }
    if (/^(savings?|save|to save|set aside)$/.test(k)) { const n = parseMoney(v); if (n != null) { d.savings = n; return true; } return false; }
    if (/^(name|title)$/.test(k) && v) { d.name = v; return true; }
    return false;
  };
  for (const [k, v] of Object.entries(ctx.fm)) meta(k, v);

  const addCat = (name, limit) => {
    name = name.replace(/\s*[:\-–—]$/, '').trim().slice(0, 60);
    if (!name || /^(total|sum|subtotal)$/i.test(name)) return;
    if (/^savings?$/i.test(name) && limit != null) { d.savings = limit; return; }
    const have = d.cats.find((c) => c.name.toLowerCase() === name.toLowerCase());
    if (have) { if (limit != null) have.limit = limit; return; }
    if (d.cats.length >= 40) return warnings.push(`Too many categories; "${name}" was left out.`);
    d.cats.push({ name, limit });
  };
  // a spending or money-in line in any order: date, amount, category, note
  const readMoneyLine = (pieces, piped = false) => {
    const r = { day: null, amount: null, cat: '', note: '' };
    const rest = [];
    for (let p of pieces.map((x) => x.trim()).filter(Boolean)) {
      const par = p.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
      if (par) { const dd = parseDate(par[2], ctx.today, 'past'); if (dd) { r.day = dd; p = par[1]; } else if (d.cats.some((c) => c.name.toLowerCase() === par[2].toLowerCase())) { r.cat = par[2]; p = par[1]; } }
      if (!p) continue;
      const day = !r.day && parseDate(p, ctx.today, 'past');
      if (day) { r.day = day; continue; }
      const n = r.amount == null ? parseMoney(p) : null;
      if (n != null) { r.amount = n; continue; }
      const cat = !r.cat && d.cats.find((c) => c.name.toLowerCase() === p.toLowerCase());
      if (cat) { r.cat = cat.name; continue; }
      rest.push(p);
    }
    if (!r.cat && piped && rest.length >= 2) r.cat = rest.shift();
    if (r.amount == null) for (let i = 0; i < rest.length; i++) { const s = splitMoney(rest[i]); if (s.amount != null) { r.amount = s.amount; rest[i] = s.name; break; } }
    r.note = rest.join(', ').slice(0, 300);
    return r;
  };
  const pieces = (s) => s.split(/\s*\|\s*|\s+[-–—]\s+|:\s+|\s*;\s*/);

  let mode = '';
  const spendRows = [];
  for (const k of b.tokens) {
    if (k.t === 'h') {
      const t = k.text.toLowerCase();
      mode = /money in|income|received|earning/.test(t) ? 'income' : /categor|limit|allocation|envelope|plan/.test(t) ? 'cats' : /spen[dt]|expense|transaction|purchase|log/.test(t) ? 'spend' : /saving/.test(t) ? 'savings' : 'cats';
      continue;
    }
    if (k.t === 'row') {
      if (k.header) continue;
      const hasHead = k.head.length > 0;
      const dateCol = hasHead && k.head.some((x) => /date|day|when/.test(x));
      const m = mode === 'income' ? 'income' : mode === 'spend' || (dateCol && mode !== 'cats') ? 'spend' : 'cats';
      if (m === 'cats') {
        const name = (hasHead && col(k, /categor|name|item|what|expense/)) || k.cells[0];
        const lim = (hasHead && col(k, /limit|budget|amount|allocat|cost|planned/)) || k.cells[1] || '';
        const n = parseMoney(lim);
        if (/^(income|salary|total income|money|total budget)$/i.test(name) && n != null) d.total = n; else addCat(name, n);
      } else if (hasHead) {
        const r = { day: parseDate(col(k, /date|day|when/), ctx.today, 'past'), amount: parseMoney(col(k, /amount|cost|price|spent|money|value/)), cat: col(k, /categor|type/), note: col(k, /note|item|desc|what|detail|from|source/).slice(0, 300) };
        spendRows.push({ ...r, m, raw: k.raw });
      } else spendRows.push({ ...readMoneyLine(k.cells), m, raw: k.raw });
      continue;
    }
    if (k.t !== 'li' && k.t !== 'p') continue;
    const kv = keyValue(k.text);
    if ((mode === '' || mode === 'savings' || mode === 'cats') && kv && meta(kv[0], kv[1])) continue;
    if (mode === 'spend' || mode === 'income') {
      const r = readMoneyLine(pieces(k.text), mode === 'spend' && k.text.split('|').length >= 3);
      if (r.amount != null || k.t === 'li') spendRows.push({ ...r, m: mode, raw: k.raw });
    } else if (mode === 'savings') {
      const n = splitMoney(k.text).amount ?? parseMoney(k.text);
      if (n != null) d.savings = n; else warnings.push(`Not understood: ${k.text}`);
    } else {
      const s = splitMoney(k.text);
      if (s.amount != null || k.t === 'li') addCat(s.name, s.amount);
      else if (mode === 'cats') warnings.push(`Not understood: ${k.text}`);
    }
  }

  // income lines with no date, in a file that gives no total, are the money you start with
  if (d.total == null) {
    const start = spendRows.filter((r) => r.m === 'income' && !r.day && r.amount != null);
    if (start.length) { d.total = start.reduce((a, r) => a + r.amount, 0); for (const r of start) spendRows.splice(spendRows.indexOf(r), 1); warnings.push(`Total taken from your income lines: ${cedis(d.total)}.`); }
  }
  const dates = spendRows.map((r) => r.day).filter(Boolean).sort();
  if (!d.period) d.period = /\byear|annual/i.test(`${b.headText || ''} ${d.name}`) ? 'year' : /\bweek/i.test(`${b.headText || ''} ${d.name}`) ? 'week' : 'month';
  d.startGiven = !!d.start;
  if (!d.start) d.start = dates.length && dates[0] < ctx.today ? dates[0] : ctx.today;
  for (const r of spendRows) {
    if (r.amount == null || r.amount <= 0) { warnings.push(`Skipped, no amount: ${r.raw.trim().slice(0, 90)}`); continue; }
    if (r.m === 'spend' && r.cat) addCat(r.cat, null);
    (r.m === 'income' ? d.income : d.spend).push({ day: r.day, amount: r.amount, cat: r.cat.slice(0, 60), note: r.note });
  }
  d.totalGiven = d.total != null;
  if (d.total == null) {
    const sum = d.cats.reduce((a, c) => a + (c.limit || 0), 0);
    d.total = Math.round((sum + d.savings) * 100) / 100;
    if (d.total > 0) warnings.push(`No total written, so it is your category limits plus savings: ${cedis(d.total)}.`);
  }
  if (!d.cats.length && !d.spend.length && !d.income.length && !d.total) return { error: 'No amounts found. Write a line like "Total: 2500" and list categories as "- Food: 600".', warnings };
  const limits = d.cats.reduce((a, c) => a + (c.limit || 0), 0);
  if (d.totalGiven && limits > d.total - d.savings + 0.001) warnings.push(`Category limits (${cedis(limits)}) add up to more than you can spend (${cedis(Math.max(0, d.total - d.savings))}).`);
  d.name = d.name.slice(0, 120);
  return { data: d, warnings };
}

/* ---------- tasks, habits, week notes ---------- */
function readTaskLine(text, day, ctx) {
  let s = text;
  let when = day;
  let m = s.match(/\s*(?:@|\bdue:?\s*)(\d{4}-\d{2}-\d{2}|today|tomorrow|[a-z]{3,9}day|mon|tue|wed|thu|fri|sat|sun)\b/i);
  if (m) { const d = parseDate(m[1], ctx.today); if (d) { when = d; s = (s.slice(0, m.index) + s.slice(m.index + m[0].length)).trim(); } }
  m = s.match(/\s*[([]([^()[\]]+)[)\]]\s*$/);
  if (m) { const d = parseDate(m[1], ctx.today); if (d) { when = d; s = s.slice(0, m.index).trim(); } }
  const sp = splitDuration(s, ctx.dayMins, 5);
  return { title: sp.title.slice(0, 500), mins: sp.mins ? Math.min(1440, Math.max(5, sp.mins)) : null, day: when };
}

// Inside "Week of ...", a weekday name means that day of that week.
function dayWord(text, ctx) {
  const m = ctx.weekStart && text.trim().toLowerCase().match(new RegExp(`^(${DOW_WORD})$`));
  return m ? addDays(ctx.weekStart, DOW.indexOf(m[1].slice(0, 3))) : parseDate(text, ctx.today);
}

function readTasks(tokens, ctx, warnings, startDay) {
  const tasks = [];
  let day = startDay;
  let base = null;
  let ignored = 0;
  for (const k of tokens) {
    if (k.t === 'h') {
      const d = dayWord(k.text, ctx);
      if (d) day = d;
      else if (/^week ?days?$|^tasks?$|^to-?do/i.test(k.text)) day = startDay;
      else warnings.push(`Heading "${k.text}" is not a date, so its tasks go on ${day}.`);
      base = null;
    } else if (k.t === 'li') {
      if (base === null || k.indent < base) base = k.indent;
      if (k.indent > base + 1 && tasks.length) { const p = tasks[tasks.length - 1]; p.note = `${p.note ? p.note + '\n' : ''}${k.text}`; continue; }
      const t = readTaskLine(k.text, day, ctx);
      if (t.title) tasks.push({ ...t, done: k.check === true, note: '' });
    } else if (k.t === 'row' && !k.header) {
      const title = col(k, /task|what|title|name|item/) || k.cells[0];
      const when = parseDate(col(k, /date|day|when/), ctx.today) || day;
      const time = col(k, /time|duration|length/);
      const t = readTaskLine(title, when, ctx);
      const mins = time ? durMins(time, ctx.dayMins, 5) : null;
      if (t.title) tasks.push({ ...t, mins: mins ? Math.min(1440, Math.max(5, mins)) : t.mins, done: /^(yes|done|x|✓|✔|✅)$/i.test(col(k, /done|status/)), note: '' });
    } else if (k.t === 'p') {
      const d = dayWord(k.text.replace(/:$/, ''), ctx);
      if (d) day = d; else ignored++;
    }
  }
  if (ignored) warnings.push(`${ignored} line(s) that are not list items were left out. Start each task with "- ".`);
  if (tasks.length > 500) { warnings.push('Only the first 500 tasks are imported.'); tasks.length = 500; }
  return tasks;
}

function readTasksBlock(b, ctx) {
  const warnings = [];
  const tasks = readTasks(b.tokens, ctx, warnings, (b.titled && parseDate(b.title.replace(/^(for|of)\s+/i, ''), ctx.today)) || ctx.today);
  return tasks.length ? { data: { tasks }, warnings } : { error: 'No tasks found. Start each one with "- " or "- [ ]".', warnings };
}

function readHabits(b, ctx) {
  const warnings = [];
  const habits = [];
  let def = 127;
  const add = (text) => {
    let s = text.trim();
    let mask = null, mins = null;
    const take = (chunk) => {
      const bits = chunk.split(/\s*[,;|]\s*/).filter(Boolean);
      const left = [];
      const days = [];
      for (const bit of bits) {
        const mm = durMins(bit, ctx.dayMins, 5);
        if (mm) mins = mm; else if (parseMask(bit)) days.push(bit); else left.push(bit);
      }
      if (days.length) mask = parseMask(days.join(', '));
      return left.length === 0;
    };
    let m = s.match(/\s*[([]([^()[\]]+)[)\]]\s*$/);
    if (m && take(m[1])) s = s.slice(0, m.index).trim();
    m = s.match(/^(.*?)\s*(?:\s[-–—]\s|[|:]\s)\s*(.+)$/);
    if (m && take(m[2])) s = m[1].trim();
    const sp = splitDuration(s, ctx.dayMins, 5);
    if (sp.mins) { s = sp.title; mins = mins || sp.mins; }
    m = s.match(/^(.*?)[,\s]+(every ?day|daily|week ?days|weekends)$/i);
    if (m) { s = m[1]; mask = mask || parseMask(m[2]); }
    if (s) habits.push({ title: s.slice(0, 200), mins: mins ? Math.min(1440, Math.max(5, mins)) : null, mask: mask || def });
  };
  for (const k of b.tokens) {
    if (k.t === 'h') def = parseMask(k.text) || 127;
    else if (k.t === 'li') add(k.text);
    else if (k.t === 'row' && !k.header) {
      const name = col(k, /habit|name|what|title/) || k.cells[0];
      add(`${name} (${[col(k, /days|when|repeat|frequency/), col(k, /time|duration|length/)].filter(Boolean).join(', ') || 'every day'})`);
    }
  }
  if (habits.length > 60) { warnings.push('Only the first 60 habits are imported.'); habits.length = 60; }
  return habits.length ? { data: { habits }, warnings } : { error: 'No habits found. List them like "- Read (weekdays, 30m)".', warnings };
}

function readWeek(b, ctx) {
  const warnings = [];
  const said = (b.title && parseDate(b.title.replace(/^(of|for)\s+/i, ''), ctx.today)) || parseDate(ctx.fm.week || ctx.fm.start || '', ctx.today);
  const start = monday(said || ctx.today);
  const w = { focus: [], outcome: [], review: [], rating: null };
  const keyOf = (s) => (/^focus/i.test(s) ? 'focus' : /^(by sunday|outcome|by the end|goals?$|i can)/i.test(s) ? 'outcome' : /^(review|reflection|how it went)/i.test(s) ? 'review' : /^rating/i.test(s) ? 'rating' : null);
  const rest = [];
  let mode = null;
  const put = (key, v) => { if (!v) return; if (key === 'rating') { const n = parseInt(v, 10); if (n >= 1 && n <= 5) w.rating = n; else warnings.push('The rating must be from 1 to 5.'); } else w[key].push(v); };
  for (const k of b.tokens) {
    if (k.t === 'h') { mode = keyOf(k.text); if (!mode) rest.push(k); continue; }
    if (k.t === 'p' || k.t === 'li') {
      const kv = keyValue(k.text.replace(/^by sunday i can\.*\s*:?/i, 'by sunday:'));
      const key = kv && keyOf(kv[0]);
      if (key) { if (kv[1]) { put(key, kv[1]); } else mode = key; continue; }
    }
    if (mode) { if (k.t !== 'blank') put(mode, k.t === 'li' ? `- ${k.text}` : k.t === 'p' ? k.text : k.raw); } else if (k.t !== 'blank') rest.push(k);
  }
  const tasks = rest.some((k) => k.t === 'li' || k.t === 'row') ? readTasks(rest, { ...ctx, weekStart: start }, warnings, start < ctx.today && addDays(start, 6) >= ctx.today ? ctx.today : start) : [];
  const cut = (arr, n, sep, name) => { const s = arr.join(sep).trim(); if (s.length > n) warnings.push(`The ${name} was cut to ${n} characters.`); return s.slice(0, n); };
  const data = { start, focus: cut(w.focus, 400, ' ', 'focus'), outcome: cut(w.outcome, 600, ' ', '"By Sunday" line'), review: cut(w.review, 20000, '\n', 'review'), rating: w.rating, tasks };
  if (!data.focus && !data.outcome && !data.review && !data.rating && !tasks.length) return { error: 'Nothing found for the week. Write "Focus: ..." or list tasks under day headings.', warnings };
  return { data, warnings };
}

/* ---------- logbook ---------- */
const MOOD_WORDS = { rough: 1, awful: 1, terrible: 1, bad: 2, low: 2, okay: 3, ok: 3, fine: 3, good: 4, great: 5, amazing: 5 };
const SECTION_OF = (s) => (/^work/i.test(s) ? 'work' : /^(life|personal)/i.test(s) ? 'life' : /^wins?\b/i.test(s) ? 'wins' : /^(struggles?|challenges?|problems?)/i.test(s) ? 'struggles' : /^tomorrow/i.test(s) ? 'tomorrow' : null);

function readLogbook(b, ctx) {
  const warnings = [];
  const days = new Map();
  const entry = (d) => days.get(d) || days.set(d, { day: d, body: [], sections: {}, mood: null, tags: [] }).get(d);
  let day = (b.titled && parseDate(b.title.replace(/^(for|of)\s+/i, ''), ctx.today, 'past')) || parseDate(ctx.fm.date || '', ctx.today, 'past');
  let section = null;
  for (const k of b.tokens) {
    if (k.t === 'h') {
      const d = parseDate(k.text, ctx.today, 'past');
      if (d) { day = d; section = null; continue; }
      const s = SECTION_OF(k.text);
      if (s) { section = s; continue; }
      section = null;
    }
    if (k.t === 'blank' && (!day || !days.has(day))) continue;
    if (!day) day = ctx.today;
    const e = entry(day);
    if (k.t === 'p' || k.t === 'li') {
      const kv = keyValue(k.text);
      if (kv && kv[0] === 'mood') { const n = MOOD_WORDS[kv[1].toLowerCase()] || (/^[1-5](\s*\/\s*5)?$/.test(kv[1]) ? parseInt(kv[1], 10) : null); if (n) { e.mood = n; continue; } warnings.push(`Mood "${kv[1]}" was not understood (use 1 to 5); kept as text.`); }
      if (kv && kv[0] === 'tags') { e.tags.push(...kv[1].split(/[,\s]+/).filter(Boolean)); continue; }
    }
    if (section) (e.sections[section] || (e.sections[section] = [])).push(k.raw); else e.body.push(k.raw);
  }
  const list = [...days.values()].map((e) => ({
    day: e.day, mood: e.mood, tags: e.tags,
    body: e.body.join('\n').trim().slice(0, 100000),
    sections: Object.fromEntries(Object.entries(e.sections).map(([s, v]) => [s, v.join('\n').trim().slice(0, 20000)]).filter(([, v]) => v)),
  })).filter((e) => e.body || e.mood || e.tags.length || Object.keys(e.sections).length).slice(0, 400);
  return list.length ? { data: { days: list }, warnings } : { error: 'Nothing to write in the logbook was found.', warnings };
}

/* ---------- notes, checklists, clipboard ---------- */
function readNote(b) {
  const body = raws(b.tokens);
  if (!body && !b.title) return { error: 'The file is empty.', warnings: [] };
  return { data: { title: b.title.slice(0, 300), body }, warnings: [] };
}
function readChecklist(b) {
  const warnings = [];
  const lines = [];
  const done = [];
  if (b.title) lines.push(b.title);
  let ticked = 0, open = 0;
  for (const k of b.tokens) {
    if (k.t === 'blank' || k.t === 'rule' || (k.t === 'row' && k.header)) continue;
    const s = (k.t === 'row' ? k.cells.join(' | ') : k.t === 'code' ? k.raw : k.text).trim().slice(0, 4000);
    if (!s) continue;
    lines.push(s);
    if (k.t === 'li') { if (k.check) { done.push(s); ticked++; } else open++; }
  }
  if (!open && !ticked) return { error: 'No list items found.', warnings };
  if (b.title) { /* the title line is ticked once everything under it is */ if (!open && lines.length === ticked + 1) done.push(b.title); }
  return { data: { text: lines.join('\n'), done: [...new Set(done)], items: open + ticked, ticked }, warnings };
}
function readClipboard(b) {
  const body = raws(b.tokens) || b.title;
  return body ? { data: { text: body }, warnings: [] } : { error: 'The file is empty.', warnings: [] };
}

const READERS = { goal: readGoal, budget: readBudget, tasks: readTasksBlock, habits: readHabits, week: readWeek, logbook: readLogbook, note: readNote, checklist: readChecklist, clipboard: readClipboard };

/* ---------- entry point ---------- */
function parse(markdown, { today, filename = '', type = null, hint = null, dayMins = 480 } = {}) {
  let md = String(markdown || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').replace(/\u0000/g, '');
  const fm = {};
  const front = md.match(/^---\n([\s\S]*?)\n---\n?/);
  if (front) {
    let ok = true;
    const found = {};
    for (const line of front[1].split('\n')) {
      if (!line.trim()) continue;
      const m = line.match(/^([\w ]+?)\s*:\s*(.*)$/);
      if (!m) { ok = false; break; }
      found[m[1].toLowerCase()] = m[2].replace(/^["']|["']$/g, '').trim();
    }
    if (ok) { Object.assign(fm, found); md = md.slice(front[0].length); }
  }
  if (!md.trim()) return [];
  const fileTitle = String(filename).replace(/\.[^.]*$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 120) || 'Imported file';
  const tokens = labelTables(tokenize(md));
  const force = KINDS.includes(type) ? type : null;
  const blocks = splitBlocks(tokens, { force, hint: KINDS.includes(hint) ? hint : null, fileTitle, fm, today });
  return blocks.slice(0, 40).map((b) => {
    const ctx = { today, dayMins, fm };
    // a note or entry keeps the file as written
    const out = READERS[b.kind](b, ctx);
    return { kind: b.kind, title: b.kind === 'week' ? '' : b.title, data: out.data || null, error: out.error || null, warnings: (out.warnings || []).slice(0, 25) };
  });
}

module.exports = { parse, KINDS, parseDate, splitDuration, parseMask, parseMoney, maskWords, cedis, hm, addDays };
