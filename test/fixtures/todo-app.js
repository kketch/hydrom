// A small but realistic component, written once and used unchanged on the server
// (renderToString) and in the browser (hydrate / mount). Plain DOM plus signals.
import { signal, computed, effect } from '../../src/signals.js';

export function TodoApp(document, { title = 'Todos', items = [] } = {}, { onMount } = {}) {
  let nextId = items.length + 1;
  const todos = signal(items.map((text, index) => ({ id: index + 1, text, done: false })));
  const remaining = computed(() => todos().filter(todo => !todo.done).length);

  const root = document.createElement('section');
  root.className = 'todo-app';

  const heading = document.createElement('h1');
  heading.textContent = title;

  const form = document.createElement('form');
  const input = document.createElement('input');
  input.name = 'text';
  input.placeholder = 'Add a task';
  const add = document.createElement('button');
  add.type = 'submit';
  add.textContent = 'Add';
  form.append(input, add);

  const list = document.createElement('ul');
  const status = document.createElement('p');
  status.className = 'status';
  status.setAttribute('aria-live', 'polite');

  const toggle = id => todos(todos().map(todo => todo.id === id ? { ...todo, done: !todo.done } : todo));

  function row(todo) {
    const item = document.createElement('li');
    item.dataset.id = String(todo.id);
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = todo.done;
    box.addEventListener('change', () => toggle(todo.id));
    const label = document.createElement('span');
    label.textContent = todo.text;
    item.append(box, label);
    if (todo.done) item.classList.add('done');
    return item;
  }

  // Re-runs whenever the list changes. On the server it runs once, so the HTML
  // contains the rows; after hydration it updates the existing <ul> in place.
  effect(() => list.replaceChildren(...todos().map(row)));
  effect(() => { status.textContent = `${remaining()} of ${todos().length} left`; });

  form.addEventListener('submit', event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    todos([...todos(), { id: nextId++, text, done: false }]);
    input.value = '';
  });

  // Browser-only work goes here; it never runs during server rendering.
  onMount?.(({ root: element }) => {
    element.dataset.mounted = 'true';
    return () => { delete element.dataset.mounted; };
  });

  root.append(heading, form, list, status);
  return root;
}
