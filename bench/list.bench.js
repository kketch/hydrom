// Chromium benchmark: a list of 1000 rows (li > span + button with a click
// listener), built, mounted and hydrated in different ways.
//   Time:   median of 31 runs in one tab.
//   Memory: JS heap + DOM heap of the finished, interactive page after garbage
//           collection, each scenario in a fresh tab, median of 5 tabs.
// "incremental" is a reference: a hand-written, Incremental-DOM-style walk with
// elements opened and closed in page order. It is the target for hydrom.
// "FluxDOM 0.1.0" runs bench/fluxdom/List.flow, compiled by FluxDOM's own
// compiler, on its runtime. Its hydrate() wipes the server HTML and renders
// again; its server package cannot render {#each}, so its "server HTML" is
// its own client output.
// Run: npm run bench   (CHROME_PATH=… to use an installed Chrome)
import { startServer, launchBrowser } from '../test/helpers/browser.js';
import { compileFluxList } from './fluxdom/compile.js';

compileFluxList();

const page = `<!doctype html><html><body><div id="host"></div>
<script type="importmap">{"imports":{"@fluxdom/runtime":"/node_modules/@fluxdom/runtime/dist/index.js"}}</script>
<script type="module">
import { mount, hydrate, renderToString } from '/src/index.js';
import { render as fluxRender } from '/bench/fluxdom/List.flow.js';
import { hydrate as fluxHydrate } from '@fluxdom/runtime';
const N = 1000;

// 1. Plain DOM code, as a hydrom component contains it (and close to what FluxDOM emits).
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

// 2. Incremental-DOM-style prototype: elements are opened and closed in document
// order, so hydration walks the existing nodes with a cursor and reuses them.
// No proxies, no second tree, no serialization. Listeners attach only if the
// whole tree matched.
function incremental(parentNode, mode) {
  const hydrating = mode === 'hydrate';
  let parent = parentNode, cursor = hydrating ? parentNode.firstChild : null;
  const stack = [], listeners = [];
  const fail = what => { throw new Error('mismatch: ' + what); };
  return {
    open(tag, className) {
      let el;
      if (hydrating) {
        el = cursor;
        if (!el || el.nodeType !== 1 || el.localName !== tag) fail(tag);
        if ((el.getAttribute('class') ?? undefined) !== className || el.attributes.length !== (className ? 1 : 0)) fail(tag + ' attributes');
        cursor = el.nextSibling;
      } else {
        el = document.createElement(tag);
        if (className) el.className = className;
        parent.appendChild(el);
      }
      stack.push(parent, cursor);
      parent = el; cursor = hydrating ? el.firstChild : null;
      return el;
    },
    text(value) {
      if (hydrating) {
        const node = cursor;
        if (!node || node.nodeType !== 3 || node.data !== value) fail('text');
        cursor = node.nextSibling;
        return node;
      }
      return parent.appendChild(document.createTextNode(value));
    },
    close() {
      if (hydrating && cursor !== null) fail('extra children');
      cursor = stack.pop(); parent = stack.pop();
    },
    on(el, type, fn) { listeners.push(el, type, fn); },
    done() { for (let i = 0; i < listeners.length; i += 3) listeners[i].addEventListener(listeners[i + 1], listeners[i + 2]); }
  };
}
function ListIncremental(dom) {
  dom.open('ul');
  for (let i = 0; i < N; i++) {
    dom.open('li', 'row');
    const label = dom.open('span'); dom.text('Row ' + i); dom.close();
    const button = dom.open('button'); dom.text('x'); dom.close();
    dom.on(button, 'click', () => { label.textContent = 'clicked'; });
    dom.close();
  }
  dom.close();
}

const host = document.getElementById('host');
const serverHTML = renderToString(List, { document: document.implementation.createHTMLDocument('') });
const fluxHTML = fluxRender().outerHTML;
window.keep = [];
const scenarios = {
  'plain DOM calls, no server HTML': { run: () => host.append(List(document)) },
  'plain DOM: drop the server HTML, build again': { setup: () => { host.innerHTML = serverHTML; }, run: () => host.replaceChildren(List(document)) },
  'FluxDOM 0.1.0 render': { run: () => host.append(fluxRender()) },
  'FluxDOM 0.1.0 hydrate': { setup: () => { host.innerHTML = fluxHTML; }, run: () => fluxHydrate(host, fluxRender) },
  'hydrom mount': { run: () => keep.push(mount(host, List)) },
  'hydrom hydrate (default: incremental)': { setup: () => { host.innerHTML = serverHTML; }, run: () => {
    const handle = hydrate(host.firstChild, List);
    if (handle.strategy !== 'incremental') throw new Error('expected incremental hydration, got ' + handle.strategy);
    keep.push(handle);
  } },
  'hydrom hydrate (exact)': { setup: () => { host.innerHTML = serverHTML; }, run: () => keep.push(hydrate(host.firstChild, List, {}, { strategy: 'exact' })) },
  'incremental create': { run: () => { const d = incremental(host, 'create'); ListIncremental(d); d.done(); } },
  'incremental hydrate': { setup: () => { host.innerHTML = serverHTML; }, run: () => { const d = incremental(host, 'hydrate'); ListIncremental(d); d.done(); } }
};
window.scenarios = Object.keys(scenarios);
window.setup = name => scenarios[name].setup?.();
window.runOnce = name => scenarios[name].run();
window.timeAll = () => {
  const out = {};
  for (const [name, s] of Object.entries(scenarios)) {
    const times = [];
    for (let r = 0; r < 31; r++) {
      host.replaceChildren(); keep.length = 0; s.setup?.();
      const t = performance.now(); s.run(); times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    out[name] = +times[15].toFixed(2);
  }
  host.replaceChildren(); keep.length = 0;
  return out;
};
window.ready = true;
</script></body></html>`;

