// Incremental hydration (the default): the component runs once against the
// server's own nodes, so it holds the real nodes, with no proxies. Code whose
// behaviour depends on reading back its own unfinished DOM, or HTML that
// differs, falls back to exact hydration with every change undone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { hydrate, mount, HydrationMismatch } from '../src/index.js';
import { renderToHTML } from '../src/server.js';
import { effectScope, hydrate as hydrateWithSignals } from '../src/signals.js';
import { TodoApp } from './fixtures/todo-app.js';

function browser(html) {
  const { document, window } = parseHTML(`<!doctype html><html><body><div id="app">${html}</div></body></html>`);
  return { document, window, root: document.querySelector('#app').firstElementChild };
}
const click = (window, node) => node.dispatchEvent(new window.Event('click', { bubbles: true }));

// A component that hands out the nodes it created, to compare identities.
function Panel(document, { label = 'Panel', seen = {} } = {}) {
  const root = document.createElement('section');
  root.className = 'panel';
  const heading = document.createElement('h2');
  heading.textContent = label;
  const input = document.createElement('input');
  input.value = 'initial';
  const button = document.createElement('button');
  button.textContent = 'Clicked 0 times';
  let clicks = 0;
  button.addEventListener('click', () => { button.textContent = `Clicked ${++clicks} times`; });
  root.append(heading, input, button);
  Object.assign(seen, { root, heading, input, button });
  return root;
}

test('incremental hydration is the default, and the component holds the real nodes', () => {
  const { window, root } = browser(renderToHTML(Panel));
  const seen = {};
  const handle = hydrate(root, Panel, { seen });
  assert.equal(handle.strategy, 'incremental');
  assert.equal(seen.root, root);
  assert.equal(seen.heading, root.querySelector('h2'));
  assert.equal(seen.button, root.querySelector('button'));
  click(window, seen.button);
  assert.equal(seen.button.textContent, 'Clicked 1 times');
});

// Values typed before hydration are checked in Chromium (test/browser): LinkeDOM's
// input.value writes the attribute, so it has no separate live value.

test('a signals app hydrates incrementally, and its effects update the server nodes', () => {
  const props = { title: 'Groceries', items: ['Milk', 'Eggs'] };
  const { window, root } = browser(renderToHTML(TodoApp, { props, scope: effectScope }));
  const status = root.querySelector('.status');
  const handle = hydrateWithSignals(root, TodoApp, props);
  assert.equal(handle.strategy, 'incremental');
  root.querySelector('li input').dispatchEvent(new window.Event('change'));
  assert.equal(root.querySelector('.status'), status);
  assert.equal(status.textContent, '1 of 2 left');
});

// Creates the second <p> before the first: the server nodes are claimed in the
// wrong order, which the final check catches.
function OutOfOrder(document) {
  const root = document.createElement('div');
  const second = document.createElement('p');
  second.textContent = 'second';
  const first = document.createElement('p');
  first.textContent = 'first';
  let clicks = 0;
  first.addEventListener('click', () => { first.dataset.clicks = String(++clicks); });
  root.append(first, second);
  return root;
}

test('code that creates nodes out of page order falls back to exact hydration', () => {
  const html = renderToHTML(OutOfOrder);
  const { window, root } = browser(html);
  const first = root.firstChild;
  const handle = hydrate(root, OutOfOrder);
  assert.equal(handle.strategy, 'exact');
  assert.equal(root.firstChild, first, 'the server nodes are kept');
  click(window, first);
  assert.equal(first.dataset.clicks, '1', 'one listener, not one per attempt');
  assert.equal(root.outerHTML, html.replace('<p>first', '<p data-clicks="1">first'));
});

test('strategy "incremental" reports the reason instead of falling back', () => {
  const { root } = browser(renderToHTML(OutOfOrder));
  assert.throws(() => hydrate(root, OutOfOrder, {}, { strategy: 'incremental' }), error => {
    assert.ok(error instanceof HydrationMismatch);
    assert.match(error.message, /expected an incremental hydration/);
    return true;
  });
  assert.equal(hydrate(root, OutOfOrder, {}, { strategy: 'exact' }).strategy, 'exact');
});

test('a failed pass undoes every attribute and text change', () => {
  function Rewriter(document, { variant }) {
    const root = document.createElement('div');
    root.className = variant;          // differs from the server: undone
    root.dataset.state = 'client';     // differs from the server: undone
    const text = document.createTextNode('server');
    root.append(text);
    text.data = 'client';              // differs from the server: undone
    return root;
  }
  const server = '<div data-state="server" class="a">server</div>';
  const { root } = browser(server);
  assert.throws(() => hydrate(root, Rewriter, { variant: 'b' }), HydrationMismatch);
  assert.equal(root.outerHTML, server);
});

test('unknown strategies are rejected', () => {
  const { root } = browser(renderToHTML(Panel));
  assert.throws(() => hydrate(root, Panel, {}, { strategy: 'fast' }), /Unknown hydration strategy/);
});

test('the DOM patches are removed once the task ends', async () => {
  const { document, root } = browser(renderToHTML(Panel));
  const element = document.createElement('div');
  const find = key => { for (let p = element; p; p = Object.getPrototypeOf(p)) { const d = Object.getOwnPropertyDescriptor(p, key); if (d) return d.value ?? d.set; } };
  const before = { append: find('append'), createElement: document.createElement };
  hydrate(root, Panel);
  assert.notEqual(find('append'), before.append, 'patched during the task');
  await Promise.resolve();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(find('append'), before.append);
  assert.equal(document.createElement, before.createElement);
});

test('mount works on real nodes too, and dispose removes its listeners', () => {
  const { document, window } = parseHTML('<!doctype html><html><body><main></main></body></html>');
  const seen = {};
  const handle = mount(document.querySelector('main'), Panel, { seen });
  assert.equal(handle.root, seen.root);
  assert.equal(document.querySelector('main button'), seen.button);
  click(window, seen.button);
  assert.equal(seen.button.textContent, 'Clicked 1 times');
  handle.dispose();
  click(window, seen.button);
  assert.equal(seen.button.textContent, 'Clicked 1 times');
});
