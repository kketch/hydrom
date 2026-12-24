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
// Hydration is incremental by default (see claim.js): the component runs once
// against the server's own nodes, with the DOM's methods patched for that
// synchronous run, so it ends up holding the real nodes with no proxy.
//
// When the component's behaviour depends on reading back its own unfinished DOM
// (or the server HTML differs), hydration falls back to the exact strategy: the
// component replays into a detached draft through node proxies, the draft is
// compared with the existing DOM, and every reference the component holds
// (including ones captured in event-handler closures) is rebound to the existing
// nodes. Either way, real DOM nodes are never replaced, and nothing changes in
// the page if the structure does not match.

import { claimTree, ClaimFailed, renderWith } from './claim.js';

export const VERSION = '0.1.0';

/** Thrown by hydrate() when the rendered structure differs from the existing DOM. */
export class HydrationMismatch extends Error {
  constructor(path, expected, actual) {
    super(`Hydration mismatch at ${path}: expected ${expected}; found ${actual}`);
    this.name = 'HydrationMismatch';
    this.path = path;
    this.expected = expected;
    this.actual = actual;
  }
}

const isNode = value => value !== null && typeof value === 'object' &&
  typeof value.nodeType === 'number' && typeof value.nodeName === 'string';
const isElement = value => isNode(value) && value.nodeType === 1;
const isCollection = value => value !== null && typeof value === 'object' &&
  typeof value.length === 'number' && typeof value.item === 'function' && !isNode(value);
const captureOf = options => typeof options === 'boolean' ? options : !!options?.capture;
const description = node => !node ? '(missing)' : node.nodeType === 1
  ? `<${node.localName}${node.getAttribute('id') ? '#' + node.getAttribute('id') : ''}>`
  : node.nodeName;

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
  const visit = node => {
    if (node.nodeType === 1 && node.shadowRoot && !found.has(node)) {
      const shadowRoot = node.shadowRoot;
      found.set(node, { root: shadowRoot, init: { mode: 'open', delegatesFocus: shadowRoot.delegatesFocus === true, clonable: shadowRoot.clonable === true, serializable: shadowRoot.serializable === true } });
    }
    const shadow = node.nodeType === 1 ? found.get(node)?.root : null;
    if (shadow) for (const child of shadow.childNodes) visit(child);
    for (const child of node.childNodes) visit(child);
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

// Attributes are compared as strings (getAttributeNames/getAttribute): reading
// element.attributes would make the browser create an Attr node per attribute
// and keep it for the element's lifetime. details[open] is not compared: users
// can toggle it before hydration. Custom elements may add attributes to
// themselves (role, title, aria-*), so only the ones the render set must match.
// Returns null when equal, or [expected, found] descriptions.
const ignoredAttribute = (node, name) => name === 'open' && node.localName === 'details';
function compareAttributes(a, b) {
  const names = a.getAttributeNames();
  let count = 0;
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    if (ignoredAttribute(a, name)) continue;
    count++;
    const expected = a.getAttribute(name), found = b.getAttribute(name);
    if (expected !== found) {
      return [`${description(a)} ${name}="${expected}"`, found === null ? `no ${name} attribute` : `${name}="${found}"`];
    }
  }
  if (a.localName.includes('-')) return null;
  const others = b.getAttributeNames();
  if (others.length === count) return null;
  for (let i = 0; i < others.length; i++) {
    const name = others[i];
    if (!ignoredAttribute(b, name) && !a.hasAttribute(name)) {
      return [`${description(a)} without ${name}`, `${name}="${b.getAttribute(name)}"`];
    }
  }
  return null;
}

