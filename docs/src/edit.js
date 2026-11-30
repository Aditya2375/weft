// Turn a change of a text box into character operations.
// Items in the document are Unicode code points, so an emoji is one item and is never split.
// Text boxes count UTF-16 units, so positions are converted with cpIndex and unitIndex.

export const cps = (s) => Array.from(s);
export const cpIndex = (s, unit) => cps(s.slice(0, unit)).length;
export const unitIndex = (s, cp) => cps(s).slice(0, cp).join('').length;

// The common prefix and suffix are kept; whatever is between them was deleted and/or typed.
export function diff(before, after) {
  const a = cps(before), b = cps(after);
  let p = 0;
  const max = Math.min(a.length, b.length);
  while (p < max && a[p] === b[p]) p++;
  let s = 0;
  while (s < max - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  return { pos: p, removed: a.length - p - s, added: b.slice(p, b.length - s) };
}

// Work out what a text box change was. When the caret or selection before the edit is known (sel, in code
// points), it decides which of two equal letters was removed. A collapsed caret deletion tries the side the
// key points to first: sel.dir is 'f' for forward Delete and 'b' for Backspace (unknown keys try backward
// first). Without a caret, or when the change does not fit it (undo, drag and drop, composition), the
// common prefix and suffix are used.
export function resolve(before, after, sel) {
  if (sel) {
    const a = cps(before), b = cps(after);
    const tries = [];
    if (sel.s !== sel.e) tries.push([sel.s, sel.e]);
    else if (b.length < a.length) {
      const k = a.length - b.length;
      const back = [sel.s - k, sel.s], fwd = [sel.s, sel.s + k];
      tries.push(...(sel.dir === 'f' ? [fwd, back] : [back, fwd]));
    } else tries.push([sel.s, sel.s]);
    for (const [lo, hi] of tries) {
      if (lo < 0 || hi > a.length || lo > hi) continue;
      const tail = a.length - hi;
      if (b.length - tail < lo) continue;
      let fits = true;
      for (let i = 0; i < lo && fits; i++) if (a[i] !== b[i]) fits = false;
      for (let i = 0; i < tail && fits; i++) if (a[a.length - 1 - i] !== b[b.length - 1 - i]) fits = false;
      if (fits) return { pos: lo, removed: hi - lo, added: b.slice(lo, b.length - tail) };
    }
  }
  return diff(before, after);
}

// Apply a text box change to a Doc. Returns the operations made, in order.
export function applyChange(doc, before, after, sel) {
  const d = resolve(before, after, sel);
  const ops = [];
  for (let i = 0; i < d.removed; i++) ops.push(doc.remove(d.pos));
  let at = d.pos;
  for (const ch of d.added) ops.push(doc.insert(at++, ch));
  return ops;
}
