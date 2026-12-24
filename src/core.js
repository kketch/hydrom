// SPDX-License-Identifier: MIT
// hydrom — framework-free server rendering and hydration for plain DOM code.
//
// A component is an ordinary function that builds DOM with the standard API
// (document.createElement, appendChild, addEventListener, …) and returns its root
// element. The same function runs, unchanged, in three modes:
//
//   renderToString  on the server, against an injected DOM (e.g. LinkeDOM);
//   mount           in the browser, creating new nodes;
//   hydrate         in the browser, over HTML that the server already sent.
//
// Hydration is incremental (see claim.js): the component runs once against the
// server's own nodes, with the DOM's methods patched for that synchronous run,
// so it ends up holding the real nodes. When that is not possible (the HTML
// differs, or the component reads back its own unfinished DOM), every change is
// undone and the component is rendered again in place of the server HTML.

import { claimTree, ClaimFailed, renderWith } from './claim.js';

export const VERSION = '0.1.0';

/**
 * Thrown by hydrate() and hydrateRoot() with strategy 'incremental' when the
 * component cannot hydrate the server HTML incrementally. Nothing is changed.
 */
export class HydrationMismatch extends Error {
  constructor(reason) {
    super(`Hydration mismatch: ${reason}`);
    this.name = 'HydrationMismatch';
    this.reason = reason;
  }
}

const isNode = value => value !== null && typeof value === 'object' &&
  typeof value.nodeType === 'number' && typeof value.nodeName === 'string';
