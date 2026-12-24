# Changelog

## Unreleased

- Hydration is incremental: the component runs once against the server's own nodes, with the DOM's methods patched for that synchronous run, so it holds the real nodes. When that is not possible (the HTML differs, or the component reads back its own unfinished DOM), every change is undone and the component is rendered again in place of the server HTML. Handles report `strategy` (`'incremental'` or `'rendered'`) and the `mismatch` reason.
- `strategy: 'incremental'` makes `hydrate` and `hydrateRoot` throw a `HydrationMismatch` (with a `reason`) instead of rendering again.
- `hydrateRoot`'s `template` option is replaced by `keepChildren`. `hydrateOrMount` is removed: `hydrate` does it.
- No proxies anywhere: `mount`, `mountRoot` and server rendering work on real nodes too. `dispose()` removes the listeners added while rendering.
- In browsers, the DOM patches are installed when hydrom loads (and removed when the task ends), which makes the first hydration faster.
- Fixed: hydration made the browser keep an `Attr` node for every server attribute, through `element.attributes`.
- Values typed and boxes ticked before hydration are kept.
- `npm run bench`: time and memory in Chromium, compared with FluxDOM 0.1.0.
- Shadow DOM: server rendering writes shadow roots as Declarative Shadow DOM (`<template shadowrootmode>`), and hydration compares and takes over open shadow roots along with the light DOM. Closed roots render on the server, and hydrating one reports a clear mismatch.
- Custom elements that render themselves: the rendered tree is connected to the document while it is serialized, so `connectedCallback` runs as on a page, and their own open shadow roots are written too. Hydration leaves a custom element's own shadow root, and attributes it set on itself, to the element.
- Integration tests with GitHub's `<relative-time>` custom element in Node and Chromium.
- Faster incremental hydration (about 20% on a 1000-row list in Chromium): matching nodes and appending them in page order take shortcuts, and in browsers, `className =` and `setAttribute()` with a string the attribute already holds are skipped, so no mutation record is made (a MutationObserver of your own does not see those writes during hydration). Elements with an `attributeChangedCallback` still get every write.
- Faster server rendering: `createDocument()` builds the empty page with DOM calls instead of parsing it, so LinkeDOM's HTML parser only loads when something parses, and looking for custom elements' shadow roots walks siblings instead of reading `childNodes`, which LinkeDOM builds on every read.

## 0.1.0 — 2026-12-24

First release, extracted from the rendering engine of Fingers.

- `renderToString`, `mount` and `hydrate` for components written as plain DOM code.
- `renderRootToString`, `mountRoot` and `hydrateRoot` for renders that fill an element you provide.
- `HydrationMismatch`: hydration checks the whole tree first and changes nothing when it differs.
- `hydrom/signals`: the same API with alien-signals effect scopes, so effects render on the server and stop on `dispose()`.
- `hydrom/server`: LinkeDOM helpers, `createDocument` and `renderToHTML`.
- TypeScript declarations.
- Custom properties that a component or library sets on nodes during render (D3's `__data__`, for example) move to the server nodes on hydration.
- The scoped document has a read-only `documentElement` that reports the document's namespace.
- D3 integration tests in Node and Chromium, run by a separate "Framework integrations" workflow, and a guide for using hydrom with libraries that have no SSR.
