// SPDX-License-Identifier: MIT
// Incremental hydration.
//
// The component runs once, against the server's own nodes. While it runs
// (synchronously), hydrom patches the DOM's methods:
//
//   - document.createElement() and its relatives return the matching server node
//     instead of a new one: the next unclaimed node of the same kind, in page order;
//   - append(), insertBefore(), textContent = … and the other tree operations do
//     not touch the page: they build a lightweight picture of the tree the
//     component means to build;
//   - addEventListener() is recorded, and attached only once everything matched;
//   - form properties (value, checked, selected) are compared with the server's
//     defaults, so values a user typed before hydration are kept.
//
// Attribute writes go to the real nodes. They are only allowed to rewrite the
// value the server sent, which a MutationObserver (or, where its records are not
// available synchronously, patched attribute methods) confirms at the end.
//
// At the end, the picture is compared with the page. When they match, the
// component already holds the real nodes: there is nothing to rebind and no
// proxy. When anything differs, or the component throws, every attribute write
// is undone and the caller renders the component again instead.

export class ClaimFailed extends Error {
  constructor(reason) {
    super(reason);
    this.name = 'ClaimFailed';
  }
}

const ELEMENT = 1, TEXT = 3, COMMENT = 8, FRAGMENT = 11;
const XHTML = 'http://www.w3.org/1999/xhtml';
const EMPTY = [];
const isCustomElement = node => node.localName.includes('-');
const ignoredAttribute = (node, name) => name === 'open' && node.localName === 'details';

// Hooks for mount and server rendering (no pass): listeners are recorded for
// dispose() when mounting, and skipped on the server, where initial form values
// are also copied into attributes and shadow roots are noted for serialization.
let rendering = null;

// Server rendering: write initial form state into attributes so the HTML carries it.
function reflectFormValue(node, key, value) {
  const name = node.localName;
  if (key === 'checked' && name === 'input') node.toggleAttribute('checked', !!value);
  else if (key === 'selected' && name === 'option') node.toggleAttribute('selected', !!value);
  else if (key === 'value' && name === 'input' && !['password', 'file'].includes(String(node.type).toLowerCase())) node.setAttribute('value', String(value ?? ''));
  else if (key === 'value' && name === 'textarea') node.textContent = String(value ?? '');
  else if (key === 'value' && name === 'select') {
    for (const option of Array.from(node.options || node.querySelectorAll('option'))) option.toggleAttribute('selected', !!option.selected);
  }
}

// The active pass. Every patched method checks it first: with no pass, or for
// nodes outside the pass, the original method runs.
let pass = null;

function fail(reason) {
  pass.failed ??= reason;
  throw new ClaimFailed(reason);
}

// ── The picture of the intended tree ──────────────────────────────────────────
// While a parent's children are appended in the same order as the page has
// them (`sync`), nothing is stored: `at` follows the next server child and
// `count` says how many were appended. The first operation that leaves that
// order turns the confirmed part into a list (`children`: nodes, or strings for
// text the component did not create as nodes), which is compared in full at the end.

// Rare fields (written, shadow, host, fixed, fragment) are added when needed.
const newState = () => ({ parent: null, children: null, at: undefined, count: 0, sync: true });
const stateOf = node => pass.claimed.get(node);
// Text matched from strings (textContent, append('…')) is only remembered as used.
const isClaimed = node => pass.claimed.has(node) || (node.nodeType === TEXT && pass.texts.has(node));

function claim(node, state = newState()) {
  pass.claimed.set(node, state);
  return node;
}

// Leave page order: the children confirmed so far become the list.
function unsync(parent, state) {
  if (!state.sync) return state.children;
  state.sync = false;
  const list = [];
  if (state.at !== undefined) {
    for (let node = parent.firstChild; node !== state.at; node = node.nextSibling) {
      list.push(node.nodeType === TEXT && pass.texts.has(node) ? node.data : node);
    }
  }
  return state.children = list;
}

function detach(node) {
  const state = stateOf(node);
  const parent = state.parent;
  if (!parent) return;
  const parentState = stateOf(parent);
  const list = unsync(parent, parentState);
  const at = list.lastIndexOf(node);
  if (at >= 0) list.splice(at, 1);
  state.parent = null;
}

// Validates an argument of a tree operation on a claimed parent.
function checkInsertable(value) {
  if (value === null || typeof value !== 'object' || typeof value.nodeType !== 'number') return;
  if (!pass.claimed.has(value)) fail('a node that hydration did not claim was inserted into the hydrated tree');
}

// Appends while in page order: the value must be the next server child.
function appendInOrder(parent, parentState, value) {
  if (parentState.at === undefined) parentState.at = parent.firstChild;
  const real = parentState.at;
  if (typeof value === 'string') {
    if (value === '') { parentState.count++; return true; }
    if (real && real.nodeType === TEXT && real.data === value && !isClaimed(real)) {
      pass.texts.add(real);
      if (pass.cursor === real) pass.cursor = successor(real);
      parentState.at = real.nextSibling;
      parentState.count++;
      return true;
    }
    return false;
  }
  if (real !== value) return false;
  parentState.at = value.nextSibling;
  parentState.count++;
  return true;
}

