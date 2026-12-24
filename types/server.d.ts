// SPDX-License-Identifier: MIT
import type { Component, Scope } from './index.js';

/** A new HTML document backed by LinkeDOM. */
export declare function createDocument(html?: string): Document;

/** Render a component to an HTML string with a fresh LinkeDOM document. */
export declare function renderToHTML<P>(
  component: Component<P>,
  options?: { props?: P; document?: Document; scope?: Scope }
): string;
