import { expect, it } from 'vitest';
import { placeManagedNode } from '../src/client/visual-artifacts/placement.js';

const page = '<section data-uip-node="s"><div class="uip-layout-item" data-uip-node="w"><uib-heading data-uip-node="a" data-uip-component="heading" size="large">Hello</uib-heading></div><div data-uip-node="box"></div><div class="uip-layout-item" data-uip-node="w2"><p data-uip-node="b">Text</p></div></section>';
it('moves complete managed wrappers without changing component content or identifiers', () => {
  const moved = placeManagedNode(page,'a','box','inside');
  expect(moved).toContain('<div data-uip-node="box"><div class="uip-layout-item" data-uip-node="w"><uib-heading data-uip-node="a" data-uip-component="heading" size="large">Hello</uib-heading></div></div>');
  expect(placeManagedNode(page,'a','b','after').indexOf('data-uip-node="a"')).toBeGreaterThan(placeManagedNode(page,'a','b','after').indexOf('data-uip-node="b"'));
});
it('refuses cycles, unsupported targets, Regions, and component-slot moves', () => {
  expect(()=>placeManagedNode(page,'s','a','inside')).toThrow();
  expect(()=>placeManagedNode(page,'a','b','inside')).toThrow();
  expect(()=>placeManagedNode('<section data-uip-node="s" data-uip-region="r"><p data-uip-node="p"></p></section><section data-uip-node="t"></section>','s','t','after')).toThrow();
  expect(()=>placeManagedNode('<section data-uip-node="s"><uib-panel data-uip-node="p" data-uip-component="panel"></uib-panel><div data-uip-node="y"></div></section>','y','p','inside')).toThrow();
});
it('moves a managed component into declared default and named slots and back out', () => {
  const source = '<section data-uip-node="s"><div class="uip-layout-item" data-uip-node="w"><uib-heading data-uip-node="h" data-uip-component="heading" size="large">Hello</uib-heading></div><div class="uip-layout-item" data-uip-node="pw"><uib-panel data-uip-node="p" data-uip-component="panel"></uib-panel></div></section>';
  const slots = (id: string) => id === 'panel' ? ['default','header'] : [];
  const named = placeManagedNode(source,'h','p','inside',slots,'header');
  expect(named).toContain('data-uip-node="w" slot="header"');
  expect(named).toContain('data-uip-node="h" data-uip-component="heading" size="large">Hello');
  expect(() => placeManagedNode(source,'h','p','inside',slots,'unknown')).toThrow();
  const sameParent = placeManagedNode(named,'h','p','inside',slots,'default');
  expect(sameParent).not.toContain('slot="header"');
  expect(sameParent).toContain('data-uip-node="h"');
  const out = placeManagedNode(named,'h','p','after',slots);
  expect(out).not.toContain('slot="header"');
  expect(out.indexOf('data-uip-node="h"')).toBeGreaterThan(out.indexOf('</uib-panel>'));
  const standard = placeManagedNode(source,'h','p','inside',slots,'default');
  expect(standard).toContain('<uib-panel data-uip-node="p" data-uip-component="panel"><div class="uip-layout-item"');
  expect(standard).not.toContain('slot="default"');
});
