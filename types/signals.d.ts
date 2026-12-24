// SPDX-License-Identifier: MIT
import type {
  Component, Handle, HydrateOrMountHandle, HydrationMismatch as Mismatch,
  RootRender, RootHandle
} from './index.js';

export { HydrationMismatch, VERSION } from './index.js';
export type { Component, ComponentTools, Handle, HydrateOrMountHandle, MountInfo, RootContext, RootRender, RootHandle } from './index.js';
export { signal, computed, effectScope, trigger } from 'alien-signals';

/** alien-signals effect; only a returned function is treated as cleanup. */
export declare function effect(fn: () => unknown): () => void;

// Same as the core API, with every render run inside an effectScope.
export declare function renderToString<P>(component: Component<P>, options: { document: Document; props?: P }): string;
export declare function mount<P, R extends Element>(target: Element, component: Component<P, R>, props?: P, options?: { replace?: boolean }): Handle<R>;
export declare function hydrate<P>(root: Element, component: Component<P>, props?: P): Handle;
export declare function hydrateOrMount<P>(root: Element, component: Component<P>, props?: P, options?: { onMismatch?: (error: Mismatch) => void }): HydrateOrMountHandle;
export declare function renderRootToString<P>(render: RootRender<P>, options: { document: Document; root?: Element; props?: P }): string;
export declare function mountRoot<P, T>(root: Element, render: RootRender<P, T>, props?: P): RootHandle<T>;
export declare function hydrateRoot<P, T>(root: Element, render: RootRender<P, T>, props?: P, options?: { template?: Element }): RootHandle<T>;
