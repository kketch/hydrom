# Results

Two runs of `npm run bench` on a two-core Linux sandbox, Chromium 158.0.8127.0, Node 22
(the README pins Node 24). Ranges are over the two runs; the raw data is in
`comparison/results-run1.json` and `comparison/results-run2.json`. Every scenario passed
the harness's checks: 1000 rows, working click listeners, and server nodes kept when
hydrating.

| Scenario | Hot | Cold | Memory |
|---|---|---|---|
| FluxDOM 0.1.0 hydrate | 4.2–4.3 ms | 7.0–7.7 ms | 5.4–5.6 MB |
| Hydrom main mount | 5.5–8.4 ms | 16.1–18.2 ms | 6.8–7.1 MB |
| Hydrom main hydrate | 14.8–15.3 ms | 28.9–31.1 ms | 7.7 MB |
| Hydrom incremental mount | 1.7–2.6 ms | 3.5–3.8 ms | 5.3 MB |
| Hydrom incremental hydrate | 2.3 ms | 8.8–9.3 ms | 5.3 MB |
| Static-plan hydrate | 1.2–1.3 ms | 5.6–6.3 ms | 5.4 MB |
| Fused-plan hydrate | 1.3–1.7 ms | 5.4–5.9 ms | 5.5 MB |
| Reference walk | 1.0–1.1 ms | 2.8 ms | 5.5 MB |
| Main hydrate (upstream fixture) | 15.3–15.9 ms | 33.9–39.7 ms | 7.8 MB |
| Incremental hydrate (upstream fixture) | 2.3 ms | 10.7–10.8 ms | 5.3 MB |

## Reading these numbers

- Chromium's timer counts in 0.1 ms steps here, so hot differences of 0.1–0.3 ms are one
  to three steps.
- The shared fixture passes each row's click handler in as a prop, because the static
  plan cannot run a closure. Only the two "upstream fixture" rows use hydrom's original
  list, where the handler is a closure in the loop; the static plan has no result there.
- The plan's parser handles straight-line `createElement`, `className`, `textContent`,
  `append` and `addEventListener` on eight tag names, with the loop outside the compiled
  function. It does not handle closures, loops inside the component, effects, SVG,
  shadow DOM or custom elements; unsupported code is meant to fall back to the normal path.
- `incremental-hydration` here is commit bc7a723. Later branches (`fast-claim`) are
  faster: about 1.9 ms hot and 8.4–10.3 ms cold on the original list in A/B runs.
