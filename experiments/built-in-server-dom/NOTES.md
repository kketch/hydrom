# Built-in server DOM (not pursued)

A dependency-free DOM for `hydrom/server` (`dom.js`, a draft), written to see whether
hydrom could drop LinkeDOM. It covers nodes, attributes, `classList`, `dataset`, `style`,
text, shadow roots, events, serialization, a small selector matcher and a small HTML
parser. It was never wired into hydrom or tested beyond the measurements below.

**Decision:** make LinkeDOM faster instead (branch `perf` of the LinkeDOM fork, and
hydrom's `faster-ssr`). The browser never uses a server DOM, so none of this changes
client-side hydration.

## Why it was dropped

- **The parser builds different trees than browsers.** Browsers close some tags on their
  own (a new `<p>` closes the open one, `<li>` closes the previous `<li>`, tables get a
  `<tbody>`, misnested `<b><i>` is rearranged). The draft ignored those rules, so for HTML
  set with `innerHTML =` on the server, the server's tree and the browser's tree differ
  and hydration silently re-renders. Implementing the rules by hand, or throwing on what
  it can't handle, was not wanted; falling back to LinkeDOM in a "no LinkeDOM" variant
  made no sense.
- **Unsupported selectors throw** (`:nth-child` and others), so it covers less than LinkeDOM.
- **About 750 more lines to maintain.**

## Measurements (1000-row list in Node 22, two-core sandbox)

| | LinkeDOM 0.18.15 | domparser-rs 0.1.1 | Built-in draft |
|---|---|---|---|
| Import | 75–85 ms | 2.5 ms | 2 ms |
| First render | 19–28 ms | 3–8 ms | 16–20 ms |
| Render, warmed up | 13–17 ms | 3.5–7 ms | 2.6–3 ms |
| Parse that HTML + `querySelectorAll` | 17–19 ms | 3–6 ms | 4.4–4.7 ms |
| Installed size | ~6–7 MB | 1.4 MB native | 0 |

After the LinkeDOM fork's changes, hydrom's warm server render is about 1.6 ms and the
import about 27–29 ms, which removed most of the reason for this.

## Other libraries checked

- **domparser-rs 0.1.1** (Rust, native): its parser and selectors match browsers, but
  building a tree is many small JS-to-native calls. `append(a, b)` keeps only the first
  node; it has no `addEventListener`, `attachShadow` or `style`, and `input.value` doesn't
  write the attribute (every node is one `NodeRepr` class).
- **node-html-parser 9.0.23**: a parser with a simplified tree, not a DOM (no
  `createElement`, `insertBefore`, `cloneNode`, `addEventListener`). It doesn't add
  `<tbody>` and keeps misnested formatting tags as written, so it differs from browsers.
- **Node** has no built-in `DOMParser` or DOM, only `EventTarget`, `Event` and `CustomEvent`.
