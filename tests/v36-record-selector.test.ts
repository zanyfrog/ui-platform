// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import '@ui-base/forms/textbox'; import '@ui-base/forms/select'; import '@ui-base/forms/form'; import '@ui-base/ui/action-button';
import { attachFormRuntime } from '../packages/visual-artifacts/src/form-runtime.js';
const metadata:any={form:{node:'form',datasetId:'people',primaryKey:'id',fields:[{id:'name',node:'name',key:'name',datasetFieldId:'name-id',type:'string',label:'Name',visible:true,editable:true}],submit:{service:'dataset.write',readService:'dataset.read'}}};
it('uses protected lookup and preserves edits when choosing another record',async()=>{
 const host=document.createElement('div'), root=host.attachShadow({mode:'open'}); document.body.append(host);
 root.innerHTML='<uib-forms-form data-uip-node="form"><uib-forms-textbox data-uip-node="name"></uib-forms-textbox></uib-forms-form><p data-uip-node="submit-error"></p>';
 const rows=[{id:'one',name:'Alice'},{id:'two',name:'Bob'}]; const read=vi.fn(async(q:any)=>q.where ? rows.filter(r=>r.id===q.where.value) : rows);
 const state:Record<string,unknown>={}; let form:ReturnType<typeof attachFormRuntime>;
 form=attachFormRuntime(metadata,root,state,{services:{'dataset.read':read}},()=>({operation:'edit',recordSelectorLabel:'name'}),()=>form.paint(),()=>{});
 form.paint(); await vi.waitFor(()=>expect(root.querySelector('uib-forms-select')?.hasAttribute('disabled')).toBe(false));
 const choose=(id:string)=>{const select=root.querySelector<any>('uib-forms-select')!; select.value=id; select.dispatchEvent(new CustomEvent('uib-forms-select-change',{bubbles:true,composed:true}));};
 choose('one'); await vi.waitFor(()=>expect((state.values as any).name).toBe('Alice'));
 const input=root.querySelector('uib-forms-textbox')!.shadowRoot!.querySelector('input')!; input.value='Draft'; input.dispatchEvent(new Event('input',{bubbles:true,composed:true}));
 choose('two'); expect((state.values as any).name).toBe('Draft'); expect(String(state.submitError)).toContain('Save or reset');
 (root.querySelector('[data-uip-form-reset]') as HTMLElement).click(); choose('two'); await vi.waitFor(()=>expect((state.values as any).name).toBe('Bob'));
 expect(read).toHaveBeenCalledWith(expect.objectContaining({datasetId:'people',select:['id','name']})); form.destroy(); host.remove();
});
it('does not request selector choices when label field is unreadable',()=>{
 const host=document.createElement('div'),root=host.attachShadow({mode:'open'}); document.body.append(host); root.innerHTML='<uib-forms-form data-uip-node="form"></uib-forms-form><p data-uip-node="submit-error"></p>';
 const read=vi.fn(); const state:Record<string,unknown>={}; const form=attachFormRuntime(metadata,root,state,{services:{'dataset.read':read},fieldAuthorization:{people:{name:{read:false}}}},()=>({operation:'edit',recordSelectorLabel:'name'}),()=>{},()=>{});
 form.paint(); expect(read).not.toHaveBeenCalled(); expect(root.querySelector('uib-forms-select')?.hasAttribute('disabled')).toBe(true); form.destroy(); host.remove();
});
it('notifies the host only after a selector record is successfully read',async()=>{
 const host=document.createElement('div'),root=host.attachShadow({mode:'open'}); document.body.append(host); root.innerHTML='<uib-forms-form data-uip-node="form"></uib-forms-form><p data-uip-node="submit-error"></p>';
 const state:Record<string,unknown>={}, selected=vi.fn(); let form:ReturnType<typeof attachFormRuntime>;
 form=attachFormRuntime(metadata,root,state,{services:{'dataset.read':async(q:any)=>q.where?[{id:'one',name:'Alice'}]:[{id:'one',name:'Alice'}]}},()=>({operation:'edit',recordSelectorLabel:'name'}),()=>form.paint(),()=>{},selected);
 form.paint(); await vi.waitFor(()=>expect(root.querySelector('uib-forms-select')?.hasAttribute('disabled')).toBe(false));
 const select=root.querySelector<any>('uib-forms-select')!; select.value='one'; select.dispatchEvent(new CustomEvent('uib-forms-select-change',{bubbles:true,composed:true}));
 await vi.waitFor(()=>expect(selected).toHaveBeenCalledWith('people','one')); expect(selected).toHaveBeenCalledTimes(1); form.destroy(); host.remove();
});
it('accepts a matching Dataset selection and refuses a dirty or foreign switch',async()=>{
 const host=document.createElement('div'),root=host.attachShadow({mode:'open'}); document.body.append(host);
 root.innerHTML='<uib-forms-form data-uip-node="form"><uib-forms-textbox data-uip-node="name"></uib-forms-textbox></uib-forms-form><p data-uip-node="submit-error"></p>';
 const rows=[{id:'one',name:'Alice'},{id:'two',name:'Bob'}],state:Record<string,unknown>={}; let form:ReturnType<typeof attachFormRuntime>;
 form=attachFormRuntime(metadata,root,state,{services:{'dataset.read':async(q:any)=>rows.filter(r=>r.id===q.where.value)}},()=>({operation:'edit'}),()=>form.paint(),()=>{});
 form.paint(); expect(await form.selectRecord('people','one')).toBe(true); await vi.waitFor(()=>expect((state.values as any).name).toBe('Alice'));
 const input=root.querySelector('uib-forms-textbox')!.shadowRoot!.querySelector('input')!; input.value='Draft'; input.dispatchEvent(new Event('input',{bubbles:true,composed:true}));
 expect(await form.selectRecord('people','two')).toBe(false); expect((state.values as any).name).toBe('Draft');
 (root.querySelector('[data-uip-form-reset]') as HTMLElement).click(); expect(await form.selectRecord('foreign','two')).toBe(false);
 expect(await form.selectRecord('people','two')).toBe(true); await vi.waitFor(()=>expect((state.values as any).name).toBe('Bob'));
 form.destroy(); host.remove();
});
it('does not confirm a selection when its protected record read fails',async()=>{
 const host=document.createElement('div'),root=host.attachShadow({mode:'open'}); document.body.append(host);
 root.innerHTML='<uib-forms-form data-uip-node="form"></uib-forms-form><p data-uip-node="submit-error"></p>';
 const state:Record<string,unknown>={}; let form:ReturnType<typeof attachFormRuntime>;
 form=attachFormRuntime(metadata,root,state,{services:{'dataset.read':async()=>{throw new Error('Denied');}}},()=>({operation:'edit'}),()=>form.paint(),()=>{});
 form.paint(); expect(await form.selectRecord('people','one')).toBe(false); expect(String(state.submitError)).toContain('Denied'); form.destroy(); host.remove();
});
it('clears a completed save outcome when a different record is selected',async()=>{
 const host=document.createElement('div'),root=host.attachShadow({mode:'open'}); document.body.append(host); root.innerHTML='<uib-forms-form data-uip-node="form"><uib-forms-textbox data-uip-node="name"></uib-forms-textbox></uib-forms-form><p data-uip-node="submit-error"></p>';
 const rows=[{id:'one',name:'Alice'},{id:'two',name:'Bob'}], state:Record<string,unknown>={}; let form:ReturnType<typeof attachFormRuntime>;
 form=attachFormRuntime(metadata,root,state,{services:{'dataset.read':async(q:any)=>q.where?rows.filter(r=>r.id===q.where.value):rows}},()=>({operation:'edit',recordSelectorLabel:'name'}),()=>form.paint(),()=>{});
 form.paint(); await vi.waitFor(()=>expect(root.querySelector('uib-forms-select')?.hasAttribute('disabled')).toBe(false));
 const choose=(id:string)=>{const select=root.querySelector<any>('uib-forms-select')!; select.value=id; select.dispatchEvent(new CustomEvent('uib-forms-select-change',{bubbles:true,composed:true}));};
 choose('one'); await vi.waitFor(()=>expect((state.values as any).name).toBe('Alice')); state.submitted=true; state.commitOutcome='committed'; state.dirty=false;
 choose('two'); await vi.waitFor(()=>expect((state.values as any).name).toBe('Bob')); expect(state.commitOutcome).toBeUndefined(); expect(root.querySelector('uib-forms-form')?.hasAttribute('disabled')).toBe(false); form.destroy(); host.remove();
});
it('supports a permanent identity field other than id',async()=>{
 const { formLookupOptions } = await import('../packages/visual-artifacts/src/form-lookup.js');
 const read=vi.fn(async()=>[{contactKey:'abc',name:'Alice'}]);
 expect(await formLookupOptions({datasetId:'people',identityField:'contactKey',labelField:'name'},undefined,read)).toEqual([{value:'',label:'Unassigned'},{value:'abc',label:'Alice'}]);
 expect(read).toHaveBeenCalledWith(expect.objectContaining({select:['contactKey','name']}));
});
it('updates the selected label from authorized read-back after a successful save',async()=>{
 const host=document.createElement('div'),root=host.attachShadow({mode:'open'}); document.body.append(host);
 root.innerHTML='<uib-forms-form data-uip-node="form"><uib-forms-textbox data-uip-node="name"></uib-forms-textbox></uib-forms-form><p data-uip-node="submit-error"></p>';
 let row={id:'one',name:'Alice'}; const state:Record<string,unknown>={}; let form:ReturnType<typeof attachFormRuntime>;
 const read=vi.fn(async(q:any)=>q.where?[row]:[row]);
 const write=vi.fn(async(q:any)=>{row={...row,...q.records[0]}; return {success:true,committed:true};});
 form=attachFormRuntime(metadata,root,state,{services:{'dataset.read':read,'dataset.write':write}},()=>({operation:'edit',recordSelectorLabel:'name'}),()=>form.paint(),()=>{});
 form.paint(); await vi.waitFor(()=>expect(root.querySelector('uib-forms-select')?.hasAttribute('disabled')).toBe(false));
 const select=root.querySelector<any>('uib-forms-select')!; select.value='one'; select.dispatchEvent(new CustomEvent('uib-forms-select-change',{bubbles:true,composed:true}));
 await vi.waitFor(()=>expect((state.values as any).name).toBe('Alice'));
 const input=root.querySelector('uib-forms-textbox')!.shadowRoot!.querySelector('input')!; input.value='Alicia'; input.dispatchEvent(new Event('input',{bubbles:true,composed:true}));
 root.querySelector('uib-forms-form')!.dispatchEvent(new CustomEvent('uib-forms-form-submit',{bubbles:true,composed:true,detail:{valid:true}}));
 await vi.waitFor(()=>expect(state.submitted).toBe(true));
 const choices=JSON.parse(root.querySelector('uib-forms-select')!.getAttribute('option-items')!);
 expect(choices.find((item:any)=>item.value==='one').label).toBe('Alicia');
 expect(write).toHaveBeenCalledOnce(); form.destroy(); host.remove();
});
