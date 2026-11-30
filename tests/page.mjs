// Browser test of the page. Usage: node tests/page.mjs URL  (needs puppeteer-core and a Chrome binary)
import puppeteer from 'puppeteer-core';
const url = process.argv[2] || 'http://localhost:8124/';
const b = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'], headless: 'new' });
let fails = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shots = process.env.SHOTS;
const SIZES = [['desktop', 1280, 900], ['mobile', 390, 800], ['narrow 320', 320, 700]];
for (const [name, w, h] of process.env.QUICK ? [SIZES[0], SIZES[2]] : SIZES) { // QUICK=1 runs the desktop size only, for the mutation script
  const p = await b.newPage(); await p.setViewport({ width: w, height: h });
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e)));
  p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  p.on('requestfailed', (r) => errs.push('request failed ' + r.url()));
  p.on('response', (r) => r.status() >= 400 && errs.push(r.status() + ' ' + r.url()));
  await p.goto(url, { waitUntil: 'networkidle0' });
  console.log(name);
  {
    const pos = await p.$eval('.top', (e) => getComputedStyle(e).position);
    ok(w <= 800 ? pos === 'static' : pos === 'sticky', 'header is ' + pos + ' at ' + w + 'px');
    if (process.env.QUICK && w < 800) { await p.close(); continue; }
  }
  const text = (sel) => p.$eval(sel, (e) => e.textContent);
  const vclass = () => p.$eval('#verdict', (e) => e.className);
  const waitV = (cls, t = 8000) => p.waitForFunction((c) => document.getElementById('verdict').classList.contains(c), { timeout: t }, cls);
  const vals = () => p.$$eval('.peer textarea', (a) => a.map((t) => t.value));
  const fast = () => p.$eval('#lat', (e) => { e.value = 0; e.dispatchEvent(new Event('input')); });

  ok((await p.$$eval('.peer textarea', (a) => a.length)) === 3, 'three editors');
  ok((await vals()).join('|') === 'Meet at noon sharp|Meet at noon today|Meet at noon', 'the opening scenario has two offline edits: ' + JSON.stringify(await vals()));
  ok((await vclass()).includes('wait') && /offline: Ada, Ben/.test(await text('#verdict')), 'verdict says who is offline');
  ok((await p.$$eval('#peerA .net', (a) => a[0].getAttribute('aria-pressed'))) === 'true', 'Ada shows as offline');
  await fast();
  await p.click('#reconnect');
  await waitV('good');
  const v = await vals();
  ok(v[0] === v[1] && v[1] === v[2], 'after reconnecting all three agree: ' + JSON.stringify(v[0]));
  ok(v[0].startsWith('Meet at noon') && v[0].includes('sharp') && v[0].includes('today'), 'both concurrent edits survived');
  ok(!/sharp.*today.*sharp|today.*sharp.*today/.test(v[0]) && /^Meet at noon( sharp today| today sharp)$/.test(v[0]), 'the two phrases are not interleaved: ' + JSON.stringify(v[0]));
  ok((await p.$$eval('#conflicts li', (a) => a.length)) >= 1 && /both typed after "n" without seeing each other/.test(await text('#conflicts')), 'the conflict is explained: ' + (await text('#conflicts')).slice(0, 160));
  ok((await p.$$eval('.chip.cf', (a) => a.length)) >= 2, 'conflicting letters are outlined');
  ok((await p.$$eval('.chip', (a) => a.length)) === v[0].length, 'the weave has one chip per letter');
  for (const r of ['B', 'C']) { await p.click(`#tabs button[data-r=${r}]`); ok((await p.$$eval('.chip', (a) => a.length)) === v[0].length, 'weave of ' + r + ' lists every letter'); }
  ok((await text('#wire')) === '' && (await text('#wireCount')) === '(empty)', 'nothing left on the wire');

  // typing in a box reaches the others, and the caret stays on its letter when others edit
  await p.click('#reset'); await fast();
  await p.click('#taA'); await p.keyboard.type('hello');
  await waitV('good');
  ok((await vals()).every((x) => x === 'hello'), 'typing in one box appears in the others');
  await p.evaluate(() => { const t = document.getElementById('taB'); t.focus(); t.setSelectionRange(3, 3); });
  await p.evaluate(() => { const d = window.weft.docs.A, op = d.insert(0, 'X'); window.weft.net.broadcast('A', op); document.getElementById('taA').value = d.text(); });
  await sleep(400);
  ok((await p.$eval('#taB', (t) => t.value + '|' + t.selectionStart)) === 'Xhello|4', 'caret stays on its letter when someone edits before it: ' + (await p.$eval('#taB', (t) => t.value + '|' + t.selectionStart)));
  await p.focus('#taC'); await p.keyboard.sendCharacter('\u{1F600}');
  await waitV('good');
  ok((await vals()).every((x) => x.includes('\u{1F600}')), 'an emoji arrives whole');
  await p.keyboard.press('Backspace');
  await waitV('good');
  ok((await vals()).every((x) => !x.includes('\u{1F600}') && !/[\ud800-\udfff]/.test(x)), 'backspace removes the whole emoji everywhere');
  ok((await p.$$eval('.chip.del', (a) => a.length)) >= 1, 'the deleted letter shows struck in the weave');

  // offline button
  await p.click('#peerB .net'); await p.click('#taA'); await p.keyboard.type('!');
  await sleep(300);
  ok((await text('#taB')) !== (await text('#taA')) || (await p.$eval('#taB', (t) => t.value)) !== (await p.$eval('#taA', (t) => t.value)), 'an offline editor does not receive');
  ok((await vclass()).includes('wait'), 'verdict is waiting while someone is offline');
  await p.click('#peerB .net'); await waitV('good');
  const v2 = await vals(); ok(v2[0] === v2[1] && v2[1] === v2[2], 'back online, all agree');

  // an offline editor with nothing to say still stops the page from claiming everyone agrees
  await p.click('#peerC .net'); await sleep(150);
  ok((await vclass()).includes('wait') && /offline: Cy/.test(await text('#verdict')), 'verdict is not green while someone is offline: ' + (await text('#verdict')));
  await p.click('#peerC .net'); await waitV('good');

  // equal letters: the caret decides which one is deleted
  await p.click('#reset'); await fast();
  await p.click('#taA'); await p.keyboard.type('soon'); await waitV('good');
  await p.click('#peerA .net'); await p.click('#peerB .net');
  await p.$eval('#taA', (e) => { e.focus(); e.setSelectionRange(2, 2); });
  await p.keyboard.press('Backspace');
  await p.$eval('#taB', (e) => { e.focus(); e.setSelectionRange(2, 2); });
  await p.keyboard.type('X');
  ok((await vals()).slice(0, 2).join('|') === 'son|soXon', 'before reconnecting: ' + JSON.stringify(await vals()));
  await p.click('#reconnect'); await waitV('good');
  ok((await vals()).every((x) => x === 'sXon'), 'deleting the first o and typing between the o letters gives sXon: ' + JSON.stringify(await vals()));

  // forward Delete between equal letters removes the letter after the caret
  await p.click('#reset'); await fast();
  await p.click('#taA'); await p.keyboard.type('soon'); await waitV('good');
  await p.click('#peerA .net'); await p.click('#peerB .net');
  await p.$eval('#taA', (e) => { e.focus(); e.setSelectionRange(2, 2); });
  await p.keyboard.press('Delete');
  await p.$eval('#taB', (e) => { e.focus(); e.setSelectionRange(2, 2); });
  await p.keyboard.type('X');
  ok((await vals()).slice(0, 2).join('|') === 'son|soXon', 'before reconnecting (forward delete): ' + JSON.stringify(await vals()));
  await p.click('#reconnect'); await waitV('good');
  ok((await vals()).every((x) => x === 'soXn'), 'forward-deleting the second o and typing between the o letters gives soXn: ' + JSON.stringify(await vals()));

  // a huge paste is cut at the box limit and does not freeze the page
  await p.click('#reset'); await fast();
  const tp = Date.now();
  await p.focus('#taA');
  await p.evaluate(() => document.execCommand('insertText', false, 'x'.repeat(30000)));
  await waitV('good', 20000);
  const len = await p.$eval('#taA', (e) => e.value.length);
  ok(len <= 2000 && len > 0 && Date.now() - tp < 6000, 'a 30000 letter paste keeps ' + len + ' letters and took ' + (Date.now() - tp) + ' ms');
  ok((await p.$eval('#taA', (e) => e.maxLength)) === 2000, 'the box limit is 2000');
  // even where the limit is bypassed (a script setting the value), the edit is refused
  await p.click('#reset'); await fast();
  await p.$eval('#taB', (e) => { e.value = 'y'.repeat(5000); e.dispatchEvent(new Event('input')); });
  ok((await p.$eval('#taB', (e) => e.value)) === '' && (await p.evaluate(() => window.weft.docs.B.length())) === 0, 'a 5000 letter edit that bypasses the box limit is refused');
  await p.click('#reset'); await fast();

  // the conflict list adds entries instead of rebuilding, and keeps the latest 30
  await p.evaluate(() => {
    const { docs, net } = window.weft; net.online.A = false; net.online.B = false;
    for (const r of 'AB') for (let i = 0; i < 40; i++) net.broadcast(r, docs[r].insert(0, r.toLowerCase()));
  });
  await p.click('#reconnect'); await waitV('good', 20000);
  ok((await p.$$eval('#conflicts li', (a) => a.length)) === 30, 'the list shows the latest 30 conflicts: ' + (await p.$$eval('#conflicts li', (a) => a.length)));
  ok((await p.$eval('#conflicts', (e) => e.getAttribute('aria-relevant'))) === 'additions', 'the live list announces additions only');
  await p.$eval('#conflicts li:last-child', (e) => { e._mark = true; });
  await p.evaluate(() => {
    const { docs, net } = window.weft; net.online.A = false; net.online.B = false;
    for (const r of 'AB') net.broadcast(r, docs[r].insert(0, r === 'A' ? 'P' : 'Q'));
  });
  await p.click('#reconnect'); await waitV('good', 10000);
  ok(await p.$$eval('#conflicts li', (a) => a.some((e) => e._mark)) && (await p.$$eval('#conflicts li', (a) => a.length)) === 30, 'new conflicts are appended and old entries are not rebuilt');
  await p.click('#reset');

  // other scenarios converge
  for (const s of ['three', 'delete', 'twice']) {
    await p.click(`[data-scn=${s}]`); await fast(); await p.click('#reconnect'); await waitV('good');
    const x = await vals(); ok(x[0] === x[1] && x[1] === x[2], s + ' converges: ' + JSON.stringify(x[0]));
    if (s === 'three') ok(/^see you (all|both|soon) (all|both|soon) (all|both|soon) at the cafe$/.test(x[0]) && ['all', 'both', 'soon'].every((q) => x[0].includes(q)), 'three-way: each word stays whole: ' + JSON.stringify(x[0]));
    if (s === 'delete') ok(x[0] === 'Meet at ish', 'delete vs type keeps the new letters: ' + JSON.stringify(x[0]));
    if (s === 'twice') { ok(x[0] === 'colur', 'double delete removes the letter once: ' + JSON.stringify(x[0])); ok(/deleted the same letter/.test(await text('#conflicts')), 'double delete is listed'); }
  }

  // break the tie-break: the red warning appears
  await p.click('#naive'); await fast();
  await p.click('[data-scn=same]'); await p.click('#reconnect');
  await waitV('bad');
  ok(/disagree/.test(await text('#verdict')), 'red warning without the tie-break: ' + (await text('#verdict')));
  const nv = await vals(); ok(!(nv[0] === nv[1] && nv[1] === nv[2]), 'the copies really differ: ' + JSON.stringify(nv));
  await p.click('#naive'); await p.click('[data-scn=same]'); await fast(); await p.click('#reconnect'); await waitV('good');
  ok(true, 'turning the tie-break back on recovers');

  if (shots) { await p.click('[data-scn=three]'); await fast(); await p.click('#reconnect'); await waitV('good'); await p.screenshot({ path: `${shots}/${w}.png`, fullPage: true }); }
  const dup = await p.evaluate(() => { const ids = [...document.querySelectorAll('[id]')].map((e) => e.id); return ids.filter((x, i) => ids.indexOf(x) !== i); });
  ok(dup.length === 0, 'no duplicate ids ' + dup.join(','));
  ok(errs.length === 0, 'no console or network errors ' + errs.join('|'));
  ok(!(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), 'no horizontal overflow');
  const bad = await p.evaluate(() => {
    const W = document.documentElement.clientWidth; const out = [];
    for (const e of document.querySelectorAll('main *, header *, footer *')) {
      if (e.closest('.chips')) continue;
      const r = e.getBoundingClientRect();
      if (r.width && (r.right > W + 1 || r.left < -1)) out.push(e.tagName + '.' + e.className + ' ' + Math.round(r.right));
    }
    return out.slice(0, 5);
  });
  ok(bad.length === 0, 'every element inside the viewport ' + bad.join(', '));
  const kb = await p.evaluate(() => [...document.querySelectorAll('button, textarea, input')].filter((e) => e.tabIndex < 0).length);
  ok(kb === 0, 'controls are keyboard reachable');
  if (!process.env.QUICK) { await p.evaluate(() => window.scrollTo(0, 0)); await p.click('nav a[href="#how"]'); await sleep(1000);
    const th = await p.$eval('#how h2', (e) => e.getBoundingClientRect().top), hb = await p.$eval('.top', (e) => getComputedStyle(e).position === 'sticky' ? e.getBoundingClientRect().bottom : 0);
    ok(th >= hb - 1 && th < 200, 'after a nav click the heading is below the header (' + Math.round(th) + ' vs header ' + Math.round(hb) + ')'); }
  for (const id of process.env.QUICK ? [] : ['demo', 'how', 'checks', 'limits']) {
    const q = await b.newPage(); await q.setViewport({ width: w, height: h });
    await q.goto(url + '#' + id, { waitUntil: 'networkidle0' }); await sleep(900);
    const t = await q.evaluate((i) => document.querySelector('#' + i + ' h2').getBoundingClientRect().top, id);
    const atEnd = await q.evaluate(() => innerHeight + scrollY >= document.documentElement.scrollHeight - 2);
    ok(t >= 0 && (t < 160 || atEnd), `cold #${id} deep link lands on its heading (${Math.round(t)})`);
    await q.close();
  }
  await p.close();
}
await b.close();
console.log(fails ? 'PAGE TEST FAILED' : 'PAGE TEST PASS');
process.exit(fails ? 1 : 0);
