// End-to-end proof in a real browser (Chromium via Playwright):
//   1. Node renders TodoApp to HTML with LinkeDOM (the "server").
//   2. Chromium loads that HTML. Before any script runs, the page is already complete.
//   3. The page imports the *same* component module and hydrates the server markup.
//   4. The test checks that every server node is kept, then uses real clicks and typing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, launchBrowser, openPage } from '../helpers/browser.js';
import { renderToHTML } from '../../src/server.js';
import { effectScope } from '../../src/signals.js';
import { TodoApp } from '../fixtures/todo-app.js';

const props = { title: 'Groceries', items: ['Milk', 'Eggs', 'Bread'] };

function page(appHtml, { hydrateProps = props } = {}) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>hydrom browser test</title>
<script type="importmap">{"imports":{"alien-signals":"/node_modules/alien-signals/esm/index.mjs"}}</script>
</head><body><div id="app">${appHtml}</div>
<script type="module">
  import { hydrate } from '/src/signals.js';
  import { TodoApp } from '/test/fixtures/todo-app.js';
  const props = ${JSON.stringify(hydrateProps)};
  // Exposed so the test decides when hydration happens and can compare nodes around it.
  window.runHydration = () => {
    const root = document.querySelector('#app').firstElementChild;
    const before = [root, ...root.querySelectorAll('*')];
    const handle = hydrate(root, TodoApp, props);
    const after = [handle.root, ...handle.root.querySelectorAll('*')];
    window.handle = handle;
    return { before: before.length, after: after.length, same: after.every((node, i) => node === before[i]), strategy: handle.strategy };
  };
  window.runStrict = () => {
    try { hydrate(document.querySelector('#app').firstElementChild, TodoApp, props, { strategy: 'incremental' }); return null; }
    catch (error) { return error.name + ': ' + error.message; }
  };
  window.ready = true;
</script></body></html>`;
}

let server, browser, origin;
const routes = new Map();

before(async () => {
  server = await startServer(routes);
  origin = server.origin;
  browser = await launchBrowser();
});
after(async () => { await browser?.close(); await server?.close(); });

const open = path => openPage(browser, origin + path).then(({ page, errors, close }) => ({ tab: page, errors, close }));

test('server HTML is complete before scripts, and hydration keeps every node', async () => {
  const html = renderToHTML(TodoApp, { props, scope: effectScope });
  routes.set('/todo', () => page(html));
  const { tab, errors, close } = await open('/todo');
  try {
    // The server markup arrived intact and has not been touched yet.
    assert.equal(await tab.locator('#app').innerHTML(), html);
    assert.equal(await tab.locator('li').count(), 3);

    // Tag the server nodes, hydrate, then check the tags are still there.
    await tab.evaluate(() => document.querySelectorAll('#app *').forEach((node, i) => { node.__serverNode = i; }));
    const result = await tab.evaluate(() => window.runHydration());
    assert.deepEqual(result, { before: 16, after: 16, same: true, strategy: 'incremental' });
    assert.equal(await tab.evaluate(() => [...document.querySelectorAll('#app *')].every((node, i) => node.__serverNode === i)), true);
    assert.equal(await tab.locator('#app').innerHTML(), html.replace('<section class="todo-app"', '<section class="todo-app" data-mounted="true"'));

    // Real user input now drives the hydrated DOM.
    const status = tab.locator('.status');
    await tab.locator('li').first().locator('input').check();
    assert.equal(await status.textContent(), '2 of 3 left');
    assert.equal(await tab.locator('li').first().getAttribute('class'), 'done');
    await tab.locator('input[name=text]').fill('Butter');
    await tab.keyboard.press('Enter');
    assert.equal(await tab.locator('li').count(), 4);
    assert.equal(await tab.locator('li').last().locator('span').textContent(), 'Butter');
    assert.equal(await status.textContent(), '3 of 4 left');
    assert.equal(await status.evaluate(node => node.__serverNode), 15, 'status <p> is still the server node');
    assert.equal(tab.url(), origin + '/todo', 'the form submit was handled, not a page load');

    // dispose() detaches everything.
    await tab.evaluate(() => window.handle.dispose());
    await tab.locator('li').nth(1).locator('input').check();
    assert.equal(await status.textContent(), '3 of 4 left');
    assert.equal(await tab.locator('section').getAttribute('data-mounted'), null);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test('in the browser, stale server HTML is reported or rendered again', async () => {
  const html = renderToHTML(TodoApp, { props: { title: 'Old title', items: ['Milk'] }, scope: effectScope });
  routes.set('/stale', () => page(html));
  const { tab, errors, close } = await open('/stale');
  try {
    // strategy 'incremental': reported, nothing changed.
    assert.match(await tab.evaluate(() => window.runStrict()), /^HydrationMismatch: Hydration mismatch: /);
    assert.equal(await tab.locator('#app').innerHTML(), html, 'nothing changed');

    // Default: rendered again, and it works.
    assert.equal((await tab.evaluate(() => window.runHydration())).strategy, 'rendered');
    assert.equal(await tab.locator('h1').textContent(), 'Groceries');
    assert.equal(await tab.locator('li').count(), 3);
    await tab.locator('li').first().locator('input').check();
    assert.equal(await tab.locator('.status').textContent(), '2 of 3 left');
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test('in the browser, a value typed before hydration is kept', async () => {
  const html = renderToHTML(TodoApp, { props, scope: effectScope });
  routes.set('/typed', () => page(html));
  const { tab, errors, close } = await open('/typed');
  try {
    await tab.locator('input[name=text]').fill('typed before the script');
    await tab.locator('li input').first().check();
    const result = await tab.evaluate(() => window.runHydration());
    assert.equal(result.strategy, 'incremental');
    assert.equal(await tab.locator('input[name=text]').inputValue(), 'typed before the script');
    assert.equal(await tab.locator('li input').first().isChecked(), true, 'a box ticked before hydration stays ticked');
    // The app reads the live value.
    await tab.locator('input[name=text]').focus();
    await tab.keyboard.press('Enter');
    assert.equal(await tab.locator('li').last().locator('span').textContent(), 'typed before the script');
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

// Attribute writes of the value the server sent are skipped (no mutation record),
// but still count as written, and later writes are still checked and undone.
test('in the browser, attribute writes are checked whether or not they match the server', async () => {
  routes.set('/attributes', () => `<!doctype html><meta charset="utf-8"><body>
