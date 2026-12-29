// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { compositionAuthoring } from '../src/client/visual-artifacts/authoring-controls.js';
import { mountVisualArtifact } from '../packages/visual-artifacts/src/runtime.js';
import { evaluate } from '../packages/visual-artifacts/src/expression.js';
import { readFileSync } from 'node:fs';
import '@ui-base/forms/display-field';

it('automatically discovers applied Datasets for query configuration', async () => {
  vi.stubGlobal('Option', function (text: string, value: string) { const option = document.createElement('option'); option.textContent = text; option.value = value; return option; });
  const metadata: any = { kind:'page', displayName:'Demo', state:{ contacts:null } };
  const parent = document.createElement('div'); document.body.append(parent);
  const error = vi.fn();
  compositionAuthoring(parent, { metadata, change: edit => edit(metadata), error, datasets: async () => [{ appliedSchema: { dataset: { id:'authorized', key:'contacts', name:'Contacts' }, fields:[{ id:'id', key:'id', type:'id' }, { id:'name', key:'name', type:'string' }] } }] });
  await vi.waitFor(() => expect(parent.querySelector<HTMLSelectElement>('[aria-label="Query Dataset"]')!.value).toBe('authorized'));
  expect([...parent.querySelector<HTMLSelectElement>('[aria-label="Order by field"]')!.options].map(item => item.value)).toContain('name');
  [...parent.querySelectorAll('button')].find(button => button.textContent === 'Save protected query')!.click();
  await vi.waitFor(() => expect(metadata.onLoad?.[0]?.input.literal.datasetId).toBe('authorized'));
  expect(error).not.toHaveBeenCalled(); parent.remove();
});

it('accepts a normal query state name and rejects duplicate declarations', async () => {
  vi.stubGlobal('Option', function (text: string, value: string) { const option = document.createElement('option'); option.textContent = text; option.value = value; return option; });
  const metadata: any = { kind: 'page', displayName: 'Demo', state: {} };
  const parent = document.createElement('div'), error = vi.fn();
  compositionAuthoring(parent, { metadata, change: edit => edit(metadata), error, datasets: async () => [] });
  parent.querySelector<HTMLInputElement>('[aria-label="New local state"]')!.value = 'contacts';
  parent.querySelector<HTMLSelectElement>('[aria-label="New local state type"]')!.value = 'result';
  const button = [...parent.querySelectorAll('button')].find(item => item.textContent === 'Declare local state')!;
  button.click(); await new Promise(resolve => setTimeout(resolve, 0));
  expect(metadata.state).toEqual({ contacts: null });
  button.click(); await new Promise(resolve => setTimeout(resolve, 0));
  expect(error).toHaveBeenCalled();
});

it('authors a read-only field binding using an existing protected query and discovered metadata', async () => {
  vi.stubGlobal('Option', function (text: string, value: string) { const option = document.createElement('option'); option.textContent = text; option.value = value; return option; });
  const metadata: any = { kind: 'page', state: { contacts: {} }, onLoad: [{ kind: 'service', reference: 'dataset.read', resultState: 'contacts', input: { literal: { datasetId: 'authorized' } } }] };
  const parent = document.createElement('div');
  const error = vi.fn();
  compositionAuthoring(parent, { metadata, node: 'title', bindingTargets: ['text'], fieldBindingTargets: ['text'], change: edit => edit(metadata), error, draft: {}, datasets: async () => [{ appliedSchema: { dataset: { id: 'authorized', key: 'contacts', name: 'Contacts' }, fields: [{ id: '1', key: 'name', type: 'string' }, { id: '2', key: 'age', type: 'number' }, { id: '3', key: 'email', type: 'string' }] } }] });
  const click = async (name: string) => { [...parent.querySelectorAll('button')].find(button => button.textContent === name)!.click(); await new Promise(resolve => setTimeout(resolve, 0)); };
  await click('Bind Dataset field'); expect(error).toHaveBeenCalled();
  await click('Load authorized Datasets');
  const field = parent.querySelector<HTMLSelectElement>('[aria-label="Dataset field"]')!;
  expect([...field.options].map(option => option.value)).toEqual(['name', 'email']);
  field.value = 'name';
  await click('Bind Dataset field');
  expect(metadata.bindings).toEqual([{ node: 'title', target: 'text', value: 'local.contacts.rows.0.name' }]);
  field.value = 'email'; await click('Bind Dataset field');
  expect(metadata.bindings).toEqual([{ node: 'title', target: 'text', value: 'local.contacts.rows.0.email' }]);
  expect(metadata.onLoad[0].reference).toBe('dataset.read');
  const reopened = document.createElement('div');
  compositionAuthoring(reopened, { metadata, node: 'title', bindingTargets: ['text'], fieldBindingTargets: ['text'], change: edit => edit(metadata), error, draft: { datasets: [{ appliedSchema: { dataset: { id: 'authorized', key: 'contacts', name: 'Contacts' }, fields: [{ id: '1', key: 'name', type: 'string' }, { id: '3', key: 'email', type: 'string' }] } }] } as any, datasets: async () => [] });
  expect(reopened.textContent).toContain('Currently bound: text to contacts.email');
  expect(reopened.querySelector<HTMLSelectElement>('[aria-label="Dataset field"]')!.value).toBe('email');
});

