# weft

A text CRDT in plain JavaScript, with a page that lets you break the network and watch the copies come back together.

Live: https://aditya2375.github.io/weft/

Three editors each keep their own copy of a text. Edits travel between them over a simulated network with a delay you set. Take an editor offline, type on both sides, reconnect. The copies end up identical. Underneath, a view lists every letter in the order a copy holds it, with its id, and explains each conflict it resolved.

## How it works

The algorithm is an RGA (replicated growable array), written from scratch in `docs/src/rga.js` with no dependencies and no build step.

- Every letter is an item with an id `{c, r}`: a Lamport counter and the replica that typed it. It also records the item it was typed after (its origin).
- An insert places the new item right after its origin, then skips over items with a larger id. So two inserts after the same origin are ordered by id, larger first, on every replica.
- A delete marks the item as deleted. It is never removed, so anything typed after it still has a place to attach.
- Every operation carries the version vector its sender had when it made the edit. A replica holds an operation back until everything it depends on has been applied. Duplicates are ignored.
- `docs/src/edit.js` turns a text box change into operations by keeping the common prefix and suffix. Items are Unicode code points, so an emoji is one item.
- `docs/src/net.js` is the network: deterministic, with delay, jitter, duplicates, reordering and offline replicas. It never loses a message.

## Tests

```
./scripts/test.sh          # unit checks and the fuzz run (node 20 or newer)
python3 scripts/mutants.py # break the rules one at a time (needs npm ci and Chrome for the page mutants)
npm ci && npm test         # browser test, needs Chrome (set CHROME if it is not /usr/bin/google-chrome)
```

- `tests/units.mjs`: the classic cases (same-spot inserts, delete against insert, double delete, early arrival, duplicates, emoji, offline network) and the text box diff.
- `tests/fuzz.mjs`: random sessions with two to five replicas, random edits and a hostile network. At the end every copy must have the same text and the same order of every item, including deleted ones. That order is compared with an independent oracle (a tree of letters sorted by id, read depth first). Survivors must be exactly the letters typed minus the letters deleted, the conflicts a copy reports must be exactly the pairs of inserts that share an origin and were made without seeing each other (and the double deletes), local edits must land where the editor put them, and replaying all operations in a random order on a fresh replica must give the same text. The run counts conflicts and early arrivals and fails if it saw none.
- `scripts/mutants.py`: 56 mutants of the merge, delivery, diff, network, page and style code. The unit tests and the fuzz run must fail on each; page mutants also run the browser test at desktop and 320 pixels. Equivalent mutants are not listed.
- `tests/page.mjs`: a browser run at 1280, 390 and 320 pixels. It makes conflicts, reconnects and checks that the boxes agree and the conflict is explained, that the caret stays on its letter when someone edits before it, that an emoji is typed and deleted whole, that the break-the-tie-break mode shows the red warning, and that nothing overflows.

## Limits

- Plain text only. No formatting, no shared cursors, no undo.
- Deleted letters are kept forever, so a long-lived document only grows.
- Each edit scans the list, so it costs time linear in the length of the document.
- The simulated network never loses a message. A real one would need acknowledgements and resending, since a missing edit blocks every later edit from the same sender.
- Everything runs in one tab. There is no server and nothing is saved.
- Items are code points. A letter with combining marks is several items and concurrent edits can split it.
- Runs typed forward at the same spot stay whole: two people typing "aaaa" and "bbbb" at once get one word after the other. Runs typed backward at the same spot (each letter inserted before the last) interleave, one letter from each person. Both outcomes are pinned by unit tests.
- Each box takes at most 2000 characters, because every letter is an item and every item is a message to the other two. A larger paste is cut off by the box. Text merged in from others can make a copy longer than that.
- Edits are matched to the caret or selection and the key the browser reports (Backspace or Delete), so which of two equal letters you deleted is respected. Where the browser gives no caret (undo, drag and drop, composition) the change is found by comparing the old and new text, and a deletion inside a run of equal letters can land on a neighbour of the same letter.
- Tested in Chrome only.

## Licence

MIT.
