// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { resolveDatasetGridColumns } from '../packages/visual-artifacts/src/dataset-grid.js';
import { compositionAuthoring } from '../src/client/visual-artifacts/authoring-controls.js';
import { validateArtifact } from '../packages/visual-artifacts/src/validation.js';
import { mountVisualArtifact } from '../packages/visual-artifacts/src/runtime.js';
import { readFileSync } from 'node:fs';
import '@ui-base/ui/data-grid';
import '@ui-base/forms/textbox'; import '@ui-base/forms/select'; import '@ui-base/forms/form'; import '@ui-base/ui/action-button';
import { releasedRuntimeServices } from '../src/shared/released-runtime-services.js';

const schema = { dataset: { id: 'dataset-1', key: 'people', name: 'People' }, fields: [
  { id: 'field-1', key: 'firstName', type: 'string' },
  { id: 'field-2', key: 'active', type: 'boolean' }
] };

it('admits schema requests only for saved repeated-field identities', async () => {
  const metadata:any = {artifactId:'page',bindings:[{node:'name',target:'text',value:'record.firstName',recordField:{datasetId:'dataset-1',fieldId:'field-1',repeaterNode:'repeat',resultState:'people'}}]};
  const request=vi.fn(async (url:string, init?:RequestInit) => url === '/auth/session' ? {ok:true,json:async()=>({csrf:'csrf'})} : {ok:true,json:async()=>schema});
  const services=releasedRuntimeServices({releaseId:'release',metadata,request:request as any});
  await services['dataset.schema']({kind:'binding',datasetId:'dataset-1',node:'name',fieldIds:['field-1']});
  expect(JSON.parse(String(request.mock.calls[1][1]?.body))).toMatchObject({contract:'binding-schema:name',values:{}});
  await expect(services['dataset.schema']({kind:'binding',datasetId:'dataset-1',node:'name',fieldIds:['secret']})).rejects.toThrow();
  await expect(services['dataset.schema']({kind:'binding',datasetId:'other',node:'name',fieldIds:['field-1']})).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(2);
});

it('sends configured partial text search through the protected Grid service', async () => {
  const manifest = JSON.parse(readFileSync('node_modules/@ui-base/ui/ui.component.json', 'utf8'));
  const definition = manifest.components.find((entry: any) => entry.tagName === 'uib-data-grid');
  const artifact: any = { source: '<uib-data-grid data-uip-node="grid" data-uip-component="@ui-base/ui:uib-data-grid"></uib-data-grid>', css: '', metadata: { schemaVersion: 1, artifactId: 'art_grid', kind: 'page', name: 'grid', displayName: 'Grid', route: '/grid', state: { people: null }, onLoad: [{ kind: 'service', reference: 'dataset.read', resultState: 'people', input: { literal: { datasetId: 'dataset-1' } } }], dataGrids: [{ node: 'grid', datasetId: 'dataset-1', resultState: 'people', columns: [{ fieldId: 'field-1', label: 'Name' }], search: { enabled: true, fieldIds: ['field-1'], placeholder: 'Search names' } }] } };
  const query = vi.fn(async () => [{ firstName: 'Avery' }]);
  const instance = mountVisualArtifact(artifact, { components: [], packages: [{ id: definition.identity.componentId, tagName: definition.tagName, definition }], services: { 'dataset.read': async () => [], 'dataset.schema': async () => schema, 'dataset.gridQuery': query }, onError: () => {} });
  document.body.append(instance.host);
  await vi.waitFor(() => expect(instance.root.querySelector('uib-forms-textbox[label="Search"]')).not.toBeNull());
  const search = instance.root.querySelector<any>('uib-forms-textbox[label="Search"]')!;
  const grid = instance.root.querySelector('uib-data-grid');
  const input = search.shadowRoot!.querySelector('input')!; input.focus(); input.value = 'ver'; input.setSelectionRange(1, 2); input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  await vi.waitFor(() => expect(query).toHaveBeenCalled());
  await vi.waitFor(() => expect(instance.root.querySelector('uib-data-grid')?.shadowRoot?.textContent).toContain('Avery'));
  expect(query.mock.calls.at(-1)?.[0]).toMatchObject({ search: 'ver', query: { where: { or: [{ field: 'firstName', op: 'contains', value: 'ver' }] } } });
  await vi.waitFor(() => expect(instance.root.querySelector('uib-forms-textbox[label="Search"]')).toBe(search));
  expect(instance.root.querySelector('uib-data-grid')).toBe(grid);
  expect(search.shadowRoot!.querySelector('input')).toBe(input);
  expect(search.shadowRoot!.activeElement).toBe(input);
  expect([input.selectionStart, input.selectionEnd]).toEqual([1, 2]);
  instance.destroy();
});

