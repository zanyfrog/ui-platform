import { expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ReleasedContracts, inspectPublishedComposition } from '../src/server/production/releases.js';

it('rebuilds sorting from the saved Grid contract and refuses forged fields and directions', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'grid-sort-'));
  try {
    const composition = path.join(root, 'presentation/versions/v1/composition'); await mkdir(composition, { recursive: true });
    const metadata = { schemaVersion: 1, artifactId: 'page', kind: 'page', name: 'page', displayName: 'Page', onLoad: [{ kind: 'service', reference: 'dataset.read', resultState: 'rows', input: { literal: { datasetId: 'data', select: ['name'], where: { field: 'active', op: 'eq', value: true }, limit: 10 } } }], dataGrids: [{ node: 'grid', datasetId: 'data', resultState: 'rows', columns: [{ fieldId: 'name-id', label: 'Name', sortable: true }, { fieldId: 'secret-id', label: 'Other' }], filters: [{ fieldId: 'name-id', label: 'Name', type: 'text', enabled: true }] }] };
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
    schema.mockResolvedValueOnce({ dataset: { id: 'data' }, fields: [] } as any);
    await expect(execute({ fieldId: 'name-id', direction: 'asc' })).rejects.toThrow();
    expect(read).toHaveBeenCalledTimes(2);
  } finally { await rm(root, { recursive: true, force: true }); }
});
