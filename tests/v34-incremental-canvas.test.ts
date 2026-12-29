// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { createAuthoringCanvas, projectAuthoringPage } from '../src/client/visual-artifacts/authoring-canvas.js';
it('projects one inert Repeater template without executing its collection', () => {
  const snapshot = { key:'repeat', source:'<div data-uip-node="repeat"><p data-uip-node="child">Template</p></div>', metadata:JSON.stringify({kind:'page',artifactId:'p',repeaters:[{node:'repeat',collection:'local.contacts.rows',item:'record'}]}), artifactId:'p', partial:false };
  const projection = projectAuthoringPage(document,snapshot);
  expect(projection.html).toContain('Template');
  expect(projection.html).not.toContain('Dynamic content unavailable in this view');
  expect([...projection.references.values()]).toContain('child');
});
it('keeps a bound component selectable in a Repeater template without evaluating its binding', () => {
  const snapshot:any = { key:'repeat-bound', source:'<div data-uip-node="repeat"><uib-card data-uip-node="card" data-uip-component="card-id"><p data-uip-node="field"></p><script>unsafe()</script></uib-card></div>', metadata:JSON.stringify({kind:'page',artifactId:'p',repeaters:[{node:'repeat',collection:'local.contacts.rows',item:'record'}],bindings:[{node:'card',target:'setting:heading',value:'record.firstName'},{node:'field',target:'text',value:'record.lastName'}]}), artifactId:'p', partial:false, components:[{id:'card-id',tagName:'uib-card',name:'Card'}] };
  const projection = projectAuthoringPage(document,snapshot);
  expect(projection.html).toContain('Card template');
  expect(projection.html).toContain('{First Name}');
  expect(projection.html).toContain('{Last Name}');
  expect(projection.html).not.toContain('unsafe()');
  expect(projection.html).not.toContain('Dynamic content unavailable in this view');
  expect([...projection.references.values()]).toContain('card');
  expect([...projection.references.values()]).toContain('field');
});
it('keeps a bound text child selectable in a Repeater template without evaluating its record value', () => {
  const snapshot:any = { key:'repeat-text', source:'<div data-uip-node="repeat"><p data-uip-node="name">Contact name</p></div>', metadata:JSON.stringify({kind:'page',artifactId:'p',repeaters:[{node:'repeat',collection:'local.contacts.rows',item:'record'}],bindings:[{node:'name',target:'text',value:'record.firstName'}]}), artifactId:'p', partial:false };
  const projection = projectAuthoringPage(document,snapshot);
  expect(projection.html).toContain('Contact name');
  expect([...projection.references.values()]).toContain('name');
  expect(projection.html).not.toContain('Dynamic content unavailable in this view');
});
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

it('offers Region creation on an empty editable Page and hides it after content is added', async () => {
  vi.stubGlobal('Option', function(text:string,value:string) { const option=document.createElement('option'); option.textContent=text; option.value=value; return option; });
  let source = '<!-- Empty Page -->', key = 'empty';
  const add = vi.fn();
  const read = () => ({ key, source, metadata: JSON.stringify({ kind: 'page', artifactId: 'p' }), artifactId: 'p', partial: true, canAddRegion: key === 'empty' });
  const canvas = createAuthoringCanvas(document, read, { capture: () => ({}), resolve: (_stamp: object, id: string) => id, selected: () => '', identify: () => 'Page root', select: () => {}, addRegion: add });
  document.body.append(canvas.host); canvas.refresh(); await Promise.resolve();
  const action = [...canvas.host.querySelectorAll('button')].find(button => button.textContent === '+ Add Region')!;
  expect(action.parentElement!.hidden).toBe(false); action.click(); expect(add).toHaveBeenCalledOnce();
  source = '<section data-uip-node="region" data-uip-region="main" data-uip-region-name="Main content"></section>'; key = 'populated'; canvas.refresh(); await Promise.resolve();
  expect(action.parentElement!.hidden).toBe(true);
  const result = projectAuthoringPage(document, read());
  expect(result.html).toContain('Main content — empty Region');
  expect([...result.references.values()]).toContain('region');
  canvas.dispose(); canvas.host.remove();
});
