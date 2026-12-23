
export type CanvasZoom = 'fit' | number;

/** The scroll footprint must track the same scale used by the inert frame and hit surface. */
export function canvasGeometry(width: number, height: number, availableWidth: number, zoom: CanvasZoom) {
  if (![width,height,availableWidth].every(value=>Number.isFinite(value) && value > 0) ||
      (zoom !== 'fit' && !Number.isFinite(zoom))) return undefined;
  const scale = zoom === 'fit' ? availableWidth/width : Math.max(25,Math.min(200,zoom))/100;
  return { scale, width:zoom === 'fit' ? availableWidth : Math.ceil(width*scale), height:Math.ceil(height*scale) };
}

