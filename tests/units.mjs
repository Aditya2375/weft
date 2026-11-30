import { Doc, cmp } from '../docs/src/rga.js';
import { Net } from '../docs/src/net.js';
import { diff, resolve, applyChange, cps, cpIndex, unitIndex } from '../docs/src/edit.js';
let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.log('FAIL ' + m); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), m + ': got ' + JSON.stringify(a) + ' want ' + JSON.stringify(b));
const throws = (f, m) => { try { f(); } catch (e) { ok(e instanceof RangeError, m + ' (RangeError, got ' + e + ')'); return; } ok(false, m + ' (no throw)'); };
const type = (d, at, s) => { const ops = []; for (const ch of cps(s)) ops.push(d.insert(at++, ch)); return ops; };
const send = (ops, ...to) => { for (const d of to) for (const o of ops) d.receive(o); };

// basics
{ const a = new Doc('A'); type(a, 0, 'hello'); eq(a.text(), 'hello', 'typing');
  a.insert(2, 'X'); eq(a.text(), 'heXllo', 'insert in the middle');
  a.remove(0); eq(a.text(), 'eXllo', 'delete first'); a.remove(a.length() - 1); eq(a.text(), 'eXll', 'delete last');
  throws(() => a.insert(99, 'x'), 'insert past the end'); throws(() => a.remove(4), 'delete past the end'); throws(() => a.remove(-1), 'negative delete'); throws(() => a.insert(-1, 'x'), 'negative insert'); }

// the classic conflict: both type at the same spot
{ const a = new Doc('A'), b = new Doc('B');
  const base = type(a, 0, 'ac'); send(base, b);
  const oa = a.insert(1, 'X'), ob = b.insert(1, 'Y');
  send([ob], a); send([oa], b);
  eq(a.text(), b.text(), 'same-spot inserts converge');
  ok(a.text().length === 4, 'both inserts survive');
  eq(a.text(), 'aYXc', 'larger id goes first: Y@B beats X@A when counters tie');
  ok(a.conflicts.length + b.conflicts.length === 2, 'both replicas report the conflict');
  eq(b.conflicts[0].kind, 'insert', 'conflict kind');
}
// same replica types twice at the start: not a conflict
{ const a = new Doc('A'), b = new Doc('B');
  const o1 = a.insert(0, 'x'), o2 = a.insert(0, 'y'); send([o1, o2], b); eq(b.text(), 'yx', 'later insert at the start goes first');
  eq(b.conflicts.length, 0, 'causally ordered inserts are not conflicts'); }
// typing a word while the other types elsewhere: runs stay together
{ const a = new Doc('A'), b = new Doc('B');
  const base = type(a, 0, '[]'); send(base, b);
  const oa = type(a, 1, 'hello'), ob = type(b, 1, 'world');
  send(oa, b); send(ob, a);
  eq(a.text(), b.text(), 'two words typed in the same gap converge');
  ok(a.text() === '[helloworld]' || a.text() === '[worldhello]', 'words are not interleaved: ' + a.text()); }
// delete vs insert next to it, delete vs delete
{ const a = new Doc('A'), b = new Doc('B'); send(type(a, 0, 'abc'), b);
  const od = a.remove(1), oi = b.insert(2, 'Z'); send([oi], a); send([od], b);
  eq(a.text(), b.text(), 'delete and an insert after the deleted letter converge'); ok(a.text().includes('Z') && !a.text().includes('b'), 'insert survives, delete applies: ' + a.text());
  const d1 = a.remove(0), d2 = b.remove(0); send([d2], a); send([d1], b);
  eq(a.text(), b.text(), 'double delete converges'); ok(a.conflicts.some((c) => c.kind === 'delete'), 'double delete is reported'); }