// Inserts a node, a claimed fragment's children, or a text string at `index`
// (default: the end). Returns the index after the insertion.
function insertInto(parent, value, index, parentState = stateOf(parent)) {
  // Common case: appending the next server child of a parent still in page order.
  if (index === undefined && parentState.sync && value !== null && typeof value === 'object') {
    const state = pass.claimed.get(value);
    if (state !== undefined && state.parent === null && state.sync &&
        (parentState.at === undefined ? parent.firstChild : parentState.at) === value) {
      state.parent = parent;
      parentState.at = value.nextSibling;
      parentState.count++;
      return undefined;
    }
  }
  if (value === null || typeof value !== 'object') value = String(value);
  else {
    const state = stateOf(value);
    if (state.fragment) {
      const moved = state.children.splice(0);
      if (index === undefined) {
        for (const child of moved) { if (typeof child === 'object') stateOf(child).parent = null; insertInto(parent, child); }
        return undefined;
      }
      for (const child of moved) { if (typeof child === 'object') stateOf(child).parent = null; index = insertInto(parent, child, index); }
      return index;
    }
    if (state.parent) {
      if (state.children && state.children.length) {
        for (let ancestor = parent; ancestor; ancestor = stateOf(ancestor)?.parent) {
          if (ancestor === value) fail('a node was inserted into itself');
        }
      }
      // Moving within the same parent shifts the target index.
      if (state.parent === parent && index !== undefined) {
        const at = unsync(parent, parentState).lastIndexOf(value);
        if (at >= 0 && at < index) index--;
      }
      detach(value);
    } else if (state.children && state.children.length) {
      for (let ancestor = parent; ancestor; ancestor = stateOf(ancestor)?.parent) {
        if (ancestor === value) fail('a node was inserted into itself');
      }
    }
    state.parent = parent;
  }
  if (parentState.sync) {
    if ((index === undefined || index >= parentState.count) && appendInOrder(parent, parentState, value)) {
      return index === undefined ? undefined : parentState.count;
    }
    unsync(parent, parentState);
  }
  const list = parentState.children;
  if (index === undefined || index >= list.length) {
    list.push(value);
    return index === undefined ? undefined : list.length;
  }
  list.splice(index, 0, value);
  return index + 1;
}

function indexIn(parent, child) {
  const list = unsync(parent, stateOf(parent));
  const at = list.lastIndexOf(child);
  if (at < 0) fail('the reference node is not a child of this parent');
  return at;
}

function clearChildren(parent, state = stateOf(parent)) {
  if (state.sync && state.count === 0) return;
  const list = unsync(parent, state);
  for (const child of list) if (typeof child === 'object') stateOf(child).parent = null;
  state.children = [];
}

function setChildren(parent, values) {
  clearChildren(parent);
  for (let i = 0; i < values.length; i++) insertInto(parent, values[i]);
}

// textContent = … (and textarea.value): the content becomes one text, or nothing.
function textSetter(node, value, state = stateOf(node)) {
  const text = value == null ? '' : String(value);
  clearChildren(node, state);
  if (text !== '') insertInto(node, text, undefined, state);
  else if (state.sync && state.at === undefined) state.at = node.firstChild;
}

// Content that is already there and stays as it is (a hydrateRoot template,
// innerHTML that matched): claimed, and never offered to createElement().
function fixSubtree(node, parent) {
  const state = newState();
  state.fixed = true;
  state.parent = parent;
  claim(node, state);
  for (let child = node.firstChild; child; child = child.nextSibling) fixSubtree(child, node);
}

function adoptExisting(node, children) {
  clearChildren(node);
  const state = stateOf(node);
  for (const child of children) fixSubtree(child, node);
  if (state.sync) { state.at = null; state.count = children.length; }
  else state.children = children.slice();
}

// ── Claiming server nodes ─────────────────────────────────────────────────────
// A cursor walks the server tree in page order. createElement() takes the next
// unclaimed node of its kind; nodes the cursor passes on the way are set aside
// for later calls. Shadow roots come right after their host: an ordinary host's
// (and the root's) shadow root is part of the tree, a custom element's own
// shadow root belongs to the element.

function enterShadow(node) {
  const shadow = node.shadowRoot;
  if (!shadow) return null;
  // Remembered for the final check: such a host needs attachShadow() in the render.
  if (node === pass.root || !isCustomElement(node)) {
    pass.hosts.push(node);
    return shadow.firstChild ? shadow : null;
  }
  return null;
}

function successor(node) {
  if (node.nodeType === ELEMENT) {
    const shadow = enterShadow(node);
    if (shadow) return shadow.firstChild;
    const first = node.firstChild;
    if (first) return first;
  }
  for (;;) {
    if (node === pass.root) return null;
    const next = node.nextSibling;
    if (next) return next;
    const parent = node.parentNode;
    if (!parent) return null;
    if (parent.nodeType === FRAGMENT && parent.host) {
      // Shadow content done: continue with the host's light children.
      const host = parent.host;
      if (host.firstChild) return host.firstChild;
      node = host;
      continue;
    }
    node = parent;
  }
}

function park(node) {
  if (node.nodeType === ELEMENT) {
    let byName = pass.parkedElements.get(node.namespaceURI);
    if (!byName) pass.parkedElements.set(node.namespaceURI, byName = new Map());
    let queue = byName.get(node.localName);
    if (!queue) byName.set(node.localName, queue = { nodes: [], next: 0 });
    queue.nodes.push(node);
  } else if (node.nodeType === TEXT) pass.parkedTexts.nodes.push(node);
  else if (node.nodeType === COMMENT) pass.parkedComments.nodes.push(node);
}

function fromQueue(queue, data) {
  const { nodes } = queue;
  while (queue.next < nodes.length && isClaimed(nodes[queue.next])) queue.next++;
  for (let i = queue.next; i < nodes.length; i++) {
    const node = nodes[i];
    if (isClaimed(node) || (data !== undefined && node.data !== data)) continue;
    return node;
  }
  return null;
}

function scan(matches) {
  let node = pass.cursor;
  while (node) {
    const next = successor(node);
    if (!isClaimed(node)) {
      if (matches(node)) { pass.cursor = next; return node; }
      park(node);
    }
    node = next;
  }
  pass.cursor = null;
  return null;
}

