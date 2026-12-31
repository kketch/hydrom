# Page-order fast mode for incremental hydration (draft)

Status: not started. This note records what was measured and agreed so the work can
pick up from here. It builds on `fast-claim`.

## Why

Incremental hydration runs the component's real code with patched DOM methods, so it
works with any DOM code (closures, loops, effects, libraries). The cost is hydrom's
bookkeeping on every call, not the patching itself.

1000-row list in Chromium (two-core sandbox; A/B medians, so compare within a row of runs):

| | Hot | Cold |
|---|---|---|
| Incremental hydration before `fast-claim` | 2.3–2.5 ms | 10.1–11.7 ms |
| `fast-claim` | 1.9 ms | 8.4–10.3 ms |
| Floor: the same patched methods, matching only (`bench/tools/floor.mjs`) | 0.9–1.0 ms | 3.4–4.1 ms |
| Static plan (branch `experiment/static-plan`, restricted components only) | 1.2–1.3 ms | 5.6–6.3 ms |
| Handwritten reference walk | 1.0–1.1 ms | 2.8 ms |

The floor checks less than hydrom must (no undo, no stale-attribute or leftover checks),
so it is a lower bound, not a target.

## Where the time goes (before `fast-claim`)

Throwaway copies with parts removed, A/B against the unchanged code:

| Removed | Hot | Cold |
|---|---|---|
| Nothing | 2.4–2.6 ms | 10.5–11.1 ms |
| The final check | 2.4 ms | 9.2 ms |
| The final check, the MutationObserver and the per-insert check | 1.6 ms | 7.0 ms |

- The MutationObserver cost about 0.7 ms hot and 2 ms cold: every `className =` made a
  mutation record. `fast-claim` skips writes of a value the attribute already holds.
- The final check cost about 0.2 ms hot and 1.9 ms cold.
- The rest is per-call bookkeeping: a state object and Map entry per claimed node,
  general insertion code, and lookups.

Cold time is mostly V8 running hydrom's per-node code before it is optimized ("(program)"
in profiles). Measured and ruled out:

- Reading `shadowRoot` only on elements that can host one: no change.
- Never removing the patches: no change for a single cold hydration.
- Deoptimizations: five in a whole cold run.
- Warming hydrom up with a small hydration first: no change.

So only doing less work per node helps cold.

## Hydrations in separate tasks

Patches are removed when a task ends and installed again by the next hydration, which
discards V8's optimized code: hot hydrations in separate tasks take 4.0–5.1 ms against
1.9–2.5 ms in one task. Keeping patches installed for good makes the page's own DOM code
13% slower hot and more than twice as slow on its first run, so that was ruled out.
Explicit batching is a separate draft (`hydration-batching`).

## Design

While the render follows page order (each `createElement` claims the node under the
cursor, children are appended to the parent they already sit in, in order), hydrom only
walks and compares, like the floor. The first time the code does something else, it
switches to the general bookkeeping and carries on, without running the component twice.

The real tree alone cannot tell which operations the component has already done: a child
can sit under its server parent before the component has appended it. So the fast mode
must record, compactly, enough to build the general state when it switches:

- which nodes have been claimed;
- which nodes have logically been appended, and each parent's insertion progress;
- attribute writes (observer records and skipped writes, in order);
- pending event listeners.

Suggested order (from review):

1. **Compact per-node state first.** Replace the per-node state object and Map entry with
   a smaller representation (for example parallel arrays indexed by claim order, or state
   allocated only when a node leaves page order) and measure that alone.
2. **Then the fast mode with safe promotion** to the general mode, if step 1 leaves a gap
   worth the code.

Rough estimate, extrapolated from the floor rather than measured: 1.3–1.5 ms hot and
5–6 ms cold, for roughly 150–250 lines.

## Requirements

- Same API and semantics: `'auto'` re-renders on mismatch; `'incremental'` throws and
  changes nothing.
- Keep every test passing: mismatches, node identity, typed form values, dispose,
  shadow DOM, D3, `<relative-time>`, and the adversarial attribute cases in
  `test/browser/browser.test.js`. Add adversarial tests for the switch-over (switching at
  each kind of operation, after partial appends, with attribute writes before and after).
- Track code size (lines, minified + gzipped) next to time and memory; drop changes whose
  gain does not justify their size.

## Measuring

- `bench/tools/ab.mjs` alternates a baseline and the working tree across fresh tabs
  (`git worktree add /tmp/base <ref> && A=/tmp/base/src node bench/tools/ab.mjs`).
  Identical code differs by up to about 13% between runs, so only accept differences
  that repeat and exceed that.
- `TASKS=1` measures hot hydrations in separate tasks; `KINDS=plain` measures the page's
  own DOM code after a hydration.
- `bench/tools/hprof.mjs` gives hot and cold CPU profiles; `bench/tools/floor.mjs` the floor.
- Still to add: 10, 100, 1,000 and 10,000 rows (fixed against per-node cost), P90, and
  peak memory during hydration.
- Use instrumentation only for diagnosis; take final numbers from uninstrumented code.
