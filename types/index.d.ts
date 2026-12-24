// SPDX-License-Identifier: MIT

export declare const VERSION: string;

/** Thrown by hydrate() when the rendered structure differs from the existing DOM. Nothing is changed. */
export declare class HydrationMismatch extends Error {
  readonly name: 'HydrationMismatch';
  /** Child-index path from the root, e.g. `$/0/2`. */
  readonly path: string;
  readonly expected: string;
  readonly actual: string;
  constructor(path: string, expected: string, actual: string);
}

/** Information passed to an onMount callback, in the browser only. */
export interface MountInfo {
  /** The real (unscoped) document. */
  document: Document;
  /** The real root element of the component. */
  root: Element;
  window: (Window & typeof globalThis) | null;
}
/** Returned from onMount to run on dispose(). */
export type Cleanup = () => void;
export type OnMount = (callback: (info: MountInfo) => void | Cleanup) => void;
/** Unwraps a component node to the real DOM node. Throws before mount. */
export type Native = <T extends Node>(node: T) => T;

export interface ComponentTools {
  onMount: OnMount;
  native: Native;
}

/**
 * A component: plain DOM code that builds and returns one unattached root element.
 * `document` is a scoped facade: create nodes, and query only inside the component.
 * It must render synchronously and produce the same structure on server and client.
 */
export type Component<P = any, R extends Element = Element> =
  (document: Document, props: P, tools: ComponentTools) => R;

/** Starts an effect scope around a render and returns its stop function (e.g. alien-signals effectScope). */
export type Scope = (run: () => void) => () => void;

export interface Handle<R extends Element = Element> {
  /** The live root element. After hydrate() this is the server-rendered element. */
  root: R;
  /** Remove listeners, run onMount cleanups and stop the scope. */
  dispose(): void;
}

/**
 * How hydration attaches to the server HTML.
 * - 'incremental': the component runs once against the server's own nodes,
 *   with the DOM's methods patched for that run. No proxies.
 * - 'exact': the component replays into a draft through node proxies, which
 *   are then rebound to the server nodes.
 * - 'auto' (default): incremental, falling back to exact when the component
 *   reads back its own unfinished DOM or the HTML differs.
 */
export type HydrationStrategy = 'auto' | 'incremental' | 'exact';

export interface HydrationHandle<R extends Element = Element> extends Handle<R> {
  /** The strategy that hydrated this root. */
  strategy: 'incremental' | 'exact';
}

export interface HydrateOrMountHandle<R extends Element = Element> extends Handle<R> {
  mode: 'hydrated' | 'mounted';
  mismatch: HydrationMismatch | null;
}

/** Render a component to HTML with an injected DOM document (for example LinkeDOM). */
export declare function renderToString<P>(
  component: Component<P>,
  options: { document: Document; props?: P; scope?: Scope }
): string;

/** Render a component in the browser and append it to `target`, or replace `target`. */
export declare function mount<P, R extends Element>(
  target: Element,
  component: Component<P, R>,
  props?: P,
  options?: { scope?: Scope; replace?: boolean }
): Handle<R>;

/** Attach a component to server-rendered HTML whose root element is `root`. */
export declare function hydrate<P>(
  root: Element,
  component: Component<P>,
  props?: P,
  options?: { scope?: Scope; strategy?: HydrationStrategy }
): HydrationHandle;

/** Hydrate if the HTML matches; otherwise replace it with a fresh mount. */
export declare function hydrateOrMount<P>(
  root: Element,
  component: Component<P>,
  props?: P,
  options?: { scope?: Scope; strategy?: HydrationStrategy; onMismatch?: (error: HydrationMismatch) => void }
): HydrateOrMountHandle;

/** Context of a root render: like ComponentTools plus the root element to fill. */
export interface RootContext extends ComponentTools {
  document: Document;
  root: Element;
}
/** Fills a root element you provide instead of returning a new one. */
export type RootRender<P = any, T = unknown> = (context: RootContext, props: P) => T;

export interface RootHandle<T = unknown> extends Handle {
  /** Whatever the render function returned. */
  result: T;
}

/** Render into `root` (default: a new <div>) and return root.outerHTML. */
export declare function renderRootToString<P>(
  render: RootRender<P>,
  options: { document: Document; root?: Element; props?: P; scope?: Scope }
): string;

/** Render live into an element you own. */
export declare function mountRoot<P, T>(
  root: Element,
  render: RootRender<P, T>,
  props?: P,
  options?: { scope?: Scope }
): RootHandle<T>;

/** Hydrate server HTML inside `root`. */
export declare function hydrateRoot<P, T>(
  root: Element,
  render: RootRender<P, T>,
  props?: P,
  options?: { template?: Element; scope?: Scope; strategy?: HydrationStrategy }
): RootHandle<T> & { strategy: 'incremental' | 'exact' };
