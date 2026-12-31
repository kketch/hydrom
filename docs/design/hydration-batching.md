# Hydrating several roots across tasks (draft)

Status: not started. Builds on `fast-claim`.

## Problem

hydrom installs its DOM patches when it loads and when a hydration starts, and removes
them in a microtask when the task ends, so code that runs later uses the browser's own
DOM methods. Hydrations in the same task share the patches; each hydration in a later
task installs them again, which discards V8's optimized code for them.

1000-row list in Chromium, A/B medians (two-core sandbox):

| | Hot hydration |
|---|---|
| Repeated in one task | 1.9–2.5 ms |
| Each in its own task (today) | 4.0–5.1 ms |
| Each in its own task, patches never removed | about 2.0 ms |

Never removing them is not an option: afterwards the page's own DOM code runs through
hydrom's wrappers, 13% slower hot (1.5 → 1.7 ms to build the list with plain DOM calls)
and more than twice as slow the first time (2.2 → 5.0 ms). Leaving prototypes patched
while unrelated code runs is also a compatibility risk, so removal at idle time should
not be the default either.

This matters for pages that hydrate islands at different times (on visibility, on
interaction, after data arrives).

## Options

1. **Guidance, no code:** hydrate the roots that are ready in the same task (one loop),
   and document it.
2. **Explicit batch:** an opt-in call that keeps the patches until the app says it is
   done, for example `const batch = hydrom.batch(); …hydrate in later tasks…; batch.end()`,
   or a promise-based form that ends when it settles. Patches stay only while a batch is
   open, so the cost to other code is bounded and chosen by the app.
3. **Bounded lifetime:** keep patches for a short time after a hydration. Simple, but
   the cost lands on whatever code runs in that window; measure before considering it.

## Measuring

`bench/tools/ab.mjs` (on branch `page-order-fast-mode`): `TASKS=1` for hydrations in
separate tasks, `KINDS=plain` for the page's own DOM code after a hydration.