function takeElement(namespace, localName) {
  if (pass.parkedElements.size) {
    const parked = pass.parkedElements.get(namespace)?.get(localName);
    const found = parked && fromQueue(parked);
    if (found) return claim(found);
  }
  const claimed = pass.claimed;
  let node = pass.cursor;
  while (node) {
    const next = successor(node);
    if (!claimed.has(node)) {
      if (node.nodeType === ELEMENT) {
        if (node.localName === localName && node.namespaceURI === namespace) {
          pass.cursor = next;
          return claim(node);
        }
        park(node);
      } else if (node.nodeType !== TEXT || !pass.texts.has(node)) park(node);
    }
    node = next;
  }
  pass.cursor = null;
  return fail(`no server <${localName}> is left to claim`);
}

function takeCharacterData(type, queue, data) {
  const found = fromQueue(queue, data) ?? scan(node => node.nodeType === type && node.data === data);
  if (!found) fail(`no server ${type === TEXT ? 'text' : 'comment'} ${JSON.stringify(data)} is left to claim`);
  return claim(found);
}

// ── Attribute writes ──────────────────────────────────────────────────────────
// Every write (for undo), and the first write of each attribute on a claimed
// element with the value the server sent (for the final check).

function noteWrite(element, name, original, namespace = null) {
  if (original !== undefined) pass.writes.push(element, name, namespace, original);
  const state = pass.claimed.get(element);
  if (!state) {
    if (pass.inside(element)) pass.foreign = true;
    return;
  }
  const written = state.written;
  if (!written) state.written = [name];
  else if (written.includes(name)) return;
  else written.push(name);
  if (original !== undefined) pass.firsts.push(element, name, namespace, original);
}

function noteText(node, original) {
  if (!pass.textOriginals.has(node)) pass.textOriginals.set(node, original);
}

function collectObserverRecords() {
  if (!pass.observer) return;
  const records = pass.observer.takeRecords();
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    if (record.type === 'attributes') noteWrite(record.target, record.attributeName, record.oldValue, record.attributeNamespace);
    else if (record.type === 'characterData') noteText(record.target, record.oldValue);
  }
}

// ── The final check ───────────────────────────────────────────────────────────

const localNameOf = name => { const colon = name.indexOf(':'); return colon < 0 ? name : name.slice(colon + 1); };

function verifyAttributes(element, state) {
  const written = state.written;
  if (!written && !element.hasAttributes()) return;
  if (isCustomElement(element)) return;
  if (!written) {
    for (const name of element.getAttributeNames()) {
      if (!ignoredAttribute(element, name)) fail(`<${element.localName}> has a ${name} attribute that the render did not set`);
    }
    return;
  }
  const names = element.getAttributeNames();
  let present = 0;
  for (let i = 0; i < written.length; i++) if (element.hasAttribute(written[i])) present++;
  if (present === names.length) return;
  for (const name of names) {
    if (ignoredAttribute(element, name)) continue;
    if (!written.includes(name) && !written.includes(localNameOf(name))) fail(`<${element.localName}> has a ${name} attribute that the render did not set`);
  }
}

// Text nodes are matched within one parent, so a used one belongs to it.
const ownText = (parent, text) => text.parentNode === parent;

// Full comparison of a parent's intended children with its server children.
function verifyChildren(parent, state) {
  const wanted = state.children ?? EMPTY;
  let real = parent.firstChild;
  const where = () => parent.localName ? `<${parent.localName}>` : 'the shadow root';
  for (let i = 0; i < wanted.length; i++) {
    const item = wanted[i];
    if (typeof item === 'string') {
      // Adjacent strings become one text node in parsed HTML.
      let text = item;
      while (i + 1 < wanted.length && typeof wanted[i + 1] === 'string') text += wanted[++i];
      if (text === '') continue;
      // Server text that is ours (matched while appending) or not used yet.
      if (!real || real.nodeType !== TEXT || real.data !== text || pass.claimed.has(real) ||
          (pass.texts.has(real) && !ownText(parent, real))) {
        fail(`expected the text ${JSON.stringify(text)} in ${where()}`);
      }
      pass.texts.add(real);
      real = real.nextSibling;
      continue;
    }
    if (item !== real) fail(`the server tree has a different node where ${where()} expects ${item.nodeName}`);
    real = real.nextSibling;
  }
  if (real) fail(`${where()} has server content that the render did not create`);
}

function verifyAll() {
  pass.claimed.forEach(verifyClaimed);
  for (const host of pass.hosts) {
    if (!stateOf(host)?.shadow) fail(`<${host.localName}> has a shadow root that the render did not attach`);
  }
  verifyWrites();
}

function verifyClaimed(state, node) {
  const root = pass.root;
  {
    if (state.fixed) return;
    if (state.fragment) {
      if (state.children && state.children.length) fail('a document fragment was filled but never inserted');
      return;
    }
    if (!state.parent && node !== root && !state.host) fail(`a ${node.nodeName.toLowerCase()} was created but never inserted`);
    const type = node.nodeType;
    if (type === ELEMENT) verifyAttributes(node, state);
    if (type === ELEMENT || type === FRAGMENT) {
      if (state.sync) {
        // In page order: complete when no server child is left over.
        const at = state.at === undefined ? node.firstChild : state.at;
        if (at !== null) fail(`${node.localName ? '<' + node.localName + '>' : 'the shadow root'} has server content that the render did not create`);
      } else verifyChildren(node, state);
    }
  }
}

