// SPDX-License-Identifier: MIT
// A small DOM for server rendering, with no dependencies. It covers what
// component code uses to build a tree: nodes, attributes, classList, dataset,
// style, text, shadow roots, events and serialization. querySelector() and
// innerHTML = … are the slow paths: a tree walk with a small selector matcher,
// and a small, tolerant HTML parser.

export const XHTML = 'http://www.w3.org/1999/xhtml';
export const SVG = 'http://www.w3.org/2000/svg';
export const MATHML = 'http://www.w3.org/1998/Math/MathML';

const ELEMENT = 1, TEXT = 3, COMMENT = 8, DOCUMENT = 9, FRAGMENT = 11;
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr', 'param', 'keygen', 'basefont', 'bgsound', 'frame']);
const RAW_TEXT = new Set(['script', 'style', 'xmp', 'iframe', 'noembed', 'noframes', 'plaintext']);

const escapeText = s => s.replace(/&/g, '&amp;').replace(/\u00a0/g, '&nbsp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttribute = s => s.replace(/&/g, '&amp;').replace(/\u00a0/g, '&nbsp;').replace(/"/g, '&quot;');

// ── Events (enough for components and custom events on the server) ───────────

export class Event {
  constructor(type, init = {}) {
    this.type = String(type);
    this.bubbles = !!init.bubbles;
    this.cancelable = !!init.cancelable;
    this.composed = !!init.composed;
    this.defaultPrevented = false;
    this.target = null;
    this.currentTarget = null;
    this.eventPhase = 0;
    this._stop = false;
  }
  preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
  stopPropagation() { this._stop = true; }
  stopImmediatePropagation() { this._stop = true; this._immediate = true; }
  composedPath() {
    const path = [];
    for (let node = this.target; node; node = node.parentNode ?? (this.composed ? node.host : null)) path.push(node);
    return path;
  }
}
export class CustomEvent extends Event {
  constructor(type, init = {}) { super(type, init); this.detail = init.detail ?? null; }
}

class EventTarget {
  addEventListener(type, listener, options) {
    if (listener == null) return;
    const capture = typeof options === 'boolean' ? options : !!options?.capture;
    const list = (this._listeners ??= new Map()).get(type) ?? [];
    if (list.some(entry => entry.listener === listener && entry.capture === capture)) return;
    list.push({ listener, capture, once: !!options?.once });
    this._listeners.set(type, list);
  }
  removeEventListener(type, listener, options) {
    const capture = typeof options === 'boolean' ? options : !!options?.capture;
    const list = this._listeners?.get(type);
    if (list) this._listeners.set(type, list.filter(entry => !(entry.listener === listener && entry.capture === capture)));
  }
  dispatchEvent(event) {
    event.target = this;
    const path = event.composedPath();
    for (let i = 0; i < path.length && !event._stop; i++) {
      if (i > 0 && !event.bubbles) break;
      const node = path[i];
      event.currentTarget = node;
      for (const entry of node._listeners?.get(event.type) ?? []) {
        if (entry.once) node.removeEventListener(event.type, entry.listener, entry.capture);
        if (typeof entry.listener === 'function') entry.listener.call(node, event);
        else entry.listener.handleEvent?.(event);
        if (event._immediate) break;
      }
    }
    event.currentTarget = null;
    return !event.defaultPrevented;
  }
}

// ── Nodes ─────────────────────────────────────────────────────────────────────

export class Node extends EventTarget {
  constructor(document) {
    super();
    this.ownerDocument = document;
    this.parentNode = null;
    this.firstChild = null;
    this.lastChild = null;
    this.previousSibling = null;
    this.nextSibling = null;
  }
  get parentElement() { return this.parentNode?.nodeType === ELEMENT ? this.parentNode : null; }
  get childNodes() { const list = []; for (let n = this.firstChild; n; n = n.nextSibling) list.push(n); return list; }
  hasChildNodes() { return this.firstChild !== null; }
  get isConnected() {
    let node = this;
    while (node.parentNode || node.host) node = node.parentNode ?? node.host;
    return node.nodeType === DOCUMENT;
  }
  getRootNode(options) {
    let node = this;
    for (;;) {
      if (node.parentNode) node = node.parentNode;
      else if (options?.composed && node.host) node = node.host;
      else return node;
    }
  }
  contains(other) {
    for (let node = other; node; node = node.parentNode) if (node === this) return true;
    return false;
  }

  appendChild(child) { return this.insertBefore(child, null); }
  insertBefore(child, reference) {
    if (reference != null && reference.parentNode !== this) throw new Error('NotFoundError: the reference node is not a child of this node');
    if (child.nodeType === FRAGMENT) {
      while (child.firstChild) this.insertBefore(child.firstChild, reference);
      return child;
    }
    for (let node = this; node; node = node.parentNode) if (node === child) throw new Error('HierarchyRequestError: a node cannot contain itself');
    if (child === reference) reference = child.nextSibling;
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    if (reference == null) {
      child.previousSibling = this.lastChild;
      if (this.lastChild) this.lastChild.nextSibling = child; else this.firstChild = child;
      this.lastChild = child;
    } else {
      child.previousSibling = reference.previousSibling;
      child.nextSibling = reference;
      if (reference.previousSibling) reference.previousSibling.nextSibling = child; else this.firstChild = child;
      reference.previousSibling = child;
    }
    connected(child);
    return child;
  }
  removeChild(child) {
    if (child.parentNode !== this) throw new Error('NotFoundError: the node is not a child of this node');
    const wasConnected = this.ownerDocument && child.isConnected;
    if (child.previousSibling) child.previousSibling.nextSibling = child.nextSibling; else this.firstChild = child.nextSibling;
    if (child.nextSibling) child.nextSibling.previousSibling = child.previousSibling; else this.lastChild = child.previousSibling;
    child.parentNode = child.previousSibling = child.nextSibling = null;
    if (wasConnected) disconnected(child);
    return child;
  }
  replaceChild(child, old) { this.insertBefore(child, old); return this.removeChild(old); }

  get textContent() {
    if (this.nodeType === TEXT || this.nodeType === COMMENT) return this.data;
    let text = '';
    const walk = node => { for (let n = node.firstChild; n; n = n.nextSibling) { if (n.nodeType === TEXT) text += n.data; else if (n.nodeType === ELEMENT || n.nodeType === FRAGMENT) walk(n); } };
    walk(this);
    return text;
  }
  set textContent(value) {
    if (this.nodeType === TEXT || this.nodeType === COMMENT) { this.data = value == null ? '' : String(value); return; }
    while (this.firstChild) this.removeChild(this.firstChild);
    const text = value == null ? '' : String(value);
    if (text !== '') this.appendChild(this.ownerDocument.createTextNode(text));
  }
  get nodeValue() { return this.nodeType === TEXT || this.nodeType === COMMENT ? this.data : null; }
  set nodeValue(value) { if (this.nodeType === TEXT || this.nodeType === COMMENT) this.data = value == null ? '' : String(value); }

  cloneNode(deep = false) {
    const copy = cloneShallow(this, this.ownerDocument ?? this);
    if (deep) for (let n = this.firstChild; n; n = n.nextSibling) copy.appendChild(n.cloneNode(true));
    if (deep && this.localName === 'template' && this.content) for (let n = this.content.firstChild; n; n = n.nextSibling) copy.content.appendChild(n.cloneNode(true));
    return copy;
  }
  compareDocumentPosition(other) {
    if (other === this) return 0;
    const chain = node => { const list = []; for (let n = node; n; n = n.parentNode) list.unshift(n); return list; };
    const a = chain(this), b = chain(other);
    if (a[0] !== b[0]) return 1 | 32;
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    if (i === a.length) return 16 | 4;    // other is inside this, and follows it
    if (i === b.length) return 8 | 2;     // other contains this, and precedes it
    for (let n = a[i]; n; n = n.nextSibling) if (n === b[i]) return 4;
    return 2;
  }
}

// ParentNode / ChildNode operations, shared by elements, fragments and documents.
const toNode = (document, value) => typeof value === 'object' && value !== null ? value : document.createTextNode(String(value));
const parentMethods = {
  append(...values) { for (const v of values) this.appendChild(toNode(this.ownerDocument ?? this, v)); },
  prepend(...values) { const first = this.firstChild; for (const v of values) this.insertBefore(toNode(this.ownerDocument ?? this, v), first); },
  replaceChildren(...values) { while (this.firstChild) this.removeChild(this.firstChild); this.append(...values); },
  get children() { const list = []; for (let n = this.firstChild; n; n = n.nextSibling) if (n.nodeType === ELEMENT) list.push(n); return list; },
  get childElementCount() { return this.children.length; },
  get firstElementChild() { for (let n = this.firstChild; n; n = n.nextSibling) if (n.nodeType === ELEMENT) return n; return null; },
  get lastElementChild() { for (let n = this.lastChild; n; n = n.previousSibling) if (n.nodeType === ELEMENT) return n; return null; },
  querySelector(selector) { return query(this, selector, true)[0] ?? null; },
  querySelectorAll(selector) { return query(this, selector, false); },
  getElementsByTagName(name) { return query(this, name === '*' ? '*' : name, false); },
  getElementsByClassName(names) { return query(this, String(names).trim().split(/\s+/).map(n => '.' + n).join(''), false); },
  getElementById(id) { return walkElements(this).find(el => el.getAttribute('id') === String(id)) ?? null; }
};
const childMethods = {
  before(...values) { const parent = this.parentNode; if (parent) for (const v of values) parent.insertBefore(toNode(this.ownerDocument, v), this); },
  after(...values) { const parent = this.parentNode; if (!parent) return; let next = this.nextSibling; for (const v of values) parent.insertBefore(toNode(this.ownerDocument, v), next); },
  replaceWith(...values) { const parent = this.parentNode; if (!parent) return; const next = this.nextSibling; parent.removeChild(this); for (const v of values) parent.insertBefore(toNode(this.ownerDocument, v), next); },
  remove() { this.parentNode?.removeChild(this); },
  get nextElementSibling() { for (let n = this.nextSibling; n; n = n.nextSibling) if (n.nodeType === ELEMENT) return n; return null; },
  get previousElementSibling() { for (let n = this.previousSibling; n; n = n.previousSibling) if (n.nodeType === ELEMENT) return n; return null; }
};
const mix = (target, source) => Object.defineProperties(target.prototype, Object.getOwnPropertyDescriptors(source));

export class CharacterData extends Node {
  constructor(document, data) { super(document); this.data = data; }
  get length() { return this.data.length; }
}
mix(CharacterData, childMethods);
export class Text extends CharacterData {
  get nodeType() { return TEXT; }
  get nodeName() { return '#text'; }
  get wholeText() { return this.data; }
}
export class Comment extends CharacterData {
  get nodeType() { return COMMENT; }
  get nodeName() { return '#comment'; }
}

export class DocumentFragment extends Node {
  get nodeType() { return FRAGMENT; }
  get nodeName() { return '#document-fragment'; }
  get innerHTML() { return serializeChildren(this); }
}
mix(DocumentFragment, parentMethods);
export class ShadowRoot extends DocumentFragment {
  constructor(document, host, init) {
    super(document);
    this.host = host;
    this.mode = init.mode;
    this.delegatesFocus = !!init.delegatesFocus;
    this.clonable = !!init.clonable;
    this.serializable = !!init.serializable;
  }
}

// ── Elements ──────────────────────────────────────────────────────────────────

class TokenList {
  constructor(element) { this._element = element; }
  get _tokens() { const value = this._element.getAttribute('class'); return value ? value.trim().split(/\s+/) : []; }
  _write(tokens) { this._element.setAttribute('class', tokens.join(' ')); }
  get length() { return this._tokens.length; }
  get value() { return this._element.getAttribute('class') ?? ''; }
  set value(value) { this._element.setAttribute('class', String(value)); }
  item(index) { return this._tokens[index] ?? null; }
  contains(token) { return this._tokens.includes(token); }
  add(...tokens) { const list = this._tokens; for (const t of tokens) if (!list.includes(t)) list.push(t); this._write(list); }
  remove(...tokens) { if (!this._element.hasAttribute('class')) return; this._write(this._tokens.filter(t => !tokens.includes(t))); }
  toggle(token, force) {
    const has = this.contains(token);
    const want = force === undefined ? !has : !!force;
    if (want && !has) this.add(token); else if (!want && has) this.remove(token);
    return want;
  }
  replace(old, token) { const list = this._tokens; const i = list.indexOf(old); if (i < 0) return false; list[i] = token; this._write([...new Set(list)]); return true; }
  forEach(fn, self) { this._tokens.forEach((t, i) => fn.call(self, t, i, this)); }
  [Symbol.iterator]() { return this._tokens[Symbol.iterator](); }
  toString() { return this.value; }
}

const camelToKebab = name => name.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
const kebabToCamel = name => name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

function datasetFor(element) {
  return new Proxy({}, {
    get: (_, key) => typeof key === 'string' ? element.getAttribute('data-' + camelToKebab(key)) ?? undefined : undefined,
    set: (_, key, value) => { element.setAttribute('data-' + camelToKebab(String(key)), String(value)); return true; },
    deleteProperty: (_, key) => { element.removeAttribute('data-' + camelToKebab(String(key))); return true; },
    has: (_, key) => element.hasAttribute('data-' + camelToKebab(String(key))),
    ownKeys: () => element.getAttributeNames().filter(n => n.startsWith('data-')).map(n => kebabToCamel(n.slice(5))),
    getOwnPropertyDescriptor: (_, key) => {
      const value = element.getAttribute('data-' + camelToKebab(String(key)));
      return value === null ? undefined : { value, writable: true, enumerable: true, configurable: true };
    }
  });
}

// Inline style, kept in the style attribute.
function styleFor(element) {
  const read = () => {
    const map = new Map();
    for (const part of (element.getAttribute('style') ?? '').split(';')) {
      const colon = part.indexOf(':');
      if (colon > 0) map.set(part.slice(0, colon).trim(), part.slice(colon + 1).trim());
    }
    return map;
  };
  const write = map => {
    if (!map.size) { element.removeAttribute('style'); return; }
    element.setAttribute('style', [...map].map(([k, v]) => `${k}: ${v};`).join(' '));
  };
  const api = {
    getPropertyValue: name => read().get(name) ?? '',
    setProperty: (name, value, priority) => {
      const map = read();
      if (value === null || value === undefined || value === '') map.delete(name);
      else map.set(name, priority === 'important' ? `${value} !important` : String(value));
      write(map);
    },
    removeProperty: name => { const map = read(); const old = map.get(name) ?? ''; map.delete(name); write(map); return old; },
    get cssText() { return element.getAttribute('style') ?? ''; },
    set cssText(value) { if (value) element.setAttribute('style', String(value)); else element.removeAttribute('style'); },
    get length() { return read().size; }
  };
  return new Proxy(api, {
    get: (target, key) => key in target ? Reflect.get(target, key) : typeof key === 'string' ? read().get(camelToKebab(key)) ?? '' : undefined,
    set: (target, key, value) => {
      if (key === 'cssText') { target.cssText = value; return true; }
      target.setProperty(camelToKebab(String(key)), value);
      return true;
    }
  });
}

export class Element extends Node {
  constructor(document, namespace, qualifiedName) {
    super(document);
    this.namespaceURI = namespace;
    const colon = qualifiedName.indexOf(':');
    this.prefix = colon < 0 ? null : qualifiedName.slice(0, colon);
    this.localName = colon < 0 ? qualifiedName : qualifiedName.slice(colon + 1);
    this._attributes = [];   // { name (qualified), namespace, localName, value }, in order
    this.shadowRoot = null;
  }
  get nodeType() { return ELEMENT; }
  get tagName() { const name = this.prefix ? `${this.prefix}:${this.localName}` : this.localName; return this.namespaceURI === XHTML ? name.toUpperCase() : name; }
  get nodeName() { return this.tagName; }

  _find(name) {
    if (this.namespaceURI === XHTML) name = name.toLowerCase();
    const list = this._attributes;
    for (let i = 0; i < list.length; i++) if (list[i].name === name) return list[i];
    return null;
  }
  getAttribute(name) { return this._find(String(name))?.value ?? null; }
  hasAttribute(name) { return this._find(String(name)) !== null; }
  setAttribute(name, value) {
    name = String(name);
    if (this.namespaceURI === XHTML) name = name.toLowerCase();
    const found = this._find(name);
    const string = String(value);
    if (found) found.value = string;
    else this._attributes.push({ name, namespace: null, localName: name, value: string });
    attributeChanged(this, name, found ? found.value : null, string);
  }
  removeAttribute(name) {
    const found = this._find(String(name));
    if (!found) return;
    this._attributes.splice(this._attributes.indexOf(found), 1);
    attributeChanged(this, found.name, found.value, null);
  }
  toggleAttribute(name, force) {
    const has = this.hasAttribute(name);
    if (force === undefined ? has : !force) { if (has) this.removeAttribute(name); return false; }
    if (!has) this.setAttribute(name, '');
    return true;
  }
  getAttributeNS(namespace, localName) {
    return this._attributes.find(a => a.namespace === (namespace || null) && a.localName === localName)?.value ?? null;
  }
  hasAttributeNS(namespace, localName) { return this.getAttributeNS(namespace, localName) !== null; }
  setAttributeNS(namespace, qualifiedName, value) {
    namespace = namespace || null;
    const colon = qualifiedName.indexOf(':');
    const localName = colon < 0 ? qualifiedName : qualifiedName.slice(colon + 1);
    const found = this._attributes.find(a => a.namespace === namespace && a.localName === localName);
    if (found) found.value = String(value);
    else this._attributes.push({ name: qualifiedName, namespace, localName, value: String(value) });
  }
  removeAttributeNS(namespace, localName) {
    const i = this._attributes.findIndex(a => a.namespace === (namespace || null) && a.localName === localName);
    if (i >= 0) this._attributes.splice(i, 1);
  }
  getAttributeNames() { return this._attributes.map(a => a.name); }
  hasAttributes() { return this._attributes.length > 0; }
  get attributes() {
    const list = this._attributes.map(a => ({ name: a.name, localName: a.localName, namespaceURI: a.namespace, value: a.value, ownerElement: this }));
    list.getNamedItem = name => list.find(a => a.name === name) ?? null;
    list.item = i => list[i] ?? null;
    return list;
  }

  get id() { return this.getAttribute('id') ?? ''; }
  set id(value) { this.setAttribute('id', value); }
  get className() { return this.getAttribute('class') ?? ''; }
  set className(value) { this.setAttribute('class', value); }
  get classList() { return this._classList ??= new TokenList(this); }
  get dataset() { return this._dataset ??= datasetFor(this); }
  get style() { return this._style ??= styleFor(this); }
  set style(value) { this.style.cssText = value; }

  get innerHTML() { return serializeChildren(this.localName === 'template' && this.content ? this.content : this); }
  set innerHTML(value) {
    const target = this.localName === 'template' && this.content ? this.content : this;
    while (target.firstChild) target.removeChild(target.firstChild);
    parseInto(target, value == null ? '' : String(value));
  }
  get outerHTML() { return serializeNode(this); }
  insertAdjacentHTML(where, html) {
    const fragment = this.ownerDocument.createDocumentFragment();
    parseInto(fragment, String(html), this);
    this.insertAdjacentElement(where, fragment);
  }
  insertAdjacentElement(where, node) {
    const position = String(where).toLowerCase();
    if (position === 'beforebegin') this.parentNode?.insertBefore(node, this);
    else if (position === 'afterbegin') this.insertBefore(node, this.firstChild);
    else if (position === 'beforeend') this.appendChild(node);
    else if (position === 'afterend') this.parentNode?.insertBefore(node, this.nextSibling);
    return node;
  }
  insertAdjacentText(where, text) { this.insertAdjacentElement(where, this.ownerDocument.createTextNode(String(text))); }
  get innerText() { return this.textContent; }
  set innerText(value) { this.textContent = value; }

  matches(selector) { return compile(selector)(this, null); }
  closest(selector) {
    const test = compile(selector);
    for (let node = this; node && node.nodeType === ELEMENT; node = node.parentNode) if (test(node, null)) return node;
    return null;
  }

  attachShadow(init) {
    if (this.shadowRoot || this._closedShadow) throw new Error('NotSupportedError: the element already has a shadow root');
    const shadow = new ShadowRoot(this.ownerDocument, this, init ?? {});
    if (init?.mode === 'open') this.shadowRoot = shadow; else this._closedShadow = shadow;
    return shadow;
  }
  focus() {}
  blur() {}
  click() { this.dispatchEvent(new Event('click', { bubbles: true, cancelable: true })); }
}
mix(Element, parentMethods);
mix(Element, childMethods);

// Common reflected attributes.
for (const name of ['title', 'lang', 'dir', 'name', 'type', 'href', 'src', 'alt', 'placeholder', 'rel', 'target', 'action', 'method', 'role']) {
  Object.defineProperty(Element.prototype, name, {
    configurable: true,
    get() { return this.getAttribute(name) ?? ''; },
    set(value) { this.setAttribute(name, value); }
  });
}
for (const [property, attribute] of [['hidden', 'hidden'], ['disabled', 'disabled'], ['required', 'required'], ['readOnly', 'readonly'], ['multiple', 'multiple'], ['autofocus', 'autofocus'], ['open', 'open'], ['defaultChecked', 'checked'], ['defaultSelected', 'selected']]) {
  Object.defineProperty(Element.prototype, property, {
    configurable: true,
    get() { return this.hasAttribute(attribute); },
    set(value) { this.toggleAttribute(attribute, !!value); }
  });
}
Object.defineProperty(Element.prototype, 'htmlFor', { configurable: true, get() { return this.getAttribute('for') ?? ''; }, set(v) { this.setAttribute('for', v); } });
Object.defineProperty(Element.prototype, 'tabIndex', { configurable: true, get() { return Number(this.getAttribute('tabindex') ?? -1); }, set(v) { this.setAttribute('tabindex', String(v)); } });

// Form controls keep their state in attributes, so the HTML carries it.
export class HTMLInputElement extends Element {
  get value() { return this.getAttribute('value') ?? ''; }
  set value(value) { this.setAttribute('value', value == null ? '' : String(value)); }
  get checked() { return this.hasAttribute('checked'); }
  set checked(value) { this.toggleAttribute('checked', !!value); }
  get defaultValue() { return this.value; }
  set defaultValue(value) { this.value = value; }
}
export class HTMLTextAreaElement extends Element {
  get value() { return this.textContent; }
  set value(value) { this.textContent = value; }
  get defaultValue() { return this.textContent; }
  set defaultValue(value) { this.textContent = value; }
}
export class HTMLOptionElement extends Element {
  get value() { return this.getAttribute('value') ?? this.textContent; }
  set value(value) { this.setAttribute('value', value); }
  get selected() { return this.hasAttribute('selected'); }
  set selected(value) { this.toggleAttribute('selected', !!value); }
}
export class HTMLSelectElement extends Element {
  get options() { return query(this, 'option', false); }
  get value() { const options = this.options; return (options.find(o => o.selected) ?? options[0])?.value ?? ''; }
  set value(value) { for (const option of this.options) option.selected = option.value === String(value); }
  get selectedIndex() { return this.options.findIndex(o => o.selected); }
  set selectedIndex(index) { this.options.forEach((o, i) => { o.selected = i === index; }); }
}
export class HTMLTemplateElement extends Element {
  constructor(document, namespace, name) { super(document, namespace, name); this.content = document.createDocumentFragment(); }
}
const HTML_CLASSES = { input: HTMLInputElement, textarea: HTMLTextAreaElement, option: HTMLOptionElement, select: HTMLSelectElement, template: HTMLTemplateElement };

// ── Custom elements (enough for elements that render on connect) ──────────────

export class HTMLElement extends Element {
  constructor() {
    const pending = upgrading;
    upgrading = null;
    if (!pending) throw new TypeError('Illegal constructor: create custom elements with document.createElement()');
    super(pending.document, XHTML, pending.name);
  }
}
let upgrading = null;

export class CustomElementRegistry {
  constructor() { this._definitions = new Map(); }
  define(name, constructor) {
    if (this._definitions.has(name)) throw new Error(`NotSupportedError: ${name} is already defined`);
    this._definitions.set(name, { constructor, observed: new Set(constructor.observedAttributes ?? []) });
  }
  get(name) { return this._definitions.get(name)?.constructor; }
  whenDefined() { return Promise.resolve(); }
}

function connected(node) {
  if (!node.ownerDocument || !node.isConnected) return;
  const visit = n => {
    if (n.nodeType !== ELEMENT) { for (let c = n.firstChild; c; c = c.nextSibling) visit(c); return; }
    if (n._definition && typeof n.connectedCallback === 'function') n.connectedCallback();
    for (let c = n.firstChild; c; c = c.nextSibling) visit(c);
  };
  visit(node);
}
function disconnected(node) {
  const visit = n => {
    if (n.nodeType === ELEMENT && n._definition && typeof n.disconnectedCallback === 'function') n.disconnectedCallback();
    for (let c = n.firstChild; c; c = c.nextSibling) visit(c);
  };
  visit(node);
}
function attributeChanged(element, name, oldValue, value) {
  const definition = element._definition;
  if (definition && definition.observed.has(name) && typeof element.attributeChangedCallback === 'function') {
    element.attributeChangedCallback(name, oldValue, value);
  }
}

// ── Document ──────────────────────────────────────────────────────────────────

export class Document extends Node {
  constructor() {
    super(null);
    this.contentType = 'text/html';
    this.customElements = new CustomElementRegistry();
    this.defaultView = null;
    const html = this.createElement('html');
    this.appendChild(html);
    html.append(this.createElement('head'), this.createElement('body'));
  }
  get nodeType() { return DOCUMENT; }
  get nodeName() { return '#document'; }
  get documentElement() { return this.firstElementChild; }
  get head() { return this.documentElement?.querySelector('head') ?? null; }
  get body() { return this.documentElement?.querySelector('body') ?? null; }
  createElement(name) {
    const local = String(name).toLowerCase();
    const definition = this.customElements._definitions.get(local);
    if (definition) {
      upgrading = { document: this, name: local };
      const element = new definition.constructor();
      element._definition = definition;
      return element;
    }
    const Class = HTML_CLASSES[local] ?? Element;
    return new Class(this, XHTML, local);
  }
  createElementNS(namespace, qualifiedName) {
    namespace = namespace || null;
    if (namespace === XHTML) return this.createElement(qualifiedName);
    return new Element(this, namespace, String(qualifiedName));
  }
  createTextNode(data) { return new Text(this, String(data)); }
  createComment(data) { return new Comment(this, String(data)); }
  createDocumentFragment() { return new DocumentFragment(this); }
  importNode(node, deep = false) { return adopt(node.cloneNode(deep), this); }
  adoptNode(node) { node.parentNode?.removeChild(node); return adopt(node, this); }
  createEvent() { return new Event(''); }
}
mix(Document, parentMethods);

function adopt(node, document) {
  node.ownerDocument = document;
  for (let n = node.firstChild; n; n = n.nextSibling) adopt(n, document);
  return node;
}

function cloneShallow(node, document) {
  switch (node.nodeType) {
    case TEXT: return document.createTextNode(node.data);
    case COMMENT: return document.createComment(node.data);
    case FRAGMENT: return document.createDocumentFragment();
    case ELEMENT: {
      const copy = node.namespaceURI === XHTML ? document.createElement(node.localName) : document.createElementNS(node.namespaceURI, node.prefix ? `${node.prefix}:${node.localName}` : node.localName);
      copy._attributes = node._attributes.map(a => ({ ...a }));
      return copy;
    }
    default: throw new Error('NotSupportedError: cannot clone this node');
  }
}

// ── Serialization ─────────────────────────────────────────────────────────────

function serializeChildren(parent) {
  let html = '';
  const raw = parent.nodeType === ELEMENT && parent.namespaceURI === XHTML && RAW_TEXT.has(parent.localName);
  for (let n = parent.firstChild; n; n = n.nextSibling) html += raw && n.nodeType === TEXT ? n.data : serializeNode(n);
  return html;
}

function serializeNode(node) {
  switch (node.nodeType) {
    case TEXT: return escapeText(node.data);
    case COMMENT: return `<!--${node.data}-->`;
    case FRAGMENT: return serializeChildren(node);
    case ELEMENT: {
      const name = node.prefix ? `${node.prefix}:${node.localName}` : node.localName;
      let html = '<' + name;
      for (const a of node._attributes) html += ` ${a.name}="${escapeAttribute(a.value)}"`;
      html += '>';
      if (node.namespaceURI === XHTML && VOID.has(node.localName)) return html;
      const content = node.localName === 'template' && node.content ? node.content : node;
      return html + serializeChildren(content) + `</${name}>`;
    }
    default: return '';
  }
}

// ── Slow path: selectors ──────────────────────────────────────────────────────
// Compound selectors (tag, *, #id, .class, [attr], [attr=v], ~= |= ^= $= *=,
// :not(), :first-child, :last-child, :only-child, :empty, :scope) with the
// descendant, child, next-sibling and later-sibling combinators.

function walkElements(root) {
  const list = [];
  const visit = node => { for (let n = node.firstChild; n; n = n.nextSibling) if (n.nodeType === ELEMENT) { list.push(n); visit(n); } };
  if (root.nodeType === ELEMENT && root.localName === 'template' && root.content) visit(root.content);
  visit(root);
  return list;
}

function query(root, selector, first) {
  const test = compile(selector);
  const result = [];
  for (const element of walkElements(root)) {
    if (test(element, root)) { result.push(element); if (first) break; }
  }
  return result;
}

const cache = new Map();
function compile(selector) {
  selector = String(selector).trim();
  let test = cache.get(selector);
  if (!test) cache.set(selector, test = compileList(selector));
  return test;
}

function compileList(selector) {
  const parts = splitTop(selector, ',').map(part => compileComplex(part.trim()));
  return (element, scope) => parts.some(test => test(element, scope));
}

function splitTop(text, separator) {
  const parts = [];
  let depth = 0, quote = null, start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === separator && depth === 0) { parts.push(text.slice(start, i)); start = i + 1; }
  }
  parts.push(text.slice(start));
  return parts;
}

