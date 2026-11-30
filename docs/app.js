import { Doc } from './src/rga.js';
import { Net } from './src/net.js';
import { applyChange, cps, cpIndex, unitIndex } from './src/edit.js';

const $ = (id) => document.getElementById(id);
const PEOPLE = [
  { r: 'A', name: 'Ada', col: 'var(--a)' },
  { r: 'B', name: 'Ben', col: 'var(--b)' },
  { r: 'C', name: 'Cy', col: 'var(--c)' },
];
const NAME = Object.fromEntries(PEOPLE.map((p) => [p.r, p.name]));
const TICK = 50;
const MAX_CHARS = 2000; // per box: every letter is an item and every item a message to two others

let docs, net, boxes = {}, viewing = 'A', naive = false, lastWire = '', lastSig = '', shownFor = '', shownCount = 0;
const MAX_LISTED = 30;
let docSeq = 0;

function build() {
  const host = $('peers');
  host.textContent = '';
  for (const p of PEOPLE) {
    const card = document.createElement('div');
    card.className = 'peer'; card.style.setProperty('--col', p.col); card.id = 'peer' + p.r;
    card.innerHTML = '<div class="peerHead"><strong></strong><button type="button" class="net" aria-pressed="false"></button></div>' +
      '<label class="sr" for="ta' + p.r + '"></label><textarea id="ta' + p.r + '" spellcheck="false" autocomplete="off"></textarea><div class="meta" id="meta' + p.r + '"></div>';
    card.querySelector('strong').textContent = p.name;
    card.querySelector('label').textContent = p.name + "'s copy of the text";
    host.appendChild(card);
    const ta = card.querySelector('textarea');
    boxes[p.r] = { ta, card, prev: '', btn: card.querySelector('.net'), meta: card.querySelector('.meta') };
    ta.maxLength = MAX_CHARS;
    ta.addEventListener('beforeinput', (e) => {
      const t = ta.value, it = (e && e.inputType) || '';
      const dir = /Forward$/.test(it) ? 'f' : /Backward$/.test(it) ? 'b' : '';
      boxes[p.r].sel = { s: cpIndex(t, ta.selectionStart), e: cpIndex(t, ta.selectionEnd), dir };
    });
    ta.addEventListener('input', () => onInput(p.r));
    boxes[p.r].btn.addEventListener('click', () => { net.online[p.r] = !net.online[p.r]; refresh(); });
  }
  const tabs = $('tabs'); tabs.textContent = '';
  for (const p of PEOPLE) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = p.name + "'s copy"; b.dataset.r = p.r;
    b.addEventListener('click', () => { viewing = p.r; refresh(); });
    tabs.appendChild(b);
  }
}

function reset(base = '') {
  docs = Object.fromEntries(PEOPLE.map((p) => [p.r, new Doc(p.r, { naive })]));
  docSeq++; for (const k in docs) docs[k].id = docSeq;
  net = new Net(docs, { latency: +$('lat').value });
  for (const p of PEOPLE) { boxes[p.r].ta.value = ''; boxes[p.r].prev = ''; }
  if (base) { typeAt('A', 0, base); settle(); }
  refresh();
}

// Run the network until nothing is waiting. Used by scenarios to set up a shared starting text.
function settle() { for (let i = 0; i < 400 && !net.quiet(); i++) { net.tick(100); } syncBoxes(null); }

function onInput(r) {
  const b = boxes[r];
  const sel = b.sel; b.sel = null;
  if (cps(b.ta.value).length - cps(b.prev).length > MAX_CHARS) { b.ta.value = b.prev; return; } // a paste far beyond the box limit
  const ops = applyChange(docs[r], b.prev, b.ta.value, sel);
  b.prev = docs[r].text();
  if (b.ta.value !== b.prev) b.ta.value = b.prev;
  for (const op of ops) net.broadcast(r, op);
  refresh();
}

// Type a string at a code point position in one replica, as if the person had.
function typeAt(r, pos, s) {
  const before = docs[r].text();
  const arr = cps(before); arr.splice(pos, 0, ...cps(s));
  const after = arr.join('');
  const ops = applyChange(docs[r], before, after);
  for (const op of ops) net.broadcast(r, op);
  boxes[r].ta.value = docs[r].text(); boxes[r].prev = docs[r].text();
}
function deleteRange(r, pos, len) {
  const before = docs[r].text();
  const arr = cps(before); arr.splice(pos, len);
  const ops = applyChange(docs[r], before, arr.join(''));
  for (const op of ops) net.broadcast(r, op);
  boxes[r].ta.value = docs[r].text(); boxes[r].prev = docs[r].text();
}