it('uses a configured Boolean filter with the protected query and can clear it', async () => {
  const manifest = JSON.parse(readFileSync('node_modules/@ui-base/ui/ui.component.json', 'utf8'));
  const definition = manifest.components.find((entry: any) => entry.tagName === 'uib-data-grid');
  const artifact: any = { source: '<uib-data-grid data-uip-node="grid" data-uip-component="@ui-base/ui:uib-data-grid"></uib-data-grid>', css: '', metadata: { schemaVersion: 1, artifactId: 'art_grid', kind: 'page', name: 'grid', displayName: 'Grid', route: '/grid', state: { people: null }, onLoad: [{ kind: 'service', reference: 'dataset.read', resultState: 'people', input: { literal: { datasetId: 'dataset-1' } } }], dataGrids: [{ node: 'grid', datasetId: 'dataset-1', resultState: 'people', columns: [{ fieldId: 'field-1', label: 'Name', sortable: true }, { fieldId: 'field-2', label: 'Active' }], defaultSort: { fieldId: 'field-1', direction: 'asc' }, filters: [{ fieldId: 'field-2', label: 'Active', type: 'boolean', enabled: true }] }] } };
  const query = vi.fn(async (input: any) => input.filters.length ? [{ firstName: 'Avery', active: true }] : [{ firstName: 'Avery', active: true }, { firstName: 'Jordan', active: false }]);
  const instance = mountVisualArtifact(artifact, { components: [], packages: [{ id: definition.identity.componentId, tagName: definition.tagName, definition }], services: { 'dataset.read': async () => [], 'dataset.schema': async () => schema, 'dataset.gridQuery': query }, onError: () => {} });
  document.body.append(instance.host);
  await vi.waitFor(() => expect(instance.root.querySelector('uib-data-grid')?.getAttribute('sort-direction')).toBe('asc'));
  const filter = instance.root.querySelector<any>('uib-forms-select[label="Active"]')!;
  filter.value = 'true';
  await vi.waitFor(() => expect(query.mock.calls.at(-1)?.[0].query.where).toEqual({ field: 'active', op: 'eq', value: true }));
  expect(query.mock.calls.at(-1)?.[0].query.orderBy).toEqual([{ field: 'firstName', direction: 'asc' }]);
  expect(instance.root.querySelector('uib-forms-select[label="Active"]')).toBe(filter);
  filter.value = '';
  await vi.waitFor(() => expect(query.mock.calls.at(-1)?.[0].filters).toEqual([]));
  instance.destroy();
});

it('applies protected sorting only after success and retains the previous indicator on failure', async () => {
  const manifest = JSON.parse(readFileSync('node_modules/@ui-base/ui/ui.component.json', 'utf8'));
  const definition = manifest.components.find((entry: any) => entry.tagName === 'uib-data-grid');
  const artifact: any = { source: '<uib-data-grid data-uip-node="grid" data-uip-component="@ui-base/ui:uib-data-grid"></uib-data-grid>', css: '', metadata: { schemaVersion: 1, artifactId: 'art_grid', kind: 'page', name: 'grid', displayName: 'Grid', route: '/grid', state: { people: null }, onLoad: [{ kind: 'service', reference: 'dataset.read', resultState: 'people', input: { literal: { datasetId: 'dataset-1', limit: 5, where: { field: 'active', op: 'eq', value: true } } } }], dataGrids: [{ node: 'grid', datasetId: 'dataset-1', resultState: 'people', columns: [{ fieldId: 'field-1', label: 'Name', sortable: true }], defaultSort: { fieldId: 'field-1', direction: 'asc' } }] } };
  const sort = vi.fn(async (input: any) => { if (input.direction === 'desc') throw new Error('Denied'); return [{ firstName: 'Avery' }, { firstName: 'Jordan' }]; });
  const instance = mountVisualArtifact(artifact, { components: [], packages: [{ id: definition.identity.componentId, tagName: definition.tagName, definition }], services: { 'dataset.read': async () => [], 'dataset.schema': async () => schema, 'dataset.gridQuery': sort }, onError: () => {} });
  document.body.append(instance.host);
  await vi.waitFor(() => expect(instance.root.querySelector('uib-data-grid')?.getAttribute('sort-direction')).toBe('asc'));
  expect(sort.mock.calls[0][0].query).toMatchObject({ limit: 5, where: { field: 'active', op: 'eq', value: true }, orderBy: [{ field: 'firstName', direction: 'asc' }] });
  instance.root.querySelector('uib-data-grid')!.dispatchEvent(new CustomEvent('uib-sort-request', { detail: { fieldId: 'field-1', direction: 'desc' } }));
  await vi.waitFor(() => expect(sort).toHaveBeenCalledTimes(2));
  expect(instance.root.querySelector('uib-data-grid')?.getAttribute('sort-direction')).toBe('asc');
  expect(instance.root.textContent).toContain('Denied');
  instance.destroy();
});