// "a > b c" → [[compound a], '>', [compound b], ' ', [compound c]]
function compileComplex(selector) {
  if (!selector) throw new SyntaxError('Empty selector');
  const tokens = [];
  let i = 0, current = '';
  let depth = 0, quote = null;
  const flush = () => { if (current) { tokens.push(compileCompound(current)); current = ''; } };
  while (i < selector.length) {
    const c = selector[i];
    if (quote) { current += c; if (c === quote) quote = null; i++; continue; }
    if (c === '"' || c === "'") { quote = c; current += c; i++; continue; }
    if (c === '(' || c === '[') depth++;
    if (c === ')' || c === ']') depth--;
    if (depth === 0 && (c === '>' || c === '+' || c === '~' || /\s/.test(c))) {
      flush();
      let combinator = /\s/.test(c) ? ' ' : c;
      i++;
      while (i < selector.length && /[\s>+~]/.test(selector[i])) { if (selector[i] !== ' ' && !/\s/.test(selector[i])) combinator = selector[i]; i++; }
      if (tokens.length) tokens.push(combinator);
      continue;
    }
    current += c;
    i++;
  }
  flush();
  // Match right to left.
  return function matches(element, scope) {
    const step = (index, node) => {
      if (!tokens[index](node, scope)) return false;
      if (index === 0) return true;
      const combinator = tokens[index - 1];
      if (combinator === '>') { const parent = node.parentNode; return parent?.nodeType === ELEMENT && step(index - 2, parent); }
      if (combinator === ' ') { for (let p = node.parentNode; p && p.nodeType === ELEMENT; p = p.parentNode) if (step(index - 2, p)) return true; return false; }
      if (combinator === '+') { const prev = node.previousElementSibling; return !!prev && step(index - 2, prev); }
      if (combinator === '~') { for (let p = node.previousElementSibling; p; p = p.previousElementSibling) if (step(index - 2, p)) return true; return false; }
      return false;
    };
    return step(tokens.length - 1, element);
  };
}

