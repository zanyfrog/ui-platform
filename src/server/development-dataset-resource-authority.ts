import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { readFile, readdir, realpath } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { inspectDevelopmentDataset, type DatasetScopeResourceAuthority, type SecuredDevelopmentHostConfig } from '@ui-platform/dataset-operations';
import type { SecurityResourceRef } from '@ui-platform/i-am/definitions';
import { isSchemaWriterLocked } from '@ui-platform/versioned-definition-registry';
import { V1_AUTHORITY_ID } from './v1-development-policy.js';
import type { DevelopmentApplicationRegistry } from './development-application-registry.js';

const identifier = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$/;
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// These two trees contain publication and activation evidence, never record data.
async function evidenceRevision(directory: string, publicationRoot = false, depth = 0): Promise<string> {
  const entries = (await readdir(directory, { withFileTypes: true }))
    // Candidate storage and writer coordination files carry no serving schema evidence.
    .filter(entry => !publicationRoot || !(entry.name === '.schema-candidates' && entry.isDirectory() ||
      entry.name === '.schema-writer.lock' && entry.isFile()))
    .filter(entry => !(depth === 2 && path.basename(path.dirname(directory)) === 'environments' &&
      entry.name === '.schema-application.writer.sqlite' && entry.isFile()))
    .sort((a, b) => compare(a.name, b.name));
  return digest(await Promise.all(entries.map(async entry => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return [entry.name, 'directory', await evidenceRevision(file, false, depth + 1)];
    if (!entry.isFile()) throw new Error('DATASET_EVIDENCE_PATH_INVALID');
    return [entry.name, 'file', createHash('sha256').update(await readFile(file)).digest('hex')];
  })));
}

