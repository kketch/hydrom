# hydrom

[![CI](https://github.com/kketch/hydrom/actions/workflows/ci.yml/badge.svg)](https://github.com/kketch/hydrom/actions/workflows/ci.yml)
[![Framework integrations](https://github.com/kketch/hydrom/actions/workflows/frameworks.yml/badge.svg)](https://github.com/kketch/hydrom/actions/workflows/frameworks.yml)
[![npm](https://img.shields.io/npm/v/hydrom.svg)](https://www.npmjs.com/package/hydrom)

Server-render plain DOM code and hydrate it in the browser. No framework, no JSX, no compiler, no virtual DOM.

You write a component once with the normal DOM API (`createElement`, `append`, `addEventListener`…), or however you want, really. hydrom runs it on the server to produce HTML, and then hydrates it. It works by implementing the DOM API with hydration support. In the browser it runs the same function again and attaches it to the existing HTML: it keeps the server's nodes, and connects your listeners and references to them.

## Why

I built an app with AI, and it doesn't use React, Vue, Svelte or any other framework. Its UI is plain JavaScript working with the DOM. As the app grew, I needed server-side rendering and static pages, plus hydration, so that the client-side code could take over the server-rendered page seamlessly.

The usual tools for that assume you've written your UI in their framework. I didn't want to rewrite working code just to get SSR, so I built a way to render my existing code on the server and hydrate it in the browser as it is.

It works, and my app uses it in production. hydrom is that engine, extracted from the app and released as an open-source package.

```js
// counter.js — used on the server and in the browser
import { signal, effect } from 'hydrom/signals';

export function Counter(document, { start = 0 }) {
  const count = signal(start);
  const root = document.createElement('div');
  const output = document.createElement('output');
  const button = document.createElement('button');
  button.textContent = '+1';
  effect(() => { output.textContent = String(count()); });
  button.addEventListener('click', () => count(count() + 1));
  root.append(output, button);
  return root;
}
```

```js
// server
import { renderToHTML } from 'hydrom/server';
import { effectScope } from 'hydrom/signals';
import { Counter } from './counter.js';

const html = renderToHTML(Counter, { props: { start: 5 }, scope: effectScope });
// <div><output>5</output><button>+1</button></div>
```

```js
// browser
import { hydrate } from 'hydrom/signals';
import { Counter } from './counter.js';

const { dispose } = hydrate(document.querySelector('#app > div'), Counter, { start: 5 });
```

After `hydrate`, `output` and `button` inside the component's code are the server's elements. Clicking the button updates the `<output>` that was already on the page.

## Install

```sh
npm install hydrom
npm install linkedom        # server rendering in Node, Deno, Bun or Workers
npm install alien-signals   # only if you use hydrom/signals
```

Both are optional peer dependencies. The core (`hydrom`) has no dependencies and accepts any DOM document.

## How it works

1. **Components are plain functions** `(document, props, { onMount, native }) => Element`. They return one root element that is not yet attached to a page.
2. **The `document` they get is a small scoped object.** It creates nodes, and its `querySelector`, `querySelectorAll` and `getElementById` only search inside the component. `documentElement` is a read-only stand-in that only reports the document's namespace.
3. **On the server** (`renderToString`), the component builds real nodes in the document you pass, for example a LinkeDOM document. Listeners are skipped. Initial form state (`value`, `checked`, `selected`) is written into attributes, so it appears in the HTML.
4. **In the browser** (`hydrate`), the component runs once more, against the server's own nodes. For that synchronous run, hydrom patches the DOM's methods:
   - `createElement()` and its relatives return the matching server node, the next one of that kind in page order, instead of a new one;
   - `append()`, `insertBefore()`, `textContent = …` and the other tree operations check the page instead of changing it;
   - `addEventListener()` calls are recorded;
   - `value`, `checked` and `selected` are compared with the server's defaults, so whatever a user typed or ticked before the script ran is kept.

   At the end, hydrom checks that the component built exactly the tree on the page, attributes included. Then the listeners are attached and `onMount` callbacks run. Your code holds the real nodes from the start: there is no proxy and nothing to rebind. The patches are removed when the current task ends.
5. **When that isn't enough**, hydrom undoes every change and falls back to *exact* hydration. That happens when the HTML differs, or when the component reads back its own unfinished DOM while rendering (see below). The component then replays into a detached draft through node proxies, and the draft is compared with the page. If anything differs, a `HydrationMismatch` is thrown **before anything changes**. If not, every node your code holds is rebound to the matching server node, including ones captured in closures and the `dataset`, `classList` and `style` objects, and custom properties set on nodes (such as D3's `__data__`) are copied over.
6. **`dispose()`** removes the listeners, runs the cleanups returned by `onMount` and stops the effect scope.

`mount()` also works on real nodes. While the component renders, hydrom records its `addEventListener()` calls so that `dispose()` can remove them.

### Keeping hydration incremental

Incremental hydration is the default, and code that doesn't fit it still hydrates, through the exact fallback. `handle.strategy` says which one ran. To stay on the fast path, while rendering:

- **Create nodes of each kind in page order.** It doesn't matter when they are appended, or whether you create a `<ul>` before its `<li>`s. But creating the second `<p>` of a component before the first one makes the claims cross.
- **Don't read back your own unfinished DOM.** During incremental hydration, your nodes already hold the server's content. So `selectAll()` and `querySelector()` on your own nodes, `classList.toggle()`, `className += …`, `innerHTML += …` or `if (!el.firstChild)` see the finished page. hydrom detects the difference and falls back.
- **Avoid nodes hydrom didn't hand out**: `cloneNode()`, `importNode()`, or cloning `<template>` content into the tree.

`hydrate(root, Component, props, { strategy })` takes `'auto'` (the default), `'incremental'` (a failure throws a `HydrationMismatch` with the reason instead of falling back) or `'exact'`.

## Libraries without SSR, such as D3

hydrom also gives server rendering and hydration to DOM libraries that have neither. Wrap the library's code in a component: create the root with hydrom's `document`, hand the root to the library, and return it. The library's code stays the same.

```js
import * as d3 from 'd3';

export function Chart(document, { data }) {
  const root = document.createElement('figure');
  d3.select(root).append('svg')
    .selectAll('rect').data(data, d => d.name).join('rect')
    .attr('x', (d, i) => i * 20).attr('width', 18).attr('height', d => d.value)
    .on('click', (event, d) => console.log(d.name));
  return root;
}
```

Render it with `renderToHTML` on the server and `hydrate` it in the browser, as above. D3 reads back its own DOM while rendering (`selectAll()`), so it hydrates through the exact strategy. Its click handlers then receive their data on the server's `<rect>` elements, and keyed updates move those elements instead of replacing them. A separate [Framework integrations](https://github.com/kketch/hydrom/actions/workflows/frameworks.yml) workflow tests this with D3, and with GitHub's `<relative-time>` custom element, in Node and in Chromium on every push.

See [Server rendering and hydration for libraries that don't have it](https://github.com/kketch/hydrom/blob/main/docs/frameworks.md) for how it works, a checklist for other libraries, and how to add a tested integration.

## Shadow DOM and Web Components

Components can use shadow DOM. On the server, hydrom writes each shadow root as [Declarative Shadow DOM](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/template#shadowrootmode), a `<template shadowrootmode="open">` inside its host. The browser turns it back into a real shadow root while parsing, so the content and its scoped styles show before any JavaScript runs. Hydration then compares and takes over the shadow roots along with the light DOM.

```js
function Card(document, { title }) {
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = 'h2 { color: rebeccapurple }';
  const heading = document.createElement('h2');
  heading.textContent = title;
  shadow.append(style, heading, document.createElement('slot'));
  return host;
}
// renderToHTML(Card, { props: { title: 'Hi' } })
// <div><template shadowrootmode="open"><style>…</style><h2>Hi</h2><slot></slot></template></div>
```

- **Open roots only for hydration.** Closed roots are rendered on the server, but hydrating one throws a `HydrationMismatch` that says so, because a closed root from the HTML can't be reached.
- **The HTML must go through the HTML parser**: a page load, `setHTMLUnsafe()` or `Document.parseHTMLUnsafe()`. `innerHTML` ignores `<template shadowrootmode>`, and hydration then reports the missing shadow root.
- **For custom elements you write with hydrom,** attach the shadow root during render, not in the constructor.

### Custom elements from libraries

Custom elements from libraries render themselves: their own code attaches a shadow root and fills it. hydrom renders a page that uses them on the server, their shadow roots included, then hydrates the page around them. Each element's insides are left to the element.

GitHub's [`<relative-time>`](https://github.com/github/relative-time-element) element, which github.com uses for its timestamps, is the tested example:

```js
function CommitList(document, { commits, timeZone }) {
  const list = document.createElement('ul');
  const times = commits.map(commit => {
    const item = document.createElement('li');
    const time = document.createElement('relative-time');
    time.setAttribute('datetime', commit.date);
    time.setAttribute('format', 'datetime');  // absolute dates render the same everywhere
    time.setAttribute('time-zone', timeZone);
    item.append(time);
    list.append(item);
    return time;
  });
  list.addEventListener('relative-time-updated', () => { /* the element's own event */ });
  return list;
}
```

- **On the server,** the element must be defined in the document hydrom renders into, with LinkeDOM's window as the globals it reads when it loads. [`server-dom.js`](https://github.com/kketch/hydrom/blob/main/test/frameworks/relative-time/server-dom.js) shows the setup. hydrom connects the rendered tree to that document while it serializes, so each element runs its `connectedCallback` and renders, as it would on a page. Then hydrom writes the element's open shadow root into the HTML.
- **In the browser,** the dates show before any script. When the element's module loads, it reuses its server-rendered shadow root. hydrom hydrates the component either before or after that, and leaves each element's own shadow root, and any attributes it set on itself (like `title`), to the element. Every attribute your code set is still compared.

The [guide](https://github.com/kketch/hydrom/blob/main/docs/frameworks.md#web-components) also shows how to write your own custom element that hydrates itself with hydrom.

## API

### `hydrom`

| Function | What it does |
| --- | --- |
| `renderToString(Component, { document, props?, scope? })` | Renders to an HTML string with the document you inject. |
| `mount(target, Component, props?, { replace?, scope? })` | Renders in the browser and appends to `target` (or replaces it). Returns `{ root, dispose }`. |
| `hydrate(root, Component, props?, { scope?, strategy? })` | Attaches to server HTML whose root element is `root`. Returns `{ root, strategy, dispose }`. Throws `HydrationMismatch`. |
| `hydrateOrMount(root, Component, props?, { onMismatch?, scope?, strategy? })` | Hydrates, or replaces `root` with a fresh mount on mismatch. Returns `{ root, dispose, mode, mismatch }`. |
| `renderRootToString(render, { document, root?, props?, scope? })` | Like `renderToString`, for a `render({ document, root, onMount, native }, props)` that fills a root you provide. |
| `mountRoot(root, render, props?)` / `hydrateRoot(root, render, props?, { template?, strategy? })` | Live and hydrating versions of the above. Return `{ root, result, dispose }`, plus `strategy` for `hydrateRoot`. |
| `HydrationMismatch` | Error with `path` (child indexes from the root, such as `$/0/2`), `expected` and `actual`. |

**Component tools**

- `onMount(callback)` runs `callback({ document, root, window })` in the browser after mount or hydration. It never runs on the server. Return a function to clean up on `dispose()`.
- `native(node)` returns the real DOM node behind a component node. Use it for APIs that need the real object (`IntersectionObserver`, `canvas.getContext`…). It is only available once mounted.

`scope` is an optional `(run) => stop` function, such as alien-signals' `effectScope`. Each render runs inside it, and `dispose()` calls `stop`.

### `hydrom/signals`

The same functions with `scope` already set to alien-signals' `effectScope`. Also exports `signal`, `computed`, `effect`, `effectScope` and `trigger`. Effects created while rendering run once on the server, so their output is in the HTML. They keep running after hydration and stop on `dispose()`. The `effect` export treats only a returned function as cleanup, so `effect(() => el.textContent = text())` is safe.

### `hydrom/server`

- `createDocument(html?)` returns a new LinkeDOM document.
- `renderToHTML(Component, { props?, document?, scope? })` renders with a fresh document per call.

On Cloudflare Workers, use `import { parseHTML } from 'linkedom/worker'` and pass its `document` to `renderToString`.

## Rules for hydratable components

The server and the browser must produce the same structure.

- **Render synchronously.** Load data first and pass it in `props`. An `async` component is rejected.
- **Be deterministic.** Don't use `Date.now()`, `Math.random()`, the locale or the window size in the markup, unless they come from `props`.
- **Keep browser-only work in `onMount`**: measuring, `localStorage`, timers, observers, focus, global listeners.
- **Don't put two text nodes next to each other.** An HTML parser merges them into one, so the browser sees one node where the component makes two. Build the string first (`el.textContent = a + b`), or put a comment or element between them.
- **Avoid empty text nodes**, and whitespace-only text that the HTML will lose. A parser doesn't create an empty text node.
- **Serialize the props** you rendered with (for example in a `<script type="application/json">`) and pass the same values to `hydrate`.

`<details open>` is ignored when comparing, because people can open a `<details>` before the script runs. Live form values typed before hydration are kept.

## Performance

`npm run bench` measures a list of 1000 rows (an `<li>` with a label and a button with a click listener) in Chromium. Times are medians. "Hot" repeats the operation 31 times in one tab; "cold" is one run in a freshly loaded tab, as on a real page load. Memory is the JavaScript heap plus the DOM heap of the finished, interactive page, after garbage collection.

| | Hot | Cold | Memory |
| --- | --- | --- | --- |
| Plain DOM calls (no server HTML) | 1.5 ms | — | 5.17 MB |
| Plain DOM: drop the server HTML, build again | 1.6 ms | 2.3 ms | 5.17 MB |
| [FluxDOM](https://fluxdom.onuracar.dev/) 0.1.0, render | 3.9 ms | 6.7 ms | 5.22 MB |
| FluxDOM 0.1.0, hydrate (wipes the server HTML and renders again) | 4.0 ms | 7.1 ms | 5.21 MB |
| hydrom `mount()` | 1.9 ms | — | 5.20 MB |
| hydrom `hydrate()`, incremental (default) | 2.4 ms | 11.1 ms | 5.18 MB |
| hydrom `hydrate()`, exact | 9.3 ms | 22.0 ms | 6.54 MB |
| Reference: hand-written walk with a fixed open/close API, in page order | 1.1 ms | 3.1 ms | 5.33 MB |

The FluxDOM rows run [`bench/fluxdom/List.flow`](bench/fluxdom/List.flow), compiled by FluxDOM's own compiler, on its runtime. Its `hydrate()` empties the root and renders again, so the server's nodes are replaced. Its server package cannot render `{#each}` yet, so its "server HTML" is its own client output.

These numbers come from a two-core machine and vary by about ±15% from run to run. Incremental hydration keeps every server node, with no extra memory after it finishes. Most of its cold time is the JavaScript engine compiling and warming up hydrom's code on the first run. The reference walk is faster because it only supports its own API, while hydrom accepts any DOM calls. FluxDOM's compiled output is smaller code, so it starts faster cold. Hot, it is slower than plain DOM calls because every text node gets its own effect.

## Tests

`npm test` and the GitHub Actions workflow run the same component through both sides:

- **Node** (`test/ssr-hydration.test.js`): `renderToHTML` produces HTML on a server LinkeDOM document. The HTML is parsed into a separate document and hydrated with the same component. The tests check that every node is the server's own node, that the HTML is unchanged, that events and signal updates work, that `dispose` works, that a mismatch changes nothing, and the fallback mount.
- **Chromium** (`test/browser/browser.test.js`, via Playwright): Node serves the server-rendered page. Chromium loads it and hydrates it with the same module. The test tags each server node, checks the tags survive hydration, and then clicks and types for real.
- **Incremental hydration** (`test/incremental.test.js`): the component holds the real nodes, the out-of-order fallback, undo of a failed pass, the `strategy` option, and patches removed after the task. The Chromium test checks that a value typed before hydration is kept.
- **Shadow DOM** (`test/shadow-dom.test.js`): Declarative Shadow DOM output, nested shadow roots, hydration inside shadow roots, mismatches, closed roots.
- **D3** (`test/frameworks/d3`, in the Framework integrations workflow): an unmodified D3 bar chart is rendered on the server and hydrated in Node and in Chromium. The tests check that the SVG nodes are kept, that click handlers get their data, that `d3.pointer` hover works, and that a keyed sort moves the server's elements.
- **GitHub's `<relative-time>`** (`test/frameworks/relative-time`, same workflow): a component using the unmodified element is rendered on the server, shadow roots included, and hydrated in Node and in Chromium. The element can be defined before or after hydration. The tests check that the dates show before any script, that the app's nodes and the element's shadow roots are kept, and that a real click makes the element redraw in place.

```sh
npm test               # Node
npm run test:types     # TypeScript declarations
npx playwright install chromium
npm run test:browser   # real browser (set CHROME_PATH to use an installed Chrome)
npm run test:frameworks           # D3 and <relative-time>, in Node
npm run test:frameworks:browser   # D3 and <relative-time>, in Chromium
npm run example        # counter example on http://localhost:3000
npm run bench          # time and memory in Chromium
```

## License

MIT
