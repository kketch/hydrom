// D3 has no server rendering or hydration of its own. Here hydrom renders an
// unmodified D3 chart on the server, then hydrates it with the same code. D3
// reads back its own DOM while rendering (selectAll), so hydration renders the
// chart again in place of the server HTML, which shows until then.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { hydrate } from 'hydrom';
import { renderToHTML } from 'hydrom/server';
import { BarChart, sampleData } from './bar-chart.js';

const props = { data: sampleData };

function serverThenBrowser() {
  const html = renderToHTML(BarChart, { props });
  const { document, window } = parseHTML(`<!doctype html><html><body><div id="app">${html}</div></body></html>`);
  return { html, document, window, root: document.querySelector('#app > figure') };
}
const elements = root => [root, ...root.querySelectorAll('*')];
const click = (window, element) => element.dispatchEvent(new window.Event('click', { bubbles: true }));

test('the server renders the complete D3 chart as SVG', () => {
  const html = renderToHTML(BarChart, { props });
  assert.match(html, /^<figure class="bar-chart"><svg [^>]*viewBox="0 0 480 240"/);
  assert.equal((html.match(/<rect /g) || []).length, 5);
  assert.equal((html.match(/class="tick"/g) || []).length, 5 + 8, '5 days on the x axis, 0 to 35 on the y axis');
  assert.match(html, /aria-label="Tue: 31"/);
  assert.match(html, /<figcaption>Click a bar<\/figcaption>/);
});

test('D3 reads back its own DOM while rendering, so hydration renders the chart again', () => {
  const { html, document, root } = serverThenBrowser();
  const handle = hydrate(root, BarChart, props);
  assert.equal(handle.strategy, 'rendered');
  assert.match(handle.mismatch, /.+/);
  assert.equal(document.querySelector('#app > figure'), handle.root);
  assert.equal(handle.root.outerHTML, html, 'exactly the server HTML, as new nodes');
});

test('D3 event handlers receive their data after hydration', () => {
  const { window, root } = serverThenBrowser();
  const chart = hydrate(root, BarChart, props).root;
  const tuesday = chart.querySelector('rect[aria-label="Tue: 31"]');
  click(window, tuesday);
  assert.equal(chart.querySelector('figcaption').textContent, 'Tue: 31');
  assert.equal(tuesday.getAttribute('class'), 'selected');
  assert.deepEqual(tuesday.__data__, { name: 'Tue', value: 31 });
});

test('a keyed D3 update after hydration moves the chart\'s nodes instead of replacing them', () => {
  const { window, root } = serverThenBrowser();
  const chart = hydrate(root, BarChart, props).root;
  const rects = [...chart.querySelectorAll('rect')];
  const ticks = [...chart.querySelectorAll('.x-axis .tick')];
  click(window, chart.querySelector('button'));

  const sorted = [...chart.querySelectorAll('rect')];
  assert.deepEqual(sorted.map(rect => rect.__data__.name), ['Tue', 'Thu', 'Fri', 'Mon', 'Wed']);
  assert.equal(new Set([...rects, ...sorted]).size, 5, 'the same five <rect> elements, reordered');
  assert.ok(Number(sorted[0].getAttribute('x')) < Number(sorted[1].getAttribute('x')));
  assert.deepEqual([...chart.querySelectorAll('.x-axis .tick text')].map(t => t.textContent), ['Tue', 'Thu', 'Fri', 'Mon', 'Wed']);
  assert.ok([...chart.querySelectorAll('.x-axis .tick')].every(tick => ticks.includes(tick)), 'axis ticks were reused');
});

test('with strategy "incremental", D3 is reported and the chart is left untouched', () => {
  const { root } = serverThenBrowser();
  const snapshot = root.outerHTML;
  assert.throws(() => hydrate(root, BarChart, props, { strategy: 'incremental' }), { name: 'HydrationMismatch' });
  assert.equal(root.outerHTML, snapshot);
});
