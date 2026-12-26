// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import '@ui-base/forms/textbox';
import '@ui-base/forms/form';
import '@ui-base/ui/action-button';
import { attachFormRuntime } from '../packages/visual-artifacts/src/form-runtime.js';

it('updates ordinary Form values without replacing the focused input', () => {
  const host = document.createElement('div');
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = '<uib-forms-textbox data-uip-node="name" label="First name"></uib-forms-textbox><span data-uip-field-error="first"></span><p data-uip-node="submit-error"></p>';
  document.body.append(host);
  const metadata: any = { form: { node:'form', datasetId:'contacts', fields:[{ id:'first', node:'name', key:'firstName', type:'string', visible:true, editable:true }], submit:{service:'dataset.write',readService:'dataset.read'} } };
  const state: Record<string, unknown> = {};
  const render = vi.fn();
  const form = attachFormRuntime(metadata,root,state,{},()=>({}),render,()=>{});
  form.paint();
  const control = root.querySelector<HTMLElement>('uib-forms-textbox')!;
  const input = control.shadowRoot!.querySelector('input')!;
  input.focus();
  for (const value of ['T','Ta','Taylor']) {
    input.value = value;
    input.dispatchEvent(new Event('input',{bubbles:true,composed:true}));
  }
  expect((state.values as Record<string, unknown>).firstName).toBe('Taylor');
  expect(root.querySelector('uib-forms-textbox')).toBe(control);
  expect(control.shadowRoot!.querySelector('input')).toBe(input);
  expect(render).not.toHaveBeenCalled();
  form.destroy(); host.remove();
});

it('prevents a second create after success and allows an explicit reset', async () => {
  const host=document.createElement('div'), root=host.attachShadow({mode:'open'});
  root.innerHTML='<uib-forms-form data-uip-node="form"><uib-forms-textbox data-uip-node="name"></uib-forms-textbox></uib-forms-form><p data-uip-node="submit-error"></p><p data-uip-node="saved-result"></p>';
  document.body.append(host);
  const metadata:any={form:{node:'form',datasetId:'contacts',primaryKey:'id',fields:[{id:'first',node:'name',key:'firstName',datasetFieldId:'field',type:'string',visible:true,editable:true}],submit:{service:'dataset.write',readService:'dataset.read'}}};
  const state:Record<string,unknown>={};
  const write=vi.fn(async()=>({success:true,committed:true}));
  const read=vi.fn(async()=>[{id:'synthetic',firstName:'Taylor'}]);
  let form:ReturnType<typeof attachFormRuntime>;
  form=attachFormRuntime(metadata,root,state,{services:{'dataset.write':write,'dataset.read':read}},()=>({}),()=>form.paint(),()=>{});
  form.paint();
  const control=root.querySelector('uib-forms-form')!;
  const submit=()=>control.dispatchEvent(new CustomEvent('uib-forms-form-submit',{bubbles:true,composed:true,detail:{valid:true}}));
  submit(); await vi.waitFor(()=>expect(state.submitted).toBe(true));
  expect(root.querySelector('[data-uip-node="saved-result"]')?.textContent).toBe('Saved successfully.');
  submit(); expect(write).toHaveBeenCalledTimes(1);
  (root.querySelector('[data-uip-form-reset]') as HTMLElement).click();
  expect(state.submitted).toBe(false);
  submit(); await vi.waitFor(()=>expect(write).toHaveBeenCalledTimes(2));
  form.destroy(); host.remove();
});

it('resets an edit to the loaded record without writing', async () => {
  const host=document.createElement('div'), root=host.attachShadow({mode:'open'});
  root.innerHTML='<uib-forms-form data-uip-node="form"><uib-forms-textbox data-uip-node="name"></uib-forms-textbox></uib-forms-form><p data-uip-node="submit-error"></p><p data-uip-node="saved-result"></p>';
  document.body.append(host);
  const metadata:any={form:{node:'form',datasetId:'contacts',primaryKey:'id',fields:[{id:'first',node:'name',key:'firstName',datasetFieldId:'field',type:'string',visible:true,editable:true}],submit:{service:'dataset.write',readService:'dataset.read'}}};
  const state:Record<string,unknown>={}, write=vi.fn();
  let form:ReturnType<typeof attachFormRuntime>;
  form=attachFormRuntime(metadata,root,state,{services:{'dataset.write':write,'dataset.read':async()=>[{id:'one',firstName:'Taylor'}]}},()=>({operation:'edit',recordId:'one'}),()=>form.paint(),()=>{});
  form.paint(); await vi.waitFor(()=>expect((state.values as any).firstName).toBe('Taylor'));
  const input=root.querySelector('uib-forms-textbox')!.shadowRoot!.querySelector('input')!;
  input.value='Changed'; input.dispatchEvent(new Event('input',{bubbles:true,composed:true}));
  expect((state.values as any).firstName).toBe('Changed');
  (root.querySelector('[data-uip-form-reset]') as HTMLElement).click();
  expect((state.values as any).firstName).toBe('Taylor');
  expect(write).not.toHaveBeenCalled();
  form.destroy(); host.remove();
});

