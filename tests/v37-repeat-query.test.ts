// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { compositionAuthoring } from '../src/client/visual-artifacts/authoring-controls.js';
import { mountVisualArtifact } from '../packages/visual-artifacts/src/runtime.js';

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

it('authors a repeated field from the authorized query schema rather than an unrelated Dataset', async () => {
  vi.stubGlobal('Option', function (text: string, value: string) { const option = document.createElement('option'); option.textContent = text; option.value = value; return option; });
  const metadata: any = { kind: 'page', onLoad: [{ kind: 'service', reference: 'dataset.read', resultState: 'contacts', input: { literal: { datasetId: 'authorized' } } }] };
  const parent = document.createElement('div'), error = vi.fn();
  compositionAuthoring(parent, { metadata, node: 'name', repeatScope: { item: 'record', resultState: 'contacts' }, fieldBindingTargets: ['text'], change: edit => edit(metadata), error, draft: {}, datasets: async () => [
    { appliedSchema: { dataset: { id: 'authorized', key: 'contacts', name: 'Contacts' }, fields: [{ id: 'field-1', key: 'name', type: 'string' }, { id: 'field-2', key: 'active', type: 'boolean' }] } },
    { appliedSchema: { dataset: { id: 'other', key: 'other', name: 'Other' }, fields: [{ id: 'secret', key: 'secret', type: 'string' }] } }
  ] });
  const click = async (name: string) => { [...parent.querySelectorAll('button')].find(item => item.textContent === name)!.click(); await new Promise(resolve => setTimeout(resolve, 0)); };
  await click('Bind repeated record field'); expect(error).toHaveBeenCalled();
  await click('Load repeated Dataset fields');
  const field = parent.querySelector<HTMLSelectElement>('[aria-label="Repeated record field"]')!;
  expect([...field.options].map(option => option.value)).toEqual(['field-1', 'field-2']);
  field.value = 'field-2'; await click('Bind repeated record field');
  expect(metadata.bindings).toEqual([{ node: 'name', target: 'text', value: 'record.active' }]);
  const reopened = document.createElement('div');
  compositionAuthoring(reopened, { metadata, node: 'name', repeatScope: { item: 'record', resultState: 'contacts' }, fieldBindingTargets: ['text'], change: edit => edit(metadata), error, draft: { datasets: [{ appliedSchema: { dataset: { id: 'authorized', key: 'contacts', name: 'Contacts' }, fields: [{ id: 'field-1', key: 'name', type: 'string' }, { id: 'field-2', key: 'active', type: 'boolean' }] } }] }, datasets: async () => [] });
  expect(reopened.querySelector<HTMLSelectElement>('[aria-label="Repeated record field"]')!.value).toBe('field-2');
});
