// LinkeDOM parses <template shadowrootmode> as an ordinary <template>. Browsers
// turn it into a shadow root on its parent while parsing. This does the same
// for the Node tests, so hydration sees what a browser would.
export function attachDeclarativeShadowRoots(node) {
  for (const child of Array.from(node.childNodes)) {
    const mode = child.nodeType === 1 && child.localName === 'template' && child.getAttribute('shadowrootmode');
    if ((mode === 'open' || mode === 'closed') && child.parentNode?.nodeType === 1) {
      const host = child.parentNode;
      const shadowRoot = host.attachShadow({ mode, delegatesFocus: child.hasAttribute('shadowrootdelegatesfocus') });
      // LinkeDOM keeps parsed template content as the template's children.
      shadowRoot.append(...Array.from(child.childNodes));
      child.remove();
      attachDeclarativeShadowRoots(shadowRoot);
    } else {
      attachDeclarativeShadowRoots(child);
    }
  }
  return node;
}
