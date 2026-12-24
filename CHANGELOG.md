# Changelog

## Unreleased

- Incremental hydration is the default. The component runs once against the server's own nodes, with the DOM's methods patched for that synchronous run, so it holds the real nodes with no proxies. When the HTML differs, or the component reads back its own unfinished DOM, every change is undone and exact hydration runs instead.
- `strategy` option for `hydrate`, `hydrateOrMount` and `hydrateRoot` (`'auto'`, `'incremental'`, `'exact'`); handles report the `strategy` used.
- `mount`, `mountRoot` and server rendering work on real nodes, without proxies.
- Exact hydration compares attributes as strings, without sorting or JSON, and walks children through sibling links: about twice as fast.
- Fixed: hydration made the browser keep an `Attr` node for every server attribute, through `element.attributes`.
- Values typed and boxes ticked before hydration are kept, with either strategy.
- `npm run bench`: time and memory in Chromium.
- Shadow DOM: server rendering writes shadow roots as Declarative Shadow DOM (`<template shadowrootmode>`), and hydration compares and takes over open shadow roots along with the light DOM. Closed roots render on the server, and hydrating one reports a clear mismatch.
- Custom elements that render themselves: the rendered tree is connected to the document while it is serialized, so `connectedCallback` runs as on a page, and their own open shadow roots are written too. Hydration leaves a custom element's own shadow root, and attributes it set on itself, to the element.
- Integration tests with GitHub's `<relative-time>` custom element in Node and Chromium.

## 0.1.0 — 2026-12-24

First release, extracted from the rendering engine of Fingers.

- `renderToString`, `mount`, `hydrate` and `hydrateOrMount` for components written as plain DOM code.
- `renderRootToString`, `mountRoot` and `hydrateRoot` for renders that fill an element you provide.
- `HydrationMismatch`: hydration checks the whole tree first and changes nothing when it differs.
- `hydrom/signals`: the same API with alien-signals effect scopes, so effects render on the server and stop on `dispose()`.
- `hydrom/server`: LinkeDOM helpers, `createDocument` and `renderToHTML`.
- TypeScript declarations.
- Custom properties that a component or library sets on nodes during render (D3's `__data__`, for example) move to the server nodes on hydration.
- The scoped document has a read-only `documentElement` that reports the document's namespace.
- D3 integration tests in Node and Chromium, run by a separate "Framework integrations" workflow, and a guide for using hydrom with libraries that have no SSR.
