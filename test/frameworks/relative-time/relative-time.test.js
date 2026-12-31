// GitHub's <relative-time> custom element, in Node with LinkeDOM. The element
// renders its own shadow root. hydrom server-renders a component that uses it,
// shadow root included, and hydrates the component around the element, whose
// own code then takes its server-rendered shadow root over.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { hydrate, HydrationMismatch } from 'hydrom';
import { renderToString } from 'hydrom';
import { document as serverDocument, RelativeTimeElement } from './server-dom.js';
import { attachDeclarativeShadowRoots } from '../../helpers/declarative-shadow-dom.js';
import { CommitList, sampleCommits } from './commit-list.js';

const props = { commits: sampleCommits };
const render = (renderProps = props) => renderToString(CommitList, { document: serverDocument, props: renderProps });

function browser(html = render()) {
  const { document, window } = parseHTML(`<!doctype html><html lang="en"><body><div id="app">${html}</div></body></html>`);
  attachDeclarativeShadowRoots(document.body);  // what a browser's parser does
  return { document, window, root: document.querySelector('#app > section') };
}
// The page's own definition of <relative-time>. (A subclass, because Node shares
// one module instance between the "server" and this "browser" window.)
const define = window => window.customElements.define('relative-time', class extends RelativeTimeElement {});
const texts = root => [...root.querySelectorAll('relative-time')].map(time => time.shadowRoot.querySelector('[part=root]').textContent);
const flush = () => new Promise(resolve => setTimeout(resolve, 10));

test('the server renders the element, its shadow root included', () => {
  const html = render();
  assert.equal((html.match(/<relative-time /g) || []).length, 3);
  assert.equal((html.match(/<template shadowrootmode="open"><span part="root">/g) || []).length, 3);
  assert.match(html, /<span part="root">December 24, 2026<\/span>/);
  assert.match(html, /<relative-time title="Dec 24, 2026[^"]*UTC"/, 'the element set its own title');
  assert.equal(serverDocument.body.childNodes.length, 0, 'the tree was only connected while serializing');
});

test('server output follows the props', () => {
  const tokyo = render({ ...props, timeZone: 'Asia/Tokyo' });
  assert.match(tokyo, /<span part="root">December 25, 2026<\/span>/);
});

test('the element takes over its server-rendered shadow root, hydrom hydrates the rest', () => {
  const { window, root } = browser();
  const times = [...root.querySelectorAll('relative-time')];
  const shadows = times.map(time => [time.shadowRoot, time.shadowRoot.firstChild]);
  const appNodes = [root, ...root.querySelectorAll('*')];

  define(window);
  assert.ok(times.every(time => time instanceof RelativeTimeElement), 'upgraded');
  hydrate(root, CommitList, props);

  assert.deepEqual([root, ...root.querySelectorAll('*')], appNodes, 'every app node is the server one');
  times.forEach((time, index) => {
    assert.equal(time.shadowRoot, shadows[index][0], 'same shadow root');
    assert.equal(time.shadowRoot.firstChild, shadows[index][1], 'same <span part="root">');
  });
  assert.deepEqual(texts(root), ['December 24, 2026', 'December 24, 2026', 'December 23, 2026']);
});

test('the hydrated app drives the element, and hears its events', async () => {
  const { window, root } = browser();
  define(window);
  hydrate(root, CommitList, props);
  const span = root.querySelector('relative-time').shadowRoot.firstChild;

  root.querySelector('button.zone').dispatchEvent(new window.Event('click'));
  await flush();
  assert.deepEqual(texts(root), ['December 25, 2026', 'December 24, 2026', 'December 24, 2026']);
  assert.equal(root.querySelector('relative-time').shadowRoot.firstChild, span, 'redrawn in place');
  assert.equal(root.querySelector('output').textContent, 'Updated 3 times');
  assert.equal(root.querySelector('button.zone').textContent, 'Times in Asia/Tokyo');
});

test('hydrating before the element is defined works too', async () => {
  const { window, root } = browser();
  hydrate(root, CommitList, props);
  define(window);
  root.querySelector('button.zone').dispatchEvent(new window.Event('click'));
  await flush();
  assert.equal(texts(root)[0], 'December 25, 2026');
});

test('attributes the component sets are still compared', () => {
  const { root } = browser();
  const changed = { commits: [{ ...sampleCommits[0], date: '2026-12-31T12:00:00Z' }, ...sampleCommits.slice(1)] };
  assert.throws(() => hydrate(root, CommitList, changed, { strategy: 'incremental' }), error => {
    assert.ok(error instanceof HydrationMismatch);
    assert.match(error.message, /datetime/);
    return true;
  });
});