async function directories(root: string): Promise<string[]> {
  try {
    return (await readdir(root, { withFileTypes: true }))
      .filter(entry => entry.isDirectory() && identifier.test(entry.name)).map(entry => entry.name).sort(compare);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

/** Authorization metadata from applied owners, independent of connections and application source. */
export function developmentDatasetResourceAuthority(
  root: string,
  owners: Pick<DevelopmentApplicationRegistry, 'provisioning'>,
): DatasetScopeResourceAuthority {
  async function metadata(applicationId: string, datasetId: string) {
    if (!identifier.test(applicationId) || !identifier.test(datasetId) || !owners.provisioning.resolve(applicationId)) return;
    try {
      const directory = path.join(await realpath(root), applicationId, datasetId);
      const hostFile = path.join(directory, 'host.json');
      if (path.relative(hostFile, await realpath(hostFile))) return;
      const deployment = JSON.parse(await readFile(hostFile, 'utf8')) as { config: SecuredDevelopmentHostConfig };
      const config = deployment.config;
      if (config.identity.authorityId !== V1_AUTHORITY_ID || config.identity.applicationId !== applicationId ||
          config.pin.appId !== applicationId || config.pin.datasetId !== datasetId || config.pin.environmentId !== 'development' ||
          config.registration.reference.appId !== applicationId || (config.systemResourceId ?? 'platform') !== 'platform') return;
      const domain = path.join(directory, 'domain');
      for (const [file, expected] of [
        [config.paths.schemaPublications, 'publications'], [config.paths.schemaApplicationState, 'state'],
        [config.paths.ormData, 'orm'], [config.paths.resourceRegistry, 'resources.sqlite'],
      ]) {
        if (!path.isAbsolute(file) || path.relative(path.join(domain, expected), file) ||
            path.relative(file, await realpath(file))) return;
      }
      const stateDirectory = path.join(config.paths.schemaApplicationState, 'environments', config.pin.environmentId, 'schema-application');
      if (await isSchemaWriterLocked(stateDirectory, 'state.lock')) return;

      // The existing inspection helper opens an initialized owner registry.
      // Refuse missing owner data before calling it, so lookup cannot initialize a domain.
      const db = new DatabaseSync(config.paths.resourceRegistry, { readOnly: true });
      let rows: ReturnType<ReturnType<DatabaseSync['prepare']>['all']>;
      let revision: ReturnType<ReturnType<DatabaseSync['prepare']>['get']>;
      try {
        db.exec('BEGIN');
        rows = db.prepare('SELECT * FROM resources ORDER BY id').all();
        revision = db.prepare("SELECT revision FROM resource_state WHERE key = 'active'").get();
        if (!rows.some(row => row.id === 'platform' && row.kind === 'system' && row.status === 'active') ||
            !rows.some(row => row.id === applicationId && row.kind === 'application' && row.app_id === applicationId &&
              row.parent_id === 'platform' && row.status === 'active') ||
            !rows.some(row => row.id === datasetId && row.kind === 'dataset' && row.app_id === applicationId &&
              row.parent_id === applicationId && row.status === 'active') ||
            !revision ||
            !db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'resource_history'").get()) return;
      } finally {
        db.close();
      }
      const evidence = await Promise.all([evidenceRevision(config.paths.schemaPublications, true), evidenceRevision(config.paths.schemaApplicationState)]);
      if (await isSchemaWriterLocked(stateDirectory, 'state.lock')) return;
      const stamp = digest([config.pin, config.serving, config.registration, config.paths, revision, rows, evidence]);
      return { config, rows, stamp };
    } catch {
      return undefined;
    }
  }

  async function verify(applicationId: string, datasetId: string, input: NonNullable<Awaited<ReturnType<typeof metadata>>>) {
    try {
      const { resource, fields, schema } = await inspectDevelopmentDataset(input.config);
      const ownerFields = input.rows.filter(row => row.kind === 'field' && row.parent_id === datasetId && row.status === 'active');
      if (resource.authorityId !== V1_AUTHORITY_ID || resource.applicationId !== applicationId ||
          resource.kind !== 'dataset' || resource.id !== datasetId || resource.parentId !== undefined ||
          fields.length !== schema.fields.length || ownerFields.length !== fields.length ||
          !fields.every(field => schema.fields.some(declared => declared.id === field.fieldId && declared.key === field.key) &&
            ownerFields.some(row => row.id === field.fieldId && row.name === field.key && row.app_id === applicationId)) ||
          (await metadata(applicationId, datasetId))?.stamp !== input.stamp) return;
      return { resource, fields };
    } catch {
      return undefined;
    }
  }

  const verified = new Map<string, { stamp: string; binding: ReturnType<typeof verify> }>();
  const scopeKey = (applicationId: string, datasetId: string) => JSON.stringify([applicationId, datasetId]);
  async function catalog() {
    const rows = (await Promise.all((await directories(root)).map(async applicationId => {
      if (!owners.provisioning.resolve(applicationId)) return [];
      return Promise.all((await directories(path.join(root, applicationId))).map(async datasetId =>
        [scopeKey(applicationId, datasetId), await metadata(applicationId, datasetId)] as const));
    }))).flat();
    return { entries: new Map(rows), revision: `sha256:${digest(rows.map(([key, value]) => [key, value?.stamp ?? null]))}` };
  }
  const snapshots = new AsyncLocalStorage<Awaited<ReturnType<typeof catalog>> & { active: boolean }>();
  const activeSnapshot = () => {
    const snapshot = snapshots.getStore();
    return snapshot?.active ? snapshot : undefined;
  };
  return {
    async revision() {
      return (activeSnapshot() ?? await catalog()).revision;
    },
    async withVerifiedSnapshot(action) {
      const snapshot = { ...await catalog(), active: true };
      let result;
      try { result = await snapshots.run(snapshot, action); }
      finally { snapshot.active = false; }
      if (snapshot.revision !== (await catalog()).revision) throw new Error('RESOURCE_REVISION_CHANGED');
      return result;
    },
    async resolve(ref: SecurityResourceRef) {
      if (ref.authorityId !== V1_AUTHORITY_ID || !ref.applicationId || ref.recordKey !== undefined ||
          (ref.kind !== 'dataset' && ref.kind !== 'field')) return;
      const datasetId = ref.kind === 'dataset' && ref.parentId === undefined ? ref.id :
        ref.kind === 'field' ? ref.parentId : undefined;
      if (!datasetId) return;
      const key = scopeKey(ref.applicationId, datasetId);
      const snapshot = activeSnapshot();
      const input = snapshot ? snapshot.entries.get(key) : await metadata(ref.applicationId, datasetId);
      if (!input) { verified.delete(key); return; }
      let entry = verified.get(key);
      if (entry?.stamp !== input.stamp) {
        entry = { stamp: input.stamp, binding: verify(ref.applicationId, datasetId, input) };
        verified.set(key, entry);
      }
      const binding = await entry.binding;
      if (!binding && verified.get(key) === entry) verified.delete(key);
      if (!binding) return;
      if (ref.kind === 'field') {
        if (!binding.fields.some(field => field.fieldId === ref.id)) return;
        const field: SecurityResourceRef = { ...binding.resource, kind: 'field', id: ref.id, parentId: datasetId };
        return { ref: field, parent: { ...binding.resource }, status: 'active' };
      }
      const parent: SecurityResourceRef = {
        authorityId: V1_AUTHORITY_ID, applicationId: ref.applicationId, kind: 'application', id: ref.applicationId,
      };
      return { ref: { ...binding.resource }, parent, status: 'active' };
    },
  };
}