// causal delivery
{ const a = new Doc('A'), b = new Doc('B');
  const ops = type(a, 0, 'abc'); const [o1, o2, o3] = ops;
  eq(b.receive(o3).length, 0, 'an operation that arrives early waits'); eq(b.pending.length, 1, 'it is held');
  eq(b.receive(o2).length, 0, 'still waiting');
  eq(b.receive(o1).length, 3, 'the missing one releases the rest'); eq(b.text(), 'abc', 'order restored'); eq(b.pending.length, 0, 'nothing left pending');
  eq(b.receive(o1).length, 0, 'a duplicate is ignored'); eq(b.receive(o2).length, 0, 'another duplicate'); eq(b.text(), 'abc', 'duplicates change nothing');
  // a dependency on a third replica
  const c = new Doc('C'); send(ops, c); const oc = c.insert(3, 'D');
  const e = new Doc('E'); eq(e.receive(oc).length, 0, 'insert waits for the character it follows');
  send(ops, e); eq(e.text(), 'abcD', 'then lands after it'); }
// a duplicate that is still waiting is not queued twice
{ const a = new Doc('A'), b = new Doc('B'); const [o1, o2] = type(a, 0, 'ab'); b.receive(o2); b.receive(o2); eq(b.pending.length, 1, 'duplicate of a waiting op'); }
// naive mode diverges, which is the point of the tie-break
{ const a = new Doc('A', { naive: true }), b = new Doc('B', { naive: true });
  const base = type(a, 0, 'ac'); send(base, b);
  const oa = a.insert(1, 'X'), ob = b.insert(1, 'Y'); send([ob], a); send([oa], b);
  ok(a.text() !== b.text(), 'without the tie-break replicas disagree: ' + a.text() + ' / ' + b.text()); }
// version vector and clock
{ const a = new Doc('A'); type(a, 0, 'ab'); eq(a.vv, { A: 2 }, 'version vector counts operations'); eq(a.clock, 2, 'clock advances');
  const b = new Doc('B'); send(a.items.map((i) => ({ kind: 'ins', r: i.r, seq: i.seq, deps: i.deps, id: i.id, origin: i.origin, ch: i.ch })), b);
  const o = b.insert(0, 'z'); ok(o.id.c === 3, 'a replica numbers its next character above everything it has seen'); }
// ids order
ok(cmp({ c: 1, r: 'A' }, { c: 1, r: 'B' }) < 0 && cmp({ c: 2, r: 'A' }, { c: 1, r: 'B' }) > 0 && cmp({ c: 1, r: 'A' }, { c: 1, r: 'A' }) === 0, 'id order');
// diff
eq(diff('abc', 'abXc'), { pos: 2, removed: 0, added: ['X'] }, 'diff insert');
eq(diff('abc', 'ac'), { pos: 1, removed: 1, added: [] }, 'diff delete');
eq(diff('abcd', 'aXd'), { pos: 1, removed: 2, added: ['X'] }, 'diff replace');
eq(diff('aaa', 'aaaa'), { pos: 3, removed: 0, added: ['a'] }, 'diff repeated chars');
eq(diff('', 'hi'), { pos: 0, removed: 0, added: ['h', 'i'] }, 'diff from empty');
eq(diff('same', 'same'), { pos: 4, removed: 0, added: [] }, 'diff no change');
eq(diff('a😀b', 'ab'), { pos: 1, removed: 1, added: [] }, 'diff removes a whole emoji');
eq(cpIndex('a😀b', 3), 2, 'code point index after an emoji'); eq(unitIndex('a😀b', 2), 3, 'unit index after an emoji');
{ const a = new Doc('A'); let t = ''; for (const nt of ['hi', 'hi 😀', 'hi 😀!', 'h 😀!', '😀!', '']) { applyChange(a, t, nt); t = nt; eq(a.text(), nt, 'text box change ' + JSON.stringify(nt)); } }
// indexes skip deleted letters
{ const a = new Doc('A'); type(a, 0, 'abcd'); a.remove(1); a.remove(1); eq(a.text(), 'ad', 'two deletes');
  a.insert(1, 'X'); eq(a.text(), 'aXd', 'insert index ignores tombstones'); a.remove(1); eq(a.text(), 'ad', 'delete index ignores tombstones');
  const ids = [0, 1].map((i) => a.idAt(i)); eq(ids.map((i) => a.items.find((it) => it.id === i).ch), ['a', 'd'], 'idAt skips tombstones');
  eq(a.visibleIndexOf(ids[1]), 1, 'visibleIndexOf skips tombstones'); eq(a.visibleIndexOf(null), 0, 'start'); eq(a.idAt(2), null, 'idAt past the end'); }
