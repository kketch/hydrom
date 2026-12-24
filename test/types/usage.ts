// Compile-only check that the public types fit normal usage.
import { hydrate, mount, renderToString, hydrateOrMount, HydrationMismatch, type Component } from 'hydrom';
import { signal, effect, hydrate as hydrateWithSignals } from 'hydrom/signals';
import { renderToHTML, createDocument } from 'hydrom/server';

const Counter: Component<{ start: number }, HTMLButtonElement> = (document, { start }, { onMount }) => {
  const count = signal(start);
  const button = document.createElement('button');
  effect(() => { button.textContent = `Count: ${count()}`; });
  button.addEventListener('click', () => count(count() + 1));
  onMount(({ root, window }) => { root.setAttribute('data-ready', ''); void window; return () => root.removeAttribute('data-ready'); });
  return button;
};

const html: string = renderToHTML(Counter, { props: { start: 1 } });
const again: string = renderToString(Counter, { document: createDocument(), props: { start: 1 } });
declare const root: Element;
const handle = hydrate(root, Counter, { start: 1 }, { strategy: 'auto' });
const used: 'incremental' | 'exact' = handle.strategy;
void used;
handle.dispose();
const live = mount(root, Counter, { start: 2 });
const button: HTMLButtonElement = live.root;
const result = hydrateOrMount(root, Counter, { start: 1 }, { onMismatch: (error: HydrationMismatch) => error.path });
const mode: 'hydrated' | 'mounted' = result.mode;
hydrateWithSignals(root, Counter, { start: 3 }).dispose();
void html; void again; void button; void mode;
