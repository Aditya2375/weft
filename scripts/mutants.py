#!/usr/bin/env python3
"""Mutation check for the merge rules in docs/src.

Each mutant breaks one rule. The unit tests and the fuzz run must fail on every one.
A survivor means the tests cannot see that rule. Equivalent mutants are not listed.

Usage: python3 scripts/mutants.py   (needs npm ci and Chrome for the page mutants)
"""
import os, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
R, E, N = "docs/src/rga.js", "docs/src/edit.js", "docs/src/net.js"
A, C = "docs/app.js", "docs/style.css"  # page mutants also run the browser test (desktop size only)
MUTANTS = [
    ("ids compare replicas before counters", R, "(a.c !== b.c ? a.c - b.c : a.r < b.r ? -1 : a.r > b.r ? 1 : 0)", "(a.r !== b.r ? (a.r < b.r ? -1 : 1) : a.c - b.c)"),
    ("replica names are not used to break ties", R, "a.r < b.r ? -1 : a.r > b.r ? 1 : 0)", "0)"),
    ("smaller id goes first", R, "while (i < this.items.length && cmp(this.items[i].id, op.id) > 0) i++;", "while (i < this.items.length && cmp(this.items[i].id, op.id) < 0) i++;"),
    ("skip stops at equal ids too early (>= 0 becomes > 1)", R, "cmp(this.items[i].id, op.id) > 0) i++;", "cmp(this.items[i].id, op.id) > 1) i++;"),
    ("insert ignores its origin", R, "i = this.items.indexOf(o) + 1;", "i = 0;"),
    ("insert goes before its origin", R, "i = this.items.indexOf(o) + 1;", "i = this.items.indexOf(o);"),
    ("the clock does not follow what was seen", R, "this.clock = Math.max(this.clock, op.id.c);", ""),
    ("the clock follows the wrong side", R, "this.clock = Math.max(this.clock, op.id.c);", "this.clock = Math.min(this.clock, op.id.c);"),
    ("local insert uses the origin one place too early", R, "if (++seen === index) { origin = it.id; break; }", "if (++seen === index - 1) { origin = it.id; break; }"),
    ("local insert counts deleted letters", R, "for (const it of this.items) { if (it.del) continue; if (++seen === index)", "for (const it of this.items) { if (++seen === index)"),
    ("local delete counts deleted letters", R, "for (const it of this.items) { if (it.del) continue; if (seen++ === index) { target = it.id; break; } }", "for (const it of this.items) { if (seen++ === index) { target = it.id; break; } }"),
    ("delete removes the item instead of marking it", R, "it.del = true;\n  }\n}", "it.del = true; this.items.splice(this.items.indexOf(it), 1);\n  }\n}"),
    ("deleted letters still show in the text", R, "text() { let s = ''; for (const it of this.items) if (!it.del) s += it.ch; return s; }", "text() { let s = ''; for (const it of this.items) s += it.ch; return s; }"),
    ("length counts deleted letters", R, "length() { let n = 0; for (const it of this.items) if (!it.del) n++; return n; }", "length() { let n = 0; for (const it of this.items) n++; return n; }"),
    ("operations are applied without waiting for dependencies", R, "for (const k in op.deps) if (k !== op.r && op.deps[k] > (this.vv[k] || 0)) return false;", ""),
    ("operations from one sender may overtake each other", R, "if (op.seq !== (this.vv[op.r] || 0) + 1) return false;", "if (op.seq < (this.vv[op.r] || 0) + 1) return false;"),
    ("duplicates are applied again", R, "if (op.seq <= (this.vv[op.r] || 0)) return [];", ""),
    ("a waiting duplicate is queued twice", R, "if (this.pending.some((p) => p.r === op.r && p.seq === op.seq)) return [];", ""),
    ("pending is scanned once only", R, "for (let again = true; again;) {", "for (let again = true; again; again = false) {"),
    ("deps are not stamped on operations", R, "return { kind, r: this.r, seq, deps: { ...this.vv }, ...body };", "return { kind, r: this.r, seq, deps: {}, ...body };"),
    ("tie-break is off in normal mode", R, "this.naive = !!opts.naive;", "this.naive = true;"),
    ("concurrency test ignores the first operation", R, "export const concurrent = (a, b) => !((b.deps[a.r] || 0) >= a.seq) && !((a.deps[b.r] || 0) >= b.seq);", "export const concurrent = (a, b) => !((a.deps[b.r] || 0) >= b.seq);"),
    ("double deletes are not reported", R, "if (it.del) this.conflicts.push({ kind: 'delete', target: op.target, ch: it.ch });", ""),
    ("visibleIndexOf counts deleted letters", R, "if (cmp(it.id, id) === 0) return n; if (!it.del) n++;", "if (cmp(it.id, id) === 0) return n; n++;"),
    ("idAt counts deleted letters", R, "for (const it of this.items) { if (it.del) continue; if (seen++ === index) return it.id; }", "for (const it of this.items) { if (seen++ === index) return it.id; }"),
    ("diff keeps no common prefix", E, "while (p < max && a[p] === b[p]) p++;", ""),
    ("diff keeps no common suffix", E, "while (s < max - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;", ""),
    ("diff suffix may overlap the prefix", E, "while (s < max - p &&", "while (s < max &&"),
    ("text box change deletes after inserting", E, "for (let i = 0; i < d.removed; i++) ops.push(doc.remove(d.pos));\n  let at = d.pos;\n  for (const ch of d.added) ops.push(doc.insert(at++, ch));", "let at = d.pos;\n  for (const ch of d.added) ops.push(doc.insert(at++, ch));\n  for (let i = 0; i < d.removed; i++) ops.push(doc.remove(d.pos));"),
    ("typed letters are inserted in reverse", E, "for (const ch of d.added) ops.push(doc.insert(at++, ch));", "for (const ch of d.added) ops.push(doc.insert(at, ch));"),
    ("code points become UTF-16 units", E, "export const cps = (s) => Array.from(s);", "export const cps = (s) => s.split('');"),
    ("the network delivers while a replica is offline", N, "this.online[m.from] !== false && this.online[m.to]", "this.online[m.from] !== false"),
    ("the network delivers early", N, "m.at <= this.now &&", "m.at <= this.now + 50 &&"),
    ("the network never delivers duplicates", N, "const copies = this.rnd() < this.dupRate ? 2 : 1;", "const copies = 1;"),
    ("quiet ignores held-back operations", N, " && Object.values(this.docs).every((d) => d.pending.length === 0)", ""),
    ("every pair of inserts counts as sharing an origin", R, "const sameOrigin = (a, b) => (a === null && b === null) || (a && b && cmp(a, b) === 0);", "const sameOrigin = () => true;"),
    ("the conflict report ignores the origin", R, "sameOrigin(o.origin, op.origin) && concurrent(o, item)", "concurrent(o, item)"),
    ("the conflict report ignores concurrency", R, "sameOrigin(o.origin, op.origin) && concurrent(o, item)", "sameOrigin(o.origin, op.origin)"),
    ("insert accepts an index past the end", R, "if (index < 0 || index > this.length()) throw", "if (index < 0) throw"),
    ("insert accepts a negative index", R, "if (index < 0 || index > this.length()) throw", "if (index > this.length()) throw"),
    ("delete accepts an index past the end", R, "if (index < 0 || index >= this.length()) throw", "if (index < 0) throw"),
    ("delete accepts a negative index", R, "if (index < 0 || index >= this.length()) throw", "if (index >= this.length()) throw"),
    ("the caret is ignored when resolving a change", E, "  if (sel) {", "  if (false) {"),
    ("the delete key direction is ignored", E, "tries.push(...(sel.dir === 'f' ? [fwd, back] : [back, fwd]));", "tries.push(...([back, fwd]));"),
    ("the delete key direction is read backwards", E, "sel.dir === 'f' ? [fwd, back] : [back, fwd]", "sel.dir === 'f' ? [back, fwd] : [fwd, back]"),
    ("a selection is not replaced", E, "if (sel.s !== sel.e) tries.push([sel.s, sel.e]);", "if (false) tries.push([sel.s, sel.e]);"),
    ("typing ignores the caret", E, "else tries.push([sel.s, sel.s]);", "else tries.push([b.length, b.length]);"),
    ("the verdict ignores who is offline", A, "const allOn = PEOPLE.every((p) => net.online[p.r]);", "const allOn = true;"),
    ("the conflict list is never trimmed", A, "while (ol.children.length > MAX_LISTED) ol.removeChild(ol.firstChild);", ""),
    ("the conflict list is rebuilt on every change", A, "if (shownFor !== viewing + '#' + d.id || shownCount > d.conflicts.length)", "if (true)"),
    ("the caret before an edit is not recorded", A, "const sel = b.sel; b.sel = null;", "const sel = null; b.sel = null;"),
    ("the delete key is not recorded", A, "const dir = /Forward$/.test(it) ? 'f' : /Backward$/.test(it) ? 'b' : '';", "const dir = '';"),
    ("the box limit is gone", A, "ta.maxLength = MAX_CHARS;", ""),
    ("a huge paste is accepted", A, "if (cps(b.ta.value).length - cps(b.prev).length > MAX_CHARS) { b.ta.value = b.prev; return; }", ""),
    ("the remote caret is not restored", A, "b.ta.setSelectionRange(unitIndex(t, s), unitIndex(t, e));", ""),
    ("the header stays sticky on narrow screens", C, "  .top { position: static; }", "  .top { position: sticky; }"),
]