<div id="host"></div>
<script type="module">
  import { hydrate } from '/src/index.js';
  const host = document.getElementById('host');
  const server = '<p class="a" title="t"><b id="x">hi</b></p>';
  const component = steps => document => {
    const p = document.createElement('p');
    const b = document.createElement('b');
    b.textContent = 'hi';
    steps(p, b);
    p.append(b);
    return p;
  };
  const run = steps => {
    host.innerHTML = server;
    const root = host.firstChild;
    try {
      const handle = hydrate(root, component(steps), undefined, { strategy: 'incremental' });
      const result = { ok: handle.root === root, html: host.innerHTML };
      handle.dispose();
      return result;
    } catch (error) { return { error: error.message, html: host.innerHTML }; }
  };
  window.cases = {
    same: () => run((p, b) => { p.className = 'a'; p.setAttribute('title', 't'); b.setAttribute('ID', 'x'); }),
    sameThenDifferent: () => run((p, b) => { p.className = 'a'; p.setAttribute('title', 't'); b.id = 'x'; p.className = 'z'; }),
    different: () => run((p, b) => { p.className = 'z'; p.setAttribute('title', 't'); b.id = 'x'; }),
    sameThenRemoved: () => run((p, b) => { p.className = 'a'; p.setAttribute('title', 't'); b.id = 'x'; p.removeAttribute('title'); }),
    notWritten: () => run((p, b) => { p.className = 'a'; b.id = 'x'; })
  };
  window.ready = true;
</script>`);
  const { tab, errors, close } = await open('/attributes');
  try {
    const server = '<p class="a" title="t"><b id="x">hi</b></p>';
    const results = await tab.evaluate(() => Object.fromEntries(Object.entries(window.cases).map(([name, run]) => [name, run()])));
    assert.deepEqual(results.same, { ok: true, html: server });
    assert.match(results.sameThenDifferent.error, /class: the server sent "a", the render wrote "z"/);
    assert.match(results.different.error, /class: the server sent "a", the render wrote "z"/);
    assert.match(results.sameThenRemoved.error, /title: the server sent "t", the render wrote nothing/);
    assert.match(results.notWritten.error, /has a title attribute that the render did not set/);
    // Every failed pass put the server's attributes back.
    for (const name of ['sameThenDifferent', 'different', 'sameThenRemoved', 'notWritten']) assert.equal(results[name].html, server, name);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('in the browser, a custom element is told about every attribute write during hydration', async () => {
  routes.set('/custom-attribute', () => `<!doctype html><meta charset="utf-8"><body>
