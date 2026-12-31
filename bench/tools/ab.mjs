// A/B: a baseline copy of src (A=path) against this checkout's src (or B=path),
// alternating fresh tabs and order each round. Usage:
//   git worktree add /tmp/base <ref> && A=/tmp/base/src node bench/tools/ab.mjs
// Env: ROUNDS, COLD, KINDS=hydrate,mount,plain, TASKS=1 (hot hydrations in separate tasks), CHROME_PATH.
// Hot: median of 31 (after 10 warm-ups) per tab; reported: median over ROUNDS tabs.
// Cold: first hydration in a fresh tab; reported: median over COLD tabs.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
const ROUNDS = +(process.env.ROUNDS || 8), COLD = +(process.env.COLD || 16);
if (!process.env.A) throw new Error('Set A to the src folder of the baseline');
const dirs = { base: process.env.A, work: process.env.B || fileURLToPath(new URL('../../src', import.meta.url)) };
const page = which => `<!doctype html><meta charset=utf-8><div id=host></div><script type=module>
import { hydrate, mount, renderToString } from '/${which}/index.js';
const N = 1000;
function List(document) {
  const ul = document.createElement('ul');
  for (let i = 0; i < N; i++) {
    const li = document.createElement('li'); li.className = 'row';
    const label = document.createElement('span'); label.textContent = 'Row ' + i;
    const button = document.createElement('button'); button.textContent = 'x';
    button.addEventListener('click', () => { label.textContent = 'clicked'; });
    li.append(label, button); ul.append(li);
  }
  return ul;
}
window.__hydrate = hydrate;
const host = document.getElementById('host');
const html = renderToString(List, { document: document.implementation.createHTMLDocument('') });
let keep = [];
const reset = setup => { if (setup === 'plain') setup = false; for (const h of keep) h.dispose(); keep = []; if (setup) host.innerHTML = html; else host.replaceChildren(); };
const runs = {
  hydrate: () => { const h = hydrate(host.firstChild, List, undefined, { strategy: 'incremental' }); keep.push(h); return h; },
  mount: () => { const h = mount(host, List); keep.push(h); return h; },
  plain: () => { host.append(List(document)); }
};
window.one = kind => { reset(kind === 'hydrate' ? true : kind); const t = performance.now(); runs[kind](); return performance.now() - t; };
window.hot = kind => { const s = []; for (let i = 0; i < 41; i++) { const t = window.one(kind); if (i >= 10) s.push(t); } s.sort((a, b) => a - b); return s[15]; };
window.hotTasks = async kind => { if (kind === 'plain') { window.one('hydrate'); await new Promise(r => setTimeout(r, 50)); } const s = []; for (let i = 0; i < 31; i++) { await new Promise(r => setTimeout(r, 0)); const t = window.one(kind); if (i >= 10) s.push(t); } s.sort((a, b) => a - b); return s[10]; };
window.check = () => { reset(true); const old = host.firstChild; const h = runs.hydrate(); const b = host.querySelectorAll('button'); b[5].click(); return h.root === old && h.strategy === 'incremental' && host.querySelectorAll('li')[5].firstChild.textContent === 'clicked' && b.length === N; };
window.ready = true;
</script>`;
const server = createServer(async (req, res) => {
  const m = /^\/(base|work)(\/[\w.-]+\.js)?$/.exec(req.url);
  if (!m) { res.statusCode = 404; return res.end(); }
  if (!m[2]) { res.setHeader('content-type', 'text/html'); return res.end(page(m[1])); }
  try { res.setHeader('content-type', 'text/javascript'); res.end(await readFile(dirs[m[1]] + m[2])); } catch { res.statusCode = 404; res.end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox'] });
const context = await browser.newContext();
const open = async which => { const p = await context.newPage(); p.on('pageerror', e => console.log('ERR', which, e.message)); await p.goto(origin + '/' + which); await p.waitForFunction(() => window.ready); return p; };
const med = a => [...a].sort((x, y) => x - y)[a.length >> 1];
const kinds = (process.env.KINDS || 'hydrate').split(',');
const TASKS = !!process.env.TASKS;
const out = {};
for (const which of ['base', 'work']) { const p = await open(which); out[which] = { correct: await p.evaluate(() => window.check()) }; await p.close(); }
for (const kind of kinds) {
  const hot = { base: [], work: [] }, cold = { base: [], work: [] };
  for (let r = 0; r < ROUNDS; r++) for (const which of r % 2 ? ['work', 'base'] : ['base', 'work']) { const p = await open(which); hot[which].push(await p.evaluate(([k, t]) => t ? window.hotTasks(k) : window.hot(k), [kind, TASKS])); await p.close(); }
  for (let r = 0; r < COLD; r++) for (const which of r % 2 ? ['work', 'base'] : ['base', 'work']) { const p = await open(which); cold[which].push(await p.evaluate(k => window.one(k), kind)); await p.close(); }
  for (const which of ['base', 'work']) out[which][kind] = `hot ${med(hot[which]).toFixed(2)}  cold ${med(cold[which]).toFixed(2)}`;
}
console.table(out);
await browser.close(); server.close();
