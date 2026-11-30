// Random editing sessions over a hostile network. Usage: node tests/fuzz.mjs [sessions]
import { Doc, cmp, key } from '../docs/src/rga.js';
import { Net } from '../docs/src/net.js';
const N = +process.argv[2] || 500;
let seed = 12345;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const ri = (n) => Math.floor(rnd() * n);
const ALPHA = ['a', 'b', 'c', 'd', ' ', '\n', '😀', 'é', 'x'];

// An independent oracle for the order: a tree whose children are sorted by id, larger first, read depth first.
function oracleOrder(ops) {
  const kids = new Map(); kids.set('root', []);
  for (const o of ops) if (o.kind === 'ins') kids.set(key(o.id), []);
  for (const o of ops) if (o.kind === 'ins') kids.get(o.origin ? key(o.origin) : 'root').push(o);
  const out = [];
  const walk = (k) => { for (const c of kids.get(k).sort((a, b) => cmp(b.id, a.id))) { out.push(c); walk(key(c.id)); } };
  walk('root');
  return out;
}

let fails = 0, conflicts = 0, pendingSeen = 0, maxPending = 0, edits = 0;
for (let s = 0; s < N; s++) {
  const k = 2 + ri(4);
  const names = 'ABCDE'.slice(0, k).split('');
  const docs = Object.fromEntries(names.map((x) => [x, new Doc(x)]));
  const net = new Net(docs, { latency: 50 + ri(300), jitter: ri(800), dupRate: rnd() * 0.3, rnd });
  const all = [];
  const steps = 20 + ri(120);
  for (let t = 0; t < steps; t++) {
    const who = names[ri(k)], d = docs[who];
    const r = rnd();
    if (r < 0.1) net.online[who] = !net.online[who];
    else if (r < 0.7 || d.length() === 0) {
      const at = ri(d.length() + 1), ch = ALPHA[ri(ALPHA.length)], was = Array.from(d.text());
      const op = d.insert(at, ch); all.push(op); net.broadcast(who, op); edits++;
      was.splice(at, 0, ch);
      if (d.text() !== was.join('')) fails++, console.log(`session ${s}: a local insert at ${at} did not land at ${at}`);
    } else {
      const at = ri(d.length()), was = Array.from(d.text());
      const op = d.remove(at); all.push(op); net.broadcast(who, op); edits++;
      was.splice(at, 1);
      if (d.text() !== was.join('')) fails++, console.log(`session ${s}: a local delete at ${at} removed the wrong letter`);
      if (at < d.length() && d.visibleIndexOf(d.idAt(at)) !== at) fails++, console.log(`session ${s}: idAt and visibleIndexOf disagree`);
    }
    net.tick(ri(200));
    for (const x of names) { pendingSeen += docs[x].pending.length > 0 ? 1 : 0; maxPending = Math.max(maxPending, docs[x].pending.length); }
  }
  for (const x of names) net.online[x] = true;
  for (let i = 0; i < 2000 && !net.quiet(); i++) net.tick(100);
  const fail = (m) => { fails++; console.log(`session ${s}: ${m}`); };
  if (!net.quiet()) fail('network did not settle');
  const t0 = docs.A.text();
  for (const x of names) if (docs[x].text() !== t0) fail(`replica ${x} differs: ${JSON.stringify(docs[x].text())} vs ${JSON.stringify(t0)}`);
  // oracle: the order of every item, deleted or not
  const want = oracleOrder(all).map((o) => key(o.id)).join(',');
  for (const x of names) if (docs[x].items.map((i) => key(i.id)).join(',') !== want) fail(`replica ${x} item order differs from the tree oracle`);
  // nothing lost: visible = typed minus deleted
  const dead = new Set(all.filter((o) => o.kind === 'del').map((o) => key(o.target)));
  const alive = all.filter((o) => o.kind === 'ins' && !dead.has(key(o.id))).map((o) => key(o.id)).sort().join(',');
  const have = docs.A.items.filter((i) => !i.del).map((i) => key(i.id)).sort().join(',');
  if (alive !== have) fail('survivors are not exactly typed minus deleted');
  // origin always before the item
  const pos = new Map(docs.A.items.map((it, i) => [key(it.id), i]));
  for (const it of docs.A.items) if (it.origin && pos.get(key(it.origin)) >= pos.get(key(it.id))) fail('an item sits before its origin');
  // replay in a random causal order on a fresh replica
  const f = new Doc('Z'); const shuffled = all.slice().sort(() => rnd() - 0.5);
  for (const o of shuffled) f.receive(o);
  if (f.text() !== t0 || f.pending.length) fail('replay in random order differs');
  // reported conflicts must be exactly the pairs of inserts that share an origin and were made without seeing each other
  const before = (x, y) => (y.deps[x.r] || 0) >= x.seq; // x happened before y
  const ins = all.filter((o) => o.kind === 'ins');
  const truth = new Set();
  for (let i = 0; i < ins.length; i++) for (let j = i + 1; j < ins.length; j++) {
    const x = ins[i], y = ins[j];
    const sameO = (x.origin === null && y.origin === null) || (x.origin && y.origin && key(x.origin) === key(y.origin));
    if (sameO && !before(x, y) && !before(y, x)) truth.add([key(x.id), key(y.id)].sort().join('|'));
  }
  const delCount = new Map();
  for (const o of all) if (o.kind === 'del') delCount.set(key(o.target), (delCount.get(key(o.target)) || 0) + 1);
  const wantDeletes = [...delCount.values()].reduce((n, c) => n + c - 1, 0);
  for (const x of names) {
    const got = [];
    for (const c of docs[x].conflicts) if (c.kind === 'insert') for (const rv of c.rivals) got.push([key(c.item), key(rv.id)].sort().join('|'));
    if (got.length !== truth.size || new Set(got).size !== got.length || !got.every((g) => truth.has(g))) fail(`replica ${x} reported ${got.length} conflicting pairs, ${truth.size} exist`);
    const dels = docs[x].conflicts.filter((c) => c.kind === 'delete').length;
    if (dels !== wantDeletes) fail(`replica ${x} reported ${dels} double deletes, ${wantDeletes} exist`);
  }
  conflicts += docs.A.conflicts.length;
}
console.log(`${N} sessions, ${edits} edits, ${conflicts} conflicts reported, ${pendingSeen} observations of a replica holding early operations (max ${maxPending}); ${fails ? fails + ' failures' : 'all replicas agreed every time'}`);
if (!conflicts || !pendingSeen) { console.log('the fuzz did not exercise conflicts or early arrival'); process.exit(1); }
process.exit(fails ? 1 : 0);
