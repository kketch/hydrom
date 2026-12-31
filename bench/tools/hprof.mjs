// Hot and cold CPU profiles of hydrom hydrate() on the 1000-row list, in Chromium.
// Usage: node bench/tools/hprof.mjs (env CHROME_PATH, TOP=number of rows)
import { startServer, launchBrowser } from '../../test/helpers/browser.js';
const SRC = process.env.SRC || '/src/index.js';
const page = `<!doctype html><html><body><div id="host"></div><script type="module">
import { hydrate, renderToString } from '${SRC}';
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
const serverHTML = renderToString(List, { document: document.implementation.createHTMLDocument('') });
let keep = [];
window.once = () => { for (const h of keep) h.dispose(); keep = []; host.innerHTML = serverHTML; const t = performance.now(); const h = hydrate(host.firstChild, List); const d = performance.now() - t; if (h.strategy !== 'incremental') throw new Error(h.mismatch); keep.push(h); return d; };
window.prep = () => { host.innerHTML = serverHTML; };
window.ready = true;
</script></body></html>`;
const server = await startServer(new Map([['/p', () => page]]));
const browser = await launchBrowser();
const context = await browser.newContext();
const fresh = async () => { const tab = await context.newPage(); tab.on('pageerror', e => console.log('ERR', e.message)); await tab.goto(server.origin + '/p'); await tab.waitForFunction(() => window.ready); const cdp = await context.newCDPSession(tab); await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 25 }); return { tab, cdp }; };
const add = (self, profile) => {
  const byId = new Map(profile.nodes.map(n => [n.id, n]));
  for (let i = 0; i < profile.samples.length; i++) {
    const f = byId.get(profile.samples[i]).callFrame;
    const key = `${f.functionName || '(anonymous)'} ${f.url.split('/').pop()}:${f.lineNumber + 1}`;
    self.set(key, (self.get(key) || 0) + (profile.timeDeltas[i] || 0));
  }
};
const report = (title, self, ms) => {
  const total = [...self.values()].reduce((a, b) => a + b, 0);
  console.log(`${title} (${ms})`);
  console.table([...self].filter(([k]) => !k.startsWith('(idle)') && !k.startsWith('(program) :0') || true).sort((a, b) => b[1] - a[1]).slice(0, +(process.env.TOP || 22)).map(([fn, us]) => ({ function: fn, '%': +(100 * us / total).toFixed(1) })));
};
{ // hot
  const { tab, cdp } = await fresh();
  await tab.evaluate(() => { for (let i = 0; i < 20; i++) window.once(); });
  const times = [];
  await cdp.send('Profiler.start');
  for (let i = 0; i < 4; i++) times.push(...await tab.evaluate(() => Array.from({ length: 20 }, () => window.once())));
  const { profile } = await cdp.send('Profiler.stop');
  const self = new Map(); add(self, profile);
  times.sort((a, b) => a - b);
  report('HOT', self, 'median ' + times[times.length >> 1].toFixed(2) + ' ms while profiling');
  await tab.close();
}
{ // cold
  const self = new Map(); const times = [];
  for (let k = 0; k < 15; k++) {
    const { tab, cdp } = await fresh();
    await cdp.send('Profiler.start');
    times.push(await tab.evaluate(() => window.once()));
    const { profile } = await cdp.send('Profiler.stop');
    add(self, profile); await tab.close();
  }
  times.sort((a, b) => a - b);
  report('COLD', self, 'median ' + times[7].toFixed(2) + ' ms while profiling');
}
await browser.close(); await server.close();
