import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { ArtifactMetadata, Action } from '@ui-platform/visual-artifacts';
import { formCalculations, formExpressionFields, formValueErrors, gridQuery } from '@ui-platform/visual-artifacts';
import { calculateFields, calculationOrder } from '@ui-platform/dataset-operations/expression';
import { SecuredDatasetOperationEngine, type ProtectedFormContract, type TrustedDatasetExecution, type DatasetSecurityPlanner } from '@ui-platform/dataset-operations';
import { deny, digest, exact } from './boundary.js';

export interface ReleaseAdmission {
  applicationId: string; releaseId: string; compositionRoot: string; schemaIdentity: string;
  files: Record<string, string>;
}
export interface ReleaseSelection { read(): Promise<ReleaseAdmission> }
/** Capture only an existing published version. Called by trusted admission, never a browser route. */
export async function inspectPublishedComposition(compositionRoot: string, applicationId: string, releaseId: string, schemaIdentity: string): Promise<ReleaseAdmission> {
  const root = await realpath(compositionRoot);
  if (!/[/\\]presentation[/\\]versions[/\\]v[1-9]\d*[/\\]composition$/.test(root) || !applicationId || !releaseId || !schemaIdentity) deny();
  const files: Record<string, string> = {};
  const walk = async (relative = '') => {
    const file = path.join(root, relative), info = await lstat(file);
    if (info.isSymbolicLink()) deny();
    if (info.isDirectory()) for (const child of (await readdir(file)).sort()) await walk(path.posix.join(relative, child));
    else { if (!info.isFile() || info.nlink !== 1 || info.size > 20_000_000 || /(^|\/)(private|secrets|\.env|\.uib)(\/|$)/i.test(relative)) deny(); files[relative] = digest(await readFile(file)); }
  };
  await walk();
  return { applicationId, releaseId, compositionRoot: root, schemaIdentity, files };
}
export class ReleasedContracts {
  private readonly leases = new WeakMap<object, { assertCurrent(): Promise<void>; forms: Map<string, ArtifactMetadata> }>();
  private readonly engines = new WeakSet<SecuredDatasetOperationEngine>();
  constructor(private readonly selection: ReleaseSelection, private readonly currentSchema: (applicationId: string, schemaIdentity: string) => Promise<boolean>) {}
  createEngine(orm: ConstructorParameters<typeof SecuredDatasetOperationEngine>[0], resources: ConstructorParameters<typeof SecuredDatasetOperationEngine>[1],
    planner: DatasetSecurityPlanner, triggers: ConstructorParameters<typeof SecuredDatasetOperationEngine>[3]) {
    const engine = new SecuredDatasetOperationEngine(orm, resources, this.guardPlanner(planner), triggers);
    this.configureForms(engine); this.engines.add(engine); return engine;
  }
  /** Wrap the existing I-AM planner so every final read/write check also checks release selection. */
  guardPlanner(planner: DatasetSecurityPlanner): DatasetSecurityPlanner {
    return { plan: async request => { await this.assertContext(request.context); return planner.plan(request); },
      assertCurrent: async (plan, request) => { await this.assertContext(request.context); await planner.assertCurrent(plan, request); await this.assertContext(request.context); } };
  }
  private async assertContext(context: unknown) { const lease = context && typeof context === 'object' ? this.leases.get(context) : undefined; if (!lease) deny(); await lease.assertCurrent(); }
  configureForms(engine: SecuredDatasetOperationEngine) {
    engine.configureFormResolver(async (formId, datasetId, trusted): Promise<ProtectedFormContract> => {
      const lease = this.leases.get(trusted.context as object), metadata = lease?.forms.get(formId);
      if (!lease || !metadata?.form || metadata.form.datasetId !== datasetId) deny();
      await lease!.assertCurrent();
      const fields = formExpressionFields(metadata!), calculations = formCalculations(metadata!); calculationOrder(calculations, fields);
      return { fields, calculations, assertCurrent: lease!.assertCurrent };
    });
  }
  async lease(applicationId: string, releaseId: string) {
    const admission = structuredClone(await this.selection.read());
    if (admission.applicationId !== applicationId || admission.releaseId !== releaseId || !await this.currentSchema(applicationId, admission.schemaIdentity)) deny();
    const artifacts = new Map<string, ArtifactMetadata>(), forms = new Map<string, ArtifactMetadata>();
    if (!path.isAbsolute(admission.compositionRoot) || !/[/\\]presentation[/\\]versions[/\\]v[1-9]\d*[/\\]composition$/.test(admission.compositionRoot)) deny();
    const root = await realpath(admission.compositionRoot);
    const read = async (relative: string) => {
      if (!Object.hasOwn(admission.files, relative) || relative.includes('\\') || relative.split('/').some(s => !s || s === '.' || s === '..')) deny();
      let file = root;
      for (const segment of relative.split('/')) { file = path.join(file, segment); if ((await lstat(file)).isSymbolicLink()) deny(); }
      const bytes = await readFile(file); if (digest(bytes) !== admission.files[relative]) deny(); return bytes;
    };
    const assertCurrent = async () => {
      const current = await this.selection.read();
      if (JSON.stringify(current) !== JSON.stringify(admission) || !await this.currentSchema(applicationId, admission.schemaIdentity)) deny();
      // Preserve the complete byte/link check while avoiding serial filesystem
      // round trips consuming the planner's short evidence lifetime on real releases.
      const names=Object.keys(admission.files);
      for(let offset=0;offset<names.length;offset+=32)await Promise.all(names.slice(offset,offset+32).map(read));
    };
    await assertCurrent();
    for (const file of Object.keys(admission.files).filter(p => p.endsWith('.visual.json'))) {
      const metadata = JSON.parse((await read(file)).toString('utf8')) as ArtifactMetadata;
      if (metadata.schemaVersion !== 1 || metadata.developmentOnly || !metadata.artifactId || artifacts.has(metadata.artifactId) || !['page', 'shell', 'component'].includes(metadata.kind)) deny();
      artifacts.set(metadata.artifactId, metadata);
      if (metadata.form) {
        if (!metadata.componentId || forms.has(metadata.componentId) || metadata.form.contractVersion !== undefined && metadata.form.contractVersion !== 1 ||
            Object.values(metadata.modes?.overrides ?? {}).some(overrides => Object.keys(overrides).length > 0)) deny();
        forms.set(metadata.componentId!, metadata); calculationOrder(formCalculations(metadata), formExpressionFields(metadata));
      }
    }
    return { admission, artifacts, forms, read, assertCurrent };
  }
  async execute(engine: SecuredDatasetOperationEngine, trusted: TrustedDatasetExecution, input: unknown,
    authorizeArtifact: (metadata: ArtifactMetadata) => Promise<() => Promise<void>>) {
    exact(input, ['releaseId', 'artifactId', 'contract', 'values']);
    if (!this.engines.has(engine)) deny();
    const lease = await this.lease(trusted.applicationId, input.releaseId);
    const metadata = lease.artifacts.get(input.artifactId); if (!metadata) deny();
    const check = await authorizeArtifact(metadata!); await check();
    const context = trusted.context as object; if (this.leases.has(context)) deny();
    this.leases.set(context, lease);
    try {
      let result: unknown;
      if (typeof input.contract === 'string' && input.contract.startsWith('binding-schema:')) {
        exact(input.values, []);
        const node = input.contract.slice('binding-schema:'.length);
        const bindings = (metadata!.bindings ?? []).filter(binding => binding.node === node && binding.recordField);
        if (!bindings.length) deny();
        const first = bindings[0]!.recordField!;
        if (bindings.some(binding => {
          const field = binding.recordField!;
          const repeats = (metadata!.repeaters ?? []).filter(repeater => repeater.node === field.repeaterNode && repeater.collection === `local.${field.resultState}.rows`);
          const queries = (metadata!.onLoad ?? []).filter(action => action.kind === 'service' && action.reference === 'dataset.read' && action.resultState === field.resultState && action.input && typeof action.input === 'object' && 'literal' in action.input && (action.input.literal as any)?.datasetId === field.datasetId);
          return field.datasetId !== first.datasetId || !field.fieldId || repeats.length !== 1 || queries.length !== 1 || typeof binding.value !== 'string' || !binding.value.startsWith(`${repeats[0]!.item}.`);
        })) deny();
        const fieldIds = [...new Set(bindings.map(binding => binding.recordField!.fieldId))];
        await lease.assertCurrent(); await check();
        result = await engine.describeReadableFields({ datasetId: first.datasetId, fieldIds }, trusted);
        await lease.assertCurrent(); await check();
      } else if (typeof input.contract === 'string' && input.contract.startsWith('grid-schema:')) {
        exact(input.values, []);
        const node = input.contract.slice('grid-schema:'.length);
        const grids = [...(metadata!.dataGrids ?? []), ...(metadata!.collectionQueries ?? []).filter(query => (metadata!.repeaters ?? []).filter(repeat => repeat.node === query.node && repeat.collection === `local.${query.resultState}.rows`).length === 1)].filter(grid => grid.node === node);
        if (grids.length !== 1) deny();
        const grid = grids[0]!;
        const queries = (metadata!.onLoad ?? []).filter(action => action.kind === 'service' && action.reference === 'dataset.read' && action.resultState === grid.resultState && action.input && typeof action.input === 'object' && 'literal' in action.input && (action.input.literal as any)?.datasetId === grid.datasetId);
        if (queries.length !== 1 || !grid.columns.length) deny();
        await lease.assertCurrent(); await check();
        result = await engine.describeReadableFields({ datasetId: grid.datasetId, fieldIds: grid.columns.map(column => column.fieldId), ...((grid.filters ?? []).some(filter => filter.enabled) || grid.search?.enabled ? { includeTypes: true } : {}) }, trusted);
        await lease.assertCurrent(); await check();
      } else if (typeof input.contract === 'string' && input.contract.startsWith('grid-query:')) {
        exact(input.values, [], ['fieldId', 'direction', 'filters', 'search']);
        const node = input.contract.slice('grid-query:'.length);
        const grids = [...(metadata!.dataGrids ?? []), ...(metadata!.collectionQueries ?? []).filter(query => (metadata!.repeaters ?? []).filter(repeat => repeat.node === query.node && repeat.collection === `local.${query.resultState}.rows`).length === 1)].filter(grid => grid.node === node);
        if (grids.length !== 1) deny();
        const grid = grids[0]!;
        const hasSort = input.values.fieldId !== undefined || input.values.direction !== undefined;
        if (hasSort && (!['asc', 'desc'].includes(input.values.direction) || !grid.columns.some(column => column.sortable && column.fieldId === input.values.fieldId))) deny();
        const filters = input.values.filters ?? [];
        const search = input.values.search;
        if (search !== undefined && (typeof search !== 'string' || !search.length || search.length > 128 || !grid.search?.enabled || !grid.search.fieldIds.length || grid.search.fieldIds.length > 8 || new Set(grid.search.fieldIds).size !== grid.search.fieldIds.length || grid.search.fieldIds.some(id => !grid.columns.some(column => column.fieldId === id)))) deny();
        if (!Array.isArray(filters) || filters.length > 16 || new Set(filters.map((f: any) => f?.fieldId)).size !== filters.length) deny();
        for (const filter of filters) {
          exact(filter, ['fieldId', 'value']);
          const definition = (grid.filters ?? []).find(f => f.enabled && f.fieldId === filter.fieldId);
          if (!definition || !['boolean', 'text'].includes(definition.type) || typeof filter.value !== (definition.type === 'boolean' ? 'boolean' : 'string') || typeof filter.value === 'string' && filter.value.length > 512) deny();
        }
        const queries = (metadata!.onLoad ?? []).filter(action => action.kind === 'service' && action.reference === 'dataset.read' && !action.filter && action.resultState === grid.resultState && action.input && typeof action.input === 'object' && 'literal' in action.input && (action.input.literal as any)?.datasetId === grid.datasetId);
        if (queries.length !== 1) deny();
        const action = queries[0] as Extract<Action, { kind: 'service' }>;
        const query = structuredClone((action.input as { literal: Record<string, unknown> }).literal);
        exact(query, ['datasetId'], ['select', 'where', 'orderBy', 'offset', 'limit', 'mode', 'requireComplete']);
        await lease.assertCurrent(); await check();
        const ids: string[] = [...new Set<string>([...(hasSort ? [input.values.fieldId as string] : []), ...filters.map((f: any) => f.fieldId as string), ...(search !== undefined ? grid.search!.fieldIds : [])])];
        const schema = ids.length ? await engine.describeReadableFields({ datasetId: grid.datasetId, fieldIds: ids, ...(filters.length || search !== undefined ? { includeTypes: true } : {}) }, trusted) : { dataset: { id: grid.datasetId }, fields: [] };
        if (schema.dataset.id !== grid.datasetId || schema.fields.length !== ids.length || ids.some(id => schema.fields.filter(f => f.id === id).length !== 1)) deny();
        for (const filter of filters) { const definition = grid.filters!.find(f => f.fieldId === filter.fieldId)!; const actual = schema.fields.find(f => f.id === filter.fieldId)!; if (definition.type === 'boolean' ? actual.type !== 'boolean' : !['string', 'text'].includes(actual.type ?? '')) deny(); }
        if (search !== undefined && grid.search!.fieldIds.some(id => !['string', 'text'].includes(schema.fields.find(field => field.id === id)?.type ?? ''))) deny();
        const sorted = gridQuery(query, schema.fields.map(f => ({ fieldId: f.id, key: f.key })), { ...(hasSort ? { sort: { fieldId: input.values.fieldId, direction: input.values.direction } } : {}), filters, ...(search !== undefined ? { search: { fieldIds: grid.search!.fieldIds, value: search } } : {}) });
        await lease.assertCurrent(); await check();
        result = await engine.read(sorted as any, trusted);
        await lease.assertCurrent(); await check();
      } else if (input.contract === 'form-read') {
        const f = metadata!.form; if (!f) deny(); exact(input.values, ['recordId']);
        if (!['string', 'number'].includes(typeof input.values.recordId)) deny();
        await lease.assertCurrent(); await check();
        result = await engine.read({ datasetId: f!.datasetId, select: [...new Set([f!.primaryKey, ...f!.fields.map(field => field.key)])],
          where: { field: f!.primaryKey, op: 'eq', value: input.values.recordId }, limit: 1, mode: 'read' }, trusted);
      } else if (input.contract === 'form') {
        const f = metadata!.form; if (!f || !metadata!.componentId) deny();
        exact(input.values, ['operation', 'record']);
        if (!['create', 'edit'].includes(input.values.operation)) deny();
        const record = input.values.record;
        if (!record || typeof record !== 'object' || Array.isArray(record) || Object.keys(record).some(k => !f!.fields.some(v => v.key === k) && k !== f!.primaryKey) ||
            input.values.operation === 'edit' && !['string', 'number'].includes(typeof record[f!.primaryKey])) deny();
        const writable = f!.fields.filter(field => field.editable !== false && field.visible !== false && (!field.operations || field.operations.includes(input.values.operation)));
        if (Object.keys(record).some(k => k !== f!.primaryKey && !writable.some(field => field.key === k) && !f!.fields.some(field => field.key === k && field.calculation?.persist))) deny();
        const calculated = calculateFields(formCalculations(metadata!).filter(c => c.persist), formExpressionFields(metadata!), record);
        const fields = input.values.operation === 'create' ? writable : writable.filter(field => Object.hasOwn(calculated, field.key));
        if (Object.keys(formValueErrors(calculated, fields)).length) deny();
        await lease.assertCurrent(); await check();
        result = await engine.write({ datasetId: f!.datasetId, formId: metadata!.componentId, operation: input.values.operation === 'create' ? 'insert' : 'update', records: [calculated] }, trusted);
      } else {
        const action = this.action(metadata!, input.contract);
        if (action.kind === 'service' && action.reference === 'dataset.read') {
          // Stage 2 stores the bounded Dataset query in the action's literal input.
          if (!action.input || typeof action.input !== 'object' || !('literal' in action.input)) deny();
          const query = structuredClone((action.input as { literal: any }).literal);
          exact(query, ['datasetId'], ['select', 'where', 'orderBy', 'offset', 'limit', 'mode', 'requireComplete']);
          if (action.filter) { exact(input.values, ['filter']); if (!['string', 'number', 'boolean'].includes(typeof input.values.filter)) deny(); query.where = { field: action.filter.field, op: 'eq', value: input.values.filter }; }
          else exact(input.values, []);
          await lease.assertCurrent(); await check(); result = await engine.read(query as any, trusted);
        } else if (action.kind === 'record-delete' && action.version === 1) {
          exact(input.values, ['recordId']); if (!['string', 'number'].includes(typeof input.values.recordId)) deny();
          await lease.assertCurrent(); await check();
          result = await engine.deleteRecordTarget({ kind: action.kind, version: action.version, datasetId: action.datasetId, primaryFieldId: action.primaryFieldId, recordId: input.values.recordId }, trusted);
        } else deny(); // No function code, arbitrary service, Workflow or caller definition fallback.
      }
      return result;
    } finally { this.leases.delete(context); }
  }
  private action(metadata: ArtifactMetadata, contract: unknown): Action {
    if (typeof contract !== 'string') return deny();
    const load = /^onLoad:(\d+)$/.exec(contract), event = /^event:(\d+):(\d+)$/.exec(contract);
    const action = load ? metadata.onLoad?.[Number(load[1])] : event ? metadata.events?.[Number(event[1])]?.actions[Number(event[2])] : undefined;
    if (!action) return deny(); return action;
  }
}