function compileCompound(text) {
  const tests = [];
  let i = 0;
  const name = /^[\w-]+|^\*/.exec(text);
  if (name) {
    const tag = name[0].toLowerCase();
    if (tag !== '*') tests.push(el => (el.namespaceURI === XHTML ? el.localName : el.localName.toLowerCase()) === tag);
    i = name[0].length;
  }
  while (i < text.length) {
    const c = text[i];
    if (c === '#' || c === '.') {
      const m = /^[\w\-\u00a0-\uffff\\:]+/.exec(text.slice(i + 1));
      if (!m) throw new SyntaxError(`Unsupported selector: ${text}`);
      const value = m[0].replace(/\\(.)/g, '$1');
      tests.push(c === '#' ? el => el.getAttribute('id') === value : el => el.classList.contains(value));
      i += 1 + m[0].length;
    } else if (c === '[') {
      const end = text.indexOf(']', i);
      const m = /^\[\s*([\w-:]+)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]+))\s*(i)?\s*)?\]$/.exec(text.slice(i, end + 1));
      if (!m) throw new SyntaxError(`Unsupported selector: ${text}`);
      const [, attr, op, d, s, u, flag] = m;
      const expected = d ?? s ?? u;
      const norm = flag ? v => v.toLowerCase() : v => v;
      tests.push(el => {
        const raw = el.getAttribute(attr);
        if (raw === null) return false;
        if (!op) return true;
        const v = norm(raw), e = norm(expected);
        switch (op) {
          case '=': return v === e;
          case '~=': return v.split(/\s+/).includes(e);
          case '|=': return v === e || v.startsWith(e + '-');
          case '^=': return e !== '' && v.startsWith(e);
          case '$=': return e !== '' && v.endsWith(e);
          case '*=': return e !== '' && v.includes(e);
        }
        return false;
      });
      i = end + 1;
    } else if (c === ':') {
      const m = /^:([\w-]+)(?:\((.*)\))?/.exec(text.slice(i));
      if (!m) throw new SyntaxError(`Unsupported selector: ${text}`);
      const [whole, pseudo, argument] = m;
      if (pseudo === 'not') { const inner = compileList(argument); tests.push((el, scope) => !inner(el, scope)); }
      else if (pseudo === 'first-child') tests.push(el => !el.previousElementSibling);
      else if (pseudo === 'last-child') tests.push(el => !el.nextElementSibling);
      else if (pseudo === 'only-child') tests.push(el => !el.previousElementSibling && !el.nextElementSibling);
      else if (pseudo === 'empty') tests.push(el => !el.firstChild);
      else if (pseudo === 'scope') tests.push((el, scope) => el === scope);
      else throw new SyntaxError(`Unsupported selector :${pseudo} in the server DOM`);
      i += whole.length;
    } else throw new SyntaxError(`Unsupported selector: ${text}`);
  }
  return (element, scope) => tests.every(test => test(element, scope));
}

