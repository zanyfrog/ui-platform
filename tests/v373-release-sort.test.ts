import { expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ReleasedContracts, inspectPublishedComposition } from '../src/server/production/releases.js';

it('uses the protected query contract for a saved Repeater and rejects unauthorized fields', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'repeat-query-'));
  try {
    const composition = path.join(root, 'presentation/versions/v1/composition'); await mkdir(composition, { recursive: true });
    const metadata = { schemaVersion: 1, artifactId: 'page', kind: 'page', name: 'page', displayName: 'Page', onLoad: [{ kind: 'service', reference: 'dataset.read', resultState: 'rows', input: { literal: { datasetId: 'data', limit: 10 } } }], repeaters: [{ node: 'repeat', collection: 'local.rows.rows', item: 'record' }], collectionQueries: [{ node: 'repeat', datasetId: 'data', resultState: 'rows', columns: [{ fieldId: 'name-id', label: 'Name', sortable: true }], search: { enabled: true, fieldIds: ['name-id'], placeholder: 'Search' } }] };
    await writeFile(path.join(composition, 'page.visual.json'), JSON.stringify(metadata));
    const admission = await inspectPublishedComposition(composition, 'app', 'release', 'schema');
    const contracts = new ReleasedContracts({ async read() { return admission; } }, async () => true);
    const engine = contracts.createEngine({} as any, {} as any, {} as any, {} as any);
    const schema = vi.spyOn(engine, 'describeReadableFields').mockResolvedValue({ dataset: { id: 'data' }, fields: [{ id: 'name-id', key: 'renamed', type: 'string' }] } as any);
    const read = vi.spyOn(engine, 'read').mockResolvedValue([]);
    const trusted = { applicationId: 'app', context: {}, actor: { type: 'user', userId: 'user' }, authorityId: 'authority', source: { type: 'api' } } as any;
    const execute = (values: unknown) => contracts.execute(engine, trusted, { releaseId: 'release', artifactId: 'page', contract: 'grid-query:repeat', values }, async () => async () => {});
    await execute({ fieldId: 'name-id', direction: 'asc', search: 'ave' });
    expect(read).toHaveBeenCalledWith(expect.objectContaining({ limit: 10, where: { or: [{ field: 'renamed', op: 'contains', value: 'ave' }] }, orderBy: [{ field: 'renamed', direction: 'asc' }] }), trusted);
    await expect(execute({ fieldId: 'other-id', direction: 'asc' })).rejects.toThrow();
    schema.mockRejectedValueOnce(new Error('denied'));
    await expect(execute({ search: 'ave' })).rejects.toThrow();
    expect(read).toHaveBeenCalledTimes(1);
  } finally { await rm(root, { recursive: true, force: true }); }
});

it('limits repeated-field schema discovery to saved Page bindings and current authority', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'repeat-schema-'));
  try {
    const composition = path.join(root, 'presentation/versions/v1/composition'); await mkdir(composition, {recursive:true});
    const metadata = {schemaVersion:1,artifactId:'page',kind:'page',name:'page',displayName:'Page',onLoad:[{kind:'service',reference:'dataset.read',resultState:'rows',input:{literal:{datasetId:'data'}}}],repeaters:[{node:'repeat',collection:'local.rows.rows',item:'record'}],bindings:[{node:'value',target:'text',value:'record.name',recordField:{datasetId:'data',fieldId:'field-id',repeaterNode:'repeat',resultState:'rows'}}]};
    await writeFile(path.join(composition,'page.visual.json'),JSON.stringify(metadata));
    const admission=await inspectPublishedComposition(composition,'app','release','schema');
    const contracts=new ReleasedContracts({async read(){return admission;}},async()=>true);
    const engine=contracts.createEngine({} as any,{} as any,{} as any,{} as any);
    const schema=vi.spyOn(engine,'describeReadableFields').mockResolvedValue({dataset:{id:'data'},fields:[{id:'field-id',key:'renamed'}]} as any);
    const trusted={applicationId:'app',context:{},actor:{type:'user',userId:'user'},authorityId:'authority',source:{type:'api'}} as any;
    const execute=(contract:string,values:unknown)=>contracts.execute(engine,trusted,{releaseId:'release',artifactId:'page',contract,values},async()=>async()=>{});
    await execute('binding-schema:value',{});
    expect(schema).toHaveBeenCalledWith({datasetId:'data',fieldIds:['field-id']},trusted);
    await expect(execute('binding-schema:other',{})).rejects.toThrow();
    await expect(execute('binding-schema:value',{fieldIds:['secret']})).rejects.toThrow();
    schema.mockRejectedValueOnce(new Error('denied'));
    await expect(execute('binding-schema:value',{})).rejects.toThrow();
  } finally { await rm(root,{recursive:true,force:true}); }
});

