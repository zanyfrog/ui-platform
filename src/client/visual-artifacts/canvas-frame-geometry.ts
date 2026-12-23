export interface CanvasBox { x:number; y:number; w:number; h:number }
/** Accept geometry only for markers generated for the current projection. */
export function readCanvasGeometry(data: unknown, token: string, known: ReadonlyMap<string,string>): {height:number; boxes:Map<string,CanvasBox>} | undefined {
  if (!data || typeof data !== 'object') return;
  const message = data as {type?:unknown;token?:unknown;height?:unknown;nodes?:unknown};
  if (message.type !== 'uip-canvas-geometry' || message.token !== token || !Array.isArray(message.nodes) || message.nodes.length > 6000 || typeof message.height !== 'number' || !Number.isFinite(message.height) || message.height < 0 || message.height > 100000) return;
  const boxes = new Map<string,CanvasBox>();
  for (const raw of message.nodes) {
    if (!raw || typeof raw !== 'object') return;
    const item = raw as {id?:unknown;x?:unknown;y?:unknown;w?:unknown;h?:unknown};
    const node = typeof item.id === 'string' ? known.get(item.id) : undefined;
    const values = [item.x,item.y,item.w,item.h];
    if (!node || boxes.has(node) || !values.every(v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 100000) || (item.w as number) < 0 || (item.h as number) < 0) return;
    boxes.set(node,{x:item.x as number,y:item.y as number,w:item.w as number,h:item.h as number});
  }
  return {height:message.height, boxes};
}
