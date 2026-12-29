// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { compositionAuthoring } from '../src/client/visual-artifacts/authoring-controls.js';
import { mountVisualArtifact } from '../packages/visual-artifacts/src/runtime.js';
import { readFileSync } from 'node:fs';
import '@ui-base/ui/card';
import '@ui-base/forms/textbox';
import '@ui-base/forms/select';

it('authors repeated records from a protected query and refuses conflicting aliases', async () => {
  vi.stubGlobal('Option', function (text: string, value: string) { const option = document.createElement('option'); option.textContent = text; option.value = value; return option; });
  const metadata: any = { kind: 'page', state: { contacts: null }, onLoad: [{ kind: 'service', reference: 'dataset.read', resultState: 'contacts', input: { literal: { datasetId: 'authorized' } } }] };
  const parent = document.createElement('div'), error = vi.fn();
  compositionAuthoring(parent, { metadata, node: 'row', change: edit => edit(metadata), error, datasets: async () => [] });
  const click = async () => { [...parent.querySelectorAll('button')].find(button => button.textContent === 'Repeat query records')!.click(); await new Promise(resolve => setTimeout(resolve, 0)); };
  const alias = parent.querySelector<HTMLInputElement>('[aria-label="Record item name"]')!;
  alias.value = 'local'; await click();
  expect(error).toHaveBeenCalled();
  expect(metadata.repeaters).toBeUndefined();
  alias.value = 'record'; await click();
  expect(metadata.repeaters).toEqual([{ node: 'row', collection: 'local.contacts.rows', item: 'record' }]);
});

it('authors Repeater query controls using fields from its own protected query', async () => {
  vi.stubGlobal('Option', function (text: string, value: string) { const option = document.createElement('option'); option.textContent = text; option.value = value; return option; });
  const metadata: any = { kind: 'page', repeaters: [{ node: 'row', collection: 'local.contacts.rows', item: 'record' }], onLoad: [{ kind: 'service', reference: 'dataset.read', resultState: 'contacts', input: { literal: { datasetId: 'authorized' } } }, { kind: 'service', reference: 'dataset.read', resultState: 'foreign', input: { literal: { datasetId: 'other' } } }] };
  const parent = document.createElement('div'), error = vi.fn();
  compositionAuthoring(parent, { metadata, node: 'row', change: edit => edit(metadata), error, draft: {}, datasets: async () => [{ appliedSchema: { dataset: { id: 'authorized', key: 'contacts', name: 'Contacts' }, fields: [{ id: 'field-1', key: 'name', type: 'string' }] } }] });
  expect([...parent.querySelector<HTMLSelectElement>('[aria-label="Collection query"]')!.options].map(option => option.value)).toEqual(['contacts']);
  const click = async (name: string) => { [...parent.querySelectorAll('button')].find(button => button.textContent === name)!.click(); await new Promise(resolve => setTimeout(resolve, 0)); };
  await click('Load collection Dataset fields'); await click('Add query field');
  expect(metadata.collectionQueries).toEqual([{ node: 'row', datasetId: 'authorized', resultState: 'contacts', columns: [{ fieldId: 'field-1', label: 'name' }] }]);
  expect(error).not.toHaveBeenCalled();
});

it('renders each protected query result using the existing repeater and field bindings', async () => {
  const artifact: any = { source: '<ul data-uip-node="list"><li data-uip-node="row"><span data-uip-node="name"></span></li></ul>', css: '', metadata: {
    schemaVersion: 1, artifactId: 'art_directory', kind: 'page', name: 'directory', displayName: 'Directory', route: '/directory',
    state: { contacts: null }, repeaters: [{ node: 'row', collection: 'local.contacts.rows', item: 'record' }],
    bindings: [{ node: 'name', target: 'text', value: 'record.firstName' }],
    onLoad: [{ kind: 'service', reference: 'dataset.read', resultState: 'contacts', input: { literal: { datasetId: 'authorized' } } }]
  } };
  const read = vi.fn(async () => [{ id: 'one', firstName: 'Avery' }, { id: 'two', firstName: 'Riley' }]);
  const instance = mountVisualArtifact(artifact, { components: [], packages: [], services: { 'dataset.read': read } });
  document.body.append(instance.host); await new Promise(resolve => setTimeout(resolve, 0));
  expect(read).toHaveBeenCalledWith({ datasetId: 'authorized' });
  expect([...instance.root.querySelectorAll('li')].map(node => node.textContent)).toEqual(['Avery', 'Riley']);
  instance.destroy();
});

