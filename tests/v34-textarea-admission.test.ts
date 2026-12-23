// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { projectAuthoringPage } from '../src/client/visual-artifacts/authoring-canvas.js';
it('renders the declared textarea using the trusted existing Forms implementation', () => {
 const manifest=JSON.parse(readFileSync('node_modules/@ui-base/forms/ui.component.json','utf8'));
 const definition=manifest.components.find((entry:any)=>entry.tagName==='uib-forms-textarea');
 expect(definition.identity.componentId).toBe('@ui-base/forms:uib-forms-textarea');
 expect(definition.implementation.importPath).toBe('@ui-base/forms/textarea');
 const source='<uib-forms-textarea data-uip-node="message" data-uip-component="@ui-base/forms:uib-forms-textarea" label="Message"></uib-forms-textarea>';
 const result=projectAuthoringPage(document,{key:'textarea',source,metadata:JSON.stringify({kind:'page',artifactId:'p'}),artifactId:'p',partial:false,components:[{id:definition.identity.componentId,tagName:definition.tagName,definition}]});
 const el=new DOMParser().parseFromString(result.html,'text/html').querySelector('uib-forms-textarea');
 expect(el?.getAttribute('label')).toBe('Message'); expect(result.html).toContain('defineFormControl("uib-forms-textarea"');
});
