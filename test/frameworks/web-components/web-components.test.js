// Web Components with shadow DOM, in Node (LinkeDOM): the server writes each
// <task-card> with its shadow root as Declarative Shadow DOM, then defining
// the element in the "browser" document hydrates every card with the same code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { renderRootToString } from 'hydrom';
import { createDocument } from 'hydrom/server';
import { attachDeclarativeShadowRoots } from '../../helpers/declarative-shadow-dom.js';
import { taskCardHTML, defineTaskCard } from './task-card.js';

const cards = [
  { title: 'Write the tests', done: true },
  { title: 'Support shadow DOM', note: 'open roots' },
  { title: 'Publish' }
];
const serverHTML = () => {
  const document = createDocument();
  return cards.map(card => taskCardHTML(renderRootToString, document, card)).join('');
};

function browser(html = serverHTML()) {
  const { document, window } = parseHTML(`<!doctype html><html><body><main>${html}</main></body></html>`);
  attachDeclarativeShadowRoots(document.body);  // what a browser's parser does
  return { document, window, cards: [...document.querySelectorAll('task-card')] };
}
const shadowNodes = card => [...card.shadowRoot.querySelectorAll('*')];

test('the server writes every card with its shadow root', () => {
  const html = serverHTML();
  assert.equal((html.match(/<task-card /g) || []).length, 3);
  assert.equal((html.match(/<template shadowrootmode="open">/g) || []).length, 3);
  assert.match(html, /<task-card done="" title="Write the tests"><template shadowrootmode="open"><style>:host \{/);
  assert.match(html, /<input checked type="checkbox"><span class="title">Write the tests<\/span>/);
  assert.match(html, /<\/template><span slot="note">open roots<\/span><\/task-card>/, 'light DOM stays outside the template');
});

test('defining the element hydrates the server-rendered cards in place', () => {
  const { window, cards: elements } = browser();
  const before = elements.map(card => [card.shadowRoot, ...shadowNodes(card)]);
  defineTaskCard(window);
  elements.forEach((card, index) => {
    assert.equal(card.hydromMode, 'hydrated');
    assert.deepEqual([card.shadowRoot, ...shadowNodes(card)], before[index], 'same shadow root, same nodes');
  });
});

test('events inside the shadow root update it and reach the page', () => {
  const { document, window, cards: [, second] } = browser();
  defineTaskCard(window);
  const seen = [];
  document.addEventListener('task-toggle', event => seen.push(event.detail));
  const box = second.shadowRoot.querySelector('input');
  box.checked = true;
  box.dispatchEvent(new window.Event('change'));
  assert.equal(second.shadowRoot.querySelector('output').textContent, 'Toggled 1 times');
  assert.ok(second.hasAttribute('done'));
  assert.deepEqual(seen, [{ title: 'Support shadow DOM', done: true }]);
});

test('cards created in the browser mount instead', () => {
  const { document, window } = browser();
  defineTaskCard(window);
  const card = document.createElement('task-card');
  card.setAttribute('title', 'New');
  document.querySelector('main').append(card);
  assert.equal(card.hydromMode, 'mounted');
  assert.equal(card.shadowRoot.querySelector('.title').textContent, 'New');
});
