// End-to-end proof in a real browser (Chromium via Playwright):
//   1. Node renders TodoApp to HTML with LinkeDOM (the "server").
//   2. Chromium loads that HTML. Before any script runs, the page is already complete.
//   3. The page imports the *same* component module and hydrates the server markup.
//   4. The test checks that every server node is kept, then uses real clicks and typing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { renderToHTML } from '../../src/server.js';
import { effectScope } from '../../src/signals.js';
import { TodoApp } from '../fixtures/todo-app.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const props = { title: 'Groceries', items: ['Milk', 'Eggs', 'Bread'] };
const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html' };

function page(appHtml, { hydrateProps = props } = {}) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>hydrom browser test</title>
<script type="importmap">{"imports":{"alien-signals":"/node_modules/alien-signals/esm/index.mjs"}}</script>
</head><body><div id="app">${appHtml}</div>
<script type="module">
  import { hydrate, hydrateOrMount } from '/src/signals.js';
  import { TodoApp } from '/test/fixtures/todo-app.js';
  const props = ${JSON.stringify(hydrateProps)};
  // Exposed so the test decides when hydration happens and can compare nodes around it.
  window.runHydration = () => {
    const root = document.querySelector('#app').firstElementChild;
    const before = [root, ...root.querySelectorAll('*')];
    const handle = hydrate(root, TodoApp, props);
    const after = [handle.root, ...handle.root.querySelectorAll('*')];
    window.handle = handle;
    return { before: before.length, after: after.length, same: after.every((node, i) => node === before[i]) };
  };
  window.runHydrateOrMount = () => {
    const result = hydrateOrMount(document.querySelector('#app').firstElementChild, TodoApp, props);
    return { mode: result.mode, mismatch: result.mismatch?.message ?? null };
  };
  window.ready = true;
</script></body></html>`;
}

let server, browser, origin;
const routes = new Map();

before(async () => {
  server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/favicon.ico') { response.writeHead(204); return response.end(); }
    if (routes.has(url.pathname)) {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return response.end(routes.get(url.pathname)());
    }
    const file = normalize(join(ROOT, url.pathname));
    if (!file.startsWith(ROOT)) { response.writeHead(403); return response.end(); }
    try {
      const body = await readFile(file);
      response.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' });
      response.end(body);
    } catch {
      response.writeHead(404); response.end();
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  // CHROME_PATH lets you use an installed Chrome; CI uses Playwright's own Chromium.
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] } : {});
});

after(async () => {
  await browser?.close();
  await new Promise(resolve => server ? server.close(resolve) : resolve());
});

async function open(path) {
  const context = await browser.newContext();
  const tab = await context.newPage();
  const errors = [];
  tab.on('pageerror', error => errors.push(error.message));
  tab.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await tab.goto(origin + path);
  await tab.waitForFunction(() => window.ready === true);
  return { tab, errors, close: () => context.close() };
}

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
    assert.deepEqual(result, { before: 16, after: 16, same: true });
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

test('in the browser, a mismatch changes nothing and hydrateOrMount re-renders', async () => {
  const html = renderToHTML(TodoApp, { props: { title: 'Old title', items: ['Milk'] }, scope: effectScope });
  routes.set('/stale', () => page(html));
  const { tab, errors, close } = await open('/stale');
  try {
    const thrown = await tab.evaluate(() => { try { window.runHydration(); return null; } catch (error) { return `${error.name}: ${error.message}`; } });
    assert.match(thrown, /^HydrationMismatch: Hydration mismatch at \$\/0\/0/);
    assert.equal(await tab.locator('#app').innerHTML(), html, 'nothing changed');

    assert.deepEqual((await tab.evaluate(() => window.runHydrateOrMount())).mode, 'mounted');
    assert.equal(await tab.locator('h1').textContent(), 'Groceries');
    assert.equal(await tab.locator('li').count(), 3);
    await tab.locator('li').first().locator('input').check();
    assert.equal(await tab.locator('.status').textContent(), '2 of 3 left');
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});
