// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { projectAuthoringPage } from '../src/client/visual-artifacts/authoring-canvas.js';
const heading = {id:'@ui-base/ui:uib-heading',tagName:'uib-heading',name:'Heading',presentation:{settings:{size:{type:'select' as const,options:['compact','default','large']},align:{type:'select' as const,options:['start','center','end']}}}};
const metadata = {kind:'page',artifactId:'page-1',layout:{}};
it('projects an admitted Data Grid without accepting authored scripts', () => {
  const grid = { id: '@ui-base/ui:uib-data-grid', tagName: 'uib-data-grid', name: 'Data Grid', definition: { builder: { settings: {} }, runtime: { slots: [] } } } as any;
  const source = '<uib-data-grid data-uip-node="grid" data-uip-component="@ui-base/ui:uib-data-grid" onclick="alert(1)"></uib-data-grid>';
  const result = projectAuthoringPage(document, { key: 'grid', source, metadata: JSON.stringify({ ...metadata, dataGrids: [{ node: 'grid', columns: [{ fieldId: 'field-1', label: 'Contact' }] }] }), artifactId: 'page-1', partial: false, components: [grid] });
  const node = new DOMParser().parseFromString(result.html, 'text/html').querySelector('uib-data-grid');
  expect(node).not.toBeNull(); expect(node!.hasAttribute('onclick')).toBe(false);
  expect(JSON.parse(node!.getAttribute('data-canvas-columns')!)).toEqual([{ key: 'column0', label: 'Contact' }]);
  expect(result.references.get(node!.getAttribute('data-canvas-node')!)).toBe('grid');
});
it('renders inline paragraph formatting without exposing authored links or event handlers', () => {
  const source = '<p data-uip-node="intro">Hello <b>bold</b> <i>italic</i> <u>underlined</u> <a href="javascript:alert(1)" onclick="alert(2)">link</a></p>';
  const result = projectAuthoringPage(document,{key:'inline',source,metadata:JSON.stringify(metadata),artifactId:'page-1',partial:false});
  const paragraph = new DOMParser().parseFromString(result.html,'text/html').querySelector('p')!;
  expect(paragraph.querySelector('b')?.textContent).toBe('bold');
  expect(paragraph.querySelector('i')?.textContent).toBe('italic');
  expect(paragraph.querySelector('u')?.textContent).toBe('underlined');
  expect(paragraph.querySelector('a')?.textContent).toBe('link');
  expect(paragraph.querySelector('a')?.attributes.length).toBe(0);
});
it('keeps an empty managed section visible as a placement target', () => {
  const result = projectAuthoringPage(document,{key:'empty',source:'<section data-uip-node="empty"></section>',metadata:JSON.stringify(metadata),artifactId:'page-1',partial:false,components:[]});
  expect(result.html).not.toContain('.region:empty{display:none}');
  expect(result.html).toContain('section[data-canvas-node]:empty');
  expect(result.html).toContain('min-height:2.5rem');
});
it('projects only declared named slots on trusted components', () => {
  const panel = {id:'@ui-base/ui:uib-panel',tagName:'uib-panel',name:'Panel',definition:{builder:{settings:{}},runtime:{slots:[{name:'header'}]}}} as any;
  const source = '<uib-panel data-uip-node="p" data-uip-component="@ui-base/ui:uib-panel"><div data-uip-node="ok" slot="header">Header</div><div data-uip-node="bad" slot="unknown">Other</div></uib-panel>';
  const result = projectAuthoringPage(document,{key:'slot',source,metadata:JSON.stringify(metadata),artifactId:'page-1',partial:false,components:[panel]});
  const doc = new DOMParser().parseFromString(result.html,'text/html');
  const children = doc.querySelector('uib-panel')!.children;
  expect(children[0].getAttribute('slot')).toBe('header');
  expect(children[1].hasAttribute('slot')).toBe(false);
});
function projection(source:string, extra:object = {}) {
  return projectAuthoringPage(document,{key:'key',source,metadata:JSON.stringify({...metadata,...extra}),artifactId:'page-1',partial:false,components:[heading]});
}
it('projects actual admitted Heading and only valid declared settings', () => {
  const result=projection('<uib-heading data-uip-node="h" data-uip-component="@ui-base/ui:uib-heading" size="large" align="bad" onclick="alert(1)">Hello</uib-heading>');
  const doc = new DOMParser().parseFromString(result.html,'text/html');
  const node=doc.querySelector('uib-heading')!;
  expect(node.textContent).toBe('Hello'); expect(node.getAttribute('size')).toBe('large');
  expect(node.hasAttribute('align')).toBe(false); expect(node.hasAttribute('onclick')).toBe(false);
  expect(result.references.get(node.getAttribute('data-canvas-node')!)).toBe('h');
});
it('keeps authored scripts inert and renders unknown or dynamic content as fallback', () => {
  const result=projection('<script>window.pwned=1</script><uib-heading data-uip-node="h" data-uip-component="@ui-base/ui:uib-heading">&lt;img src=x onerror=alert(1)&gt;</uib-heading><x-unknown data-uip-node="x"></x-unknown>');
  const doc = new DOMParser().parseFromString(result.html,'text/html');
  expect(doc.querySelectorAll('script')).toHaveLength(1);
  expect(doc.querySelector('uib-heading')?.textContent).toBe('<img src=x onerror=alert(1)>');
  expect(doc.querySelector('uib-heading img')).toBeNull();
  expect(doc.body.textContent).toContain('Component unavailable in this view');
  expect(result.html).toContain("connect-src 'none'");
  const dynamic=projection('<uib-heading data-uip-node="h" data-uip-component="@ui-base/ui:uib-heading">Value</uib-heading>',{bindings:[{node:'h'}]});
  expect(dynamic.html).toContain('Dynamic content unavailable in this view');
  expect(new DOMParser().parseFromString(dynamic.html,'text/html').querySelector('uib-heading')).toBeNull();
});