// a replacement in a text box
{ const a = new Doc('A'); applyChange(a, '', 'abcd'); applyChange(a, 'abcd', 'aXd'); eq(a.text(), 'aXd', 'replace two letters by one'); applyChange(a, 'aXd', 'aYZd'); eq(a.text(), 'aYZd', 'replace one letter by two'); applyChange(a, 'aYZd', 'aZYd'); eq(a.text(), 'aZYd', 'typed order is kept'); }
// duplicates on the wire and held-back operations
{ const docs = { A: new Doc('A'), B: new Doc('B') }; const net = new Net(docs, { latency: 10, dupRate: 1, rnd: () => 0 });
  net.broadcast('A', docs.A.insert(0, 'q')); eq(net.inFlight(), 2, 'a duplicated message travels twice'); net.tick(10); eq(docs.B.text(), 'q', 'the duplicate changes nothing'); eq(net.delivered, 2, 'both copies were delivered');
  const e = new Doc('E'); const [, o2] = [docs.A.insert(1, 'r'), docs.A.insert(2, 's')]; const d2 = { A: docs.A, E: e }; const n2 = new Net(d2); e.receive(o2); ok(!n2.quiet(), 'a held-back operation means the network is not quiet'); }
// equal letters: the caret says which one was deleted
eq(resolve('soon', 'son', { s: 2, e: 2 }), { pos: 1, removed: 1, added: [] }, 'backspace after the first o removes the first o');
eq(resolve('soon', 'son', { s: 3, e: 3 }), { pos: 2, removed: 1, added: [] }, 'backspace after the second o removes the second o');
eq(resolve('soon', 'son', { s: 1, e: 1 }), { pos: 1, removed: 1, added: [] }, 'delete before the first o removes the first o');
eq(resolve('soon', 'son', { s: 2, e: 2 }).pos, 1, 'an unknown key between the o letters tries backspace first');
eq(resolve('soon', 'son', { s: 2, e: 2, dir: 'f' }), { pos: 2, removed: 1, added: [] }, 'forward delete between the o letters removes the second o');
eq(resolve('soon', 'son', { s: 2, e: 2, dir: 'b' }), { pos: 1, removed: 1, added: [] }, 'backspace between the o letters removes the first o');
eq(resolve('oo', 'o', { s: 1, e: 1, dir: 'f' }), { pos: 1, removed: 1, added: [] }, 'forward delete in "oo" removes the second o');
eq(resolve('oo', 'o', { s: 1, e: 1, dir: 'b' }), { pos: 0, removed: 1, added: [] }, 'backspace in "oo" removes the first o');
eq(resolve('all', 'al', { s: 2, e: 2, dir: 'f' }), { pos: 2, removed: 1, added: [] }, 'forward delete in "all" removes the second l');
eq(resolve('all', 'al', { s: 2, e: 2, dir: 'b' }), { pos: 1, removed: 1, added: [] }, 'backspace in "all" removes the first l');
eq(resolve('aa', 'a', { s: 1, e: 1, dir: 'f' }), { pos: 1, removed: 1, added: [] }, 'forward delete in "aa" removes the second a');
eq(resolve('aaaa', 'aaa', { s: 2, e: 2, dir: 'f' }), { pos: 2, removed: 1, added: [] }, 'forward delete in "aaaa" removes the letter after the caret');
eq(resolve('soon', 'so', { s: 2, e: 2, dir: 'f' }), { pos: 2, removed: 2, added: [] }, 'ctrl+delete after "so" removes "on"');
eq(resolve('soon', 'on', { s: 2, e: 2, dir: 'b' }), { pos: 0, removed: 2, added: [] }, 'ctrl+backspace after "so" removes "so"');
eq(resolve('aa', 'a', { s: 1, e: 1 }), { pos: 0, removed: 1, added: [] }, 'backspace in "aa" removes the first a');
eq(resolve('aa', 'a', { s: 0, e: 0 }), { pos: 0, removed: 1, added: [] }, 'delete in "aa" at the start removes the first a');
eq(resolve('aa', 'a', { s: 2, e: 2 }), { pos: 1, removed: 1, added: [] }, 'backspace at the end of "aa" removes the second a');
eq(resolve('abc', 'aXc', { s: 1, e: 2 }), { pos: 1, removed: 1, added: ['X'] }, 'typing over a selection');
eq(resolve('aa', 'aa', { s: 0, e: 1 }), { pos: 0, removed: 1, added: ['a'] }, 'typing a letter over the same letter replaces it');
eq(resolve('abc', 'abXc', { s: 2, e: 2 }), { pos: 2, removed: 0, added: ['X'] }, 'typing at the caret');
eq(resolve('aaa', 'aaaa', { s: 0, e: 0 }), { pos: 0, removed: 0, added: ['a'] }, 'typing a repeated letter at the start inserts at the caret, not at the end');
eq(resolve('abc', 'xyz', { s: 1, e: 1 }), diff('abc', 'xyz'), 'a change that does not fit the caret falls back to the diff');
{ // the identity of the deleted letter matters when someone types next to it at the same moment
  const a = new Doc('A'), b = new Doc('B'); send(type(a, 0, 'soon'), b);
  const opsA = applyChange(a, 'soon', 'son', { s: 2, e: 2 }); // A deletes the first o
  const opsB = [b.insert(2, 'X')];                              // B types X between the two o letters
  send(opsB, a); send(opsA, b);
  eq(a.text(), b.text(), 'converges'); eq(a.text(), 'sXon', 'deleting the first o keeps X between where the o letters were');
  const c = new Doc('C'), d = new Doc('D'); send(type(c, 0, 'soon'), d);
  const opsC = applyChange(c, 'soon', 'son', { s: 3, e: 3 }); // C deletes the second o
  const opsD = [d.insert(2, 'X')];
  send(opsD, c); send(opsC, d);
  eq(c.text(), 'soXn', 'deleting the second o with X typed between them'); eq(c.text(), d.text(), 'converges too');
  ok(c.items.find((i) => i.ch === 'o' && i.del).id.c === 3 && a.items.find((i) => i.ch === 'o' && i.del).id.c === 2, 'different o letters were deleted'); }