<div id="host"><x-watch class="a"></x-watch></div>
<script type="module">
  import { hydrate } from '/src/index.js';
  const seen = [];
  customElements.define('x-watch', class extends HTMLElement {
    static observedAttributes = ['class'];
    attributeChangedCallback(name, old, value) { seen.push(name + ':' + old + '>' + value); }
  });
  seen.length = 0;  // the upgrade reports the server attribute
  const root = document.getElementById('host').firstChild;
  const handle = hydrate(root, document => { const el = document.createElement('x-watch'); el.className = 'a'; return el; }, undefined, { strategy: 'incremental' });
  window.result = { same: handle.root === root, seen };
  window.ready = true;
</script>`);
  const { tab, errors, close } = await open('/custom-attribute');
  try {
    assert.deepEqual(await tab.evaluate(() => window.result), { same: true, seen: ['class:a>a'] });
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

// Writes that skip the browser must not change what hydration accepts, what it
// reports, or what undo restores (cases found in review).
test('in the browser, skipped attribute writes keep the order of writes and native argument handling', async () => {
  routes.set('/attribute-edge-cases', () => `<!doctype html><meta charset="utf-8"><body>
<div id="host"></div>
<script type="module">
  import { hydrate } from '/src/index.js';
  const host = document.getElementById('host');
  const cases = {
    'change, then the same change': ['<p class="a"></p>', el => { el.className = 'z'; el.className = 'z'; }],
    'change twice, and another mismatch': ['<p class="a" title="t"></p>', el => { el.className = 'z'; el.className = 'z'; el.title = 'wrong'; }],
    'change, then back to the server value': ['<p class="a"></p>', el => { el.className = 'z'; el.className = 'z'; el.className = 'a'; }],
    'setAttribute change, then the same change': ['<p title="a"></p>', el => { el.setAttribute('title', 'z'); el.setAttribute('title', 'z'); }],
    'value converted once': ['<p class="a"></p>', el => { let i = 0; el.className = { toString: () => ++i === 1 ? 'z' : 'a' }; }],
    'non-ASCII name': ['<p é="x"></p>', el => el.setAttribute('É', 'x')],
    'missing value': ['<p title="undefined"></p>', el => el.setAttribute('title')],
    'Symbol value': ['<p class="Symbol(x)"></p>', el => { el.className = Symbol('x'); }]
  };
  window.results = {};
  for (const [name, [html, render]] of Object.entries(cases)) {
    host.innerHTML = html;
    const root = host.firstChild;
    try {
      hydrate(root, doc => { const el = doc.createElement('p'); render(el); return el; }, undefined, { strategy: 'incremental' }).dispose();
      window.results[name] = { ok: true, html: root.outerHTML };
    } catch (error) { window.results[name] = { error: error.message.replace('Hydration mismatch: ', ''), html: root.outerHTML }; }
  }
  const seen = [];
  customElements.define('x-observed-button', class extends HTMLButtonElement {
    static observedAttributes = ['class'];
    attributeChangedCallback(name, old, value) { seen.push(old + '>' + value); }
  }, { extends: 'button' });
  host.innerHTML = '<button is="x-observed-button" class="a"></button>';
  seen.length = 0;
  hydrate(host.firstChild, doc => { const el = doc.createElement('button', { is: 'x-observed-button' }); el.setAttribute('is', 'x-observed-button'); el.className = 'a'; return el; }, undefined, { strategy: 'incremental' }).dispose();
  window.results['customized built-in'] = { seen };
  window.ready = true;
</script>`);
  const { tab, close } = await open('/attribute-edge-cases');
  try {
    const r = await tab.evaluate(() => window.results);
    const classAZ = '<p> class: the server sent "a", the render wrote "z"';
    assert.deepEqual(r['change, then the same change'], { error: classAZ, html: '<p class="a"></p>' });
    assert.deepEqual(r['change twice, and another mismatch'], { error: classAZ, html: '<p class="a" title="t"></p>' });
    assert.deepEqual(r['change, then back to the server value'], { ok: true, html: '<p class="a"></p>' });
    assert.deepEqual(r['setAttribute change, then the same change'], { error: '<p> title: the server sent "a", the render wrote "z"', html: '<p title="a"></p>' });
    assert.deepEqual(r['value converted once'], { error: classAZ, html: '<p class="a"></p>' });
    assert.deepEqual(r['non-ASCII name'], { error: '<p> has a é attribute that the render did not set', html: '<p é="x"></p>' });
    assert.match(r['missing value'].error, /setAttribute.*2 arguments required/);
    assert.match(r['Symbol value'].error, /Cannot convert a Symbol value to a string/);
    assert.deepEqual(r['customized built-in'], { seen: ['a>a'] });
  } finally { await close(); }
});