function verifyWrites() {
  for (let i = 0; i < pass.firsts.length; i += 4) {
    const element = pass.firsts[i], name = pass.firsts[i + 1], namespace = pass.firsts[i + 2], original = pass.firsts[i + 3];
    if (ignoredAttribute(element, name)) continue;
    const now = namespace ? element.getAttributeNS(namespace, name) : element.getAttribute(name);
    if (now !== original) {
      fail(`<${element.localName}> ${name}: the server sent ${original === null ? 'nothing' : JSON.stringify(original)}, the render wrote ${now === null ? 'nothing' : JSON.stringify(now)}`);
    }
  }
  for (const [node, original] of pass.textOriginals) {
    if (node.data !== original) fail(`text changed from ${JSON.stringify(original)} to ${JSON.stringify(node.data)}`);
  }
}

// Structural comparison of two subtrees (innerHTML assigned during render).
function sameTree(a, b) {
  if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName) return false;
  if (a.nodeType === TEXT || a.nodeType === COMMENT) return a.data === b.data;
  if (a.nodeType === ELEMENT) {
    const names = a.getAttributeNames();
    if (names.length !== b.getAttributeNames().length) return false;
    for (const name of names) if (a.getAttribute(name) !== b.getAttribute(name)) return false;
  }
  let x = a.firstChild, y = b.firstChild;
  for (; x && y; x = x.nextSibling, y = y.nextSibling) if (!sameTree(x, y)) return false;
  return !x && !y;
}

// ── Patches ───────────────────────────────────────────────────────────────────
// Built once per DOM implementation (browser realm, LinkeDOM…), installed for
// the duration of one pass.

const anyClaimed = values => {
  for (const value of values) if (value !== null && typeof value === 'object' && pass.claimed.has(value)) return true;
  return false;
};

function parentMethod(original, operation) {
  return function (a, b) {
    const count = arguments.length;
    if (pass === null) return count < 3 ? (count === 2 ? original.call(this, a, b) : count === 1 ? original.call(this, a) : original.call(this)) : original.apply(this, arguments);
    const values = count === 1 ? [a] : count === 2 ? [a, b] : Array.prototype.slice.call(arguments);
    const state = pass.claimed.get(this);
    if (state === undefined) {
      if (anyClaimed(values)) fail('a hydrated node was moved outside the hydrated tree');
      return original.apply(this, values);
    }
    for (let i = 0; i < values.length; i++) checkInsertable(values[i]);
    return operation(this, values, state);
  };
}

function childMethod(original, operation) {
  return function () {
    if (pass === null) return original.apply(this, arguments);
    const values = Array.prototype.slice.call(arguments);
    if (!pass.claimed.has(this)) {
      if (anyClaimed(values)) fail('a hydrated node was moved outside the hydrated tree');
      return original.apply(this, values);
    }
    for (const value of values) checkInsertable(value);
    return operation(this, values);
  };
}