// Read and validate the whole tree before touching anything. No DOM changes on
// mismatch. Returns the matched pairs as a flat list: draft, real, draft, real…
function matchTree(expected, actual, shadows = new Map()) {
  const pairs = [];
  // Each entry: draft node, real node, parent entry index, child index or label.
  const stack = [expected, actual, -1, '$'];
  const entries = [];
  const pathOf = entry => {
    const parts = [];
    for (let i = entry; i >= 0; i = entries[i + 2]) parts.unshift(entries[i + 3]);
    return parts.join('/');
  };
  const fail = (entry, a, b) => { throw new HydrationMismatch(pathOf(entry), a, b); };
  while (stack.length) {
    const label = stack.pop(), parent = stack.pop(), b = stack.pop(), a = stack.pop();
    const entry = entries.length;
    entries.push(a, b, parent, label);
    if (!a || !b || a.nodeType !== b.nodeType || a.nodeName !== b.nodeName || a.namespaceURI !== b.namespaceURI) {
      fail(entry, description(a), description(b));
    }
    pairs.push(a, b);
    const type = a.nodeType;
    if (type === 1) {
      const difference = compareAttributes(a, b);
      if (difference) fail(entry, difference[0], difference[1]);
      // The browser builds shadow roots from <template shadowrootmode> while parsing.
      // A custom element's own shadow root (not attached by the render) belongs
      // to the element: it is not compared or taken over.
      const own = shadows.size ? shadows.get(a) : undefined, existing = b.shadowRoot ?? null;
      if (own || (existing && !a.localName.includes('-'))) {
        const at = entries.length;
        entries.push(a, b, entry, 'shadow');
        if (!own) fail(at, 'no shadow root', `${existing.mode} shadow root`);
        if (own.init.mode === 'closed') {
          fail(at, 'a closed shadow root', 'nothing to attach to: closed shadow roots cannot be hydrated, use mode "open"');
        }
        if (!existing) fail(at, 'open shadow root', 'no shadow root (was the HTML inserted with innerHTML, which ignores <template shadowrootmode>?)');
        if (!!own.init.delegatesFocus !== !!existing.delegatesFocus) {
          fail(at, `delegatesFocus ${!!own.init.delegatesFocus}`, `delegatesFocus ${!!existing.delegatesFocus}`);
        }
        stack.push(own.root, existing, entry, 'shadow');
      }
      // HTMLTemplateElement content lives in a separate fragment in the native DOM.
      if (a.localName === 'template' && a.content && b.content) stack.push(a.content, b.content, entry, 'template-content');
    } else if ((type === 3 || type === 8) && a.nodeValue !== b.nodeValue) {
      fail(entry, JSON.stringify(a.nodeValue), JSON.stringify(b.nodeValue));
    }
    // Children, walked through sibling links (no childNodes arrays), pushed
    // last-first so that the first difference in page order is reported.
    let x = a.lastChild, y = b.lastChild, left = 0, right = 0;
    for (let n = a.firstChild; n; n = n.nextSibling) left++;
    for (let n = b.firstChild; n; n = n.nextSibling) right++;
    if (left !== right) fail(entry, `${left} children`, `${right} children`);
    for (let index = left - 1; x; index--) { stack.push(x, y, entry, index); x = x.previousSibling; y = y.previousSibling; }
  }
  return pairs;
}

const documentStandIn = nativeDocument => Object.freeze({
  nodeType: 1,
  namespaceURI: nativeDocument.documentElement?.namespaceURI ?? 'http://www.w3.org/1999/xhtml',
  localName: nativeDocument.documentElement?.localName ?? 'html',
  nodeName: nativeDocument.documentElement?.nodeName ?? 'HTML'
});

