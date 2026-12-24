// SPDX-License-Identifier: MIT
// Server helper: render a component to HTML with a fresh LinkeDOM document per call.
// In Cloudflare Workers and other runtimes without Node built-ins, create the document
// with `import { parseHTML } from 'linkedom/worker'` and call core renderToString instead.
import { parseHTML } from 'linkedom';
import { renderToString } from './core.js';

/** A new, empty HTML document backed by LinkeDOM. */
export function createDocument(html = '<!doctype html><html><head></head><body></body></html>') {
  return parseHTML(html).document;
}

/**
 * Render a component to an HTML string.
 * Pass `scope: effectScope` (from 'hydrom/signals' or 'alien-signals') if it uses signals.
 */
export function renderToHTML(Component, { props, document = createDocument(), scope } = {}) {
  return renderToString(Component, { document, props, scope });
}
