// Where the experiment stands on hydrom's own components.
// Run: node experiments/ssr-reducer/test/hydrom-components.js
import { reduce } from '../reduce.js';
import { document } from '../dom.js';
import { signal, computed, effect } from '../../../src/signals.js';
import { Counter } from '../../../examples/counter/counter.js';
import { TodoApp } from '../../../test/fixtures/todo-app.js';
import { CommitList } from '../../../test/frameworks/relative-time/commit-list.js';

const attempt = run => { try { run(); return 'ok'; } catch (error) { return error.message; } };
for (const [Component, props] of [
  [Counter, { start: 5 }],
  [TodoApp, { items: ['a', 'b'] }],
  [CommitList, { commits: [], timeZone: 'UTC' }]
]) {
  console.log(Component.name);
  console.log('  small DOM:', attempt(() => Component(document, props, { onMount() {}, native: document }).outerHTML));
  console.log('  reducer:  ', attempt(() => reduce(Component, { signal, computed, effect })));
}
