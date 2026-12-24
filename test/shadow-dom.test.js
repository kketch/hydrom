// Shadow DOM: the server writes shadow roots as Declarative Shadow DOM
// (<template shadowrootmode>), and hydration takes over the shadow roots the
// browser builds from it, together with the light DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { hydrate, hydrateRoot, renderToString, renderRootToString, HydrationMismatch } from '../src/index.js';
import { renderToHTML, createDocument } from '../src/server.js';
import { attachDeclarativeShadowRoots } from './helpers/declarative-shadow-dom.js';

function Card(document, { title = 'Card', mode = 'open', delegatesFocus = false, light = 'light child' } = {}) {
  const host = document.createElement('div');
  host.className = 'card';
  const shadow = host.attachShadow({ mode, delegatesFocus });
  const style = document.createElement('style');
  style.textContent = 'p > b { color: red }';
  const heading = document.createElement('p');
  heading.className = 'title';
  heading.textContent = title;
  const button = document.createElement('button');
  button.textContent = 'Clicked 0 times';
  let clicks = 0;
  button.addEventListener('click', () => { button.textContent = `Clicked ${++clicks} times`; });
  const slot = document.createElement('slot');
  shadow.append(style, heading, button, slot);
  const lightChild = document.createElement('span');
  lightChild.textContent = light;
  host.append(lightChild);
  return host;
}

// Note: LinkeDOM's parser splits text at character references (&amp; becomes
// its own text node), unlike browsers, so hydration tests keep text plain.
function browserDocument(html) {
  const { document, window } = parseHTML(`<!doctype html><html><body><div id="app">${html}</div></body></html>`);
  attachDeclarativeShadowRoots(document.body);
  return { document, window, root: document.querySelector('#app').firstElementChild };
}

test('shadow roots are written as Declarative Shadow DOM', () => {
  assert.equal(renderToHTML(Card, { props: { title: 'A < B', light: 'light & <child>' } }),
    '<div class="card"><template shadowrootmode="open"><style>p > b { color: red }</style><p class="title">A &lt; B</p>' +
    '<button>Clicked 0 times</button><slot></slot></template><span>light &amp; &lt;child&gt;</span></div>');
});

test('shadow root options become template attributes', () => {
  assert.match(renderToHTML(Card, { props: { delegatesFocus: true } }), /^<div class="card"><template shadowrootmode="open" shadowrootdelegatesfocus="">/);
  assert.match(renderToHTML(Card, { props: { mode: 'closed' } }), /^<div class="card"><template shadowrootmode="closed">/);
});

test('shadow hosts nested in light DOM and inside other shadow roots', () => {
  function Page(document) {
    const root = document.createElement('main');
    const before = document.createElement('p');
    before.textContent = 'before';
    const wrapper = document.createElement('section');
    const outer = document.createElement('div');
    const outerShadow = outer.attachShadow({ mode: 'open' });
    const inner = document.createElement('span');
    inner.attachShadow({ mode: 'open' }).append(document.createTextNode('deep'));
    outerShadow.append(document.createComment('outer'), inner);
    wrapper.append(outer);
    root.append(before, wrapper);
    return root;
  }
  assert.equal(renderToHTML(Page),
    '<main><p>before</p><section><div><template shadowrootmode="open"><!--outer--><span>' +
    '<template shadowrootmode="open">deep</template></span></template></div></section></main>');
});

test('hydration keeps the shadow root and every node inside it', () => {
  const html = renderToHTML(Card, { props: { title: 'Hello' } });
  const { window, root } = browserDocument(html);
  const shadow = root.shadowRoot;
  const inside = [...shadow.childNodes];
  const button = shadow.querySelector('button');

  hydrate(root, Card, { title: 'Hello' });
  assert.equal(root.shadowRoot, shadow);
  assert.deepEqual([...shadow.childNodes], inside);

  button.dispatchEvent(new window.Event('click'));
  button.dispatchEvent(new window.Event('click'));
  assert.equal(button.textContent, 'Clicked 2 times', 'the listener inside the shadow root works');
});

test('hydration follows shadow roots inside shadow roots', () => {
  function Nested(document) {
    const host = document.createElement('div');
    const inner = document.createElement('span');
    const button = document.createElement('button');
    button.textContent = 'off';
    button.addEventListener('click', () => { button.textContent = 'on'; });
    inner.attachShadow({ mode: 'open' }).append(button);
    host.attachShadow({ mode: 'open' }).append(inner);
    return host;
  }
  const { window, root } = browserDocument(renderToHTML(Nested));
  const button = root.shadowRoot.firstChild.shadowRoot.firstChild;
  hydrate(root, Nested);
  button.dispatchEvent(new window.Event('click'));
  assert.equal(button.textContent, 'on');
});

test('a difference inside the shadow root is a mismatch, and nothing changes', () => {
  const { root } = browserDocument(renderToHTML(Card, { props: { title: 'Server' } }));
  const before = root.shadowRoot.querySelector('.title').textContent;
  assert.throws(() => hydrate(root, Card, { title: 'Client' }, { strategy: 'incremental' }), error => {
    assert.ok(error instanceof HydrationMismatch);
    assert.match(error.reason, /"Client"/);
    return true;
  });
  assert.equal(root.shadowRoot.querySelector('.title').textContent, before);
});

