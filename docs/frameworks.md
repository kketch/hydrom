# Server rendering and hydration for libraries that don't have it

Most DOM libraries have no server rendering, and none of them can hydrate. You can render their output on a server with a fake DOM such as jsdom or LinkeDOM, but the browser then gets static HTML. The library has never seen those nodes, so it has to throw them away and draw everything again. Its event handlers, its data and its references all belong to the new nodes.

hydrom gives these libraries both halves: server rendering, and a handover to the browser that keeps the server's nodes. The library's code doesn't change. You wrap it in a hydrom component, and hydrom runs it the same way on both sides.

Two integrations are tested by the [Framework integrations workflow](../.github/workflows/frameworks.yml) on every push:

- [D3](https://d3js.org), one of the most used DOM libraries. It can draw on a server through a fake DOM, but it can't hydrate what it drew.
- GitHub's [`<relative-time>`](#web-components), a custom element with shadow DOM that github.com uses for its timestamps. Custom elements have no server rendering of their own: browsers can parse a shadow root from HTML, but nothing writes that HTML for them.

## The pattern

A hydrom component receives a `document` and returns a root element. Create the root with that document, give the root to the library, and return it.

```js
import * as d3 from 'd3';

export function BarChart(document, { data }) {
  const root = document.createElement('figure');

  const svg = d3.select(root).append('svg').attr('viewBox', '0 0 480 240');
  const x = d3.scaleBand().domain(data.map(d => d.name)).range([40, 470]).padding(0.1);
  const y = d3.scaleLinear().domain([0, d3.max(data, d => d.value)]).range([210, 10]);

  svg.selectAll('rect')
    .data(data, d => d.name)
    .join('rect')
    .attr('x', d => x(d.name))
    .attr('y', d => y(d.value))
    .attr('width', x.bandwidth())
    .attr('height', d => 210 - y(d.value))
    .on('click', (event, d) => console.log(d.name));

  return root;
}
```

On the server:

```js
import { renderToHTML } from 'hydrom/server';
const html = renderToHTML(BarChart, { props: { data } });
```

In the browser, with the same module:

```js
import { hydrate } from 'hydrom';
hydrate(document.querySelector('#chart > figure'), BarChart, { data });
```

The full chart, with axes, a keyed update, click handling and `d3.pointer` hover, is in [`test/frameworks/d3/bar-chart.js`](../test/frameworks/d3/bar-chart.js).

## What hydrom does for the library

hydrom has two ways to hydrate (see [How it works](../README.md#how-it-works)). By default it runs the library once against the server's own nodes, with the DOM's methods patched for that run. D3 reads back its own DOM while rendering: `selectAll()` would find the server's finished chart before D3 has created anything. hydrom detects that, undoes everything, and uses the exact strategy instead. Other libraries that only create and append nodes stay on the incremental path.

With the exact strategy, the library only ever touches nodes through hydrom's proxies: the root you hand it, and everything it creates from that root (through `node.ownerDocument`, `appendChild`, `querySelector` and so on). That's what makes it work without changes:

- **On the server**, the library builds real nodes in a LinkeDOM document. Its `addEventListener` calls are recorded but never attached, and hydrom returns the HTML.
- **In the browser**, the library runs again into a detached draft, and hydrom compares the draft with the server HTML. If they match, each proxy the library holds is pointed at the matching server node. That includes proxies kept in closures, arrays or the library's own `WeakMap`s.
- **Data the library stores on nodes** moves with them. D3 keeps each element's datum in `__data__` and its listeners in `__on`. Other libraries keep instance pointers on elements. hydrom copies these custom properties onto the server nodes, so D3's click handlers receive the right datum, and a keyed `.data(…, key).join()` after hydration finds and moves the server's elements instead of creating new ones.
- **Recorded listeners are attached** to the server nodes. Events reach the library wrapped, so `event.currentTarget` is a proxy the library recognises. Real geometry still works: `d3.pointer` uses `getScreenCTM` on the real SVG.
- **The document's namespace** is available as `document.documentElement.namespaceURI`, because D3 checks it before creating HTML elements. It is a read-only stand-in: the real `<html>` element is only available in `onMount`.
- **`dispose()`** removes every listener the library added.

If the client renders something different, for example because the data changed, `hydrate` throws `HydrationMismatch` before changing anything. `hydrateOrMount` then re-renders from scratch instead.

## Web Components

Custom elements with shadow DOM are the platform's own component model, and they come with no server rendering. Browsers can parse a shadow root from HTML (Declarative Shadow DOM), but nothing writes that HTML or connects an element's code to it afterwards. hydrom handles two kinds of custom elements.

### Custom elements from libraries

Most custom elements render themselves. Their constructor attaches a shadow root, and their lifecycle callbacks fill it, with no hydrom involved. hydrom server-renders pages that use them, their shadow roots included, and hydrates the page around them. The tested example is GitHub's [`<relative-time>`](https://github.com/github/relative-time-element), unmodified ([`commit-list.js`](../test/frameworks/relative-time/commit-list.js)).

**On the server**, the element must run:

- Its module reads `globalThis.HTMLElement` and `Event` when it loads, defines itself on `globalThis.customElements`, and creates nodes with the global `document`. Give it LinkeDOM's window for those globals, import it afterwards, and render into that window's `document`, as [`server-dom.js`](../test/frameworks/relative-time/server-dom.js) does.
- hydrom connects the rendered tree to the document while it serializes, then removes it. Elements that render in `connectedCallback` (as `<relative-time>` does) are rendered by then.
- hydrom writes each custom element's open shadow root as `<template shadowrootmode="open">`, next to the ones your own components create.
- The element's output has to be deterministic too. The test uses absolute dates with a fixed time zone, not "3 days ago". Relative formats also start the element's shared refresh timer while it is connected. Once the tree is removed, the timer stops at its next tick, at most an hour later, but until then it can keep a one-off build script running.

**In the browser**, the parser builds the shadow roots, so the dates show before any script. Then:

- **The element** takes its server-rendered shadow root over when its module loads. `<relative-time>` checks `this.shadowRoot` in its constructor and reuses it, and it updates its `<span part="root">` in place. Elements that always call `attachShadow()` get their declarative root back, emptied, and render again.
- **hydrom** hydrates your component, before or after the element is defined. It doesn't compare or take over a shadow root that a custom element attached itself. It also ignores attributes a custom element set on itself (`<relative-time>` adds `title`). Attributes your code set must still match.
- After hydration, your code controls the element through the server's own node: setting `time-zone` makes `<relative-time>` redraw. Listeners for the element's events (`relative-time-updated`) are attached as usual.

### Custom elements you write

To give your own element server rendering and hydration, build its shadow root in a hydrom render function. Each element then hydrates itself when the browser upgrades it.

**The render function** builds the element's shadow root. It uses the root-render API, so `root` is the element itself:

```js
export function renderTaskCard({ document, root, onMount }, { title, done }) {
  const shadow = root.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = ':host([done]) .title { text-decoration: line-through }';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = done;
  const label = document.createElement('span');
  label.className = 'title';
  label.textContent = title;
  shadow.append(style, box, label, document.createElement('slot'));
  box.addEventListener('change', () => root.toggleAttribute('done', box.checked));
}
```

**On the server**, render each element into a host you create:

```js
const host = document.createElement('task-card');
host.setAttribute('title', 'Publish');
const html = renderRootToString(renderTaskCard, { document, root: host, props: { title: 'Publish', done: false } });
// <task-card title="Publish"><template shadowrootmode="open">…</template></task-card>
```

**In the browser**, the parser turns each `<template shadowrootmode>` into the element's shadow root, so the cards show with their styles before any script. When the element is defined, each card hydrates itself:

```js
class TaskCard extends HTMLElement {
  connectedCallback() {
    if (this.hydrom) return;                       // render once; moving an element keeps it
    const props = { title: this.getAttribute('title') ?? '', done: this.hasAttribute('done') };
    if (!this.shadowRoot) return void (this.hydrom = mountRoot(this, renderTaskCard, props));
    try {
      this.hydrom = hydrateRoot(this, renderTaskCard, props, { template: this });
    } catch (error) {
      if (error.name !== 'HydrationMismatch') throw error;
      this.hydrom = mountRoot(this, renderTaskCard, props); // stale HTML: render fresh
    }
  }
}
customElements.define('task-card', TaskCard);
```

- **Read props from attributes**, so the server and the browser start from the same state.
- **`{ template: this }`** replays the render on a copy of the element that keeps its light DOM (slotted content), so the comparison includes it.
- **Elements created in the browser** have no shadow root yet, so they mount instead.
- **On a mismatch**, `mountRoot` can still attach a shadow root: on a host whose shadow root came from the HTML, `attachShadow()` returns that root, emptied.
- **Don't attach the shadow root in the constructor.** hydrom attaches it during render, on the copy it compares against.
- **Use open shadow roots.** Closed ones are rendered, but can't be hydrated.

The core tests cover this pattern ("an element that hydrates its own shadow root", in [`test/shadow-dom.test.js`](../test/shadow-dom.test.js)).

## Will it work with another library?

Check these points. A library that meets them works the way D3 does.

1. **It creates nodes from the nodes or document it is given.** That means `parent.ownerDocument.createElement(...)`, a `document` option, or methods on the root you pass. A library that always calls the global `document.createElement` bypasses hydrom, so its nodes can't be tracked. Look for an option to pass a document or container.
2. **It finds elements from the root, not from the global document.** In D3, use `d3.select(root)` and `selection.select(...)`, not `d3.select('#chart')`. A string selector searches the whole page, outside the component.
3. **Its first render is synchronous.** Animations and anything scheduled with `requestAnimationFrame`, timers or promises belong in `onMount`, which runs only in the browser after hydration. In D3, start transitions there or from event handlers.
4. **Its output is deterministic.** It must not measure layout (`getBBox`, `getComputedStyle`, `offsetWidth`) or read the clock or `Math.random()` during render. Pass sizes and seeds in as props, and do measuring in `onMount`.
5. **It renders DOM, not pixels.** Canvas and WebGL output can't be sent as HTML, so draw those in `onMount`.
6. **Its shadow roots are open**, if it uses shadow DOM, and attached through the nodes it was given.

State that the library keeps on nodes is fine, and so are internal maps keyed by nodes: the proxies it holds stay the same objects.

## Adding a tested integration

Copy [`test/frameworks/d3`](../test/frameworks/d3) or [`test/frameworks/relative-time`](../test/frameworks/relative-time) as a starting point:

- a component that uses the library unmodified;
- a Node test (`d3.test.js`): render with `renderToHTML`, parse the HTML into a separate LinkeDOM document, hydrate it, and check that the nodes are the server's and the library's interactions work;
- a browser test (`d3.browser.test.js`): Node serves the rendered page, and Chromium hydrates it by importing the same module. `importMapFor(name)` in [`test/helpers/browser.js`](../test/helpers/browser.js) maps the library and its dependencies for the browser.

Name the tests `<name>.test.js` and `<name>.browser.test.js`, then add `{ id: <name>, name: … }` to both matrices in [`frameworks.yml`](../.github/workflows/frameworks.yml).
