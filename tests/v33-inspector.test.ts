// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { projectAuthoringPage } from '../src/client/visual-artifacts/authoring-canvas.js';
import { layoutControls, appearanceControls } from '../src/client/visual-artifacts/style-controls.js';

it('groups existing wrapper controls and retains their layout callbacks', () => {
  const host = document.createElement('div'), changes: unknown[] = [];
  layoutControls(host, 'wrapper', 'component', () => ({layout:{}} as any), (view, values) => changes.push([view,values]));
  expect(host.querySelector('[data-inspector-group="layout"]')?.textContent).toContain('Page-owned container');
  expect(host.querySelector('[data-inspector-group="spacing"]')?.textContent).toContain('Padding');
  expect(host.querySelector('[data-inspector-group="responsive"]')?.textContent).toContain('Viewport override');
  const input = host.querySelector<HTMLInputElement>('[aria-label="Layout base padding"]')!;
  input.value = '1rem'; input.dispatchEvent(new Event('change'));
  expect(changes).toEqual([['base',{padding:'1rem'}]]);
});

it('organizes authorized HTML appearance by appearance and typography', () => {
  const host = document.createElement('div'); appearanceControls(host,'p',{},()=>{});
  expect(host.querySelector('[data-inspector-group="appearance"]')?.textContent).toContain('Background color');
  expect(host.querySelector('[data-inspector-group="typography"]')?.textContent).toContain('Font size');
});

it('projects only validated owned appearance and uses runtime responsive breakpoints', () => {
  const snapshot = { key:'x',source:'<section data-uip-node="s">Hello</section>',css:'/* uip-appearance:start */\n[data-uip-node="s"] { color: #2456a6; font-size: 24px; }\n/* uip-appearance:end */\nbody{background:url(https://example.invalid)}',metadata:JSON.stringify({kind:'page',artifactId:'p',layout:{s:{base:{margin:'auto'},tablet:{width:'50%'},mobile:{padding:'1rem'}}}}),artifactId:'p',partial:false };
  const {html}=projectAuthoringPage(document,snapshot);
  expect(html).toContain('color:#2456a6;font-size:24px');
  expect(html).toContain('margin:auto');
  expect(html).toContain('@media(max-width:1023px)');
  expect(html).toContain('@media(max-width:639px)');
  expect(html).not.toContain('example.invalid');
  const invalid=projectAuthoringPage(document,{...snapshot,css:'/* uip-appearance:start */[data-uip-node="s"]{color:red; }/* uip-appearance:end */'});
  expect(invalid.html).not.toContain('color:red');
});