// runs typed forward stay together; runs typed backward at one spot interleave
{ const a = new Doc('A'), b = new Doc('B');
  const fa = type(a, 0, 'aaaa'), fb = type(b, 0, 'bbbb'); send(fa, b); send(fb, a);
  eq(a.text(), b.text(), 'forward runs converge'); eq(a.text(), 'bbbbaaaa', 'forward-typed runs at the same spot stay whole');
  const c = new Doc('C'), d = new Doc('D'); const ba = [], bb = [];
  for (const ch of '4321') { ba.push(c.insert(0, 'c' + ch)); bb.push(d.insert(0, 'd' + ch)); }
  send(ba, d); send(bb, c);
  eq(c.text(), d.text(), 'backward runs converge'); eq(c.text(), 'd1c1d2c2d3c3d4c4', 'backward-typed runs at the same spot interleave: ' + c.text()); }
// network
{ const docs = { A: new Doc('A'), B: new Doc('B') }; const net = new Net(docs, { latency: 100 });
  const op = docs.A.insert(0, 'x'); net.broadcast('A', op); eq(docs.B.text(), '', 'nothing arrives before the delay'); net.tick(99); eq(docs.B.text(), '', 'still in flight'); net.tick(1); eq(docs.B.text(), 'x', 'arrives after the delay');
  net.online.B = false; const o2 = docs.A.insert(1, 'y'); net.broadcast('A', o2); net.tick(1000); eq(docs.B.text(), 'x', 'an offline replica receives nothing'); ok(!net.quiet(), 'network is not quiet while a message waits');
  net.online.B = true; net.tick(1); eq(docs.B.text(), 'xy', 'it catches up when it returns'); ok(net.quiet(), 'quiet again');
  net.online.A = false; const o3 = docs.B.insert(2, 'z'); net.broadcast('B', o3); net.tick(1000); eq(docs.A.text(), 'xy', 'an offline replica cannot be reached');
  net.online.A = true; net.tick(1); eq(docs.A.text(), 'xyz', 'offline then back'); }
console.log(`${n - bad} / ${n} checks passed`);
process.exit(bad ? 1 : 0);