function buildPatches(samples) {
  const { document, element: htmlElement, svgElement, fragment, text, input, textarea, option, select, useObserver } = samples;
  const patches = new Map();
  const owner = (object, key) => {
    for (let proto = object; proto; proto = Object.getPrototypeOf(proto)) {
      const descriptor = Object.getOwnPropertyDescriptor(proto, key);
      if (descriptor) return [proto, descriptor];
    }
    return null;
  };
  // Element-level patches are taken from an HTML and an SVG element: some DOM
  // implementations (LinkeDOM) override setAttribute or className for SVG.
  const ELEMENTS = Symbol('elements');
  const element = { [ELEMENTS]: [htmlElement, svgElement] };
  const each = (object, fn) => object && object[ELEMENTS] ? object[ELEMENTS].forEach(fn) : fn(object);
  const method = (target, key, make) => each(target, object => methodFor(object, key, make));
  const setter = (target, key, make, attribute) => each(target, object => setterFor(object, key, make, attribute));
  const getter = (target, key, make) => each(target, object => getterFor(object, key, make));
  const methodFor = (object, key, make) => {
    const found = owner(object, key);
    if (!found || typeof found[1].value !== 'function') return;
    const [proto, descriptor] = found;
    const id = proto;
    let byKey = patches.get(id);
    if (!byKey) patches.set(id, byKey = new Map());
    if (byKey.has(key)) return;
    byKey.set(key, { original: descriptor, patched: { ...descriptor, value: make(descriptor.value) } });
  };
  const setterFor = (object, key, make, attribute) => {
    let found = owner(object, key);
    if (!found && attribute) {
      // Missing in this DOM implementation (LinkeDOM's input.checked): a
      // stand-in tied to the attribute, as in browsers, while installed.
      const proto = Object.getPrototypeOf(object);
      found = [proto, { configurable: true, enumerable: true, get() { return this.hasAttribute(attribute); }, set(value) { this.toggleAttribute(attribute, !!value); } }, true];
    }
    if (!found || typeof found[1].set !== 'function') return;
    const [proto, descriptor] = found;
    let byKey = patches.get(proto);
    if (!byKey) patches.set(proto, byKey = new Map());
    if (byKey.has(key)) return;
    byKey.set(key, { original: found[2] ? undefined : descriptor, patched: { ...descriptor, set: make(descriptor.set, descriptor.get) } });
  };
  const getterFor = (object, key, make) => {
    const found = owner(object, key);
    if (!found || typeof found[1].get !== 'function') return;
    const [proto, descriptor] = found;
    let byKey = patches.get(proto);
    if (!byKey) patches.set(proto, byKey = new Map());
    if (byKey.has(key)) return;
    byKey.set(key, { original: descriptor, patched: { ...descriptor, get: make(descriptor.get) } });
  };

  // Creation: hand out the server's nodes.
  // In an HTML document, createElement() lowercases the name and uses the HTML namespace.
  method(document, 'createElement', original => function (name, options) {
    if (pass === null || this !== pass.document) return original.call(this, name, options);
    const local = String(name);
    if (!pass.html) return takeElement(this.documentElement?.namespaceURI ?? null, local);
    const lower = local.toLowerCase();
    // Common case: the cursor is on it, and no node was set aside.
    const node = pass.cursor;
    if (node !== null && node.localName === lower && pass.parkedElements.size === 0 && node.namespaceURI === XHTML && !pass.claimed.has(node)) {
      pass.cursor = successor(node);
      return claim(node);
    }
    return takeElement(XHTML, lower);
  });
  method(document, 'createElementNS', original => function (namespace, name, options) {
    if (pass === null || this !== pass.document) return original.call(this, namespace, name, options);
    const qualified = String(name);
    return takeElement(namespace === '' ? null : namespace, qualified.slice(qualified.indexOf(':') + 1));
  });
  method(document, 'createTextNode', original => function (data) {
    if (pass === null || this !== pass.document) return original.call(this, data);
    return takeCharacterData(TEXT, pass.parkedTexts, String(data));
  });
  method(document, 'createComment', original => function (data) {
    if (pass === null || this !== pass.document) return original.call(this, data);
    return takeCharacterData(COMMENT, pass.parkedComments, String(data));
  });
  method(document, 'createDocumentFragment', original => function () {
    const created = original.call(this);
    if (pass !== null && this === pass.document) { const state = newState(); state.fragment = true; state.sync = false; state.children = []; claim(created, state); }
    return created;
  });

  // Tree operations on claimed nodes only update the picture.
  for (const object of [element, fragment]) {
    method(object, 'append', original => parentMethod(original, (parent, values, state) => { for (let i = 0; i < values.length; i++) insertInto(parent, values[i], undefined, state); }));
    method(object, 'prepend', original => parentMethod(original, (parent, values) => { let i = 0; for (const v of values) i = insertInto(parent, v, i); }));
    method(object, 'replaceChildren', original => parentMethod(original, (parent, values) => setChildren(parent, values)));
  }
  method(element, 'appendChild', original => parentMethod(original, (parent, values, state) => { insertInto(parent, values[0], undefined, state); return values[0]; }));
  method(element, 'insertBefore', original => parentMethod(original, (parent, [child, reference]) => {
    if (reference == null) insertInto(parent, child);
    else insertInto(parent, child, indexIn(parent, reference));
    return child;
  }));
  method(element, 'replaceChild', original => parentMethod(original, (parent, [child, old]) => {
    const at = indexIn(parent, old);
    detach(old);
    insertInto(parent, child, Math.min(at, stateOf(parent).children.length));
    return old;
  }));
  method(element, 'removeChild', original => parentMethod(original, (parent, [child]) => {
    indexIn(parent, child);
    detach(child);
    return child;
  }));
  for (const object of [element, text]) {
    method(object, 'before', original => childMethod(original, (node, values) => {
      const parent = stateOf(node).parent;
      if (!parent) return;
      let i = indexIn(parent, node);
      for (const v of values) i = insertInto(parent, v, i);
    }));
    method(object, 'after', original => childMethod(original, (node, values) => {
      const parent = stateOf(node).parent;
      if (!parent) return;
      let i = indexIn(parent, node) + 1;
      for (const v of values) i = insertInto(parent, v, i);
    }));
    method(object, 'replaceWith', original => childMethod(original, (node, values) => {
      const parent = stateOf(node).parent;
      if (!parent) return;
      let i = indexIn(parent, node);
      detach(node);
      for (const v of values) i = insertInto(parent, v, i);
    }));
    method(object, 'remove', original => childMethod(original, node => { detach(node); }));
  }
  method(element, 'insertAdjacentElement', original => function (where, node) {
    if (pass === null || (!pass.claimed.has(this) && !pass.claimed.has(node))) return original.call(this, where, node);
    checkInsertable(node);
    const position = String(where).toLowerCase();
    if (position === 'beforebegin') this.before(node);
    else if (position === 'afterbegin') this.prepend(node);
    else if (position === 'beforeend') this.append(node);
    else if (position === 'afterend') this.after(node);
    return node;
  });
  method(element, 'insertAdjacentText', original => function (where, data) {
    if (pass === null || !pass.claimed.has(this)) return original.call(this, where, data);
    const position = String(where).toLowerCase();
    if (position === 'beforebegin') this.before(String(data));
    else if (position === 'afterbegin') this.prepend(String(data));
    else if (position === 'beforeend') this.append(String(data));
    else if (position === 'afterend') this.after(String(data));
  });
  for (const key of ['insertAdjacentHTML', 'setHTMLUnsafe']) {
    method(element, key, original => function (...args) {
      if (pass !== null && pass.claimed.has(this)) fail(`${key}() is not supported by incremental hydration`);
      return original.apply(this, args);
    });
  }
  setter(element, 'outerHTML', original => function (value) {
    if (pass !== null && pass.claimed.has(this)) fail('outerHTML is not supported by incremental hydration');
    return original.call(this, value);
  });

  // Content replacement.
  for (const object of [element, fragment]) {
    setter(object, 'textContent', original => function (value) {
      if (pass === null) return original.call(this, value);
      const state = pass.claimed.get(this);
      if (state === undefined) return original.call(this, value);
      textSetter(this, value, state);
    });
  }
  setter(text, 'textContent', original => function (value) {
    if (pass !== null && pass.claimed.has(this) && !pass.observer) noteText(this, this.data);
    return original.call(this, value);
  });
  setter(element, 'innerText', original => function (value) {
    if (pass === null || !pass.claimed.has(this)) return original.call(this, value);
    const string = value == null ? '' : String(value);
    if (/[\r\n]/.test(string)) fail('innerText with line breaks is not supported by incremental hydration');
    textSetter(this, string);
  });
  setter(element, 'innerHTML', original => function (value) {
    if (pass === null || !pass.claimed.has(this)) return original.call(this, value);
    const template = pass.createTemplate();
    original.call(template, value == null ? '' : String(value));
    const parsed = template.content ?? template;
    let x = parsed.firstChild, y = this.firstChild;
    const children = [];
    for (; x && y; x = x.nextSibling, y = y.nextSibling) {
      if (!sameTree(x, y) || pass.claimed.has(y)) fail('innerHTML does not match the server content');
      children.push(y);
    }
    if (x || y) fail('innerHTML does not match the server content');
    adoptExisting(this, children);
  });

  // Shadow roots: the browser built them from <template shadowrootmode>.
  method(element, 'attachShadow', original => function (init) {
    if (pass === null) {
      const shadowRoot = original.call(this, init);
      if (rendering !== null && rendering.ssr) {
        rendering.shadows.set(this, { root: shadowRoot, init: { mode: init?.mode, delegatesFocus: !!init?.delegatesFocus, clonable: !!init?.clonable, serializable: !!init?.serializable } });
      }
      return shadowRoot;
    }
    if (!pass.claimed.has(this)) return original.call(this, init);
    const existing = this.shadowRoot;
    if (init?.mode !== 'open') fail('closed shadow roots cannot be hydrated, use mode "open"');
    if (!existing) fail(`<${this.localName}> has no shadow root in the server HTML (was it inserted with innerHTML?)`);
    if (!!init?.delegatesFocus !== !!existing.delegatesFocus) fail('delegatesFocus differs from the server shadow root');
    if (pass.claimed.has(existing)) fail('attachShadow() was called twice');
    const shadowState = newState();
    shadowState.host = this;
    claim(existing, shadowState);
    stateOf(this).shadow = existing;
    pass.observe(existing);
    return existing;
  });

  // Listeners: recorded now, attached when hydration succeeds.
  method(element, 'addEventListener', original => function (type, listener, options) {
    if (pass === null) {
      if (rendering === null) return original.call(this, type, listener, options);
      if (rendering.ssr) return;
      original.call(this, type, listener, options);
      if (listener != null) rendering.listeners.push({ target: this, type: String(type), listener, options });
      return;
    }
    if (!pass.claimed.has(this)) return original.call(this, type, listener, options);
    if (listener == null) return;
    pass.listeners.push({ target: this, type: String(type), listener, options });
  });
  const withoutListener = (records, target, type, listener, options) => {
    const capture = typeof options === 'boolean' ? options : !!options?.capture;
    return records.filter(r => !(r.target === target && r.type === String(type) && r.listener === listener &&
      (typeof r.options === 'boolean' ? r.options : !!r.options?.capture) === capture));
  };
  method(element, 'removeEventListener', original => function (type, listener, options) {
    if (pass === null) {
      if (rendering === null) return original.call(this, type, listener, options);
      if (rendering.ssr) return;
      rendering.listeners = withoutListener(rendering.listeners, this, type, listener, options);
      return original.call(this, type, listener, options);
    }
    if (!pass.claimed.has(this)) return original.call(this, type, listener, options);
    pass.listeners = withoutListener(pass.listeners, this, type, listener, options);
  });

  // Form state: compared with the server's defaults, never written, so that a
  // value typed (or a box ticked) before hydration is kept.
  setter(input, 'value', original => function (value) {
    if (pass === null) {
      const result = original.call(this, value);
      if (rendering !== null && rendering.ssr) reflectFormValue(this, 'value', value);
      return result;
    }
    if (!pass.claimed.has(this)) return original.call(this, value);
    const type = String(this.type).toLowerCase();
    if (type === 'password' || type === 'file') return;
    noteWrite(this, 'value');
    if ((this.getAttribute('value') ?? '') !== String(value ?? '')) fail(`<input> value: the server sent ${JSON.stringify(this.getAttribute('value') ?? '')}, the render set ${JSON.stringify(String(value ?? ''))}`);
  });
  setter(input, 'checked', original => function (value) {
    if (pass === null) {
      const result = original.call(this, value);
      if (rendering !== null && rendering.ssr) reflectFormValue(this, 'checked', value);
      return result;
    }
    if (!pass.claimed.has(this)) return original.call(this, value);
    noteWrite(this, 'checked');
    if (this.hasAttribute('checked') !== !!value) fail('<input> checked differs from the server');
  }, 'checked');
  setter(textarea, 'value', original => function (value) {
    if (pass === null) {
      const result = original.call(this, value);
      if (rendering !== null && rendering.ssr) reflectFormValue(this, 'value', value);
      return result;
    }
    if (!pass.claimed.has(this)) return original.call(this, value);
    textSetter(this, value);
  });
  setter(option, 'selected', original => function (value) {
    if (pass === null) {
      const result = original.call(this, value);
      if (rendering !== null && rendering.ssr) reflectFormValue(this, 'selected', value);
      return result;
    }
    if (!pass.claimed.has(this)) return original.call(this, value);
    noteWrite(this, 'selected');
    if (this.hasAttribute('selected') !== !!value) fail('<option> selected differs from the server');
  }, 'selected');
  setter(select, 'value', original => function (value) {
    if (pass === null) {
      const result = original.call(this, value);
      if (rendering !== null && rendering.ssr) reflectFormValue(this, 'value', value);
      return result;
    }
    if (!pass.claimed.has(this)) return original.call(this, value);
    for (const option of this.querySelectorAll('option')) {
      if (pass.claimed.has(option)) noteWrite(option, 'selected');
      if (option.hasAttribute('selected') !== (option.value === String(value))) fail('<select> value differs from the server');
    }
  });

  // Writing a string the attribute already holds changes nothing: the write is
  // skipped, so the browser makes no mutation record, and it is noted as written
  // after the observer's records (pass.skipped), which keeps the order of writes.
  // Anything else (other values, names that are not plain ASCII, elements with an
  // attributeChangedCallback, which are told about every write) goes to the node.
  const PLAIN_NAME = /^[A-Za-z][A-Za-z0-9_.-]*$/;
  const unchanged = (node, name, value) => {
    if (typeof value !== 'string' || typeof node.attributeChangedCallback === 'function' ||
        node.namespaceURI !== XHTML || !pass.claimed.has(node) || node.getAttribute(name) !== value) return false;
    pass.skipped.push(node, name);
    return true;
  };
  if (useObserver) {
    setter(element, 'className', original => function (value) {
      if (pass === null || !unchanged(this, 'class', value)) original.call(this, value);
    });
    method(element, 'setAttribute', original => function (name, value) {
      if (pass === null || !pass.html || arguments.length < 2 || typeof name !== 'string' || !PLAIN_NAME.test(name) ||
          !unchanged(this, name.toLowerCase(), value)) return original.apply(this, arguments);
    });
  }

  // Where a MutationObserver cannot report writes synchronously (LinkeDOM), the
  // attribute methods themselves record them.
  if (!useObserver) {
    const before = (node, name) => {
      if (pass !== null && (pass.claimed.has(node) || pass.inside(node))) noteWrite(node, name, node.getAttribute(name));
    };
    method(element, 'setAttribute', original => function (name, value) { before(this, String(name).toLowerCase()); return original.call(this, name, value); });
    method(element, 'setAttributeNS', original => function (namespace, name, value) {
      if (pass !== null && (pass.claimed.has(this) || pass.inside(this))) {
        const local = localNameOf(String(name));
        noteWrite(this, local, this.getAttributeNS(namespace, local), namespace);
      }
      return original.call(this, namespace, name, value);
    });
    method(element, 'removeAttribute', original => function (name) { before(this, String(name).toLowerCase()); return original.call(this, name); });
    method(element, 'toggleAttribute', original => function (name, force) { before(this, String(name).toLowerCase()); return original.call(this, name, force); });
    method(element, 'setAttributeNode', original => function (attr) { before(this, attr.name); return original.call(this, attr); });
    setter(element, 'className', original => function (value) { before(this, 'class'); return original.call(this, value); });
    const owners = new WeakMap();
    getter(element, 'classList', original => function () {
      const list = original.call(this);
      if (pass !== null) owners.set(list, this);
      return list;
    });
    const tokens = htmlElement.classList;
    for (const key of ['add', 'remove', 'toggle', 'replace']) {
      method(tokens, key, original => function (...args) {
        const owner = owners.get(this);
        if (owner) before(owner, 'class');
        return original.apply(this, args);
      });
    }
    setter(text, 'data', original => function (value) {
      if (pass !== null && pass.claimed.has(this)) noteText(this, this.data);
      return original.call(this, value);
    });
    setter(text, 'nodeValue', original => function (value) {
      if (pass !== null && pass.claimed.has(this)) noteText(this, this.data);
      return original.call(this, value);
    });
  }

  const FORM = new Set([input, textarea, option, select].map(sample => Object.getPrototypeOf(sample)));
  const groupOf = (proto, key) => key === 'addEventListener' || key === 'removeEventListener' ? 'listeners'
    : key === 'attachShadow' ? 'shadow'
    : ['value', 'checked', 'selected'].includes(key) && [...FORM].some(p => p === proto || p.isPrototypeOf?.(proto) || proto.isPrototypeOf?.(p)) ? 'form'
    : 'hydrate';
  const list = [];
  for (const [proto, byKey] of patches) for (const [key, entry] of byKey) {
    list.push({ proto, key, original: entry.original, patched: entry.patched, group: groupOf(proto, key), installed: false });
  }
  return list;
}

