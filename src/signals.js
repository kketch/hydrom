// SPDX-License-Identifier: MIT
// Reactive helpers: the core API with every component run inside an alien-signals
// effectScope. Effects created while a component renders run once during server
// rendering (so the HTML includes their result) and are stopped on dispose().
import { effect as alienEffect, effectScope } from 'alien-signals';
import * as core from './core.js';

export { signal, computed, effectScope, trigger } from 'alien-signals';
export { HydrationMismatch, VERSION } from './core.js';

/**
 * Like alien-signals `effect`, but only a returned *function* is used as cleanup.
 * alien-signals 3 calls whatever the effect returns, so the common one-liner
 * `effect(() => el.textContent = text())` would otherwise throw on its second run.
 */
export function effect(fn) {
  return alienEffect(() => {
    const result = fn();
    return typeof result === 'function' ? result : undefined;
  });
}

export const renderToString = (Component, options = {}) => core.renderToString(Component, { ...options, scope: effectScope });
export const mount = (target, Component, props, options = {}) => core.mount(target, Component, props, { ...options, scope: effectScope });
export const hydrate = (root, Component, props, options = {}) => core.hydrate(root, Component, props, { ...options, scope: effectScope });
export const hydrateOrMount = (root, Component, props, options = {}) => core.hydrateOrMount(root, Component, props, { ...options, scope: effectScope });
export const renderRootToString = (render, options = {}) => core.renderRootToString(render, { ...options, scope: effectScope });
export const mountRoot = (root, render, props, options = {}) => core.mountRoot(root, render, props, { ...options, scope: effectScope });
export const hydrateRoot = (root, render, props, options = {}) => core.hydrateRoot(root, render, props, { ...options, scope: effectScope });
