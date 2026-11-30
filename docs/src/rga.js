// A replicated growable array for text (RGA), with causal delivery.
//
// Every character is an item with a unique id {c, r}: a Lamport counter and the replica that typed it.
// An insert names the item it was typed after (its origin). Items are never removed, only marked deleted
// (a tombstone), so an origin always stays in the list. Two inserts after the same origin are ordered by
// id, the larger id first, and that rule is the same on every replica.
//
// Operations carry the version vector of their sender at creation (deps). A replica applies an operation
// only when it has applied everything in deps and the sender's previous operation, so an insert's origin
// and a delete's target always exist when they are needed. Duplicates are ignored.

export const cmp = (a, b) => (a.c !== b.c ? a.c - b.c : a.r < b.r ? -1 : a.r > b.r ? 1 : 0);
export const key = (id) => id.c + '@' + id.r;

export class Doc {
  constructor(replica, opts = {}) {
    this.r = replica;
    this.naive = !!opts.naive; // teaching mode: ignore the tie-break and insert right after the origin
    this.items = [];           // every character ever typed, in document order
    this.index = new Map();    // key(id) -> item
    this.vv = {};              // replica -> highest sequence number applied
    this.clock = 0;            // Lamport counter
    this.pending = [];         // received but not yet deliverable
    this.conflicts = [];       // concurrent inserts at the same spot, and concurrent deletes of one character
  }

  text() { let s = ''; for (const it of this.items) if (!it.del) s += it.ch; return s; }
  length() { let n = 0; for (const it of this.items) if (!it.del) n++; return n; }
  ready(op) {
    if (op.seq !== (this.vv[op.r] || 0) + 1) return false;
    for (const k in op.deps) if (k !== op.r && op.deps[k] > (this.vv[k] || 0)) return false;
    return true;
  }
  stamp(kind, body) {
    const seq = (this.vv[this.r] || 0) + 1;
    return { kind, r: this.r, seq, deps: { ...this.vv }, ...body };
  }

  // Local edits. index counts visible characters.
  insert(index, ch) {
    if (index < 0 || index > this.length()) throw new RangeError('insert index out of range');
    let origin = null, seen = 0;
    if (index > 0) {
      for (const it of this.items) { if (it.del) continue; if (++seen === index) { origin = it.id; break; } }
    }
    const id = { c: this.clock + 1, r: this.r };
    const op = this.stamp('ins', { id, origin, ch });
    this.apply(op);
    return op;
  }
  remove(index) {
    if (index < 0 || index >= this.length()) throw new RangeError('delete index out of range');
    let seen = 0, target = null;
    for (const it of this.items) { if (it.del) continue; if (seen++ === index) { target = it.id; break; } }
    const op = this.stamp('del', { target });
    this.apply(op);
    return op;
  }
  idAt(index) { // id of the visible character at index
    let seen = 0;
    for (const it of this.items) { if (it.del) continue; if (seen++ === index) return it.id; }
    return null;
  }
  visibleIndexOf(id) { // visible characters strictly before the item with this id; id null means the start
    if (!id) return 0;
    let n = 0;
    for (const it of this.items) { if (cmp(it.id, id) === 0) return n; if (!it.del) n++; }
    return n;
  }

  // Remote operations. Returns the operations that became applied, in order.
  receive(op) {
    if (op.seq <= (this.vv[op.r] || 0)) return [];
    if (this.pending.some((p) => p.r === op.r && p.seq === op.seq)) return [];
    this.pending.push(op);
    const done = [];
    for (let again = true; again;) {
      again = false;
      for (let i = 0; i < this.pending.length; i++) {
        if (this.ready(this.pending[i])) {
          const [o] = this.pending.splice(i, 1);
          this.apply(o); done.push(o); again = true; break;
        }
      }
    }
    return done;
  }

  apply(op) {
    if (op.kind === 'ins') this.integrate(op); else this.tombstone(op);
    this.vv[op.r] = op.seq;
  }

  integrate(op) {
    const item = { id: op.id, origin: op.origin, ch: op.ch, del: false, r: op.r, seq: op.seq, deps: op.deps };
    let i = 0;
    if (op.origin) {
      const o = this.index.get(key(op.origin));
      if (!o) throw new Error('origin missing: causal delivery was broken');
      i = this.items.indexOf(o) + 1;
    }
    const start = i;
    if (!this.naive) { while (i < this.items.length && cmp(this.items[i].id, op.id) > 0) i++; }
    this.items.splice(i, 0, item);
    this.index.set(key(op.id), item);
    this.clock = Math.max(this.clock, op.id.c);
    // Report concurrent inserts after the same origin.
    const rival = this.items.filter((o) => o !== item && sameOrigin(o.origin, op.origin) && concurrent(o, item));
    if (rival.length) {
      this.conflicts.push({ kind: 'insert', origin: op.origin, item: op.id, ch: op.ch, rivals: rival.map((o) => ({ id: o.id, ch: o.ch })), skipped: i - start });
    }
  }

  tombstone(op) {
    const it = this.index.get(key(op.target));
    if (!it) throw new Error('delete target missing: causal delivery was broken');
    if (it.del) this.conflicts.push({ kind: 'delete', target: op.target, ch: it.ch });
    it.del = true;
  }
}

const sameOrigin = (a, b) => (a === null && b === null) || (a && b && cmp(a, b) === 0);
// Neither operation had seen the other when it was made.
export const concurrent = (a, b) => !((b.deps[a.r] || 0) >= a.seq) && !((a.deps[b.r] || 0) >= b.seq);
