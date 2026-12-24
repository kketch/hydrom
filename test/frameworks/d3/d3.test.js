// D3 has no server rendering or hydration of its own. Here hydrom renders an
// unmodified D3 chart on the server, then hydrates the HTML with the same code.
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

test('hydration keeps every SVG node D3 created on the server', () => {
  const { html, root } = serverThenBrowser();
  const before = elements(root);
  hydrate(root, BarChart, props);
  const after = elements(root);
  assert.equal(after.length, before.length);
  after.forEach((node, index) => assert.equal(node, before[index]));
  assert.equal(root.outerHTML, html, 'hydration did not touch the DOM');
});

test('D3 event handlers receive their data on the server nodes', () => {
  const { window, root } = serverThenBrowser();
  hydrate(root, BarChart, props);
  const tuesday = root.querySelector('rect[aria-label="Tue: 31"]');
  click(window, tuesday);
  assert.equal(root.querySelector('figcaption').textContent, 'Tue: 31');
  assert.equal(tuesday.getAttribute('class'), 'selected');
  assert.deepEqual(tuesday.__data__, { name: 'Tue', value: 31 });
});

test('a keyed D3 update after hydration moves the server nodes instead of replacing them', () => {
  const { window, root } = serverThenBrowser();
  hydrate(root, BarChart, props);
  const rects = [...root.querySelectorAll('rect')];
  const ticks = [...root.querySelectorAll('.x-axis .tick')];
  click(window, root.querySelector('button'));

  const sorted = [...root.querySelectorAll('rect')];
  assert.deepEqual(sorted.map(rect => rect.__data__.name), ['Tue', 'Thu', 'Fri', 'Mon', 'Wed']);
  assert.equal(new Set([...rects, ...sorted]).size, 5, 'the same five <rect> elements, reordered');
  assert.ok(Number(sorted[0].getAttribute('x')) < Number(sorted[1].getAttribute('x')));
  assert.deepEqual([...root.querySelectorAll('.x-axis .tick text')].map(t => t.textContent), ['Tue', 'Thu', 'Fri', 'Mon', 'Wed']);
  assert.ok([...root.querySelectorAll('.x-axis .tick')].every(tick => ticks.includes(tick)), 'axis ticks were reused');
});

test('changed data on the client is reported as a mismatch, without touching the chart', () => {
  const { root } = serverThenBrowser();
  const snapshot = root.outerHTML;
  assert.throws(() => hydrate(root, BarChart, { data: [...sampleData, { name: 'Sat', value: 3 }] }), { name: 'HydrationMismatch' });
  assert.equal(root.outerHTML, snapshot);
});
