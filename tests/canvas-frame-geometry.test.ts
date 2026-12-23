import { expect, it } from 'vitest';
import { readCanvasGeometry } from '../src/client/visual-artifacts/canvas-frame-geometry.js';
const known = new Map([['1','page-node']]);
const message = {type:'uip-canvas-geometry',token:'one',height:300,nodes:[{id:'1',x:2,y:3,w:40,h:20}]};
it('accepts only current-frame known node geometry', () => {
  expect(readCanvasGeometry(message,'one',known)?.boxes.get('page-node')).toEqual({x:2,y:3,w:40,h:20});
  expect(readCanvasGeometry(message,'other',known)).toBeUndefined();
  expect(readCanvasGeometry({...message,nodes:[{...message.nodes[0],id:'unknown'}]},'one',known)).toBeUndefined();
  expect(readCanvasGeometry({...message,nodes:[message.nodes[0],message.nodes[0]]},'one',known)).toBeUndefined();
});
it('rejects malformed or unbounded frame measurements', () => {
  expect(readCanvasGeometry({...message,height:Infinity},'one',known)).toBeUndefined();
  expect(readCanvasGeometry({...message,nodes:[{...message.nodes[0],w:-1}]},'one',known)).toBeUndefined();
  expect(readCanvasGeometry({...message,nodes:[{...message.nodes[0],x:NaN}]},'one',known)).toBeUndefined();
  expect(readCanvasGeometry({...message,nodes:Array(6001).fill(message.nodes[0])},'one',known)).toBeUndefined();
});