def tests(path):
    for cmd in (["node", "tests/units.mjs"], ["node", "tests/fuzz.mjs", "120"]):
        r = subprocess.run(cmd, cwd=ROOT, capture_output=True, timeout=120)
        if r.returncode != 0:
            return False
    if path in (A, C):
        r = subprocess.run(["sh", "tests/run_page.sh"], cwd=ROOT, capture_output=True, timeout=180, env={**os.environ, "QUICK": "1"})
        if r.returncode != 0:
            return False
    return True


def main():
    survivors = []
    for name, path, old, new in MUTANTS:
        full = os.path.join(ROOT, path)
        src = open(full).read()
        if src.count(old) != 1:
            print(f"BAD MUTANT (pattern found {src.count(old)} times): {name}")
            survivors.append(name)
            continue
        open(full, "w").write(src.replace(old, new))
        try:
            try:
                passed = tests(path)
            except subprocess.TimeoutExpired:
                passed = False  # a hang counts as a failure
        finally:
            open(full, "w").write(src)
        print(("SURVIVED " if passed else "killed   ") + name, flush=True)
        if passed:
            survivors.append(name)
    print(f"{len(MUTANTS) - len(survivors)} of {len(MUTANTS)} killed")
    sys.exit(1 if survivors else 0)


main()