// One patch set per DOM implementation, keyed by its Node prototype.
const realms = new WeakMap();

function realmFor(document) {
  const element = document.createElement('div');
  const nodePrototype = Object.getPrototypeOf(Object.getPrototypeOf(Object.getPrototypeOf(element)));
  let realm = realms.get(nodePrototype);
  if (realm) return realm;
  const window = document.defaultView;
  const Observer = window?.MutationObserver ?? globalThis.MutationObserver;
  // A MutationObserver is only useful if takeRecords() returns writes on
  // descendants right away (LinkeDOM's ignores subtree).
  let useObserver = false;
  if (typeof Observer === 'function') {
    try {
      const parent = document.createElement('div');
      const child = document.createElement('span');
      parent.appendChild(child);
      const probe = new Observer(() => {});
      probe.observe(parent, { subtree: true, attributes: true });
      child.setAttribute('data-probe', '');
      useObserver = probe.takeRecords().length > 0;
      probe.disconnect();
    } catch (_) { useObserver = false; }
  }
  const samples = {
    document,
    element,
    svgElement: document.createElementNS('http://www.w3.org/2000/svg', 'g'),
    fragment: document.createDocumentFragment(),
    text: document.createTextNode(''),
    input: document.createElement('input'),
    textarea: document.createElement('textarea'),
    option: document.createElement('option'),
    select: document.createElement('select'),
    useObserver
  };
  const createElement = document.createElement;
  realm = { patches: buildPatches(samples), useObserver, Observer, createElement };
  realms.set(nodePrototype, realm);
  return realm;
}