it('sends only saved sortable identities and directions to the protected Grid endpoint', async () => {
  const calls: any[] = [];
  const metadata: any = { artifactId: 'art_grid', dataGrids: [{ node: 'grid', datasetId: 'dataset-1', columns: [{ fieldId: 'field-1', sortable: true }, { fieldId: 'secret' }] }] };
  const services = releasedRuntimeServices({ releaseId: 'release-1', metadata, request: (async (url: string, init?: RequestInit) => { if (url === '/auth/session') return Response.json({ csrf: 'test' }); calls.push(JSON.parse(String(init?.body))); return Response.json([]); }) as typeof fetch });
  await services['dataset.gridQuery']({ node: 'grid', datasetId: 'dataset-1', fieldId: 'field-1', direction: 'asc', query: { ignored: true } });
  expect(calls[0]).toMatchObject({ contract: 'grid-query:grid', values: { fieldId: 'field-1', direction: 'asc' } });
  await expect(services['dataset.gridQuery']({ node: 'grid', datasetId: 'dataset-1', fieldId: 'secret', direction: 'asc' })).rejects.toThrow();
  await expect(services['dataset.gridQuery']({ node: 'grid', datasetId: 'dataset-1', fieldId: 'field-1', direction: 'invalid' })).rejects.toThrow();
  expect(calls).toHaveLength(1);
});

