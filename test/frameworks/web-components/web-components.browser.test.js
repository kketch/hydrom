// Web Components with shadow DOM in a real browser. Node renders <task-card>
// elements with their shadow roots as Declarative Shadow DOM. Chromium builds
// the shadow roots while parsing, so the cards are styled before any script.
// Defining the custom element then hydrates each card with the same code.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { renderRootToString } from 'hydrom';
import { createDocument } from 'hydrom/server';
import { startServer, launchBrowser, openPage } from '../../helpers/browser.js';
import { taskCardHTML } from './task-card.js';

const cards = [
  { title: 'Write the tests', done: true },
  { title: 'Support shadow DOM', note: 'open roots' },
  { title: 'Publish' }
];
let server, browser;

const page = body => `<!doctype html>
<html><head><meta charset="utf-8"><title>Web Components + hydrom</title>
<script type="importmap">{"imports":{"hydrom":"/src/index.js"}}</script>
<script>
  window.toggles = [];
  document.addEventListener('task-toggle', event => window.toggles.push(event.detail));
</script>
</head><body><main>${body}</main>
<script type="module">
  import { defineTaskCard } from '/test/frameworks/web-components/task-card.js';
  window.runDefine = () => defineTaskCard(window);
  window.ready = true;
</script></body></html>`;

before(async () => {
  const document = createDocument();
  const html = cards.map(card => taskCardHTML(renderRootToString, document, card)).join('');
  // Stale page: the server rendered an old title, the element's attribute has the new one.
  const stale = taskCardHTML(renderRootToString, document, { title: 'Old title' }).replace('title="Old title"', 'title="New title"');
  server = await startServer(new Map([['/cards', () => page(html)], ['/stale', () => page(stale)]]));
  browser = await launchBrowser();
});
after(async () => { await browser?.close(); await server?.close(); });

const tagShadowNodes = tab => tab.evaluate(() => document.querySelectorAll('task-card').forEach((card, c) => {
  card.shadowRoot.__tag = `root${c}`;
  card.shadowRoot.querySelectorAll('*').forEach((node, i) => { node.__tag = `${c}.${i}`; });
}));
const shadowState = tab => tab.evaluate(() => [...document.querySelectorAll('task-card')].map((card, c) => ({
  root: card.shadowRoot.__tag === `root${c}`,
  nodes: [...card.shadowRoot.querySelectorAll('*')].every((node, i) => node.__tag === `${c}.${i}`),
  html: card.shadowRoot.innerHTML
})));

test('Chromium builds the shadow roots from the server HTML and the elements hydrate them', async () => {
  const { page: tab, errors, close } = await openPage(browser, server.origin + '/cards');
  try {
    // No custom element defined yet: the cards are already rendered and styled.
    const early = await tab.evaluate(() => [...document.querySelectorAll('task-card')].map(card => ({
      defined: !!customElements.get('task-card'),
      title: card.shadowRoot?.querySelector('.title')?.textContent,
      strike: card.shadowRoot && getComputedStyle(card.shadowRoot.querySelector('.title')).textDecorationLine,
      note: card.shadowRoot?.querySelector('slot').assignedNodes().map(node => node.textContent).join('')
    })));
    assert.deepEqual(early, [
      { defined: false, title: 'Write the tests', strike: 'line-through', note: '' },
      { defined: false, title: 'Support shadow DOM', strike: 'none', note: 'open roots' },
      { defined: false, title: 'Publish', strike: 'none', note: '' }
    ]);

    await tagShadowNodes(tab);
    const htmlBefore = (await shadowState(tab)).map(card => card.html);
    await tab.evaluate(() => window.runDefine());
    assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll('task-card')].map(card => card.hydromMode)), ['hydrated', 'hydrated', 'hydrated']);
    const after = await shadowState(tab);
    assert.deepEqual(after.map(card => card.root && card.nodes), [true, true, true], 'the same shadow roots and nodes');
    assert.deepEqual(after.map(card => card.html), htmlBefore, 'hydration changed nothing');

    // A real click inside the shadow root of the second card.
    const second = tab.locator('task-card').nth(1);
    await second.locator('input').check();
    assert.equal(await second.locator('output').textContent(), 'Toggled 1 times');
    assert.equal(await second.getAttribute('done'), '');
    assert.equal(await second.locator('.title').evaluate(node => getComputedStyle(node).textDecorationLine), 'line-through');
    assert.deepEqual(await tab.evaluate(() => window.toggles), [{ title: 'Support shadow DOM', done: true }], 'the composed event reached the page');
    assert.equal((await shadowState(tab))[1].nodes, true, 'still the server nodes');

    // A card added later mounts its own shadow root.
    await tab.evaluate(() => {
      const card = document.createElement('task-card');
      card.setAttribute('title', 'Added in the browser');
      document.querySelector('main').append(card);
    });
    const added = tab.locator('task-card').nth(3);
    assert.equal(await added.evaluate(card => card.hydromMode), 'mounted');
    await added.locator('input').check();
    assert.equal(await added.locator('output').textContent(), 'Toggled 1 times');
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test('a card whose server HTML is stale renders fresh into its shadow root', async () => {
  const { page: tab, errors, close } = await openPage(browser, server.origin + '/stale');
  try {
    assert.equal(await tab.locator('task-card .title').textContent(), 'Old title');
    await tab.evaluate(() => window.runDefine());
    const card = tab.locator('task-card');
    assert.equal(await card.evaluate(node => node.hydromMode), 'mounted after mismatch');
    assert.match(await card.evaluate(node => node.hydromMismatch.message), /Hydration mismatch at \$\/shadow\/1\/1\/0/);
    assert.equal(await card.locator('.title').textContent(), 'New title');
    assert.equal(await card.evaluate(node => node.shadowRoot.querySelectorAll('.title').length), 1, 'not rendered twice');
    await card.locator('input').check();
    assert.equal(await card.locator('output').textContent(), 'Toggled 1 times');
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});