it('uses protected collection queries for Repeater search, sorting, and equality filters', async () => {
  const artifact: any = { source: '<div><div data-uip-node="row"><span data-uip-node="name"></span></div></div>', css: '', metadata: {
    schemaVersion: 1, artifactId: 'art_directory', kind: 'page', name: 'directory', displayName: 'Directory', route: '/directory',
    state: { contacts: null }, repeaters: [{ node: 'row', collection: 'local.contacts.rows', item: 'record' }],
    bindings: [{ node: 'name', target: 'text', value: 'record.name' }],
    onLoad: [{ kind: 'service', reference: 'dataset.read', resultState: 'contacts', input: { literal: { datasetId: 'authorized', limit: 10 } } }],
    collectionQueries: [{ node: 'row', datasetId: 'authorized', resultState: 'contacts', columns: [{ fieldId: 'name-id', label: 'Name', sortable: true }, { fieldId: 'active-id', label: 'Active' }], search: { enabled: true, fieldIds: ['name-id'], placeholder: 'Find' }, filters: [{ fieldId: 'active-id', label: 'Active', type: 'boolean', enabled: true }] }]
  } };
  const schema = vi.fn(async () => ({ dataset: { id: 'authorized' }, fields: [{ id: 'name-id', key: 'name', type: 'string' }, { id: 'active-id', key: 'active', type: 'boolean' }] }));
  const query = vi.fn(async () => [{ name: 'Avery', active: true }]);
  const instance = mountVisualArtifact(artifact, { components: [], packages: [], services: { 'dataset.read': async () => [{ name: 'Avery', active: true }], 'dataset.schema': schema, 'dataset.gridQuery': query } });
  document.body.append(instance.host);
  await vi.waitFor(() => expect(instance.root.querySelector('uib-forms-textbox')).not.toBeNull());
  const search = instance.root.querySelector<any>('uib-forms-textbox')!;
  search.value = 'ave'; search.dispatchEvent(new Event('input', { bubbles: true }));
  await vi.waitFor(() => expect(query).toHaveBeenCalledWith(expect.objectContaining({ search: 'ave', datasetId: 'authorized' })));
  const filter = [...instance.root.querySelectorAll<any>('uib-forms-select')].find(item => item.getAttribute('label') === 'Active')!;
  filter.value = 'true'; filter.dispatchEvent(new CustomEvent('uib-forms-select-change'));
  await vi.waitFor(() => expect(query).toHaveBeenCalledWith(expect.objectContaining({ search: 'ave', filters: [{ fieldId: 'active-id', value: true }] })));
  const sort = [...instance.root.querySelectorAll<any>('uib-forms-select')].find(item => item.getAttribute('label') === 'Sort records')!;
  sort.value = 'name-id:desc'; sort.dispatchEvent(new CustomEvent('uib-forms-select-change'));
  await vi.waitFor(() => expect(query).toHaveBeenCalledWith(expect.objectContaining({ fieldId: 'name-id', direction: 'desc', search: 'ave', filters: [{ fieldId: 'active-id', value: true }] })));
  expect(instance.root.querySelector('uib-forms-textbox')).toBe(search);
  [...instance.root.querySelectorAll<HTMLElement>('uib-action-button')].find(button => button.textContent === 'Clear filters')!.click();
  await vi.waitFor(() => expect(query).toHaveBeenCalledWith(expect.objectContaining({ search: 'ave', filters: [] })));
  expect(instance.root.querySelector('uib-forms-textbox')).toBe(search);
  instance.destroy();
});

it('does not present Repeater query controls or rows when collection schema access is denied', async () => {
  const artifact: any = { source: '<div data-uip-node="row"><span data-uip-node="name"></span></div>', css: '', metadata: {
    schemaVersion: 1, artifactId: 'art_directory', kind: 'page', name: 'directory', displayName: 'Directory', route: '/directory',
    state: { contacts: null }, repeaters: [{ node: 'row', collection: 'local.contacts.rows', item: 'record' }],
    bindings: [{ node: 'name', target: 'text', value: 'record.name' }],
    onLoad: [{ kind: 'service', reference: 'dataset.read', resultState: 'contacts', input: { literal: { datasetId: 'authorized' } } }],
    collectionQueries: [{ node: 'row', datasetId: 'authorized', resultState: 'contacts', columns: [{ fieldId: 'name-id', label: 'Name', sortable: true }] }]
  } };
  const query = vi.fn();
  const instance = mountVisualArtifact(artifact, { components: [], packages: [], services: { 'dataset.read': async () => [{ name: 'must not appear' }], 'dataset.schema': async () => { throw new Error('denied'); }, 'dataset.gridQuery': query }, onError: () => {} });
  document.body.append(instance.host);
  await vi.waitFor(() => expect(instance.root.textContent).toContain('Collection fields are unavailable or access was denied.'));
  expect(instance.root.textContent).not.toContain('must not appear');
  expect(query).not.toHaveBeenCalled();
  instance.destroy();
});