const ALL = ['listeners', 'shadow', 'form', 'hydrate'];
const SSR = ['listeners', 'shadow', 'form'];
const MOUNT = ['listeners'];

// Patches stay installed until the current task ends, so that several renders
// in one task (islands) share them: installing and removing them changes the
// DOM prototypes, which makes the engine drop optimized code.
function ensureInstalled(realm, groups) {
  let changed = false;
  for (const entry of realm.patches) {
    if (!entry.installed && groups.includes(entry.group)) {
      Object.defineProperty(entry.proto, entry.key, entry.patched);
      entry.installed = changed = true;
    }
  }
  if (changed && !realm.removal) {
    realm.removal = true;
    queueMicrotask(() => {
      realm.removal = false;
      if (pass !== null || rendering !== null) return;
      for (const entry of realm.patches) {
        if (!entry.installed) continue;
        if (entry.original) Object.defineProperty(entry.proto, entry.key, entry.original);
        else delete entry.proto[entry.key];
        entry.installed = false;
      }
    });
  }
}

/**
 * Runs `run` with the hooks for mounting ('mount': listeners recorded for
 * dispose) or server rendering ('ssr': listeners skipped, form values reflected
 * into attributes, shadow roots noted). Returns { result, listeners, shadows }.
 */
export function renderWith(document, kind, run) {
  const realm = realmFor(document);
  ensureInstalled(realm, kind === 'ssr' ? SSR : MOUNT);
  const previous = rendering;
  const hooks = rendering = { ssr: kind === 'ssr', listeners: [], shadows: new Map() };
  try {
    const result = run();
    return { result, listeners: hooks.listeners, shadows: hooks.shadows };
  } finally {
    rendering = previous;
  }
}

