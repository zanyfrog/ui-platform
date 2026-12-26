// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { projectAuthoringPage } from '../src/client/visual-artifacts/authoring-canvas.js';
it('projects an authorized Form as inert UI Base controls with Page-owned selection', () => {
 const metadata = {kind:'component',componentId:'contact',capabilities:['visual','form'],form:{node:'form',fields:[{node:'first',label:'First Name',required:true,visible:true}]}} as any;
 const source = '<uib-forms-form data-uip-node="form" label="Contacts" onsubmit="evil()"><div><uib-forms-textbox data-uip-node="first" value="secret" onclick="evil()"></uib-forms-textbox><script>evil()</script></div></uib-forms-form>';
 const result = projectAuthoringPage(document,{key:'test',source:'<uip-component data-uip-node="form-instance" data-uip-component="contact"></uip-component>',metadata:JSON.stringify({kind:'page',artifactId:'page-1'}),artifactId:'page-1',partial:false,forms:[{metadata,source}]});
 const doc = new DOMParser().parseFromString(result.html,'text/html');
 const form = doc.querySelector('uib-forms-form')!; const field = doc.querySelector('uib-forms-textbox')!;
 expect(form.hasAttribute('disabled')).toBe(true); expect(field.hasAttribute('disabled')).toBe(true);
 expect(field.getAttribute('label')).toBe('First Name'); expect(field.hasAttribute('required')).toBe(true);
 expect(field.hasAttribute('value')).toBe(false); expect(form.hasAttribute('onsubmit')).toBe(false);
 expect(form.querySelector('script')).toBeNull(); expect(result.html).toContain("connect-src 'none'");
 expect(result.references.get(form.closest('[data-canvas-node]')!.getAttribute('data-canvas-node')!)).toBe('form-instance');
});
it('refuses ambiguous Form identities and undeclared component content', () => {
 const form = {metadata:{kind:'component',componentId:'contact',capabilities:['form'],form:{node:'form',fields:[]}},source:'<uib-forms-form data-uip-node="form"></uib-forms-form>'} as any;
 const result = projectAuthoringPage(document,{key:'test',source:'<uip-component data-uip-component="contact"></uip-component>',metadata:JSON.stringify({kind:'page',artifactId:'page-1'}),artifactId:'page-1',partial:false,forms:[form,form]});
 expect(result.html).toContain('Component unavailable in this view');
});
