// @vitest-environment happy-dom
import { expect,it,vi } from 'vitest';
import '@ui-base/forms/textbox'; import '@ui-base/forms/form'; import '@ui-base/ui/action-button';
import { mountVisualArtifact } from '../packages/visual-artifacts/src/runtime.js';
import { validateArtifact } from '../packages/visual-artifacts/src/validation.js';
const formMeta:any={schemaVersion:1,artifactId:'art_form',componentId:'cmp_platform_form',kind:'component',name:'form',displayName:'Form',capabilities:['visual','form'],modes:{default:'public',overrides:{public:{}}},public:{properties:{},events:{},slots:[]},form:{node:'form',datasetId:'people',primaryKey:'id',fields:[{id:'name',node:'name',key:'name',datasetFieldId:'field',type:'string',label:'Name',required:true,visible:true,editable:true}],submit:{service:'dataset.write',readService:'dataset.read'}},state:{}};
const form:any={metadata:formMeta,source:'<section data-uip-node="content"><uib-forms-form data-uip-node="form"><uib-forms-textbox data-uip-node="name"></uib-forms-textbox></uib-forms-form><p data-uip-node="submit-error"></p><p data-uip-node="saved-result"></p></section>',css:'',functions:{}};
const source='<button data-uip-node="save">Save</button><button data-uip-node="cancel">Cancel</button><uip-component data-uip-node="formTarget" data-uip-component="cmp_platform_form"></uip-component>';
const meta:any={schemaVersion:1,artifactId:'art_page',kind:'page',name:'page',displayName:'Page',route:'/page',events:[{node:'save',event:'click',actions:[{kind:'form-submit',target:'formTarget'}]},{node:'cancel',event:'click',actions:[{kind:'form-reset',target:'formTarget'}]}]};
it('submits through the existing Form and resets its state without a second handler',async()=>{
 const write=vi.fn(async()=>({success:true,committed:true})); const read=vi.fn(async()=>[{id:'synthetic',name:'Alice'}]);
 const page=mountVisualArtifact({metadata:meta,source,css:'',functions:{}} as any,{components:[form],packages:[],services:{'dataset.write':write,'dataset.read':read}}); document.body.append(page.host);
 const child=page.root.querySelector<HTMLElement>('[data-uip-node="formTarget"]')!; expect(child).toBeTruthy(); expect(child.shadowRoot!.innerHTML).toContain('uib-forms-textbox'); const input=child.shadowRoot!.querySelector('uib-forms-textbox')!.shadowRoot!.querySelector('input')!;
 input.value='Alice'; input.dispatchEvent(new Event('input',{bubbles:true,composed:true}));
 page.root.querySelector<HTMLButtonElement>('[data-uip-node="save"]')!.click(); await vi.waitFor(()=>expect(write).toHaveBeenCalledTimes(1));
 await vi.waitFor(()=>expect(child.shadowRoot!.textContent).toContain('Saved successfully.'));
 page.root.querySelector<HTMLButtonElement>('[data-uip-node="cancel"]')!.click(); expect(write).toHaveBeenCalledTimes(1); page.destroy();
});
it('rejects missing and non-Form action targets',()=>{
 const diagnostics=validateArtifact({metadata:{...meta,events:[{node:'save',event:'click',actions:[{kind:'form-submit',target:'save'}]}]},source,css:''} as any,[form],[]);
 expect(diagnostics.some(d=>d.severity==='error'&&d.message.includes('Form action'))).toBe(true);
});

it('rejects Form submissions on Page load',()=>{
 const diagnostics=validateArtifact({metadata:{...meta,events:[],onLoad:[{kind:'form-submit',target:'formTarget'}]},source,css:''} as any,[form],[]);
 expect(diagnostics.some(d=>d.severity==='error'&&d.message.includes('explicit event'))).toBe(true);
});
