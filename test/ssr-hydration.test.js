// The same component is rendered on the "server" (its own LinkeDOM document),
// the HTML is parsed into a separate "browser" document, and the very same
// component code hydrates it. These tests check that hydration keeps every
// server node, changes nothing, and makes the page interactive.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { renderToHTML, createDocument } from '../src/server.js';
import * as core from '../src/index.js';
import { renderToString, hydrate, mount, HydrationMismatch, effectScope, signal, effect } from '../src/signals.js';
import { TodoApp } from './fixtures/todo-app.js';

const props = { title: 'Groceries', items: ['Milk', 'Eggs', 'Bread'] };

// Server: render to a string. Browser: a fresh document built from that string.
function serverThenBrowser(Component = TodoApp, componentProps = props) {
  const html = renderToHTML(Component, { props: componentProps, scope: effectScope });
  const { document, window } = parseHTML(`<!doctype html><html><body><div id="app">${html}</div></body></html>`);
  const root = document.querySelector('#app').firstElementChild;
  return { html, document, window, root };
}
const allNodes = root => {
  const nodes = [];
  const walk = node => { nodes.push(node); for (const child of node.childNodes) walk(child); };
  walk(root);
  return nodes;
};
const click = (window, element) => element.dispatchEvent(new window.Event('change', { bubbles: true }));

test('server rendering produces the full HTML, without listeners or onMount', () => {
  const html = renderToHTML(TodoApp, { props, scope: effectScope });
  assert.match(html, /^<section class="todo-app">/);
  assert.match(html, /<h1>Groceries<\/h1>/);
  assert.equal((html.match(/<li /g) || []).length, 3);
  assert.match(html, /<p aria-live="polite" class="status">3 of 3 left<\/p>/);
  assert.doesNotMatch(html, /data-mounted/);
  // Same output from the signals entry point with an explicit document.
  assert.equal(renderToString(TodoApp, { document: createDocument(), props }), html);
});

test('hydration keeps every server-rendered node and leaves the HTML untouched', () => {
  const { html, root } = serverThenBrowser();
  const before = allNodes(root);
  const handle = hydrate(root, TodoApp, props);
  assert.equal(handle.root, root, 'the root element is the server element');
  const after = allNodes(root);
  assert.equal(after.length, before.length);
  after.forEach((node, index) => assert.equal(node, before[index], `node ${index} was replaced`));
  // Only onMount touched the DOM (it adds data-mounted).
  assert.equal(root.outerHTML.replace(' data-mounted="true"', ''), html);
  assert.equal(root.dataset.mounted, 'true');
  handle.dispose();
  assert.equal(root.dataset.mounted, undefined, 'onMount cleanup ran on dispose');
});