// A session without proxies, for server rendering, mounting and incremental
// hydration: the component works on real nodes. Listeners come from the render
// hooks or the hydration pass.
function createDirectSession({ document: nativeDocument, root: initialRoot }) {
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

// Node proxies: only for exact hydration (see the top of this file).
function createSession({ mode, document: nativeDocument, root: initialRoot }) {
  let phase = 'render';
  let currentRoot = initialRoot;
  const nodeSlots = new WeakMap();
  const facadeSlots = new WeakMap();
  const valueFacades = new WeakMap();
  const listeners = new Set();
  const propertyListeners = new Set();
  const mountCallbacks = [];
  // Every shadow root created through a component node: host → { root, init }.
  // Needed because closed roots are not reachable through host.shadowRoot.
  const shadows = new Map();
  const cleanups = [];
  let document;

  const unwrap = value => facadeSlots.get(value)?.node ?? valueFacades.get(value)?.() ?? value;
  const unwrapArgs = args => args.map(unwrap);

  function wrapEvent(event) {
    return new Proxy({}, {
      get(_target, key) {
        if (key === 'composedPath') return () => event.composedPath().map(wrap);
        const value = Reflect.get(event, key, event);
        return typeof value === 'function' ? value.bind(event) : wrap(value);
      },
      set(_target, key, value) { return Reflect.set(event, key, unwrap(value), event); },
      getPrototypeOf() { return Object.getPrototypeOf(event); }
    });
  }

  function attach(record) {
    if (record.options?.signal?.aborted || record.removed) return;
    const node = record.slot.node;
    if (record.kind === 'property') {
      node[record.type] = record.wrapped;
      if (node[record.type] !== record.wrapped) throw new Error(`Unsupported event property ${record.type}`);
    } else {
      node.addEventListener(record.type, record.wrapped, record.options);
    }
    record.attached = node;
  }

  function remove(record) {
    record.removed = true;
    if (record.attached) {
      if (record.kind === 'property') {
        if (record.attached[record.type] === record.wrapped) record.attached[record.type] = null;
      } else record.attached.removeEventListener(record.type, record.wrapped, captureOf(record.options));
      record.attached = null;
    }
    record.options?.signal?.removeEventListener('abort', record.onAbort);
    listeners.delete(record);
    propertyListeners.delete(record);
  }

  function listener(slot, type, callback, options) {
    if (callback == null || mode === 'ssr' || phase === 'disposed') return;
    if (typeof callback !== 'function' && typeof callback !== 'object') return;
    type = String(type);
    // Snapshot dictionary options like the native EventTarget API.
    const opts = typeof options === 'boolean' ? { capture: options } : {
      capture: !!options?.capture, once: !!options?.once,
      ...(options && 'passive' in Object(options) ? { passive: !!options.passive } : {}),
      ...(options?.signal ? { signal: options.signal } : {})
    };
    if (opts.signal?.aborted) return;
    for (const r of listeners) {
      if (r.slot === slot && r.type === type && r.callback === callback && captureOf(r.options) === opts.capture) return;
    }
    const record = { slot, type, callback, options: opts, attached: null, removed: false };
    record.wrapped = function (event) {
      if (opts.once) remove(record);
      const wrapped = wrapEvent(event);
      return typeof callback === 'function' ? callback.call(slot.proxy, wrapped) : callback.handleEvent?.(wrapped);
    };
    record.onAbort = () => remove(record);
    if (opts.signal) opts.signal.addEventListener('abort', record.onAbort, { once: true });
    listeners.add(record);
    if (phase === 'live') attach(record);
  }

  function removeListener(slot, type, callback, options) {
    for (const record of listeners) {
      if (record.slot === slot && record.type === String(type) && record.callback === callback &&
          captureOf(record.options) === captureOf(options)) remove(record);
    }
  }

  function setEventProperty(slot, type, callback) {
    for (const record of propertyListeners) if (record.slot === slot && record.type === type) remove(record);
    if (mode === 'ssr' || callback == null || typeof callback !== 'function' || phase === 'disposed') return true;
    const record = { kind: 'property', slot, type, callback, attached: null };
    record.wrapped = event => callback.call(slot.proxy, wrapEvent(event));
    propertyListeners.add(record);
    if (phase === 'live') attach(record);
    return true;
  }

  // dataset, classList, style and live collections must follow the node when a
  // reference captured during replay is rebound to its real browser element.
  function valueFacade(getValue) {
    const proxy = new Proxy({}, {
      get(_target, key) {
        const object = getValue();
        if (key === Symbol.iterator && typeof object[Symbol.iterator] === 'function') {
          return function* () { for (const item of object) yield wrap(item); };
        }
        if (key === 'forEach' && isCollection(object)) {
          return (fn, self) => Array.from(object).forEach((item, index) => fn.call(self, wrap(item), index, proxy));
        }
        const value = Reflect.get(object, key, object);
        return typeof value === 'function' ? (...args) => wrap(Reflect.apply(value, object, unwrapArgs(args))) : wrap(value);
      },
      set(_target, key, value) { const o = getValue(); return Reflect.set(o, key, unwrap(value), o); },
      deleteProperty(_target, key) { return Reflect.deleteProperty(getValue(), key); },
      has(_target, key) { return key in getValue(); },
      ownKeys() { return Reflect.ownKeys(getValue()); },
      getOwnPropertyDescriptor(_target, key) {
        const descriptor = Reflect.getOwnPropertyDescriptor(getValue(), key);
        return descriptor ? { configurable: true, enumerable: descriptor.enumerable, writable: true, value: wrap(getValue()[key]) } : undefined;
      },
      getPrototypeOf() { return Object.getPrototypeOf(getValue()); }
    });
    valueFacades.set(proxy, getValue);
    return proxy;
  }

  function wrap(value) {
    if (value === nativeDocument) return document;
    if (isNode(value)) return wrapNode(value);
    // querySelectorAll is a static list, but its wrapped nodes can still be rebound.
    if (isCollection(value)) {
      const items = Array.from(value, wrap);
      Object.defineProperty(items, 'item', { value: index => items[index] ?? null });
      if (typeof value.namedItem === 'function') Object.defineProperty(items, 'namedItem', {
        value: name => items.find(node => node.id === name || node.getAttribute?.('name') === name) ?? null
      });
      return items;
    }
    if (Array.isArray(value)) return value.map(wrap);
    return value;
  }

  // Reflect explicit initial form assignments into attributes so the server HTML
  // carries that state. Never copy a user's live form values during hydration.
  function reflectInitialFormValue(node, key, value) {
    if (phase !== 'render' || !isElement(node)) return;
    if (key === 'checked' && node.localName === 'input') node.toggleAttribute('checked', !!value);
    if (key === 'selected' && node.localName === 'option') node.toggleAttribute('selected', !!value);
    if (key === 'value' && node.localName === 'input' && !['password', 'file'].includes(String(node.type).toLowerCase())) node.setAttribute('value', String(value));
    if (key === 'value' && node.localName === 'textarea') node.textContent = String(value);
    if (key === 'value' && node.localName === 'select') {
      for (const option of Array.from(node.options || node.querySelectorAll('option'))) {
        option.toggleAttribute('selected', !!option.selected);
      }
    }
  }

  function wrapNode(node) {
    const existing = nodeSlots.get(node);
    if (existing) return existing.proxy;
    // expandos: custom properties set through the proxy (d3's __data__, a library's
    // instance pointer…). Hydration copies them onto the matching server node.
    const slot = { node, proxy: null, subobjects: new Map(), expandos: null };
    const proxy = new Proxy({}, {
      get(_target, key) {
        const actual = slot.node;
        if (key === 'ownerDocument') return document;
        if (key === 'addEventListener') return (...args) => listener(slot, ...args);
        if (key === 'removeEventListener') return (...args) => removeListener(slot, ...args);
        if (key === 'attachShadow' && typeof actual.attachShadow === 'function') {
          return init => {
            const host = slot.node;
            const shadowRoot = host.attachShadow(init);
            shadows.set(host, { root: shadowRoot, init: { mode: init?.mode, delegatesFocus: !!init?.delegatesFocus, clonable: !!init?.clonable, serializable: !!init?.serializable } });
            return wrap(shadowRoot);
          };
        }
        if (typeof key === 'string' && key.startsWith('on')) {
          for (const r of propertyListeners) if (r.slot === slot && r.type === key) return r.callback;
        }
        const value = Reflect.get(actual, key, actual);
        if (['dataset', 'classList', 'style', 'children', 'childNodes', 'attributes', 'options', 'selectedOptions'].includes(key) && value && typeof value === 'object') {
          if (!slot.subobjects.has(key)) slot.subobjects.set(key, valueFacade(() => slot.node[key]));
          return slot.subobjects.get(key);
        }
        if (typeof value === 'function') {
          // Resolve the target again at call time, including for captured methods.
          return (...args) => wrap(Reflect.apply(slot.node[key], slot.node, unwrapArgs(args)));
        }
        return wrap(value);
      },
      set(_target, key, value) {
        if (typeof key === 'string' && key.startsWith('on')) return setEventProperty(slot, key, value);
        const expando = !(key in slot.node);
        const result = Reflect.set(slot.node, key, unwrap(value), slot.node);
        if (result && expando) (slot.expandos ??= new Set()).add(key);
        if (result) reflectInitialFormValue(slot.node, key, value);
        return result;
      },
      deleteProperty(_target, key) {
        slot.expandos?.delete(key);
        return Reflect.deleteProperty(slot.node, key);
      },
      has(_target, key) { return key in slot.node; },
      getPrototypeOf() { return Object.getPrototypeOf(slot.node); }
    });
    slot.proxy = proxy;
    nodeSlots.set(node, slot);
    facadeSlots.set(proxy, slot);
    return proxy;
  }

  // Before a component returns its root there is nothing to search yet.
  const scopedQuery = (selector, all) => !currentRoot ? (all ? [] : null) : all
    ? wrap(currentRoot.querySelectorAll(selector))
    : wrap(currentRoot.querySelector(selector));

  // A deliberately small, scoped document API. Layout, media queries, window and
  // DOM outside the component belong in onMount.
  // Libraries such as D3 check the document's namespace before creating HTML
  // elements. This read-only stand-in reports it without exposing the real
  // <html> element, which stays reachable only through onMount.
  const documentElement = documentStandIn(nativeDocument);

  document = Object.freeze({
    documentElement,
    createElement: (...args) => wrap(nativeDocument.createElement(...args)),
    createElementNS: (...args) => wrap(nativeDocument.createElementNS(...args)),
    createTextNode: (...args) => wrap(nativeDocument.createTextNode(...args)),
    createComment: (...args) => wrap(nativeDocument.createComment(...args)),
    createDocumentFragment: () => wrap(nativeDocument.createDocumentFragment()),
    importNode: (...args) => wrap(nativeDocument.importNode(...unwrapArgs(args))),
    querySelector: selector => scopedQuery(selector, false),
    querySelectorAll: selector => scopedQuery(selector, true),
    getElementById(id) {
      if (!currentRoot) return null;
      id = String(id);
      if (currentRoot.id === id) return wrap(currentRoot);
      return wrap(Array.from(currentRoot.querySelectorAll('[id]')).find(el => el.id === id) ?? null);
    }
  });

  function runMountCallback(callback) {
    const cleanup = callback({ document: nativeDocument, root: currentRoot, window: nativeDocument.defaultView });
    if (typeof cleanup === 'function') cleanups.push(cleanup);
  }

  function onMount(callback) {
    if (typeof callback !== 'function') throw new TypeError('onMount expects a function');
    if (mode !== 'ssr' && phase === 'render') mountCallbacks.push(callback);
    else if (mode !== 'ssr' && phase === 'live') runMountCallback(callback);
  }

  // Escape hatch for native APIs after commit, never for rendering.
  function native(node) {
    if (phase !== 'live') throw new Error('native() is available only after mounting');
    return unwrap(node);
  }

  const root = initialRoot ? wrapNode(initialRoot) : null;
  const context = Object.freeze({ document, root, onMount, native });

  function commit(realRoot, expectedRoot = initialRoot) {
    if (mode === 'hydrate') {
      const pairs = matchTree(expectedRoot, realRoot, shadows);
      // Every reference from the render, including ones captured inside handler
      // closures, now targets the existing DOM.
      const rebound = [];
      for (let i = 0; i < pairs.length; i += 2) {
        const draft = pairs[i], real = pairs[i + 1];
        const slot = nodeSlots.get(draft);
        if (!slot) continue;
        if (slot.expandos) for (const key of slot.expandos) real[key] = draft[key];
        slot.node = real;
        rebound.push(draft, real, slot);
      }
      for (let i = 0; i < rebound.length; i += 3) {
        if (rebound[i] !== rebound[i + 1]) nodeSlots.delete(rebound[i]);
        nodeSlots.set(rebound[i + 1], rebound[i + 2]);
      }
    }
    currentRoot = realRoot;
    phase = 'live';
    for (const record of [...listeners, ...propertyListeners]) attach(record);
    for (const callback of mountCallbacks.splice(0)) runMountCallback(callback);
  }

  function dispose() {
    if (phase === 'disposed') return;
    phase = 'disposed';
    const errors = [];
    for (const record of [...listeners, ...propertyListeners]) {
      try { remove(record); } catch (error) { errors.push(error); }
    }
    for (const cleanup of cleanups.splice(0).reverse()) {
      try { cleanup(); } catch (error) { errors.push(error); }
    }
    mountCallbacks.length = 0;
    if (errors.length) throw new AggregateError(errors, 'hydrom: disposal failed');
  }

  return { context, commit, dispose, unwrap, addCleanup: fn => cleanups.push(fn), serialize: (node, document) => serializeConnected(node, document, shadows) };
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

const STRATEGIES = ['auto', 'incremental', 'exact'];

// Incremental hydration. Returns the live session, or null to fall back to the
// exact strategy ('auto'). With strategy 'incremental', a failure is a mismatch.
function hydrateIncrementally(root, strategy, { component, keepChildren, run }) {
  const session = createDirectSession({ document: root.ownerDocument, root: component ? null : root });
  let claimed;
  try {
    claimed = claimTree({ root, component, keepChildren, render: () => run(session) });
  } catch (error) {
    try { session.dispose(); } catch (_) { /* keep the original error */ }
    if (!(error instanceof ClaimFailed)) throw error;
    if (strategy === 'incremental') throw new HydrationMismatch('$', 'an incremental hydration', error.message);
    return null;
  }
  session.commit(root, claimed.listeners);
  return session;
}

function executeRender(render, session, props, scope) {
  if (typeof render !== 'function') throw new TypeError('Expected a render function');
  let result;
  inScope(session, scope, () => { result = render(session.context, props); });
  if (result && typeof result.then === 'function') throw new TypeError('Render must be synchronous; load data before rendering');
  return result;
}

// ── Component API ─────────────────────────────────────────────────────────────
// Component(document, props, { onMount, native }) → unattached root Element

/** Render a component to HTML with an injected DOM document (server side). */
export function renderToString(Component, { document, props, scope } = {}) {
  if (!document) throw new TypeError('renderToString needs a DOM document, e.g. from LinkeDOM (see hydrom/server)');
  const session = createDirectSession({ document, root: null });
  try {
    const { result: root, shadows } = renderWith(document, 'ssr', () => executeComponent(Component, session, props, scope));
    return serializeConnected(root, document, shadows);
  } finally { session.dispose(); }
}

/** Create a component in the browser and append it to `target` (or replace `target`). */
export function mount(target, Component, props, { scope, replace = false } = {}) {
  checkRoot(target);
  const document = target.ownerDocument;
  const session = createDirectSession({ document, root: null });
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

/** Attach a component to server-rendered HTML whose root element is `root`. */
export function hydrate(root, Component, props, { scope, strategy = 'auto' } = {}) {
  checkRoot(root);
  if (!STRATEGIES.includes(strategy)) throw new TypeError(`Unknown hydration strategy ${strategy}`);
  if (activeHydrations.has(root)) throw new Error('This element is already hydrated');
  const register = (session, used) => {
    const handle = { root, strategy: used, dispose() { activeHydrations.delete(root); session.dispose(); } };
    activeHydrations.set(root, handle);
    return handle;
  };
  if (strategy !== 'exact') {
    const live = hydrateIncrementally(root, strategy, {
      component: true,
      run: session => executeComponent(Component, session, props, scope, { attached: true })
    });
    if (live) return register(live, 'incremental');
  }
  const document = root.ownerDocument;
  const session = createSession({ mode: 'hydrate', document, root: null });
  try {
    const expected = executeComponent(Component, session, props, scope);
    session.commit(root, expected);
    return register(session, 'exact');
  } catch (error) { return cleanupOnError(session, error); }
}

/**
 * Hydrate when the server HTML matches; otherwise replace it with a fresh mount.
 * Errors other than HydrationMismatch are rethrown.
 */
export function hydrateOrMount(root, Component, props, { scope, onMismatch, strategy } = {}) {
  try {
    const handle = hydrate(root, Component, props, { scope, strategy });
    return { ...handle, mode: 'hydrated', mismatch: null };
  } catch (error) {
    if (!(error instanceof HydrationMismatch)) throw error;
    onMismatch?.(error);
    const handle = mount(root, Component, props, { scope, replace: true });
    return { ...handle, mode: 'mounted', mismatch: error };
  }
}

// ── Root-render API ───────────────────────────────────────────────────────────
// render({ document, root, onMount, native }, props) fills a root you provide.

/** Render into `root` (default: a new <div>) with an injected document; returns its HTML. */
export function renderRootToString(render, { document, root, props, scope } = {}) {
  if (!document) throw new TypeError('renderRootToString needs a DOM document');
  root ??= document.createElement('div');
  checkRoot(root);
  if (root.ownerDocument !== document) throw new TypeError('The root belongs to another document');
  const session = createDirectSession({ document, root });
  try {
    const { shadows } = renderWith(document, 'ssr', () => executeRender(render, session, props, scope));
    return serializeConnected(root, document, shadows);
  } finally { session.dispose(); }
}

/** Render live into an element you own. */
export function mountRoot(root, render, props, { scope } = {}) {
  checkRoot(root);
  const session = createDirectSession({ document: root.ownerDocument, root });
  try {
    const rendered = renderWith(root.ownerDocument, 'mount', () => executeRender(render, session, props, scope));
    session.commit(root, rendered.listeners, true);
    return { root, result: rendered.result, dispose: session.dispose };
  } catch (error) { return cleanupOnError(session, error); }
}

/**
 * Hydrate server HTML inside `root`. The render replays into an empty shallow copy
 * of `root` (or a copy of `template`, if the render depends on initial content).
 */
export function hydrateRoot(root, render, props, { template, scope, strategy = 'auto' } = {}) {
  checkRoot(root);
  if (!STRATEGIES.includes(strategy)) throw new TypeError(`Unknown hydration strategy ${strategy}`);
  if (template) {
    checkRoot(template);
    if (template.ownerDocument !== root.ownerDocument) throw new TypeError('The template belongs to another document');
  }
  // Incremental: the root's current children are the template when it is the root itself.
  if (strategy !== 'exact' && (!template || template === root)) {
    let result;
    const live = hydrateIncrementally(root, strategy, {
      component: false,
      keepChildren: template === root,
      run: session => { result = executeRender(render, session, props, scope); }
    });
    if (live) return { root, result, strategy: 'incremental', dispose: live.dispose };
  }
  const draft = template ? template.cloneNode(true) : root.cloneNode(false);
  const session = createSession({ mode: 'hydrate', document: root.ownerDocument, root: draft });
  try {
    const result = executeRender(render, session, props, scope);
    session.commit(root);
    return { root, result, strategy: 'exact', dispose: session.dispose };
  } catch (error) { return cleanupOnError(session, error); }
}
