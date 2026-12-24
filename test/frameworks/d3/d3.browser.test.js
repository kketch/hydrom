// D3 in a real browser: Node renders the chart with hydrom, Chromium loads the
// HTML (shown before any script), and the page hydrates it by importing the
// same chart module and the unmodified d3 package. D3 reads back its own DOM,
// so the chart is rendered again in place. Then real clicks and pointer moves drive D3.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { renderToHTML } from 'hydrom/server';
import { startServer, launchBrowser, openPage, importMapFor } from '../../helpers/browser.js';
import { BarChart, sampleData } from './bar-chart.js';

const props = { data: sampleData };
let server, browser;

const page = html => `<!doctype html>
<html><head><meta charset="utf-8"><title>D3 + hydrom</title>
<style>body { margin: 0 } .selected { fill: tomato }</style>
<script type="importmap">${JSON.stringify({ imports: { hydrom: '/src/index.js', ...importMapFor('d3') } })}</script>
</head><body><div id="app">${html}</div>
<script type="module">
  import { hydrate } from 'hydrom';
  import { BarChart } from '/test/frameworks/d3/bar-chart.js';
  window.runHydration = () => {
    const root = document.querySelector('#app > figure');
    window.handle = hydrate(root, BarChart, ${JSON.stringify(props)});
    return window.handle.strategy;
  };
  window.ready = true;
</script></body></html>`;

before(async () => {
  const html = renderToHTML(BarChart, { props });
  server = await startServer(new Map([['/d3', () => page(html)]]));
  browser = await launchBrowser();
});
after(async () => { await browser?.close(); await server?.close(); });

// LinkeDOM writes SVG leaves as <rect />, browsers serialize them as <rect></rect>.
const selfClosingToPairs = markup => markup.replace(/<([a-zA-Z][\w-]*)([^<>]*?) \/>/g, '<$1$2></$1>');

test('Chromium hydrates the server-rendered D3 chart and D3 keeps working on it', async () => {
  const html = selfClosingToPairs(renderToHTML(BarChart, { props }));
  const { page: tab, errors, close } = await openPage(browser, server.origin + '/d3');
  try {
    // Before any hydration the chart is already there: plain server SVG.
    assert.equal(await tab.locator('#app').innerHTML(), html);
    assert.equal(await tab.locator('rect').count(), 5);

    await tab.evaluate(() => {
      document.querySelectorAll('#app *').forEach(node => { node.__server = true; });
      window.serverCopy = document.querySelector('#app > figure').cloneNode(true);
    });
    // D3 reads back its own DOM while rendering (selectAll), so hydrom renders
    // the chart again in place of the server HTML: the same tree, new nodes.
    assert.equal(await tab.evaluate(() => window.runHydration()), 'rendered');
    assert.equal(await tab.evaluate(() => window.serverCopy.isEqualNode(document.querySelector('#app > figure'))), true, 'the same tree');
    assert.equal(await tab.evaluate(() => [...document.querySelectorAll('#app *')].some(node => node.__server)), false);
    // Tag the hydrated chart's elements to follow them through D3's updates.
    await tab.evaluate(() => document.querySelectorAll('#app *').forEach((node, i) => { node.__serverIndex = i; }));

    // A real click: D3's handler gets the datum stored on the <rect>.
    await tab.locator('rect[aria-label="Thu: 24"]').click();
    assert.equal(await tab.locator('figcaption').textContent(), 'Thu: 24');
    assert.equal(await tab.locator('rect[aria-label="Thu: 24"]').getAttribute('class'), 'selected');

    // d3.pointer on a wrapped event, with real SVG geometry.
    await tab.locator('rect[aria-label="Mon: 12"]').hover();
    assert.equal(await tab.locator('output.hover').textContent(), 'Mon');
    await tab.mouse.move(0, 0);
    assert.equal(await tab.locator('output.hover').textContent(), '');

    // Keyed update: the same <rect> elements, moved by D3.
    const tags = await tab.evaluate(() => [...document.querySelectorAll('rect')].map(r => r.__serverIndex));
    await tab.locator('button').click();
    const sorted = await tab.evaluate(() => [...document.querySelectorAll('rect')].map(r => [r.__data__.name, r.__serverIndex]));
    assert.deepEqual(sorted.map(([name]) => name), ['Tue', 'Thu', 'Fri', 'Mon', 'Wed']);
    assert.deepEqual(sorted.map(([, tag]) => tag).sort((a, b) => a - b), [...tags].sort((a, b) => a - b));
    assert.equal(await tab.locator('rect[aria-label="Thu: 24"]').getAttribute('class'), 'selected', 'selection survived the sort');

    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test('dispose() removes the listeners D3 added while rendering', async () => {
  const { page: tab, errors, close } = await openPage(browser, server.origin + '/d3');
  try {
    await tab.evaluate(() => { window.runHydration(); window.handle.dispose(); });
    await tab.locator('rect[aria-label="Wed: 7"]').click();
    assert.equal(await tab.locator('figcaption').textContent(), 'Click a bar');
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});