it('reports empty and denied protected query results for a Repeater', async () => {
  const artifact:any = { source:'<div data-uip-node="row"><span data-uip-node="value"></span></div>', css:'', metadata:{schemaVersion:1,artifactId:'art_repeat',kind:'page',name:'repeat',displayName:'Repeat',route:'/repeat',state:{records:null},repeaters:[{node:'row',collection:'local.records.rows',item:'record'}],onLoad:[{kind:'service',reference:'dataset.read',resultState:'records',input:{literal:{datasetId:'authorized'}}}]} };
  const empty = mountVisualArtifact(artifact,{components:[],packages:[],services:{'dataset.read':async()=>[]}});
  document.body.append(empty.host);
  await vi.waitFor(()=>expect(empty.root.textContent).toContain('No records to display.'));
  empty.destroy();
  const denied = mountVisualArtifact(artifact,{components:[],packages:[],services:{'dataset.read':async()=>{throw Object.assign(new Error('Denied'),{code:'APPLICATION_DATA_REQUEST_DENIED'});}}});
  document.body.append(denied.host);
  await vi.waitFor(()=>expect(denied.root.textContent).toContain('Records are unavailable. Check your sign-in and Dataset access.'));
  expect(denied.root.querySelector('[role="alert"]')).not.toBeNull(); denied.destroy();
});

it('keeps previously authorized records visible during refresh and clears them if the refresh is denied', async () => {
  let rejectRefresh!: (reason: unknown) => void;
  const read = vi.fn().mockResolvedValueOnce([{ name: 'Avery' }]).mockImplementationOnce(() => new Promise((_, reject) => { rejectRefresh = reject; }));
  const query = { kind: 'service', reference: 'dataset.read', resultState: 'records', input: { literal: { datasetId: 'authorized' } } };
  const artifact: any = { source: '<button data-uip-node="refresh">Refresh</button><div data-uip-node="row"><span data-uip-node="value"></span></div>', css: '', metadata: { schemaVersion: 1, artifactId: 'art_repeat', kind: 'page', name: 'repeat', displayName: 'Repeat', route: '/repeat', state: { records: null }, repeaters: [{ node: 'row', collection: 'local.records.rows', item: 'record' }], bindings: [{ node: 'value', target: 'text', value: 'record.name' }], onLoad: [query], events: [{ node: 'refresh', event: 'click', actions: [query] }] } };
  const instance = mountVisualArtifact(artifact, { components: [], packages: [], services: { 'dataset.read': read }, onError: () => {} });
  document.body.append(instance.host);
  await vi.waitFor(() => expect(instance.root.textContent).toContain('Avery'));
  instance.root.querySelector<HTMLButtonElement>('[data-uip-node="refresh"]')!.click();
  expect(instance.root.textContent).toContain('Avery');
  rejectRefresh(Object.assign(new Error('Denied'), { code: 'APPLICATION_DATA_REQUEST_DENIED' }));
  await vi.waitFor(() => expect(instance.root.textContent).toContain('Records are unavailable.'));
  expect(instance.root.textContent).not.toContain('Avery');
  instance.destroy();
});

