# Changelog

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