it('resolves the authored field through the existing read adapter and handles denied reads', async () => {
  const artifact: any = { source: '<p data-uip-node="title"></p>', css: '', metadata: { schemaVersion: 1, artifactId: 'art_binding_demo', kind: 'page', name: 'page', displayName: 'Page', route: '/binding-demo', state: { contacts: null }, bindings: [{ node: 'title', target: 'text', value: 'local.contacts.rows.0.name' }], onLoad: [{ kind: 'service', reference: 'dataset.read', resultState: 'contacts', input: { literal: { datasetId: 'authorized' } } }] } };
  const read = vi.fn(async () => [{ name: 'Disposable contact' }]);
  const instance = mountVisualArtifact(artifact, { components: [], packages: [], services: { 'dataset.read': read } });
  document.body.append(instance.host); await new Promise(resolve => setTimeout(resolve, 0));
  expect(read).toHaveBeenCalledWith({ datasetId: 'authorized' });
  expect(evaluate('local.contacts.rows.0.name', { local: instance.state })).toBe('Disposable contact');
  instance.destroy();
  const denied = mountVisualArtifact(artifact, { components: [], packages: [], services: { 'dataset.read': async () => { throw Object.assign(new Error('Denied'), { code: 'APPLICATION_DATA_REQUEST_DENIED' }); } } });
  document.body.append(denied.host); await new Promise(resolve => setTimeout(resolve, 0));
  expect((denied.state.contacts as any).denied).toBe(true);
  expect((denied.state.contacts as any).rows).toEqual([]);
  expect(denied.host.shadowRoot!.querySelector('[role="alert"]')?.textContent).toContain('Dataset access was denied');
  denied.destroy();
});

it.each([['empty', [], undefined], ['null', [{ name: null }], null]])('handles %s read results without inventing a value', async (_name, rows, expected) => {
  const artifact: any = { source: '<p data-uip-node="title"></p>', css: '', metadata: { schemaVersion: 1, artifactId: 'art_binding_empty', kind: 'page', name: 'page', displayName: 'Page', route: '/binding-empty', state: { contacts: null }, bindings: [{ node: 'title', target: 'text', value: 'local.contacts.rows.0.name' }], onLoad: [{ kind: 'service', reference: 'dataset.read', resultState: 'contacts', input: { literal: { datasetId: 'authorized' } } }] } };
  const instance = mountVisualArtifact(artifact, { components: [], packages: [], services: { 'dataset.read': async () => rows } });
  document.body.append(instance.host); await new Promise(resolve => setTimeout(resolve, 0));
  expect(evaluate('local.contacts.rows.0.name', { local: instance.state })).toBe(expected);
  expect((instance.state.contacts as any).empty).toBe(rows.length === 0);
  instance.destroy();
});

it.each([['empty', []], ['null', [{ name: null }]], ['record', [{ name: 'Avery' }]]])('renders a bound package setting for %s results', async (_name, rows) => {
  const manifest = JSON.parse(readFileSync('node_modules/@ui-base/forms/ui.component.json', 'utf8'));
  const definition = manifest.components.find((entry: any) => entry.tagName === 'uib-forms-display-field');
  const artifact: any = { source:'<uib-forms-display-field data-uip-node="field" data-uip-component="@ui-base/forms:uib-forms-display-field"></uib-forms-display-field>', css:'', metadata:{schemaVersion:1,artifactId:'art_setting',kind:'page',name:'page',displayName:'Page',route:'/setting',state:{contacts:null},bindings:[{node:'field',target:'setting:value',value:'local.contacts.rows.0.name'}],onLoad:[{kind:'service',reference:'dataset.read',resultState:'contacts',input:{literal:{datasetId:'authorized'}}}]} };
  const instance = mountVisualArtifact(artifact, {components:[],packages:[{id:definition.identity.componentId,tagName:definition.tagName,definition}],services:{'dataset.read':async()=>rows}});
  document.body.append(instance.host);
  await new Promise(resolve => setTimeout(resolve, 0));
  const field = instance.host.shadowRoot!.querySelector('uib-forms-display-field');
  expect(field).not.toBeNull();
  if (rows.length && rows[0].name) expect(field!.getAttribute('value')).toBe('Avery');
  instance.destroy();
});
