/** Reconcile around connected, independently managed elements without detaching them.
 * Returns false before making changes when the surrounding structure is incompatible. */
export function reconcileAroundAnchors(current: Node, next: Node, anchors: ReadonlyMap<Node, Node>, transfer: (from: Element, to: Element) => void): boolean {
  type Plan = { parent: Node; desired: Array<{ node: Node; existing?: Node; child?: Plan }> };
  const markers = [...anchors.keys()];
  const makePlan = (oldParent: Node, newParent: Node): Plan | undefined => {
    const desired: Plan['desired'] = [], retained: Node[] = [];
    for (const node of [...newParent.childNodes]) {
      const contained = markers.filter(marker => node === marker || node.contains(marker));
      if (!contained.length) { desired.push({ node }); continue; }
      const parents = contained.map(marker => {
        let old = anchors.get(marker)!;
        while (old.parentNode && old.parentNode !== oldParent) old = old.parentNode;
        return old.parentNode === oldParent ? old : undefined;
      });
      const existing = parents[0];
      if (!existing || parents.some(parent => parent !== existing) || retained.includes(existing)) return;
      retained.push(existing);
      if (anchors.has(node)) { if (anchors.get(node) !== existing) return; desired.push({ node, existing }); continue; }
      if (!(node instanceof Element) || !(existing instanceof Element) || node.localName !== existing.localName || node.getAttribute('data-uip-node') !== existing.getAttribute('data-uip-node')) return;
      const child = makePlan(existing, node); if (!child) return;
      desired.push({ node, existing, child });
    }
    if ([...oldParent.childNodes].filter(node => retained.includes(node)).some((node, index) => retained[index] !== node)) return;
    return { parent: oldParent, desired };
  };
  const plan = makePlan(current, next); if (!plan) return false;
  const apply = (entry: Plan) => {
    const keep = new Set(entry.desired.flatMap(item => item.existing ? [item.existing] : []));
    for (const node of [...entry.parent.childNodes]) if (!keep.has(node)) entry.parent.removeChild(node);
    let nextAnchor: Node | null = null;
    for (const item of [...entry.desired].reverse()) {
      if (item.existing) {
        if (item.child && item.node instanceof Element && item.existing instanceof Element) {
          for (const attr of [...item.existing.attributes]) if (!item.node.hasAttribute(attr.name)) item.existing.removeAttribute(attr.name);
          for (const attr of [...item.node.attributes]) if (item.existing.getAttribute(attr.name) !== attr.value) item.existing.setAttribute(attr.name, attr.value);
          transfer(item.node, item.existing); apply(item.child);
        }
        nextAnchor = item.existing;
      } else { entry.parent.insertBefore(item.node, nextAnchor); nextAnchor = item.node; }
    }
  };
  apply(plan); return true;
}
