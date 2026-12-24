// SPDX-License-Identifier: MIT

export declare const VERSION: string;

/** Thrown with strategy 'incremental' when the server HTML cannot be hydrated incrementally. Nothing is changed. */
export declare class HydrationMismatch extends Error {
  readonly name: 'HydrationMismatch';
  /** Why the server HTML could not be hydrated. */
  readonly reason: string;
  constructor(reason: string);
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
 * - 'auto' (default): hydrate incrementally (the component runs once against
 *   the server's own nodes); when that is not possible, render the component
 *   again in place of the server HTML.
 * - 'incremental': throw a HydrationMismatch instead of rendering again.
 */
export type HydrationStrategy = 'auto' | 'incremental';

export interface HydrationHandle<R extends Element = Element> extends Handle<R> {
  /** 'incremental': the server nodes were kept. 'rendered': they were replaced. */
  strategy: 'incremental' | 'rendered';
  /** Why incremental hydration was not possible, when strategy is 'rendered'. */
  mismatch: string | null;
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

/** Hydrate server HTML inside `root`. keepChildren: the root's children are content the render does not create. */
export declare function hydrateRoot<P, T>(
  root: Element,
  render: RootRender<P, T>,
  props?: P,
  options?: { keepChildren?: boolean; scope?: Scope; strategy?: HydrationStrategy }
): RootHandle<T> & { strategy: 'incremental' | 'rendered'; mismatch: string | null };