// Put each box in line with its Doc, keeping the caret on the same letter.
function syncBoxes(anchors) {
  for (const p of PEOPLE) {
    const d = docs[p.r], b = boxes[p.r];
    const t = d.text();
    if (b.ta.value === t) { b.prev = t; continue; }
    b.ta.value = t; b.prev = t;
    const a = anchors && anchors[p.r];
    if (a && document.activeElement === b.ta) {
      const s = a.s ? d.visibleIndexOf(a.s) : d.length(), e = a.e ? d.visibleIndexOf(a.e) : d.length();
      b.ta.setSelectionRange(unitIndex(t, s), unitIndex(t, e));
    }
  }
}

function anchorsNow() {
  const out = {};
  for (const p of PEOPLE) {
    const b = boxes[p.r];
    if (document.activeElement !== b.ta) continue;
    const t = b.ta.value, d = docs[p.r];
    out[p.r] = { s: d.idAt(cpIndex(t, b.ta.selectionStart)), e: d.idAt(cpIndex(t, b.ta.selectionEnd)) };
  }
  return out;
}

function tick() {
  const a = anchorsNow();
  net.tick(TICK);
  syncBoxes(a);
  refresh();
}

const show = (ch) => (ch === ' ' ? '\u2423' : ch === '\n' ? '\u23ce' : ch === '\t' ? '\u21e5' : ch);
const idText = (id) => id.c + NAME[id.r][0].toLowerCase();

function refresh() {
  for (const p of PEOPLE) {
    const b = boxes[p.r], d = docs[p.r], off = !net.online[p.r];
    b.card.classList.toggle('off', off);
    b.btn.textContent = off ? 'Offline. Go online' : 'Online. Go offline';
    b.btn.setAttribute('aria-pressed', String(off));
    const mine = net.flight.filter((m) => m.from === p.r).length, towards = net.flight.filter((m) => m.to === p.r).length;
    b.meta.textContent = d.length() + ' letters, ' + (d.vv[p.r] || 0) + ' edits made here' + (d.pending.length ? ', ' + d.pending.length + ' held back' : '') +
      (towards ? ', ' + towards + ' on the way in' : '') + (off && mine ? ', ' + mine + ' waiting to leave' : '');
  }
  // verdict
  const texts = PEOPLE.map((p) => docs[p.r].text());
  const same = texts.every((t) => t === texts[0]);
  const allOn = PEOPLE.every((p) => net.online[p.r]);
  const v = $('verdict');
  let cls, msg;
  if (net.quiet() && allOn && !same) { cls = 'bad'; msg = 'The copies disagree and nothing is left to send. ' + (naive ? 'Without the tie-break, each copy put the concurrent letters in the order it happened to receive them.' : 'This should never happen.'); }
  else if (net.quiet() && allOn) { cls = 'good'; msg = 'All three copies are identical' + (texts[0] ? ': ' + JSON.stringify(texts[0].length > 60 ? texts[0].slice(0, 60) + '...' : texts[0]) : ' (empty)') + '.'; }
  else {
    cls = 'wait';
    const off = PEOPLE.filter((p) => !net.online[p.r]).map((p) => p.name);
    msg = (same ? 'The copies match for now' : 'The copies differ') + '. ' + net.flight.length + ' message' + (net.flight.length === 1 ? '' : 's') + ' not delivered' +
      (off.length ? '; offline: ' + off.join(', ') + '. Press Reconnect everyone to let them sync' : '') + '.';
  }
  if (v.textContent !== msg) v.textContent = msg;
  v.className = 'verdict ' + cls;
  // wire
  const wl = net.flight.slice().sort((a, b) => a.at - b.at);
  const sig = wl.slice(0, 10).map((m) => m.from + m.to + m.op.r + m.op.seq + ':' + Math.max(0, Math.ceil((m.at - net.now) / 100))).join('|') + wl.length + PEOPLE.map((p) => +net.online[p.r]).join('');
  if (sig !== lastWire) {
    lastWire = sig;
    const ul = $('wire'); ul.textContent = '';
    for (const m of wl.slice(0, 10)) {
      const li = document.createElement('li');
      const what = m.op.kind === 'ins' ? 'typed ' + JSON.stringify(m.op.ch) : 'deleted a letter';
      const blocked = !net.online[m.from] || !net.online[m.to];
      li.textContent = NAME[m.from] + ' \u2192 ' + NAME[m.to] + ': ' + what + (blocked ? ' (waiting)' : ' (' + (Math.max(0, m.at - net.now) / 1000).toFixed(1) + ' s)');
      ul.appendChild(li);
    }
    $('wireCount').textContent = wl.length ? '(' + wl.length + ')' : '(empty)';
  }
  weave();
}

