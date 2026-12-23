import { isWrapper, parseSource, removeNodeAttribute, setNodeAttribute, type SourceNode } from '@ui-platform/visual-artifacts';

/** Move an existing managed subtree without serializing or changing its contents. */
export function placeManagedNode(source: string, id: string, targetId: string, position: 'before' | 'after' | 'inside', slots: (componentId: string) => readonly string[] = () => [], requestedSlot = 'default'): string {
  const parsed = parseSource(source);
  if (parsed.diagnostics.some(item => item.severity === 'error')) throw new Error('Repair Page source before moving.');
  const selected = parsed.nodes.find(node => node.id === id);
  const selectedTarget = parsed.nodes.find(node => node.id === targetId);
  const node = isWrapper(selected?.parent) ? selected!.parent! : selected;
  const target = position === 'inside' ? selectedTarget : isWrapper(selectedTarget?.parent) ? selectedTarget!.parent! : selectedTarget;
  if (!node?.id || node.manual || !target?.id || target.manual || [id,targetId,node.id,target.id].some(key => parsed.nodes.filter(item => item.id === key).length !== 1)) throw new Error('Select unambiguous managed Page elements.');
  if (node === target || (target.start >= node.start && target.end <= node.end)) throw new Error('Cannot move an element into itself or its descendants.');
  if (parsed.nodes.some(item => item.start >= node.start && item.end <= node.end && item.attributes['data-uip-region'])) throw new Error('Page Regions cannot be moved.');
  const destinationParent = position === 'inside' ? target : target.parent;
  const targetComponent = destinationParent?.attributes['data-uip-component'];
  const slot = position === 'inside' ? requestedSlot : (target.attributes.slot || 'default');
  if (targetComponent && !slots(targetComponent).includes(slot)) throw new Error('The destination component does not declare that slot.');
  if (position === 'inside' && !targetComponent && !['section','div','main','aside','article','header','footer','nav','li'].includes(target.tag)) throw new Error('Select a Page-owned layout container.');
  const oldRegion = region(node), newRegion = region(position === 'inside' ? target : target.parent);
  if (oldRegion !== newRegion) throw new Error('Moving across Page Regions is not supported.');
  if (node.attributes.slot !== undefined && !node.parent?.attributes['data-uip-component']) throw new Error('A slot assignment outside a component cannot be moved safely.');
  const offset = position === 'inside' ? target.closeStart : position === 'before' ? target.start : target.end;
  const markup = source.slice(node.start,node.end);
  const remaining = source.slice(0,node.start) + source.slice(node.end);
  const destination = offset >= node.end ? offset - (node.end-node.start) : offset;
  let result = remaining.slice(0,destination) + markup + remaining.slice(destination);
  if (targetComponent && slot !== 'default') result = setNodeAttribute(result,node.id,'slot',slot);
  else if (node.attributes.slot !== undefined) result = removeNodeAttribute(result,node.id,'slot');
  return result;
}

function region(node?: SourceNode): string | undefined {
  while (node) { if (node.attributes['data-uip-region']) return node.id; node = node.parent; }
  return undefined;
}