const isElement = value => isNode(value) && value.nodeType === 1;
// ── Shadow DOM ────────────────────────────────────────────────────────────────
// Shadow roots are written as Declarative Shadow DOM, <template shadowrootmode>,
// which browsers turn back into shadow roots while parsing. Subtrees without a
// shadow host keep the DOM implementation's own outerHTML; only the elements on
// the way down to a host are written here, so other output does not change.
const SHADOW_FLAGS = [['delegatesFocus', 'shadowrootdelegatesfocus'], ['clonable', 'shadowrootclonable'], ['serializable', 'shadowrootserializable']];
const escapeText = value => String(value).replace(/&/g, '&amp;').replace(/\u00a0/g, '&nbsp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttribute = value => String(value).replace(/&/g, '&amp;').replace(/\u00a0/g, '&nbsp;').replace(/"/g, '&quot;');

// A custom element's own shadow root (attached by its constructor, not through
// a component node) is written too, when it is open.
function ownShadowRoots(root, shadows) {
  const found = new Map(shadows);
  // Siblings rather than childNodes: some server DOMs build that list on each read.
  const visit = node => {
    if (node.nodeType === 1) {
      let shadow = found.get(node)?.root;
      if (!shadow && node.shadowRoot) {
        shadow = node.shadowRoot;
        found.set(node, { root: shadow, init: { mode: 'open', delegatesFocus: shadow.delegatesFocus === true, clonable: shadow.clonable === true, serializable: shadow.serializable === true } });
      }
      if (shadow) for (let child = shadow.firstChild; child; child = child.nextSibling) visit(child);
    }
    for (let child = node.firstChild; child; child = child.nextSibling) if (child.nodeType === 1 || child.nodeType === 11) visit(child);
  };
  visit(root);
  return found;
}

// Custom elements usually render when connected, so the tree is connected to
// the document while it is serialized, as it would be on a page.
function serializeConnected(root, document, shadows) {
  const attach = !root.isConnected && document.body && typeof document.body.append === 'function';
  if (attach) document.body.append(root);
  try { return serialize(root, ownShadowRoots(root, shadows)); }
  finally { if (attach) root.remove(); }
}

function serialize(root, shadows) {
  if (!shadows.size) return root.outerHTML;
  const hostOf = new Map();
  for (const [host, { root: shadowRoot }] of shadows) hostOf.set(shadowRoot, host);
  // Every node between a shadow host and the root, across shadow boundaries.
  const onPath = new Set();
  for (const host of shadows.keys()) {
    for (let node = host; node && !onPath.has(node); node = node.parentNode ?? hostOf.get(node) ?? null) onPath.add(node);
  }
  if (!onPath.has(root)) return root.outerHTML;
  const write = node => {
    if (!onPath.has(node)) {
      if (node.nodeType === 1) return node.outerHTML;
      if (node.nodeType === 3) return escapeText(node.nodeValue);
      if (node.nodeType === 8) return `<!--${node.nodeValue}-->`;
      return '';
    }
    if (node.nodeType === 11) return Array.from(node.childNodes, write).join('');
    const empty = node.cloneNode(false).outerHTML;
    const end = `</${node.localName}>`;
    const start = empty.endsWith(end) ? empty.slice(0, -end.length) : empty.replace(/\s*\/>$/, '>');
    let html = start;
    const shadow = shadows.get(node);
    if (shadow) {
      html += `<template shadowrootmode="${escapeAttribute(shadow.init.mode)}"`;
      for (const [option, attribute] of SHADOW_FLAGS) if (shadow.init[option]) html += ` ${attribute}=""`;
      html += `>${Array.from(shadow.root.childNodes, write).join('')}</template>`;
    }
    return html + Array.from(node.childNodes, write).join('') + end;
  };
  return write(root);
}

const documentStandIn = nativeDocument => Object.freeze({
  nodeType: 1,
  namespaceURI: nativeDocument.documentElement?.namespaceURI ?? 'http://www.w3.org/1999/xhtml',
  localName: nativeDocument.documentElement?.localName ?? 'html',
  nodeName: nativeDocument.documentElement?.nodeName ?? 'HTML'
});

// A session: the component's scoped document, onMount and native, its
// listeners and cleanups. The component always works on real nodes.
function createSession({ document: nativeDocument, root: initialRoot }) {
  let phase = 'render';
  let currentRoot = initialRoot;
  const mountCallbacks = [];
  const cleanups = [];
  let listeners = [];

  const document = Object.freeze({
    documentElement: documentStandIn(nativeDocument),
    createElement: (name, options) => nativeDocument.createElement(name, options),
    createElementNS: (namespace, name, options) => nativeDocument.createElementNS(namespace, name, options),
    createTextNode: data => nativeDocument.createTextNode(data),
    createComment: data => nativeDocument.createComment(data),
    createDocumentFragment: () => nativeDocument.createDocumentFragment(),
    importNode: (node, deep) => nativeDocument.importNode(node, deep),
    querySelector: selector => currentRoot ? currentRoot.querySelector(selector) : null,
    querySelectorAll: selector => currentRoot ? Array.from(currentRoot.querySelectorAll(selector)) : [],
    getElementById(id) {
      if (!currentRoot) return null;
      id = String(id);
      if (currentRoot.id === id) return currentRoot;
      return Array.from(currentRoot.querySelectorAll('[id]')).find(el => el.id === id) ?? null;
    }
  });

  const runMountCallback = callback => {
    const cleanup = callback({ document: nativeDocument, root: currentRoot, window: nativeDocument.defaultView });
    if (typeof cleanup === 'function') cleanups.push(cleanup);
  };
  function onMount(callback) {
    if (typeof callback !== 'function') throw new TypeError('onMount expects a function');
    if (phase === 'render') mountCallbacks.push(callback);
    else if (phase === 'live') runMountCallback(callback);
  }
  function native(node) {
    if (phase !== 'live') throw new Error('native() is available only after mounting');
    return node;
  }
  const context = Object.freeze({ document, root: initialRoot, onMount, native });

  // `recorded` listeners are attached here, unless the render already did (mount).
  function commit(realRoot, recorded, attached = false) {
    currentRoot = realRoot;
    phase = 'live';
    listeners = recorded;
    if (!attached) for (const { target, type, listener, options } of listeners) target.addEventListener(type, listener, options);
    for (const callback of mountCallbacks.splice(0)) runMountCallback(callback);
  }

  function dispose() {
    if (phase === 'disposed') return;
    const wasLive = phase === 'live';
    phase = 'disposed';
    const errors = [];
    if (wasLive) for (const { target, type, listener, options } of listeners) {
      try { target.removeEventListener(type, listener, options); } catch (error) { errors.push(error); }
    }
    listeners = [];
    for (const cleanup of cleanups.splice(0).reverse()) {
      try { cleanup(); } catch (error) { errors.push(error); }
    }
    mountCallbacks.length = 0;
    if (errors.length) throw new AggregateError(errors, 'hydrom: disposal failed');
  }

  return { context, commit, dispose, unwrap: value => value, addCleanup: fn => cleanups.push(fn) };
}

// Run `construct` inside an optional reactive scope (e.g. alien-signals effectScope)
// whose stop function is called when the session is disposed.
function inScope(session, scope, construct) {
  let failure;
  const guarded = () => { try { construct(); } catch (error) { failure = { error }; } };
  if (scope) {
    const stop = scope(guarded);
    if (typeof stop === 'function') session.addCleanup(stop);
  } else guarded();
  if (failure) throw failure.error;
}

function checkRoot(root) {
  if (!isElement(root) || !root.ownerDocument) throw new TypeError('Expected an Element with an ownerDocument');
}

function cleanupOnError(session, error) {
  try { session.dispose(); } catch (_) { /* keep the original error */ }
  throw error;
}

function executeComponent(Component, session, props, scope, { attached = false } = {}) {
  if (typeof Component !== 'function') throw new TypeError('Expected a component function');
  const { document, onMount, native } = session.context;
  let result;
  inScope(session, scope, () => { result = Component(document, props, { onMount, native }); });
  if (result && typeof result.then === 'function') throw new TypeError('Components must render synchronously; load data before rendering');
  const root = session.unwrap(result);
  checkRoot(root);
  // During incremental hydration the component is handed the server's nodes.
  if (root.parentNode && !attached) throw new TypeError('A component must return an unattached root element');
  return root;
}

function executeRender(render, session, props, scope) {
  if (typeof render !== 'function') throw new TypeError('Expected a render function');
  let result;
  inScope(session, scope, () => { result = render(session.context, props); });
  if (result && typeof result.then === 'function') throw new TypeError('Render must be synchronous; load data before rendering');
  return result;
}

// ── Hydration ─────────────────────────────────────────────────────────────────

const STRATEGIES = ['auto', 'incremental'];

// Incremental hydration. Returns the live session, or the reason it failed
// (everything undone). With strategy 'incremental', a failure is a mismatch.
function hydrateIncrementally(root, strategy, { component, keepChildren, run }) {
  const session = createSession({ document: root.ownerDocument, root: component ? null : root });
  let claimed;
  try {
    claimed = claimTree({ root, component, keepChildren, render: () => run(session) });
  } catch (error) {
    try { session.dispose(); } catch (_) { /* keep the original error */ }
    if (!(error instanceof ClaimFailed)) throw error;
    if (strategy === 'incremental') throw new HydrationMismatch(error.message);
    return { reason: error.message };
  }
  session.commit(root, claimed.listeners);
  return { session };
}

// ── Component API ─────────────────────────────────────────────────────────────
// Component(document, props, { onMount, native }) → unattached root Element

/** Render a component to HTML with an injected DOM document (server side). */
export function renderToString(Component, { document, props, scope } = {}) {
  if (!document) throw new TypeError('renderToString needs a DOM document, e.g. from LinkeDOM (see hydrom/server)');
  const session = createSession({ document, root: null });
  try {
    const { result: root, shadows } = renderWith(document, 'ssr', () => executeComponent(Component, session, props, scope));
    return serializeConnected(root, document, shadows);
  } finally { session.dispose(); }
}

/** Create a component in the browser and append it to `target` (or replace `target`). */
export function mount(target, Component, props, { scope, replace = false } = {}) {
  checkRoot(target);
  const document = target.ownerDocument;
  const session = createSession({ document, root: null });
  let root;
  try {
    const rendered = renderWith(document, 'mount', () => executeComponent(Component, session, props, scope));
    root = rendered.result;
    if (replace) target.replaceWith(root); else target.appendChild(root);
    session.commit(root, rendered.listeners, true);
    return { root, dispose: session.dispose };
  } catch (error) {
    if (root?.parentNode) root.remove();
    return cleanupOnError(session, error);
  }
}

const activeHydrations = new WeakMap();

/**
 * Attach a component to server-rendered HTML whose root element is `root`.
 * When incremental hydration is not possible, the component is rendered again
 * in place of `root` (handle.strategy 'rendered', handle.mismatch the reason),
 * unless strategy is 'incremental', which throws a HydrationMismatch instead.
 */
export function hydrate(root, Component, props, { scope, strategy = 'auto' } = {}) {
  checkRoot(root);
  if (!STRATEGIES.includes(strategy)) throw new TypeError(`Unknown hydration strategy ${strategy}`);
  if (activeHydrations.has(root)) throw new Error('This element is already hydrated');
  const outcome = hydrateIncrementally(root, strategy, {
    component: true,
    run: session => executeComponent(Component, session, props, scope, { attached: true })
  });
  if (outcome.session) {
    const { session } = outcome;
    const handle = { root, strategy: 'incremental', mismatch: null, dispose() { activeHydrations.delete(root); session.dispose(); } };
    activeHydrations.set(root, handle);
    return handle;
  }
  const mounted = mount(root, Component, props, { scope, replace: true });
  return { ...mounted, strategy: 'rendered', mismatch: outcome.reason };
}

// ── Root-render API ───────────────────────────────────────────────────────────
// render({ document, root, onMount, native }, props) fills a root you provide.

/** Render into `root` (default: a new <div>) with an injected document; returns its HTML. */
export function renderRootToString(render, { document, root, props, scope } = {}) {
  if (!document) throw new TypeError('renderRootToString needs a DOM document');
  root ??= document.createElement('div');
  checkRoot(root);
  if (root.ownerDocument !== document) throw new TypeError('The root belongs to another document');
  const session = createSession({ document, root });
  try {
    const { shadows } = renderWith(document, 'ssr', () => executeRender(render, session, props, scope));
    return serializeConnected(root, document, shadows);
  } finally { session.dispose(); }
}

/** Render live into an element you own. */
export function mountRoot(root, render, props, { scope } = {}) {
  checkRoot(root);
  const session = createSession({ document: root.ownerDocument, root });
  try {
    const rendered = renderWith(root.ownerDocument, 'mount', () => executeRender(render, session, props, scope));
    session.commit(root, rendered.listeners, true);
    return { root, result: rendered.result, dispose: session.dispose };
  } catch (error) { return cleanupOnError(session, error); }
}

/**
 * Hydrate server HTML inside `root`. With `keepChildren`, the root's current
 * children are content the render does not create (a custom element's light
 * DOM, for example). When incremental hydration is not possible, the render
 * runs again into `root`: its children are cleared first, unless kept.
 */
export function hydrateRoot(root, render, props, { keepChildren = false, scope, strategy = 'auto' } = {}) {
  checkRoot(root);
  if (!STRATEGIES.includes(strategy)) throw new TypeError(`Unknown hydration strategy ${strategy}`);
  let result;
  const outcome = hydrateIncrementally(root, strategy, {
    component: false,
    keepChildren,
    run: session => { result = executeRender(render, session, props, scope); }
  });
  if (outcome.session) return { root, result, strategy: 'incremental', mismatch: null, dispose: outcome.session.dispose };
  if (!keepChildren) root.replaceChildren();
  const mounted = mountRoot(root, render, props, { scope });
  return { ...mounted, strategy: 'rendered', mismatch: outcome.reason };
}
