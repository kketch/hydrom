# Experiment: server rendering without LinkeDOM

**Status: research. Not part of the package, and it does not render hydrom components yet.**

Can plain DOM code be turned into fast HTML rendering at run time, with no build step and no `eval` or `Function`?

1. **Cold:** `dom.js` runs a component unchanged on a very small DOM. Unsupported features throw instead of giving wrong HTML.
2. **Hot:** after 100 renders, `ssr.js` loads the reducer. `parse.js` streams through `fn.toString()` without building tokens or an AST, and `reduce.js` acts on static names (`document.createElement`, `append`, `className`…) while parsing. Those calls become fixed HTML text; only the data-dependent steps are left for render time.
3. **Fallback:** a component the reducer does not understand stays on the small DOM.

```js
import { ssr } from './ssr.js';
const render = ssr(card, { formatPrice }); // outside variables the function uses
render(data);                              // HTML string
```

## hydrom components

`node experiments/ssr-reducer/test/hydrom-components.js`

| Component | Small DOM | Reducer |
| --- | --- | --- |
| `Counter` (example) | renders | no |
| `TodoApp` (fixture) | no: `input.checked` | no |
| `CommitList` (`<relative-time>`) | renders | no |

To close the gap:

- [ ] Take hydrom's signature, `(document, props, { onMount, native })`. The prototype reads a global `document`.
- [ ] Parse default values on destructured parameters (`{ start = 0 } = {}`).
- [ ] Signals: `signal`, `computed`, and `effect` run once.
- [ ] Local helper functions such as `row(todo)`.
- [ ] Form state (`value`, `checked`, `selected`) written to attributes, as `renderToString` does.
- [ ] `style`, `<style>`, shadow roots and `<template>`.
- [ ] Compare output with `renderToString`, and hydrate it.

## Measurements

24 December 2026, Node 22, one product card (`test/card.js`) that is not a hydrom component. LinkeDOM is used directly, not through `renderToHTML`.

| | Warm render | Busy process | Cold: load and first render | Gzipped |
| --- | --- | --- | --- | --- |
| LinkeDOM | 34 µs | 56 µs | 45.5 ms | 158 KB |
| Small DOM | 4.5 µs | 3.7 µs | 2.3 ms | 2.5 KB |
| Reduced | 0.76 µs | 0.91 µs | – | +7.1 KB, loaded when hot |
| Hand-written string | 0.40 µs | 0.39 µs | 0.8 ms | – |

Absolute times depend on the machine: a run on 31 December gave 20, 2.0, 0.57 and 0.32 µs for the warm column.

Reducing a component takes about 0.15 ms, and about 5 ms for the first one in a process.

## Tests

```sh
node --test experiments/ssr-reducer/test/tiers.test.js
node experiments/ssr-reducer/test/fuzz.js 3000          # needs Chromium; exits 1 on a mismatch
node experiments/ssr-reducer/test/bench.js reduce       # or linkedom, dom, hand; add "busy"
```

The fuzzer renders random components in Chromium, on the small DOM and with the reducer, and compares the HTML, ignoring attribute order. Minified sources are also checked if `esbuild` is installed (`npm install --no-save esbuild`). The run of 20,000 components (80,000 renders) had no mismatches; about 72% of the components could be reduced. Renders that throw in Chromium are only compared on the small DOM.

## Known limits

- Functions passed in must be pure: the reducer can call them in a different order, or more than once.
- Outside variables must be passed in. A closure's scope cannot be read from its source.
- The reducer trusts that names such as `Math`, `Object` and `String` are the globals.
- Falls back: loops that change an outer element's attributes, nested destructuring, loops over a `Set`, code that changes data (`items.sort()`).
