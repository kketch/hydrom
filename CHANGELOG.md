# Changelog

## 0.1.0 — 2026-12-24

First release, extracted from the rendering engine of Fingers.

- `renderToString`, `mount`, `hydrate` and `hydrateOrMount` for components written as plain DOM code.
- `renderRootToString`, `mountRoot` and `hydrateRoot` for renders that fill an element you provide.
- `HydrationMismatch`: hydration checks the whole tree first and changes nothing when it differs.
- `hydrom/signals`: the same API with alien-signals effect scopes, so effects render on the server and stop on `dispose()`.
- `hydrom/server`: LinkeDOM helpers, `createDocument` and `renderToHTML`.
- TypeScript declarations.
