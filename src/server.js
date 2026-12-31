// SPDX-License-Identifier: MIT
// Server helper: render a component to HTML with a fresh LinkeDOM document per call.
// In Cloudflare Workers and other runtimes without Node built-ins, create the document
// with `import { parseHTML } from 'linkedom/worker'` and call core renderToString instead.
import { parseHTML } from 'linkedom';
import { renderToString } from './core.js';

/**
 * A new HTML document backed by LinkeDOM: an empty page, or the given HTML parsed.
 * The empty page is built with DOM calls, so the HTML parser is only loaded when
 * something parses (innerHTML = …, or passing html here).
 */
export function createDocument(html) {
  if (html !== undefined) return parseHTML(html).document;
  const { document } = parseHTML('');
  const root = document.createElement('html');
  root.append(document.createElement('head'), document.createElement('body'));
  document.append(root);
  document.doctype = 'html';
  return document;
}

/**
 * Render a component to an HTML string.
 * Pass `scope: effectScope` (from 'hydrom/signals' or 'alien-signals') if it uses signals.
 */
export function renderToHTML(Component, { props, document = createDocument(), scope } = {}) {
  return renderToString(Component, { document, props, scope });
}
