// Usage: node bench/tools/floor.mjs (env CHROME_PATH)
// Floor of the patching approach: the same patched DOM methods with only the
// matching logic (no bookkeeping, no final check), against hydrom and the reference walk.
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
const SRC = fileURLToPath(new URL('../../src', import.meta.url));
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
const page = `<!doctype html><meta charset=utf-8><div id=host></div><script type=module>
import { hydrate, renderToString } from '/src/index.js';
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
const host = document.getElementById('host');
const html = renderToString(List, { document: document.implementation.createHTMLDocument('') });
// Minimal patched-method claim: cursor walk in page order, order checks, recorded listeners.
const D = Document.prototype, E = Element.prototype, N_ = Node.prototype;
let orig;
const saveOriginals = () => orig = { ce: D.createElement, tc: Object.getOwnPropertyDescriptor(N_, 'textContent'), ap: E.append, ae: EventTarget.prototype.addEventListener, cn: Object.getOwnPropertyDescriptor(E, 'className') };
let cur = null, root = null, listeners = null, on = false;
const fail = w => { throw new Error('mismatch ' + w); };
function next(n) { const f = n.firstChild; if (f) return f; for (;;) { if (n === root) return null; const s = n.nextSibling; if (s) return s; n = n.parentNode; } }
function install() {
  saveOriginals();
  D.createElement = function (name) { if (!on) return orig.ce.call(this, name); let n = cur; while (n && n.nodeType !== 1) n = next(n); if (!n || n.localName !== name) fail(name); cur = next(n); return n; };
  Object.defineProperty(N_, 'textContent', { ...orig.tc, set(v) { if (!on) return orig.tc.set.call(this, v); const t = this.firstChild; if (!t || t.nodeType !== 3 || t.data !== String(v) || t.nextSibling) fail('text'); } });
  E.append = function (...v) { if (!on) return orig.ap.apply(this, v); for (const x of v) if (x.parentNode !== this) fail('order'); };
  EventTarget.prototype.addEventListener = function (t, l, o) { if (!on) return orig.ae.call(this, t, l, o); listeners.push(this, t, l); };
  Object.defineProperty(E, 'className', { ...orig.cn, set(v) { if (!on) return orig.cn.set.call(this, v); if (this.getAttribute('class') !== String(v)) fail('class ' + this.outerHTML.slice(0, 80) + ' | ' + html.slice(0, 120)); } });
}
let installed = false;
function floorHydrate(r) {
  if (!installed) { install(); installed = true; }
  root = r; cur = r; listeners = []; on = true;
  try { const out = List(document); if (out !== r) fail('root'); } finally { on = false; }
  for (let i = 0; i < listeners.length; i += 3) orig.ae.call(listeners[i], listeners[i + 1], listeners[i + 2]);
  return listeners;
}
let keep = [];
const reset = () => { for (const h of keep) h.dispose?.(); keep = []; host.innerHTML = html; };
const runs = {
  floor: () => { const l = floorHydrate(host.firstChild); keep.push({ dispose() { for (let i = 0; i < l.length; i += 3) l[i].removeEventListener(l[i + 1], l[i + 2]); } }); },
  hydrom: () => keep.push(hydrate(host.firstChild, List, undefined, { strategy: 'incremental' }))
};
window.one = k => { reset(); const t = performance.now(); runs[k](); return performance.now() - t; };
window.hot = k => { const s = []; for (let i = 0; i < 41; i++) { const t = window.one(k); if (i >= 10) s.push(t); } s.sort((a, b) => a - b); return s[15]; };
window.ready = true;
</script>`;
const server = createServer(async (req, res) => {
  if (req.url === '/') { res.setHeader('content-type', 'text/html'); return res.end(page); }
  const m = /^\/src(\/[\w.-]+\.js)$/.exec(req.url);
  if (!m) { res.statusCode = 404; return res.end(); }
  res.setHeader('content-type', 'text/javascript'); res.end(await readFile(SRC + m[1]));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox'] });
const context = await browser.newContext();
const med = a => [...a].sort((x, y) => x - y)[a.length >> 1];
const res = {};
for (const k of ['floor', 'hydrom']) res[k] = { hot: [], cold: [] };
for (let r = 0; r < 12; r++) for (const k of r % 2 ? ['hydrom', 'floor'] : ['floor', 'hydrom']) {
  const p = await context.newPage(); p.on('pageerror', e => console.log('ERR', e.message)); await p.goto(origin + '/'); await p.waitForFunction(() => window.ready);
  res[k].cold.push(await p.evaluate(k => window.one(k), k)); await p.close();
}
for (let r = 0; r < 6; r++) for (const k of ['floor', 'hydrom']) {
  const p = await context.newPage(); await p.goto(origin + '/'); await p.waitForFunction(() => window.ready);
  res[k].hot.push(await p.evaluate(k => window.hot(k), k)); await p.close();
}
console.table(Object.fromEntries(Object.entries(res).map(([k, v]) => [k, { hot: +med(v.hot).toFixed(2), cold: +med(v.cold).toFixed(2) }])));
await browser.close(); server.close();
