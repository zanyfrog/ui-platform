// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { projectAuthoringPage } from '../src/client/visual-artifacts/authoring-canvas.js';

it('projects responsive grid and visibility using the existing breakpoint metadata', () => {
  const source = '<section data-uip-node="layout"><div data-uip-node="item">Contact</div></section>';
  const metadata = {kind:'page',artifactId:'p',layout:{layout:{base:{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'1rem'},tablet:{gridTemplateColumns:'1fr'},mobile:{display:'none'}},item:{base:{gridColumn:'1 / -1'},tablet:{gridColumn:'span 2'}}}};
  const html=projectAuthoringPage(document,{key:'grid',source,metadata:JSON.stringify(metadata),artifactId:'p',partial:false}).html;
  expect(html).toContain('display:grid;grid-template-columns:1fr 1fr;gap:1rem');
  expect(html).toContain('@media(max-width:1023px){[data-canvas-node="1"]{grid-template-columns:1fr}}');
  expect(html).toContain('@media(max-width:639px){[data-canvas-node="1"]{display:none}}');
  expect(html).toContain('grid-column:1 / -1');
  expect(html).toContain('grid-column:span 2');
});

it('rejects injected grid declarations without copying attacker-controlled CSS', () => {
  const source='<section data-uip-node="layout">Contact</section>';
  const metadata={kind:'page',artifactId:'p',layout:{layout:{base:{gridTemplateColumns:'1fr; background:url(https://example.invalid)',gridColumn:'1 / -1}body{color:red'}}}};
  const html=projectAuthoringPage(document,{key:'bad',source,metadata:JSON.stringify(metadata),artifactId:'p',partial:false}).html;
  expect(html).not.toContain('example.invalid');
  expect(html).not.toContain('body{color:red');
});