it('synchronizes the Grid after the Form selector reads a record', async () => {
  const manifest = JSON.parse(readFileSync('node_modules/@ui-base/ui/ui.component.json', 'utf8'));
  const definition = manifest.components.find((entry: any) => entry.tagName === 'uib-data-grid');
  const form: any = { metadata: { schemaVersion: 1, artifactId: 'art_form', componentId: 'cmp_platform_form', kind: 'component', name: 'form', displayName: 'Form', capabilities: ['visual','form'], modes: { default: 'public', overrides: { public: {} } }, public: { properties: { operation: { type: 'string', default: 'edit' }, recordSelectorLabel: { type: 'string', default: 'firstName' } }, events: {}, slots: [] }, form: { node: 'form', datasetId: 'dataset-1', primaryKey: 'id', fields: [{ id: 'name', node: 'name', key: 'firstName', datasetFieldId: 'field-1', type: 'string', visible: true, editable: true }], submit: { service: 'dataset.write', readService: 'dataset.read' } }, state: {} }, source: '<section data-uip-node="content"><uib-forms-form data-uip-node="form"><uib-forms-textbox data-uip-node="name"></uib-forms-textbox></uib-forms-form><p data-uip-node="submit-error"></p></section>', css: '' };
  const rows = [{ id: 'one', firstName: 'Avery' }, { id: 'two', firstName: 'Jordan' }];
  const page: any = { source: '<uib-data-grid data-uip-node="grid" data-uip-component="@ui-base/ui:uib-data-grid" selection-key="id"></uib-data-grid><uip-component data-uip-node="target" data-uip-component="cmp_platform_form"></uip-component>', css: '', metadata: { schemaVersion: 1, artifactId: 'art_page', kind: 'page', name: 'page', displayName: 'Page', route: '/page', state: { people: null }, onLoad: [{ kind: 'service', reference: 'dataset.read', resultState: 'people', input: { literal: { datasetId: 'dataset-1' } } }], dataGrids: [{ node: 'grid', datasetId: 'dataset-1', resultState: 'people', columns: [{ fieldId: 'field-1', label: 'Name' }] }], events: [{ node: 'grid', event: 'uib-record-select', actions: [{ kind: 'form-load-record', target: 'target' }] }] } };
  page.metadata.dataGrids[0].columns.push({ fieldId: 'field-2', label: 'Active' });
  page.metadata.dataGrids[0].filters = [{ fieldId: 'field-2', label: 'Active', type: 'boolean', enabled: true }];
  const query = vi.fn(async () => rows);
  const instance = mountVisualArtifact(page, { components: [form], packages: [{ id: definition.identity.componentId, tagName: definition.tagName, definition }], services: { 'dataset.read': async (q: any) => q.where ? rows.filter(row => row.id === q.where.value) : rows, 'dataset.schema': async () => schema, 'dataset.write': async () => ({ success: true }), 'dataset.gridQuery': query } });
  document.body.append(instance.host);
  await vi.waitFor(() => expect(instance.root.querySelector('uib-data-grid')?.shadowRoot?.querySelectorAll('tbody button').length).toBe(2));
  const child = instance.root.querySelector<HTMLElement>('[data-uip-node="target"]')!;
  await vi.waitFor(() => expect(child.shadowRoot!.querySelector('uib-forms-select')?.hasAttribute('disabled')).toBe(false));
  const selector = child.shadowRoot!.querySelector<any>('uib-forms-select')!; selector.value = 'two'; selector.dispatchEvent(new CustomEvent('uib-forms-select-change', { bubbles: true, composed: true }));
  await vi.waitFor(() => expect(instance.root.querySelector('uib-data-grid')?.getAttribute('selected-identity')).toBe('two'));
  expect(instance.root.querySelector('uib-data-grid')?.shadowRoot?.querySelectorAll('tbody button')[1].getAttribute('aria-pressed')).toBe('true');
  const existingInput = child.shadowRoot!.querySelector('uib-forms-textbox');
  const nativeInput = existingInput!.shadowRoot!.querySelector('input')!;
  nativeInput.focus(); nativeInput.value = 'Jordan draft'; nativeInput.setSelectionRange(1, 5);
  nativeInput.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  const filter = instance.root.querySelector<any>('uib-forms-select[label="Active"]')!; filter.value = 'true';
  await vi.waitFor(() => expect(query).toHaveBeenCalled());
  await vi.waitFor(() => expect(instance.root.querySelector('uib-data-grid')?.getAttribute('selected-identity')).toBe('two'));
  expect(child.shadowRoot!.querySelector('uib-forms-textbox')).toBe(existingInput);
  expect(existingInput!.shadowRoot!.querySelector('input')).toBe(nativeInput);
  expect(nativeInput.value).toBe('Jordan draft');
  expect(existingInput!.shadowRoot!.activeElement).toBe(nativeInput);
  expect([nativeInput.selectionStart, nativeInput.selectionEnd]).toEqual([1, 5]);
  instance.destroy();
});

it('resolves ordered permanent field identities using the current schema', () => {
  const columns = [{ fieldId: 'field-2', label: 'Active' }, { fieldId: 'field-1', label: 'Name' }];
  expect(resolveDatasetGridColumns('dataset-1', columns, schema)).toEqual([{ key: 'active', label: 'Active' }, { key: 'firstName', label: 'Name' }]);
  const renamed = { ...schema, fields: [{ ...schema.fields[0], key: 'givenName' }, schema.fields[1]] };
  expect(resolveDatasetGridColumns('dataset-1', columns, renamed)[1].key).toBe('givenName');
});