test('hydrated nodes respond to events and signal updates in place', () => {
  const { document, window, root } = serverThenBrowser();
  const status = root.querySelector('.status');
  const firstBox = root.querySelector('li input');
  hydrate(root, TodoApp, props);

  click(window, firstBox);
  assert.equal(root.querySelector('.status'), status, 'same status element');
  assert.equal(status.textContent, '2 of 3 left');
  assert.ok(root.querySelector('li').classList.contains('done'));

  const input = root.querySelector('input[name=text]');
  input.value = 'Butter';
  root.querySelector('form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  assert.equal(root.querySelectorAll('li').length, 4);
  assert.equal(root.querySelector('li:last-child span').textContent, 'Butter');
  assert.equal(status.textContent, '3 of 4 left');
  assert.ok(document.contains(status));
});

test('dispose removes listeners and stops effects', () => {
  const { window, root } = serverThenBrowser();
  const handle = hydrate(root, TodoApp, props);
  handle.dispose();
  click(window, root.querySelector('li input'));
  assert.equal(root.querySelector('.status').textContent, '3 of 3 left');
});

test('with strategy "incremental", a mismatch throws HydrationMismatch and changes nothing', () => {
  const { root } = serverThenBrowser();
  root.querySelector('h1').textContent = 'Changed on the client';
  const snapshot = root.outerHTML;
  assert.throws(() => hydrate(root, TodoApp, props, { strategy: 'incremental' }), error => {
    assert.ok(error instanceof HydrationMismatch);
    assert.match(error.reason, /Changed on the client|Groceries/);
    return true;
  });
  assert.equal(root.outerHTML, snapshot);
  assert.equal(root.dataset.mounted, undefined);
});

test('by default, a mismatch renders the component again in place of the server HTML', () => {
  const { document, root } = serverThenBrowser();
  root.querySelector('h1').textContent = 'Stale';
  const handle = hydrate(root, TodoApp, props);
  assert.equal(handle.strategy, 'rendered');
  assert.match(handle.mismatch, /Stale|Groceries/);
  assert.notEqual(handle.root, root, 'the server root was replaced');
  assert.equal(document.querySelector('#app').firstElementChild, handle.root);
  assert.equal(handle.root.querySelector('h1').textContent, 'Groceries');
  assert.equal(handle.root.dataset.mounted, 'true');

  const fresh = serverThenBrowser();
  assert.equal(hydrate(fresh.root, TodoApp, props).strategy, 'incremental');
});

test('an element cannot be hydrated twice', () => {
  const { root } = serverThenBrowser();
  hydrate(root, TodoApp, props);
  assert.throws(() => hydrate(root, TodoApp, props), /already hydrated/);
});

test('mount builds the same DOM in the browser without a server', () => {
  const { document } = parseHTML('<!doctype html><html><body><main></main></body></html>');
  const handle = mount(document.querySelector('main'), TodoApp, props);
  assert.equal(handle.root.outerHTML.replace(' data-mounted="true"', ''), renderToHTML(TodoApp, { props, scope: effectScope }));
});

test('initial form values are reflected into the server HTML, live values survive hydration', () => {
  function Form(document) {
    const form = document.createElement('form');
    const text = document.createElement('input'); text.value = 'initial';
    const box = document.createElement('input'); box.type = 'checkbox'; box.checked = true;
    const area = document.createElement('textarea'); area.value = 'notes';
    const details = document.createElement('details');
    details.append(Object.assign(document.createElement('summary'), { textContent: 'More' }));
    form.append(text, box, area, details);
    return form;
  }
  const { root } = serverThenBrowser(Form, {});
  assert.equal(root.querySelector('input').getAttribute('value'), 'initial');
  assert.ok(root.querySelector('input[type=checkbox]').hasAttribute('checked'));
  assert.equal(root.querySelector('textarea').textContent, 'notes');
  // The user opened <details> before the script ran: still hydrates.
  root.querySelector('details').setAttribute('open', '');
  hydrate(root, Form, {});
  assert.ok(root.querySelector('details').hasAttribute('open'));
});

test('the document facade is scoped to the component', () => {
  let found;
  function Lookup(document, _props, { onMount }) {
    const root = document.createElement('div');
    const target = document.createElement('span');
    target.id = 'target';
    root.append(target);
    onMount(() => { found = document.getElementById('target'); });
    return root;
  }
  const { document, root } = parseHTML('<!doctype html><html><body><span id="target">outside</span><div id="app"></div></body></html>');
  mount(document.querySelector('#app'), Lookup);
  assert.ok(found, 'found inside the component');
  assert.equal(found.textContent, '');
  assert.equal(typeof found.addEventListener, 'function');
  void root;
});

test('components must be synchronous and return an unattached element', () => {
  const document = createDocument();
  assert.throws(() => core.renderToString(async () => document.createElement('div'), { document }), /synchronously/);
  assert.throws(() => core.renderToString(() => 'text', { document }), /Element/);
  assert.throws(() => core.renderToString(() => document.createElement('div')), /needs a DOM document/);
});

test('effects return values are ignored unless they are functions', () => {
  const count = signal(1);
  const target = { text: '' };
  const stop = effectScope(() => effect(() => target.text = String(count())));
  count(2);
  assert.equal(target.text, '2');
  stop();
});

test('root-render API: render into a root, then hydrate it', () => {
  const render = ({ document, root }, { name }) => {
    const p = document.createElement('p');
    p.textContent = `Hello ${name}`;
    p.addEventListener('click', () => { p.textContent = 'Clicked'; });
    root.append(p);
  };
  const server = createDocument();
  const html = core.renderRootToString(render, { document: server, props: { name: 'Ada' } });
  assert.equal(html, '<div><p>Hello Ada</p></div>');
  const { document, window } = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
  const root = document.querySelector('div');
  const p = root.firstChild;
  core.hydrateRoot(root, render, { name: 'Ada' });
  p.dispatchEvent(new window.Event('click'));
  assert.equal(root.firstChild, p);
  assert.equal(p.textContent, 'Clicked');
});

test('custom properties set on nodes during render stay on the server nodes', () => {
  const marker = Symbol('instance');
  function Tagged(document, { label }) {
    const root = document.createElement('div');
    const child = document.createElement('span');
    child.textContent = label;
    child.__data__ = { label };  // the way d3 stores data
    root[marker] = 'instance';    // the way libraries keep instance pointers
    root.append(child);
    return root;
  }
  const { root } = serverThenBrowser(Tagged, { label: 'x' });
  const span = root.firstChild;
  assert.equal(span.__data__, undefined, 'nothing is serialized into the HTML');
  assert.equal(hydrate(root, Tagged, { label: 'x' }).strategy, 'incremental');
  assert.deepEqual(span.__data__, { label: 'x' });
  assert.equal(root[marker], 'instance');
});