it('resolves a repeated field by permanent identity and fails closed if schema access is denied', async () => {
  const artifact:any = { source:'<div data-uip-node="row"><span data-uip-node="value"></span></div>',css:'',metadata:{schemaVersion:1,artifactId:'art_repeat',kind:'page',name:'repeat',displayName:'Repeat',route:'/repeat',state:{records:null},repeaters:[{node:'row',collection:'local.records.rows',item:'record'}],bindings:[{node:'value',target:'text',value:'record.oldName',recordField:{datasetId:'authorized',fieldId:'field-1',repeaterNode:'row',resultState:'records'}}],onLoad:[{kind:'service',reference:'dataset.read',resultState:'records',input:{literal:{datasetId:'authorized'}}}]} };
  const schema=vi.fn(async()=>({dataset:{id:'authorized'},fields:[{id:'field-1',key:'newName'}]}));
  const options:any={components:[],packages:[],services:{'dataset.read':async()=>[{newName:'Avery'}],'dataset.schema':schema}};
  const instance=mountVisualArtifact(artifact,options); document.body.append(instance.host);
  await vi.waitFor(()=>expect(instance.root.textContent).toContain('Avery'));
  expect(schema).toHaveBeenCalledWith({kind:'binding',datasetId:'authorized',node:'value',fieldIds:['field-1']}); instance.destroy();
  options.services['dataset.schema']=async()=>{throw new Error('Denied');};
  const denied=mountVisualArtifact(artifact,options); document.body.append(denied.host);
  await vi.waitFor(()=>expect((denied.state.records as any)?.rows?.length).toBe(1));
  await vi.waitFor(()=>expect(denied.root.textContent).toContain('Record field is unavailable or access was denied.'));
  expect(denied.root.textContent).not.toContain('Avery'); denied.destroy();
});

it('waits for an authorized heading before mounting an interactive repeated Card', async () => {
  const definition = JSON.parse(readFileSync('node_modules/@ui-base/ui/ui.component.json', 'utf8')).components.find((item: any) => item.tagName === 'uib-card');
  let resolveSchema!: (value: unknown) => void;
  const pending = new Promise(resolve => { resolveSchema = resolve; });
  const artifact: any = { source: `<div data-uip-node="row"><uib-card data-uip-node="card" data-uip-component="${definition.identity.componentId}" data-uip-settings='{"interactionMode":"selectable"}'></uib-card></div>`, css: '', metadata: { schemaVersion: 1, artifactId: 'art_repeat', kind: 'page', name: 'repeat', displayName: 'Repeat', route: '/repeat', state: { records: null }, repeaters: [{ node: 'row', collection: 'local.records.rows', item: 'record' }], bindings: [{ node: 'card', target: 'setting:heading', value: 'record.name', recordField: { datasetId: 'authorized', fieldId: 'field-1', repeaterNode: 'row', resultState: 'records' } }], onLoad: [{ kind: 'service', reference: 'dataset.read', resultState: 'records', input: { literal: { datasetId: 'authorized' } } }] } };
  const error = vi.fn();
  const instance = mountVisualArtifact(artifact, { components: [], packages: [{ id: definition.identity.componentId, tagName: definition.tagName, definition }], services: { 'dataset.read': async () => [{ name: 'Avery' }], 'dataset.schema': async () => pending }, onError: error });
  document.body.append(instance.host);
  await vi.waitFor(() => expect(instance.root.textContent).toContain('Loading record field'));
  expect(error).not.toHaveBeenCalled();
  resolveSchema({ dataset: { id: 'authorized' }, fields: [{ id: 'field-1', key: 'name' }] });
  await vi.waitFor(() => expect(instance.root.querySelector('uib-card')?.getAttribute('heading')).toBe('Avery'));
  expect(error).not.toHaveBeenCalled(); instance.destroy();
});

it('uses the authorized current key for repeated component properties after a field rename', async () => {
  const tag = 'test-repeat-property';
  if (!customElements.get(tag)) customElements.define(tag, class extends HTMLElement {});
  const artifact: any = { source: '<div data-uip-node="row"><test-repeat-property data-uip-node="value" data-uip-component="test:property"></test-repeat-property></div>', css: '', metadata: { schemaVersion: 1, artifactId: 'art_repeat', kind: 'page', name: 'repeat', displayName: 'Repeat', route: '/repeat', state: { records: null }, repeaters: [{ node: 'row', collection: 'local.records.rows', item: 'record' }], bindings: [{ node: 'value', target: 'property:value', value: 'record.oldName', recordField: { datasetId: 'authorized', fieldId: 'field-1', repeaterNode: 'row', resultState: 'records' } }], onLoad: [{ kind: 'service', reference: 'dataset.read', resultState: 'records', input: { literal: { datasetId: 'authorized' } } }] } };
  const instance = mountVisualArtifact(artifact, { components: [], packages: [{ id: 'test:property', tagName: tag }], services: { 'dataset.read': async () => [{ oldName: 'stale', newName: 'current' }], 'dataset.schema': async () => ({ dataset: { id: 'authorized' }, fields: [{ id: 'field-1', key: 'newName' }] }) } } as any);
  document.body.append(instance.host);
  await vi.waitFor(() => expect((instance.root.querySelector(tag) as any)?.value).toBe('current'));
  instance.destroy();
});