it('rebuilds sorting from the saved Grid contract and refuses forged fields and directions', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'grid-sort-'));
  try {
    const composition = path.join(root, 'presentation/versions/v1/composition'); await mkdir(composition, { recursive: true });
    const metadata = { schemaVersion: 1, artifactId: 'page', kind: 'page', name: 'page', displayName: 'Page', onLoad: [{ kind: 'service', reference: 'dataset.read', resultState: 'rows', input: { literal: { datasetId: 'data', select: ['name'], where: { field: 'active', op: 'eq', value: true }, limit: 10 } } }], dataGrids: [{ node: 'grid', datasetId: 'data', resultState: 'rows', columns: [{ fieldId: 'name-id', label: 'Name', sortable: true }, { fieldId: 'secret-id', label: 'Other' }], filters: [{ fieldId: 'name-id', label: 'Name', type: 'text', enabled: true }], search: { enabled: true, fieldIds: ['name-id'], placeholder: 'Search' } }] };
    await writeFile(path.join(composition, 'page.visual.json'), JSON.stringify(metadata));
    const admission = await inspectPublishedComposition(composition, 'app', 'release', 'schema');
    const contracts = new ReleasedContracts({ async read() { return admission; } }, async () => true);
    const engine = contracts.createEngine({} as any, {} as any, {} as any, {} as any);
    const schema = vi.spyOn(engine, 'describeReadableFields').mockResolvedValue({ dataset: { id: 'data' }, fields: [{ id: 'name-id', key: 'renamed', type: 'string' }] } as any);
    const read = vi.spyOn(engine, 'read').mockResolvedValue([]);
    const trusted = { applicationId: 'app', context: {}, actor: { type: 'user', userId: 'user' }, authorityId: 'authority', source: { type: 'api' } } as any;
    const execute = (values: unknown) => contracts.execute(engine, trusted, { releaseId: 'release', artifactId: 'page', contract: 'grid-query:grid', values }, async () => async () => {});
    await execute({ fieldId: 'name-id', direction: 'desc' });
    expect(read.mock.calls[0][0]).toMatchObject({ datasetId: 'data', limit: 10, where: { field: 'active', op: 'eq', value: true }, orderBy: [{ field: 'renamed', direction: 'desc' }] });
    await expect(execute({ fieldId: 'secret-id', direction: 'asc' })).rejects.toThrow();
    await expect(execute({ fieldId: 'name-id', direction: 'sideways' })).rejects.toThrow();
    await expect(execute({ fieldId: 'name-id', direction: 'asc', query: {} })).rejects.toThrow();
    await execute({ fieldId: 'name-id', direction: 'asc', filters: [{ fieldId: 'name-id', value: 'Avery' }] });
    expect(read.mock.calls[1][0]).toMatchObject({ where: { and: [{ field: 'active', op: 'eq', value: true }, { field: 'renamed', op: 'eq', value: 'Avery' }] } });
    await expect(execute({ filters: [{ fieldId: 'name-id', value: true }] })).rejects.toThrow();
    await expect(execute({ filters: [{ fieldId: 'secret-id', value: 'secret' }] })).rejects.toThrow();
    await execute({ fieldId: 'name-id', direction: 'asc', search: 'riv' });
    expect(read.mock.calls[2][0]).toMatchObject({ where: { and: [{ field: 'active', op: 'eq', value: true }, { or: [{ field: 'renamed', op: 'contains', value: 'riv' }] }] } });
    await expect(execute({ search: 'x'.repeat(129) })).rejects.toThrow();
    await expect(execute({ search: { fieldIds: ['secret-id'], value: 'x' } })).rejects.toThrow();
    schema.mockResolvedValueOnce({ dataset: { id: 'data' }, fields: [] } as any);
    await expect(execute({ fieldId: 'name-id', direction: 'asc' })).rejects.toThrow();
    expect(read).toHaveBeenCalledTimes(3);
  } finally { await rm(root, { recursive: true, force: true }); }
});
