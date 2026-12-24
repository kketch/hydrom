// A plain Web Component: a custom element with an open shadow root, scoped
// styles, a named <slot> and an event that crosses the shadow boundary.
// Web Components have no server rendering of their own. With hydrom, the same
// render function writes the shadow root on the server (as Declarative Shadow
// DOM) and the element hydrates it when the browser upgrades it.
import { hydrateRoot, mountRoot } from 'hydrom';

export function renderTaskCard({ document, root, onMount }, { title, done }) {
  const shadow = root.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = ':host { display: block; font: 14px system-ui } :host([done]) .title { text-decoration: line-through }';

  const label = document.createElement('label');
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = done;
  const title_ = document.createElement('span');
  title_.className = 'title';
  title_.textContent = title;
  label.append(box, title_);

  const note = document.createElement('slot');
  note.name = 'note';
  const count = document.createElement('output');
  count.textContent = 'Toggled 0 times';
  shadow.append(style, label, note, count);

  let window = null;
  let toggles = 0;
  onMount(info => { window = info.window; });
  box.addEventListener('change', () => {
    count.textContent = `Toggled ${++toggles} times`;
    root.toggleAttribute('done', box.checked);
    root.dispatchEvent(new window.CustomEvent('task-toggle', {
      bubbles: true, composed: true, detail: { title, done: box.checked }
    }));
  });
}

/** Server side: the HTML of one <task-card>, shadow root included. */
export function taskCardHTML(renderRootToString, document, { title, done = false, note }) {
  const host = document.createElement('task-card');
  host.setAttribute('title', title);
  if (done) host.setAttribute('done', '');
  if (note) {
    const span = document.createElement('span');
    span.setAttribute('slot', 'note');
    span.textContent = note;
    host.append(span);
  }
  return renderRootToString(renderTaskCard, { document, root: host, props: { title, done } });
}

/** Browser side: define <task-card>. Server-rendered cards hydrate, new ones mount. */
export function defineTaskCard(window) {
  class TaskCard extends window.HTMLElement {
    connectedCallback() {
      // Render once. On a move (disconnect, then connect) the element keeps its state.
      if (this.hydrom) return;
      const props = { title: this.getAttribute('title') ?? '', done: this.hasAttribute('done') };
      if (this.shadowRoot) {
        try {
          // `template: this` replays the render on a copy that keeps the light
          // DOM (the slotted note), so the comparison includes it.
          this.hydrom = hydrateRoot(this, renderTaskCard, props, { template: this });
          this.hydromMode = 'hydrated';
        } catch (error) {
          if (error.name !== 'HydrationMismatch') throw error;
          // Stale server HTML: render from scratch. attachShadow() on a host whose
          // shadow root came from the HTML returns that root, emptied.
          this.hydrom = mountRoot(this, renderTaskCard, props);
          this.hydromMode = 'mounted after mismatch';
          this.hydromMismatch = error;
        }
      } else {
        this.hydrom = mountRoot(this, renderTaskCard, props);
        this.hydromMode = 'mounted';
      }
    }
  }
  window.customElements.define('task-card', TaskCard);
  return TaskCard;
}