it('authors a repeated field from the authorized query schema rather than an unrelated Dataset', async () => {
  vi.stubGlobal('Option', function (text: string, value: string) { const option = document.createElement('option'); option.textContent = text; option.value = value; return option; });
  const metadata: any = { kind: 'page', onLoad: [{ kind: 'service', reference: 'dataset.read', resultState: 'contacts', input: { literal: { datasetId: 'authorized' } } }] };
  const parent = document.createElement('div'), error = vi.fn();
  compositionAuthoring(parent, { metadata, node: 'name', repeatScope: { item: 'record', resultState: 'contacts', repeaterNode:'row' }, fieldBindingTargets: ['text'], change: edit => edit(metadata), error, draft: {}, datasets: async () => [
    { appliedSchema: { dataset: { id: 'authorized', key: 'contacts', name: 'Contacts' }, fields: [{ id: 'field-1', key: 'name', type: 'string' }, { id: 'field-2', key: 'active', type: 'boolean' }] } },
    { appliedSchema: { dataset: { id: 'other', key: 'other', name: 'Other' }, fields: [{ id: 'secret', key: 'secret', type: 'string' }] } }
  ] });
  const click = async (name: string) => { [...parent.querySelectorAll('button')].find(item => item.textContent === name)!.click(); await new Promise(resolve => setTimeout(resolve, 0)); };
  await click('Bind repeated record field'); expect(error).toHaveBeenCalled();
  document.body.append(parent);
  await click('Refresh Dataset fields');
  const field = parent.querySelector<HTMLSelectElement>('[aria-label="Repeated record field"]')!;
  expect([...field.options].map(option => option.value)).toEqual(['field-1', 'field-2']);
  field.value = 'field-2'; await click('Bind repeated record field');
  expect(metadata.bindings).toEqual([{ node: 'name', target: 'text', value: 'record.active', recordField:{datasetId:'authorized',fieldId:'field-2',repeaterNode:'row',resultState:'contacts'} }]);
  const reopened = document.createElement('div');
  compositionAuthoring(reopened, { metadata, node: 'name', repeatScope: { item: 'record', resultState: 'contacts' }, fieldBindingTargets: ['text'], change: edit => edit(metadata), error, draft: { datasets: [{ appliedSchema: { dataset: { id: 'authorized', key: 'contacts', name: 'Contacts' }, fields: [{ id: 'field-1', key: 'name', type: 'string' }, { id: 'field-2', key: 'active', type: 'boolean' }] } }] }, datasets: async () => [] });
  expect(reopened.querySelector<HTMLSelectElement>('[aria-label="Repeated record field"]')!.value).toBe('field-2');
  expect(reopened.textContent).toContain('Currently bound: Text to Active for each record.');
  parent.remove();
});

it('automatically discovers friendly repeated-record field labels', async () => {
  vi.stubGlobal('Option', function (text:string, value:string) { const option=document.createElement('option'); option.textContent=text; option.value=value; return option; });
  const metadata:any = { kind:'page', onLoad:[{ kind:'service', reference:'dataset.read', resultState:'contacts', input:{literal:{datasetId:'authorized'}} }] };
  const parent=document.createElement('div'); document.body.append(parent);
  compositionAuthoring(parent, { metadata, node:'card', repeatScope:{item:'record',resultState:'contacts'}, fieldBindingTargets:['setting:heading'], change: edit => edit(metadata), error:vi.fn(), datasets:async()=>[{appliedSchema:{dataset:{id:'authorized',key:'contacts',name:'Contacts'},fields:[{id:'first',key:'firstName',type:'string'}]}}] });
  await vi.waitFor(() => expect(parent.querySelector<HTMLSelectElement>('[aria-label="Repeated record field"]')!.value).toBe('first'));
  expect(parent.querySelector<HTMLSelectElement>('[aria-label="Repeated record field"]')!.selectedOptions[0].textContent).toBe('First Name');
  expect(parent.querySelector<HTMLSelectElement>('[aria-label="Repeated record property"]')!.selectedOptions[0].textContent).toBe('Heading');
  parent.remove();
});