it('preserves values and blocks retries when a write outcome is unknown', async () => {
  const host=document.createElement('div'), root=host.attachShadow({mode:'open'});
  root.innerHTML='<uib-forms-form data-uip-node="form"><uib-forms-textbox data-uip-node="name"></uib-forms-textbox></uib-forms-form><p data-uip-node="submit-error"></p><p data-uip-node="saved-result"></p>';
  document.body.append(host);
  const metadata:any={form:{node:'form',datasetId:'contacts',primaryKey:'id',fields:[{id:'first',node:'name',key:'firstName',datasetFieldId:'field',type:'string',visible:true,editable:true}],submit:{service:'dataset.write',readService:'dataset.read'}}};
  const state:Record<string,unknown>={}, write=vi.fn(async()=>{throw new Error('Connection interrupted');});
  let form:ReturnType<typeof attachFormRuntime>;
  form=attachFormRuntime(metadata,root,state,{services:{'dataset.write':write}},()=>({}),()=>form.paint(),()=>{});
  form.paint();
  const input=root.querySelector('uib-forms-textbox')!.shadowRoot!.querySelector('input')!;
  input.value='Taylor'; input.dispatchEvent(new Event('input',{bubbles:true,composed:true}));
  const control=root.querySelector('uib-forms-form')!;
  const submit=()=>control.dispatchEvent(new CustomEvent('uib-forms-form-submit',{bubbles:true,composed:true,detail:{valid:true}}));
  submit(); await vi.waitFor(()=>expect(state.commitOutcome).toBe('unknown'));
  expect((state.values as any).firstName).toBe('Taylor');
  expect(String(state.submitError)).toContain('Check saved records before submitting again');
  submit(); expect(write).toHaveBeenCalledTimes(1);
  expect(root.querySelector('[data-uip-form-reset]')?.hasAttribute('disabled')).toBe(true);
  form.destroy(); host.remove();
});

it('keeps the edited record identity and values when selection changes with unsaved edits', async () => {
  const host=document.createElement('div'), root=host.attachShadow({mode:'open'});
  root.innerHTML='<uib-forms-form data-uip-node="form"><uib-forms-textbox data-uip-node="name"></uib-forms-textbox></uib-forms-form><p data-uip-node="submit-error"></p>';
  document.body.append(host);
  const metadata:any={form:{node:'form',datasetId:'contacts',primaryKey:'id',fields:[{id:'first',node:'name',key:'firstName',datasetFieldId:'field',type:'string',visible:true,editable:true}],submit:{service:'dataset.write',readService:'dataset.read'}}};
  let selected='one'; const read=vi.fn(async (query:any)=>[{id:query.where.value,firstName:query.where.value === 'one' ? 'Taylor' : 'Riley'}]);
  const state:Record<string,unknown>={}; let form:ReturnType<typeof attachFormRuntime>;
  form=attachFormRuntime(metadata,root,state,{services:{'dataset.read':read}},()=>({operation:'edit',recordId:selected}),()=>form.paint(),()=>{});
  form.paint(); await vi.waitFor(()=>expect((state.values as any).firstName).toBe('Taylor'));
  const input=root.querySelector('uib-forms-textbox')!.shadowRoot!.querySelector('input')!;
  input.value='Unsaved'; input.dispatchEvent(new Event('input',{bubbles:true,composed:true}));
  selected='two'; form.paint();
  expect((state.values as any).firstName).toBe('Unsaved');
  expect(String(state.submitError)).toContain('Save or reset');
  expect(read).toHaveBeenCalledTimes(1);
  (root.querySelector('[data-uip-form-reset]') as HTMLElement).click();
  await vi.waitFor(()=>expect((state.values as any).firstName).toBe('Riley'));
  expect(read).toHaveBeenCalledTimes(2);
  form.destroy(); host.remove();
});

it('honors newly applied disabled restrictions while a record switch is pending', async () => {
  const host=document.createElement('div'), root=host.attachShadow({mode:'open'});
  root.innerHTML='<uib-forms-form data-uip-node="form"><uib-forms-textbox data-uip-node="name"></uib-forms-textbox></uib-forms-form><p data-uip-node="submit-error"></p>';
  document.body.append(host);
  const metadata:any={form:{node:'form',datasetId:'contacts',primaryKey:'id',fields:[{id:'first',node:'name',key:'firstName',datasetFieldId:'field',type:'string',visible:true,editable:true}],submit:{service:'dataset.write',readService:'dataset.read'}}};
  let selected='one', disabled=false; const write=vi.fn(); const state:Record<string,unknown>={}; let form:ReturnType<typeof attachFormRuntime>;
  form=attachFormRuntime(metadata,root,state,{services:{'dataset.read':async()=>[{id:'one',firstName:'Taylor'}],'dataset.write':write}},()=>({operation:'edit',recordId:selected,disabled}),()=>form.paint(),()=>{});
  form.paint(); await vi.waitFor(()=>expect((state.values as any).firstName).toBe('Taylor'));
  const input=root.querySelector('uib-forms-textbox')!.shadowRoot!.querySelector('input')!;
  input.value='Unsaved'; input.dispatchEvent(new Event('input',{bubbles:true,composed:true}));
  selected='two'; disabled=true; form.paint();
  root.querySelector('uib-forms-form')!.dispatchEvent(new CustomEvent('uib-forms-form-submit',{bubbles:true,composed:true,detail:{valid:true}}));
  expect(write).not.toHaveBeenCalled(); expect((state.values as any).firstName).toBe('Unsaved');
  form.destroy(); host.remove();
});