function weave() {
  const d = docs[viewing];
  for (const b of $('tabs').children) b.setAttribute('aria-pressed', String(b.dataset.r === viewing));
  const cf = new Set();
  for (const c of d.conflicts) if (c.kind === 'insert') { cf.add(c.item.c + '@' + c.item.r); for (const r of c.rivals) cf.add(r.id.c + '@' + r.id.r); }
  const sig = viewing + '#' + d.items.length + '#' + d.items.filter((i) => i.del).length + '#' + d.conflicts.length + naive;
  if (sig === lastSig) return;
  lastSig = sig;
  const box = $('chips'); box.textContent = '';
  const LIMIT = 500;
  d.items.slice(0, LIMIT).forEach((it) => {
    const s = document.createElement('span');
    s.className = 'chip' + (it.del ? ' del' : '') + (cf.has(it.id.c + '@' + it.id.r) ? ' cf' : '');
    s.style.setProperty('--col', PEOPLE.find((p) => p.r === it.id.r).col);
    s.setAttribute('role', 'listitem');
    s.setAttribute('aria-label', (it.del ? 'deleted ' : '') + JSON.stringify(it.ch) + ' typed by ' + NAME[it.id.r] + ', id ' + it.id.c);
    s.innerHTML = '<span class="g"></span><span class="i"></span>';
    s.firstChild.textContent = show(it.ch); s.lastChild.textContent = idText(it.id);
    box.appendChild(s);
  });
  if (d.items.length > LIMIT) { const m = document.createElement('span'); m.className = 'hint'; m.textContent = '... and ' + (d.items.length - LIMIT) + ' more'; box.appendChild(m); }
  const ol = $('conflicts');
  // The list is announced by screen readers, so only new entries are added; it is rebuilt when the copy shown changes.
  if (shownFor !== viewing + '#' + d.id || shownCount > d.conflicts.length) { ol.textContent = ''; shownCount = Math.max(0, d.conflicts.length - MAX_LISTED); shownFor = viewing + '#' + d.id; }
  for (; shownCount < d.conflicts.length; shownCount++) {
    const c = d.conflicts[shownCount];
    const li = document.createElement('li');
    if (c.kind === 'insert') {
      const where = c.origin ? 'after ' + JSON.stringify(d.index.get(c.origin.c + '@' + c.origin.r).ch) : 'at the very start';
      const rv = c.rivals[0];
      const mine = c.item, win = cmpId(mine, rv.id) > 0 ? mine : rv.id, lose = win === mine ? rv.id : mine;
      const wch = win === mine ? c.ch : rv.ch, lch = win === mine ? rv.ch : c.ch;
      li.textContent = NAME[c.item.r] + ' and ' + NAME[rv.id.r] + ' both typed ' + where + ' without seeing each other. ' +
        JSON.stringify(wch) + ' (id ' + idText(win) + ') goes before ' + JSON.stringify(lch) + ' (id ' + idText(lose) + ') because its id is larger' +
        (naive ? ', but with the tie-break off this copy simply used arrival order.' : ', so every copy agrees.');
      if (c.rivals.length > 1) li.textContent += ' (' + c.rivals.length + ' rivals at this spot.)';
    } else li.textContent = 'Two people deleted the same letter ' + JSON.stringify(c.ch) + '. Deleting twice is the same as deleting once.';
    ol.appendChild(li);
  }
  while (ol.children.length > MAX_LISTED) ol.removeChild(ol.firstChild);
}
const cmpId = (a, b) => (a.c !== b.c ? a.c - b.c : a.r < b.r ? -1 : a.r > b.r ? 1 : 0);

// Scenarios: set a shared text, cut people off, type, and leave the reconnecting to you.
const SCENARIOS = {
  same() { reset('Meet at noon'); for (const r of 'AB') net.online[r] = false; typeAt('A', 12, ' sharp'); typeAt('B', 12, ' today'); },
  three() { reset('see you at the cafe'); for (const r of 'ABC') net.online[r] = false; typeAt('A', 8, 'all '); typeAt('B', 8, 'both '); typeAt('C', 8, 'soon '); },
  delete() { reset('Meet at noon'); for (const r of 'AB') net.online[r] = false; deleteRange('A', 8, 4); typeAt('B', 12, 'ish'); },
  twice() { reset('colour'); for (const r of 'AB') net.online[r] = false; deleteRange('A', 3, 1); deleteRange('B', 3, 1); },
};
document.querySelectorAll('[data-scn]').forEach((b) => b.addEventListener('click', () => {
  SCENARIOS[b.dataset.scn](); lastSig = ''; refresh();
  boxes.A.ta.focus({ preventScroll: true }); boxes.A.ta.blur();
}));
$('reconnect').addEventListener('click', () => { for (const p of PEOPLE) net.online[p.r] = true; refresh(); });
$('reset').addEventListener('click', () => { reset(''); lastSig = ''; refresh(); });
$('lat').addEventListener('input', () => { net.latency = +$('lat').value; $('latOut').textContent = (net.latency / 1000).toFixed(1) + ' s'; });
$('naive').addEventListener('change', () => { naive = $('naive').checked; reset(''); lastSig = ''; refresh(); });

build();
$('latOut').textContent = '0.6 s';
reset('');
SCENARIOS.same(); lastSig = ''; refresh();
window.weft = { get docs() { return docs; }, get net() { return net; } }; // for the browser test
setInterval(() => { if (!document.hidden) tick(); }, TICK);
