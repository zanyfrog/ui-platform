
import {describe,expect,it} from 'vitest';
import {canvasGeometry} from '../src/client/visual-artifacts/canvas-geometry.js';
describe('Canvas geometry',()=>{
 it('fits the available width at each viewport',()=>{
  for(const width of [1120,760,390]){
   const fitted=canvasGeometry(width,400,564,'fit')!;
   expect(fitted.width).toBe(564);
   expect(fitted.height).toBe(Math.ceil(400*fitted.scale));
  }
 });
 it('keeps actual size and reserves both scroll dimensions at zoom',()=>{
  expect(canvasGeometry(1120,402,300,100)).toEqual({scale:1,width:1120,height:402});
  expect(canvasGeometry(390,333,300,150)).toEqual({scale:1.5,width:585,height:500});
 });
 it('fails closed when hidden and bounds a numeric zoom',()=>{
  expect(canvasGeometry(390,400,0,'fit')).toBeUndefined();
  expect(canvasGeometry(390,400,300,NaN)).toBeUndefined();
  expect(canvasGeometry(390,400,300,250)?.scale).toBe(2);
 });
});

