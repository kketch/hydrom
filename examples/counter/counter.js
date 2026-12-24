// One component, used on the server and in the browser.
import { signal, effect } from 'hydrom/signals';

export function Counter(document, { start = 0 } = {}, { onMount }) {
  const count = signal(start);
  const root = document.createElement('div');
  root.className = 'counter';
  const output = document.createElement('output');
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = '+1';
  effect(() => { output.textContent = String(count()); });
  button.addEventListener('click', () => count(count() + 1));
  onMount(({ root: element }) => { element.dataset.hydrated = 'true'; });
  root.append(output, button);
  return root;
}