/**
 * Runs `render` against the server nodes under `root`.
 * - component: true when render() returns the root element (component API);
 *   false when render() fills `root` (root-render API).
 * - keepChildren: the root's current children are pre-existing content.
 * Returns the recorded listeners; throws ClaimFailed (with everything undone).
 */
export function claimTree({ root, component, keepChildren, render }) {
  if (pass !== null) throw new ClaimFailed('a hydration is already running');
  const document = root.ownerDocument;
  const realm = realmFor(document);
  const observer = realm.useObserver ? new realm.Observer(() => {}) : null;
  const options = { subtree: true, attributes: true, attributeOldValue: true, characterData: true, characterDataOldValue: true };
  const state = {
    document,
    html: document.documentElement?.namespaceURI === XHTML || document.contentType === 'text/html',
    root,
    claimed: new Map(),
    texts: new Set(),
    hosts: [],
    cursor: null,
    parkedElements: new Map(),
    parkedTexts: { nodes: [], next: 0 },
    parkedComments: { nodes: [], next: 0 },
    listeners: [],
    writes: [],
    skipped: [],
    firsts: [],
    textOriginals: new Map(),
    failed: null,
    foreign: false,
    observer,
    observe: node => observer?.observe(node, options),
    inside: node => node === root || (typeof root.contains === 'function' && root.contains(node)),
    createTemplate: () => realm.createElement.call(document, 'template')
  };
  pass = state;
  let result;
  ensureInstalled(realm, ALL);
  try {
    if (component) state.cursor = root;
    else {
      claim(root);
      if (keepChildren) {
        const children = [];
        for (let child = root.firstChild; child; child = child.nextSibling) children.push(child);
        adoptExisting(root, children);
      }
      state.cursor = successor(root);
    }
    state.observe(root);
    try { result = render(); } catch (error) {
      if (error instanceof ClaimFailed) throw error;
      fail(`the render threw during incremental hydration: ${error?.message ?? error}`);
    }
    if (result && typeof result.then === 'function') fail('the render is asynchronous');
    if (component && result !== root) fail('the component did not return the server root element');
    if (state.failed) throw new ClaimFailed(state.failed);
    collectObserverRecords();
    for (let i = 0; i < state.skipped.length; i += 2) noteWrite(state.skipped[i], state.skipped[i + 1]);
    if (state.foreign) fail('the render changed server nodes it did not create');
    if (stateOf(root).parent) fail('the root element was inserted somewhere');
    verifyAll();
    return { listeners: state.listeners };
  } catch (error) {
    try { collectObserverRecords(); } catch (_) { /* undo what is known */ }
    observer?.disconnect();
    pass = null;
    undo(state);
    throw error instanceof ClaimFailed ? error : new ClaimFailed(String(error?.message ?? error));
  } finally {
    if (pass === state) {
      observer?.disconnect();
      pass = null;
    }
  }
}

// Put back every attribute and text value the pass changed, newest first.
function undo(state) {
  const writes = state.writes;
  for (let i = writes.length - 4; i >= 0; i -= 4) {
    const element = writes[i], name = writes[i + 1], namespace = writes[i + 2], original = writes[i + 3];
    const now = namespace ? element.getAttributeNS(namespace, name) : element.getAttribute(name);
    if (now === original) continue;
    if (namespace) {
      if (original === null) element.removeAttributeNS(namespace, name);
      else element.setAttributeNS(namespace, name, original);
    } else if (original === null) element.removeAttribute(name);
    else element.setAttribute(name, original);
  }
  for (const [node, original] of state.textOriginals) if (node.data !== original) node.data = original;
}

// In a browser, install the patches as soon as hydrom loads, before the page's
// own code warms up the engine's caches on the unpatched DOM prototypes. They
// are removed when the current task ends, as usual.
if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
  try { ensureInstalled(realmFor(document), ALL); } catch (_) { /* hydrate() installs them later */ }
}