it('authors ordered columns using permanent IDs and authorized Dataset metadata', async () => {
  vi.stubGlobal('Option', function (text: string, value: string) { const option = document.createElement('option'); option.textContent = text; option.value = value; return option; });
  const metadata: any = { kind: 'page', onLoad: [{ kind: 'service', reference: 'dataset.read', resultState: 'people', input: { literal: { datasetId: 'dataset-1' } } }] };
  const parent = document.createElement('div'), error = vi.fn(), draft: any = {};
  const draw = () => { parent.replaceChildren(); compositionAuthoring(parent, { metadata, node: 'grid', dataGrid: true, change: edit => edit(metadata), error, draft, datasets: async () => [{ appliedSchema: schema }] }); };
  const click = async (label: string) => { [...parent.querySelectorAll('button')].find(item => item.textContent === label)!.click(); await new Promise(resolve => setTimeout(resolve, 0)); };
  draw(); await click('Load grid Dataset fields'); await click('Add grid column'); draw();
  parent.querySelector<HTMLSelectElement>('[aria-label="Grid field"]')!.value = 'field-2'; await click('Add grid column'); draw();
  expect(metadata.dataGrids[0].columns).toEqual([{ fieldId: 'field-1', label: 'firstName' }, { fieldId: 'field-2', label: 'active' }]);
  const searchEnabled = parent.querySelector<HTMLInputElement>('[aria-label="Enable search"]')!; searchEnabled.checked = true;
  const searchName = parent.querySelector<HTMLInputElement>('[aria-label="Search firstName"]')!; searchName.checked = true;
  parent.querySelector<HTMLInputElement>('[aria-label="Search placeholder"]')!.value = 'Find a person';
  await click('Apply search settings'); draw();
  expect(metadata.dataGrids[0].search).toEqual({ enabled: true, fieldIds: ['field-1'], placeholder: 'Find a person' });
  parent.querySelector<HTMLSelectElement>('[aria-label="Grid field"]')!.value = 'field-2'; await click('Add filter for Grid field'); draw();
  expect(metadata.dataGrids[0].filters).toEqual([{ fieldId: 'field-2', label: 'active', type: 'boolean', enabled: true }]);
  const sortable = parent.querySelector<HTMLInputElement>('[aria-label="Column 1 sortable"]')!; sortable.checked = true; sortable.dispatchEvent(new Event('change')); draw();
  parent.querySelector<HTMLSelectElement>('[aria-label="Default sort column"]')!.value = 'field-1';
  parent.querySelector<HTMLSelectElement>('[aria-label="Default sort direction"]')!.value = 'desc'; await click('Set default sort'); draw();
  expect(metadata.dataGrids[0].defaultSort).toEqual({ fieldId: 'field-1', direction: 'desc' });
  await click('Move column 2 up'); draw();
  expect(metadata.dataGrids[0].columns[0].fieldId).toBe('field-2');
  const heading = parent.querySelector<HTMLInputElement>('[aria-label="Column 1 heading"]')!; heading.value = 'Status'; heading.dispatchEvent(new Event('change'));
  expect(metadata.dataGrids[0].columns[0].label).toBe('Status');
  await click('Remove column 1');
  expect(metadata.dataGrids[0].columns).toEqual([{ fieldId: 'field-1', label: 'firstName', sortable: true }]);
  expect(metadata.dataGrids[0].filters).toEqual([]);
  expect(error).not.toHaveBeenCalled();
});

it('authors a declarative Grid selection action targeting an existing Form', async () => {
  const metadata: any = { kind: 'page', dataGrids: [{ node: 'grid', datasetId: 'dataset-1', resultState: 'people', columns: [] }] };
  const parent = document.createElement('div'), error = vi.fn();
  compositionAuthoring(parent, { metadata, node: 'grid', dataGrid: true, events: ['uib-record-select'], formTargets: [{ id: 'form', label: 'Contact Form' }], change: edit => edit(metadata), error, datasets: async () => [] });
  const kind = parent.querySelector<HTMLSelectElement>('[aria-label="Action kind"]')!;
  kind.value = 'form-load-record'; kind.dispatchEvent(new Event('change'));
  [...parent.querySelectorAll('button')].find(item => item.textContent === 'Add event action')!.click();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(metadata.events).toEqual([{ node: 'grid', event: 'uib-record-select', actions: [{ kind: 'form-load-record', target: 'form' }] }]);
  expect(error).not.toHaveBeenCalled();
});

it('refuses foreign schemas, missing fields and explicitly denied fields', () => {
  const columns = [{ fieldId: 'field-1', label: 'Name' }];
  expect(() => resolveDatasetGridColumns('foreign', columns, schema)).toThrow();
  expect(() => resolveDatasetGridColumns('dataset-1', [{ fieldId: 'missing', label: 'Missing' }], schema)).toThrow();
  expect(() => resolveDatasetGridColumns('dataset-1', columns, schema, { firstName: { read: false } })).toThrow();
});

it('rejects grid metadata that points outside its protected query or managed component', () => {
  const metadata: any = { schemaVersion: 1, artifactId: 'art_grid', kind: 'page', name: 'grid', displayName: 'Grid', route: '/grid', state: { people: null }, onLoad: [{ kind: 'service', reference: 'dataset.read', resultState: 'people', input: { literal: { datasetId: 'dataset-1' } } }], dataGrids: [{ node: 'grid', datasetId: 'foreign', resultState: 'people', columns: [{ fieldId: 'field-1', label: 'Name' }] }] };
  const source = '<uib-data-grid data-uip-node="grid" data-uip-component="@ui-base/ui:uib-data-grid"></uib-data-grid>';
  const diagnostics = validateArtifact({ source, css: '', metadata } as any);
  expect(diagnostics.some(item => item.severity === 'error' && item.message.includes('protected Dataset query'))).toBe(true);
});

