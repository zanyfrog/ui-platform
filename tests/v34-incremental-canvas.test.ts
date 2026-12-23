// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { createAuthoringCanvas, projectAuthoringPage } from '../src/client/visual-artifacts/authoring-canvas.js';
it('updates a paragraph without replacing its sandboxed iframe', async () => {
  let source='<p data-uip-node="intro">Before</p>', key='one';
  const read = () => ({key,source,metadata:JSON.stringify({kind:'page',artifactId:'p'}),artifactId:'p',partial:false});
  const selection={capture:()=>({}),resolve:(_stamp:object,id:string)=>id,selected:()=> 'intro',identify:()=> 'Paragraph',select:()=>{}};
  vi.stubGlobal('Option', function(text:string,value:string) { const option=document.createElement('option'); option.textContent=text; option.value=value; return option; });
  const canvas=createAuthoringCanvas(document,read,selection); document.body.append(canvas.host); canvas.refresh();
  await Promise.resolve();
  const frame=canvas.host.querySelector('iframe')!;
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
  const post=vi.spyOn(frame.contentWindow!,'postMessage');
  source='<p data-uip-node="intro">Hello <strong>world</strong></p>'; key='two';
  canvas.refreshParagraph('intro');
  expect(canvas.host.querySelector('iframe')).toBe(frame);
  expect(post).toHaveBeenCalledWith(expect.objectContaining({type:'uip-canvas-paragraph',html:'Hello <strong>world</strong>'}),'*');
  canvas.dispose();
});
it('updates validated responsive layout styles without replacing its iframe', async () => {
  let metadata = {kind:'page',artifactId:'p',layout:{}} as any, key='a';
  const read = () => ({key,source:'<section data-uip-node="s">Contact</section>',metadata:JSON.stringify(metadata),artifactId:'p',partial:false});
  const selection={capture:()=>({}),resolve:(_stamp:object,id:string)=>id,selected:()=> 's',identify:()=> 'Section',select:()=>{}};
  const canvas=createAuthoringCanvas(document,read,selection); document.body.append(canvas.host); canvas.refresh(); await Promise.resolve();
  const frame=canvas.host.querySelector('iframe')!; const post=vi.spyOn(frame.contentWindow!,'postMessage');
  metadata={...metadata,layout:{s:{base:{display:'grid',gridTemplateColumns:'1fr 1fr'},mobile:{gridTemplateColumns:'1fr'}}}}; key='b'; canvas.refresh();
  expect(canvas.host.querySelector('iframe')).toBe(frame);
  expect(post).toHaveBeenCalledWith(expect.objectContaining({type:'uip-canvas-styles',css:expect.stringContaining('grid-template-columns:1fr 1fr')}),'*');
  canvas.dispose();
});
it('generates syntactically valid isolated bridge code', () => {
  const snapshot={key:'x',source:'<p data-uip-node="p">Text</p>',metadata:JSON.stringify({kind:'page',artifactId:'p'}),artifactId:'p',partial:false};
  const html=projectAuthoringPage(document,snapshot).html;
  const script=new DOMParser().parseFromString(html,'text/html').querySelector('script')!.textContent!;
  expect(() => new Function(script)).not.toThrow();
});

it('reconstructs the frame when the Page structure changes', async () => {
  let source='<section data-uip-node="s">Contact</section>', key='a';
  const read=()=>({key,source,metadata:JSON.stringify({kind:'page',artifactId:'p'}),artifactId:'p',partial:false});
  const selection={capture:()=>({}),resolve:(_stamp:object,id:string)=>id,selected:()=> 's',identify:()=> 'Section',select:()=>{}};
  const canvas=createAuthoringCanvas(document,read,selection); document.body.append(canvas.host); canvas.refresh(); await Promise.resolve();
  const old=canvas.host.querySelector('iframe');
  source='<section data-uip-node="s"><p data-uip-node="new">Contact</p></section>'; key='b'; canvas.refresh(); await Promise.resolve();
  expect(canvas.host.querySelector('iframe')).not.toBe(old); canvas.dispose();
});
