# Hydrom static-plan vs main, incremental and FluxDOM (Chromium)

Reproducible benchmark harness and raw results. No changes were made to Hydrom.

## Run (Linux x64, Node 24)

The source code of Hydrom itself is not duplicated in this archive. From the extracted directory, fetch the two pinned source trees:

    git clone --no-checkout https://github.com/kketch/hydrom.git ../hydrom-benchmark-source
    mkdir -p comparison/main comparison/incremental-hydration
    git -C ../hydrom-benchmark-source archive 346a2e0bd2b23eb3d4cfbad0df9a4c983b307d0cebef6c1a476c4a65c8896d99 src | tar -x -C comparison/main
    git -C ../hydrom-benchmark-source archive bc7a72359c31ade67039e94de05f7db05bc25d7c88304beda59481acb05f964f src bench/fluxdom/compile.js | tar -x -C comparison/incremental-hydration
    npm install
    npm run bench

The archive already contains a modified version of the upstream List.flow fixture, which changes the click event to update the row label, matching the functional behavior of the other implementations. FluxDOM still compiles it using its own 0.1.0 compiler and runtime. All DOM variants use the common Row and List functions except the additional scenarios explicitly labeled "upstream fixture". The reference walk uses the upstream algorithm with the same callback factory and a disposable handle.

## Methodology

- Chromium 158.0.8127.0 / Node 24.24.0, 1000 rows and 1000 distinct click callbacks.
- Hot: median of 31 runs after 10 warmups, within one JS task and independent page per scenario, handles disposed outside measured interval. This mirrors upstream's same-task hot measurement and lets incremental Hydrom amortize installed prototype patches. FluxDOM has no returned disposal handle.
- Cold: median of seven fresh pages per scenario; module loading and HTML insertion are outside the timed interval. Static-plan compilation is inside the first timed render.
- Memory: median of post-GC heap increase (JS plus Blink embedder heap) between the empty host and completed interactive page, five fresh pages, three explicit GCs before and after each measurement. MB means decimal bytes / 1e6. Node and listener counters included in results.json.
- FluxDOM does not have a working SSR path for the loop, so its initial markup is generated in a separate page by its native renderer and supplied to the cold trial. FluxDOM wipes and rerenders rather than preserving nodes. Its compiled loop includes an additional display:contents span.
- Common fixture uses explicit native callback props (distinct functions per row) rather than inline closure capture inside Row, because the restricted plan parser does not yet support arbitrary closures or loops. The original upstream List function is also run on both Hydrom branches for comparison. Thus this is a restricted fast-path experiment, not general Hydrom feature parity.
- Verified 1000 rows, 1000 buttons, first and last click interactions, and identity/markup preservation for nondestructive hydration. Timings are local synthetic results, not absolute performance guarantees.

The complete individual timings, memory measurements, and environment metadata are in comparison/results.json.