test('HTML without its shadow root gets a clear mismatch', () => {
  const html = renderToHTML(Card);
  const { document } = parseHTML(`<!doctype html><html><body><div id="app">${html}</div></body></html>`);
  // No declarative shadow DOM step: like HTML inserted with innerHTML.
  const root = document.querySelector('#app > div');
  assert.throws(() => hydrate(root, Card, {}, { strategy: 'incremental' }), /no shadow root in the server HTML \(was it inserted with innerHTML/);
});

test('closed shadow roots render on the server but cannot be hydrated', () => {
  const { root } = browserDocument(renderToHTML(Card, { props: { mode: 'closed' } }));
  assert.throws(() => hydrate(root, Card, { mode: 'closed' }, { strategy: 'incremental' }), /closed shadow roots cannot be hydrated, use mode "open"/);
});

test('delegatesFocus must match', () => {
  const { root } = browserDocument(renderToHTML(Card, { props: { delegatesFocus: true } }));
  // LinkeDOM does not record delegatesFocus, so the browser value is simulated.
  Object.defineProperty(root.shadowRoot, 'delegatesFocus', { value: true });
  hydrate(root, Card, { delegatesFocus: true });
  const other = browserDocument(renderToHTML(Card));
  Object.defineProperty(other.root.shadowRoot, 'delegatesFocus', { value: true });
  assert.throws(() => hydrate(other.root, Card, {}, { strategy: 'incremental' }), /delegatesFocus/);
});

test('root API: an element that hydrates its own shadow root (the Web Components pattern)', () => {
  const render = ({ document, root }, { label }) => {
    const shadow = root.attachShadow({ mode: 'open' });
    const button = document.createElement('button');
    button.textContent = label;
    button.addEventListener('click', () => root.setAttribute('pressed', ''));
    shadow.append(button, document.createElement('slot'));
  };
  const server = createDocument();
  const host = server.createElement('x-button');
  host.append(server.createTextNode('light'));
  const html = renderRootToString(render, { document: server, root: host, props: { label: 'Go' } });
  assert.equal(html, '<x-button><template shadowrootmode="open"><button>Go</button><slot></slot></template>light</x-button>');

  const { window, root } = browserDocument(html);
  const button = root.shadowRoot.firstChild;
  assert.equal(hydrateRoot(root, render, { label: 'Go' }, { keepChildren: true }).strategy, 'incremental');
  button.dispatchEvent(new window.Event('click'));
  assert.ok(root.hasAttribute('pressed'));
  assert.equal(root.shadowRoot.firstChild, button);
});

// Custom elements that render themselves: their constructor attaches the shadow
// root and connectedCallback fills it, outside hydrom.
function defineBadge(window) {
  window.customElements.define('x-badge', class extends window.HTMLElement {
    constructor() {
      super();
      this.root = this.shadowRoot ?? this.attachShadow({ mode: 'open' });  // reuse a declarative root
    }
    connectedCallback() {
      this.setAttribute('role', 'status');
      if (!this.root.firstChild) this.root.append(this.ownerDocument.createTextNode(`#${this.getAttribute('count')}`));
    }
  });
}
function Badges(document, { count = 3 } = {}) {
  const root = document.createElement('p');
  const badge = document.createElement('x-badge');
  badge.setAttribute('count', String(count));
  root.append(badge);
  return root;
}
const serverWithBadge = () => {
  const { window, document } = parseHTML('<!doctype html><html><body></body></html>');
  defineBadge(window);
  return document;
};

test('custom elements are connected while serializing, and their own shadow roots are written', () => {
  const document = serverWithBadge();
  assert.equal(renderToString(Badges, { document }),
    '<p><x-badge role="status" count="3"><template shadowrootmode="open">#3</template></x-badge></p>');
  assert.equal(document.body.childNodes.length, 0);
});

test('a custom element\'s own shadow root and own attributes are left to it', () => {
  const html = renderToString(Badges, { document: serverWithBadge() });
  const { root } = browserDocument(html);  // element not defined in the browser yet
  const badge = root.firstChild;
  hydrate(root, Badges);
  assert.equal(root.firstChild, badge);
  assert.equal(badge.shadowRoot.firstChild.nodeValue, '#3', 'its shadow root was not touched');
  assert.equal(badge.getAttribute('role'), 'status');
});

test('attributes set by the render must still match on custom elements', () => {
  const { root } = browserDocument(renderToString(Badges, { document: serverWithBadge() }));
  assert.throws(() => hydrate(root, Badges, { count: 4 }, { strategy: 'incremental' }), /count/);
});

test('extra attributes on ordinary elements are still a mismatch', () => {
  const Plain = document => document.createElement('p');
  const { root } = browserDocument('<p role="status"></p>');
  assert.throws(() => hydrate(root, Plain, {}, { strategy: 'incremental' }), HydrationMismatch);
});