// ── Slow path: HTML parsing (innerHTML = …) ───────────────────────────────────
// A small, tolerant parser: elements, attributes, void and raw-text elements,
// comments and character references. No implied tags or error recovery beyond
// closing open elements: it is meant for markup that components write.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®', hellip: '…', mdash: '—', ndash: '–', laquo: '«', raquo: '»', euro: '€', times: '×' };
const decode = text => text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z][a-z0-9]*);/gi, (whole, ref) => {
  if (ref[0] === '#') return String.fromCodePoint(ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10));
  return ENTITIES[ref.toLowerCase()] ?? whole;
});

function parseInto(parent, html, context = parent) {
  const document = parent.ownerDocument ?? parent;
  const stack = [parent];
  let namespace = context.nodeType === ELEMENT && context.namespaceURI !== XHTML ? context.namespaceURI : XHTML;
  const top = () => stack[stack.length - 1];
  let i = 0;
  while (i < html.length) {
    if (html.startsWith('<!--', i)) {
      const end = html.indexOf('-->', i + 4);
      top().appendChild(document.createComment(html.slice(i + 4, end < 0 ? html.length : end)));
      i = end < 0 ? html.length : end + 3;
    } else if (html.startsWith('</', i)) {
      const end = html.indexOf('>', i);
      const name = html.slice(i + 2, end < 0 ? html.length : end).trim().toLowerCase();
      for (let s = stack.length - 1; s > 0; s--) {
        if (stack[s].localName.toLowerCase() === name) { stack.length = s; break; }
      }
      namespace = stack.length > 1 && top().namespaceURI !== XHTML && top().localName !== 'foreignObject' ? top().namespaceURI : XHTML;
      i = end < 0 ? html.length : end + 1;
    } else if (html[i] === '<' && /[a-zA-Z!]/.test(html[i + 1] ?? '')) {
      if (html[i + 1] === '!') { const end = html.indexOf('>', i); i = end < 0 ? html.length : end + 1; continue; } // doctype
      const m = /^<([a-zA-Z][\w:-]*)/.exec(html.slice(i));
      const name = m[1];
      let j = i + m[0].length;
      const attributes = [];
      let selfClosing = false;
      for (;;) {
        while (/\s/.test(html[j] ?? '')) j++;
        if (j >= html.length || html[j] === '>') { j++; break; }
        if (html[j] === '/' && html[j + 1] === '>') { selfClosing = true; j += 2; break; }
        const a = /^([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/.exec(html.slice(j));
        if (!a) { j++; continue; }
        attributes.push([a[1], decode(a[2] ?? a[3] ?? a[4] ?? '')]);
        j += a[0].length;
      }
      const lower = name.toLowerCase();
      const ns = lower === 'svg' ? SVG : lower === 'math' ? MATHML : namespace;
      const element = ns === XHTML ? document.createElement(lower) : document.createElementNS(ns, name);
      for (const [n, v] of attributes) {
        if (ns !== XHTML && n.startsWith('xlink:')) element.setAttributeNS('http://www.w3.org/1999/xlink', n, v);
        else element.setAttribute(n, v);
      }
      const container = lower === 'template' && element.content ? element.content : element;
      top().appendChild(element);
      i = j;
      if (ns === XHTML && RAW_TEXT.has(lower) || lower === 'textarea' || lower === 'title') {
        const close = html.toLowerCase().indexOf(`</${lower}`, i);
        const text = html.slice(i, close < 0 ? html.length : close);
        if (text) element.appendChild(document.createTextNode(RAW_TEXT.has(lower) ? text : decode(text)));
        const end = close < 0 ? html.length : html.indexOf('>', close);
        i = end < 0 ? html.length : end + 1;
      } else if (!selfClosing && !(ns === XHTML && VOID.has(lower))) {
        stack.push(container);
        if (ns !== XHTML && lower !== 'foreignobject') namespace = ns;
        else if (lower === 'foreignobject') namespace = XHTML;
      }
    } else {
      const next = html.indexOf('<', i + 1);
      const text = html.slice(i, next < 0 ? html.length : next);
      top().appendChild(document.createTextNode(decode(text)));
      i = next < 0 ? html.length : next;
    }
  }
}

/** A new, empty HTML document. */
export function createDocument() {
  return new Document();
}