const server = await startServer(new Map([['/bench', () => page]]));
const browser = await launchBrowser();
const context = await browser.newContext();

async function fresh() {
  const tab = await context.newPage();
  tab.on('pageerror', e => console.log('ERR', e.message));
  await tab.goto(server.origin + '/bench');
  await tab.waitForFunction(() => window.ready);
  const cdp = await context.newCDPSession(tab);
  await cdp.send('HeapProfiler.enable');
  return { tab, cdp };
}
const measure = async cdp => {
  for (let i = 0; i < 3; i++) await cdp.send('HeapProfiler.collectGarbage');
  const heap = await cdp.send('Runtime.getHeapUsage');
  const dom = await cdp.send('Memory.getDOMCounters');
  return { js: heap.usedSize, blink: heap.embedderHeapUsedSize ?? 0, nodes: dom.nodes, listeners: dom.jsEventListeners };
};

// Time
{
  const { tab } = await fresh();
  console.log('TIME (ms, median of 31)');
  console.table(await tab.evaluate(() => window.timeAll()));
  await tab.close();
}

// Cold: one hydration in a freshly loaded tab, as on a real page load.
{
  const cold = {};
  for (const name of ['hydrom hydrate (default: incremental)', 'hydrom hydrate (exact)', 'incremental hydrate', 'FluxDOM 0.1.0 hydrate', 'FluxDOM 0.1.0 render', 'plain DOM: drop the server HTML, build again']) {
    const samples = [];
    for (let k = 0; k < 7; k++) {
      const { tab } = await fresh();
      samples.push(await tab.evaluate(n => { window.setup(n); const t = performance.now(); window.runOnce(n); return performance.now() - t; }, name));
      await tab.close();
    }
    samples.sort((a, b) => a - b);
    cold[name] = +samples[3].toFixed(2);
  }
  console.log('COLD (ms, one run in a fresh tab, median of 7 tabs)');
  console.table(cold);
}

if (process.env.BENCH_QUICK) { await browser.close(); await server.close(); process.exit(0); }

// Memory
const names = await (async () => { const { tab } = await fresh(); const n = await tab.evaluate(() => window.scenarios); await tab.close(); return n; })();
const rows = {};
for (const name of names) {
  const samples = [];
  for (let k = 0; k < 5; k++) {
    const { tab, cdp } = await fresh();
    const before = await measure(cdp);
    await tab.evaluate(n => { window.setup(n); window.runOnce(n); }, name);
    const after = await measure(cdp);
    samples.push({ js: after.js - before.js, blink: after.blink - before.blink, nodes: after.nodes - before.nodes, listeners: after.listeners - before.listeners });
    await tab.close();
  }
  const med = key => samples.map(s => s[key]).sort((a, b) => a - b)[2];
  rows[name] = { 'JS heap KB': Math.round(med('js') / 1024), 'DOM heap KB': Math.round(med('blink') / 1024), 'total KB': Math.round((med('js') + med('blink')) / 1024), 'DOM nodes': med('nodes'), listeners: med('listeners') };
}
console.log('MEMORY of the final interactive page, after GC (median of 5 fresh tabs)');
console.table(rows);

// Where hydrom's hydration time goes (CPU profile, self time).
{
  const { tab, cdp } = await fresh();
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 50 });
  await cdp.send('Profiler.start');
  await tab.evaluate(() => { for (let r = 0; r < 60; r++) { document.getElementById('host').replaceChildren(); window.setup('hydrom hydrate (default: incremental)'); window.runOnce('hydrom hydrate (default: incremental)'); } });
  const { profile } = await cdp.send('Profiler.stop');
  const self = new Map();
  const dt = profile.timeDeltas.reduce((a, b) => a + b, 0) / profile.samples.length;
  const byId = new Map(profile.nodes.map(n => [n.id, n]));
  const counts = new Map();
  for (const id of profile.samples) counts.set(id, (counts.get(id) || 0) + 1);
  for (const [id, count] of counts) {
    const n = byId.get(id); const f = n.callFrame;
    const key = `${f.functionName || '(anonymous)'} ${f.url.split('/').pop()}:${f.lineNumber + 1}`;
    self.set(key, (self.get(key) || 0) + count * dt);
  }
  const total = [...self.values()].reduce((a, b) => a + b, 0);
  console.log('HYDROM HYDRATE (default) profile: top self time');
  console.table([...self].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([fn, us]) => ({ function: fn, '%': +(100 * us / total).toFixed(1) })));
}
await browser.close(); await server.close();