it('rejects default sorting on a field not declared sortable', () => {
  const metadata: any = { schemaVersion: 1, artifactId: 'art_grid', kind: 'page', name: 'grid', displayName: 'Grid', route: '/grid', state: { people: null }, onLoad: [{ kind: 'service', reference: 'dataset.read', resultState: 'people', input: { literal: { datasetId: 'dataset-1' } } }], dataGrids: [{ node: 'grid', datasetId: 'dataset-1', resultState: 'people', columns: [{ fieldId: 'field-1', label: 'Name' }], defaultSort: { fieldId: 'field-1', direction: 'asc' } }] };
  const source = '<uib-data-grid data-uip-node="grid" data-uip-component="@ui-base/ui:uib-data-grid"></uib-data-grid>';
  expect(validateArtifact({ source, css: '', metadata } as any).some(item => item.message.includes('default sort'))).toBe(true);
});

it('renders protected query rows only after the host supplies an authorized current schema', async () => {
  const manifest = JSON.parse(readFileSync('node_modules/@ui-base/ui/ui.component.json', 'utf8'));
  const definition = manifest.components.find((entry: any) => entry.tagName === 'uib-data-grid');
  const artifact: any = { source: '<uib-data-grid data-uip-node="grid" data-uip-component="@ui-base/ui:uib-data-grid"></uib-data-grid>', css: '', metadata: { schemaVersion: 1, artifactId: 'art_grid', kind: 'page', name: 'grid', displayName: 'Grid', route: '/grid', state: { people: null }, onLoad: [{ kind: 'service', reference: 'dataset.read', resultState: 'people', input: { literal: { datasetId: 'dataset-1' } } }], dataGrids: [{ node: 'grid', datasetId: 'dataset-1', resultState: 'people', columns: [{ fieldId: 'field-1', label: 'Name' }, { fieldId: 'field-2', label: 'Active' }] }] } };
  const packages = [{ id: definition.identity.componentId, tagName: definition.tagName, definition }];
  const instance = mountVisualArtifact(artifact, { components: [], packages, services: { 'dataset.read': async () => [{ firstName: 'Avery', active: true }], 'dataset.schema': async () => schema } });
  document.body.append(instance.host); await new Promise(resolve => setTimeout(resolve, 0));
  const table = instance.root.querySelector('uib-data-grid')!.shadowRoot!;
  expect([...table.querySelectorAll('th')].map(item => item.textContent)).toEqual(['Name', 'Active']);
  expect(table.querySelector('tbody')?.textContent).toBe('Averytrue');
  instance.destroy();
  const denied = mountVisualArtifact(artifact, { components: [], packages, services: { 'dataset.read': async () => [{ firstName: 'Private' }], 'dataset.schema': async () => { throw new Error('Denied'); } } });
  document.body.append(denied.host); await new Promise(resolve => setTimeout(resolve, 0));
  expect(denied.root.querySelector('uib-data-grid')!.shadowRoot!.textContent).not.toContain('Private');
  expect(denied.root.querySelector('uib-data-grid')!.shadowRoot!.textContent).toContain('access was denied');
  denied.destroy();
});

it('requests schema only for an existing Grid and never accepts caller-selected fields', async () => {
  const calls: any[] = [], metadata: any = { artifactId: 'art_grid', dataGrids: [{ node: 'grid', datasetId: 'dataset-1', resultState: 'people', columns: [{ fieldId: 'field-1', label: 'Name' }] }] };
  const services = releasedRuntimeServices({ releaseId: 'release-1', metadata, request: (async (url: string, init?: RequestInit) => { if (url === '/auth/session') return Response.json({ csrf: 'test' }); calls.push(JSON.parse(String(init?.body))); return Response.json(schema); }) as typeof fetch });
  await services['dataset.schema']({ datasetId: 'dataset-1', node: 'grid', fieldIds: ['field-1'] });
  expect(calls).toEqual([{ releaseId: 'release-1', artifactId: 'art_grid', contract: 'grid-schema:grid', values: {} }]);
  await expect(services['dataset.schema']({ datasetId: 'foreign', node: 'grid', fieldIds: ['field-1'] })).rejects.toThrow();
  await expect(services['dataset.schema']({ datasetId: 'dataset-1', node: 'grid', fieldIds: ['secret'] })).rejects.toThrow();
  expect(calls).toHaveLength(1);
});
