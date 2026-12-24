// Server DOM for <relative-time>. When its module loads, the element reads
// globalThis.HTMLElement and Event, and defines itself on
// globalThis.customElements. It also creates nodes with the global document.
// So the server uses LinkeDOM's window for those globals, and renders into
// that same document.
import { parseHTML } from 'linkedom';

export const { window, document } = parseHTML('<!doctype html><html lang="en"><head></head><body></body></html>');
Object.assign(globalThis, {
  window,
  document,
  HTMLElement: window.HTMLElement,
  Event: window.Event,
  customElements: window.customElements
});
// Imported after the globals exist; it defines <relative-time> on window.customElements.
export const { RelativeTimeElement } = await import('@github/relative-time-element');
