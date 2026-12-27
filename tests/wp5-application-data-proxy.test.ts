import { afterEach, expect, it } from 'vitest';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { createHash } from 'node:crypto';
import { createApplicationDataProxy } from '../src/server/application-data-proxy.js';
import { bootstrapDevelopmentDataset, createDevelopmentActorProvider, createSecuredDevelopmentHost, datasetSchemaGeneration, prepareDevelopmentDataset } from '@ui-platform/dataset-operations';
import { SecurityDefinitionService, SecurityDefinitionStore, type SecurityRecord } from '@ui-platform/i-am/definitions';
import type { DatasetSchema } from '@ui-platform/schema-manager';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { JsonFileDatasetOrm } from '@ui-platform/orm';
import { ApplicationDataClient, createSessionApplicationDataTransport } from '../packages/platform-core/src/application-data.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DevelopmentApplicationRuntime } from '../src/server/development-application-runtime.js';
import { V1_AUTHORITY_ID } from '../src/server/v1-development-policy.js';

const servers: Server[] = [];
afterEach(async () => { for (const server of servers.splice(0)) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); });
async function listen(handler: ReturnType<typeof createApplicationDataProxy>) {
  const server = createServer((request, response) => { void handler(request, response).then(handled => { if (!handled) response.writeHead(404).end(); }); });
  servers.push(server); await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('LISTEN_FAILED');
  return `http://127.0.0.1:${address.port}`;
}


it('routes Records eligibility through the authenticated development runtime to a real protected Dataset', async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'records-eligibility-proxy-'));
  const appId = 'records-fixture', datasetId = 'records', userId = 'fixture-editor';
  const key = 'disposable-signed-assertion-key-only';
  const otherUser = 'second-editor';
  const origin = 'http://127.0.0.1:5174';
  const body = { datasetId, operation: 'create', fieldIds: ['flag'] };
  const schema: DatasetSchema = { definitionType: 'dataset-schema', definitionFormatVersion: 1,
    dataset: { id: datasetId, key: 'flags', name: 'Flag', pluralName: 'Flags' },
    fields: [{ id: 'id', key: 'id', type: 'id', required: true }, { id: 'flag', key: 'flag', type: 'boolean', required: true },
      { id: 'default', key: 'defaulted', type: 'boolean', required: true, default: false },
      { id: 'consent', key: 'consent', type: 'boolean' }, { id: 'secret', key: 'secret', type: 'boolean' },
      { id: 'note', key: 'note', type: 'string' }] };
  const app = { authorityId: V1_AUTHORITY_ID, applicationId: appId, kind: 'application', id: appId } as const;
  const dataset = { ...app, kind: 'dataset', id: datasetId } as const;
  const permissionIds = ['records-read', 'records-create', 'records-update', 'records-write'];
  const owner = { kind: 'application', applicationId: appId } as const;
  const definitions: SecurityRecord[] = [
    { kind: 'user', id: userId, displayName: 'Disposable editor', status: 'active' },
    { kind: 'user', id: otherUser, displayName: 'Second editor', status: 'active' },
    ...permissionIds.map(id => ({ kind: 'permission' as const, id, key: id, name: id, status: 'active' as const,
      lifecycle: 'active' as const, owner, applicableKinds: ['dataset' as const] })),
    { kind: 'permission-set', id: 'record-grants', key: 'record-grants', name: 'Grants', status: 'active', owner,
      includes: [], rules: [
        ...permissionIds.map(id => ({ id: 'allow-' + id, permissionId: id, effect: 'allow' as const,
          scope: { resource: dataset, descendants: true } })),
        { id: 'hide-secret', permissionId: 'records-read', effect: 'deny', scope: { resource: dataset, descendants: true }, fields: ['secret'] },
        { id: 'deny-note-create', permissionId: 'records-create', effect: 'deny', scope: { resource: dataset, descendants: true }, fields: ['note'] },
        { id: 'deny-secret-write', permissionId: 'records-write', effect: 'deny', scope: { resource: dataset, descendants: true }, fields: ['secret'] },
        { id: 'lock-flag', permissionId: 'records-update', effect: 'deny', scope: { resource: dataset, descendants: true }, fields: ['flag'],
          where: { op: 'eq', left: { kind: 'field', fieldId: 'id' }, right: { kind: 'literal', value: 'locked' } } },
      ] },
    { kind: 'role', id: 'editor', key: 'editor', name: 'Editor', status: 'active', owner, permissionSets: [{ id: 'record-grants' }] },
    ...[userId, otherUser].map(id => ({ kind: 'role-assignment' as const, id: id + '-assignment', userId: id, roleId: 'editor', status: 'active' as const,
      scope: { resource: app, descendants: true }, startsAt: '2026-01-01T00:00:00Z', endsAt: null })),
  ];
  const policyStore = join(scratch, 'policy.sqlite');
  const previousEnvironment = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';
  let host: ReturnType<typeof createSecuredDevelopmentHost> | undefined;
  let protectedServer: Server | undefined, appServer: Server | undefined;
  try {
    const registration = await prepareDevelopmentDataset(appId, structuredClone(schema) as DatasetSchema);
    const applied = await bootstrapDevelopmentDataset({
      owner: { applicationIdForKey: () => appId, isCurrentOwner: () => true },
      authorityId: V1_AUTHORITY_ID, systemResourceId: 'system', applicationKey: appId, root: join(scratch, 'dataset'),
      schema: structuredClone(schema) as DatasetSchema, registration,
    });
    const store = new SecurityDefinitionStore(policyStore);
    let digest: string;
    try {
      const service = new SecurityDefinitionService(store);
      const pending = service.stage({ changes: definitions.map(definition => ({ document: {
        format: 'ui-platform.security', formatVersion: 1, definition,
      } })), expectedRevision: 0, actorId: 'admin', source: 'api', idempotencyKey: 'record-eligibility-policy' });
      expect(service.activate(pending.id, pending.checksum, 'admin').status).toBe('activated');
      digest = 'sha256:' + createHash('sha256').update(JSON.stringify(store.snapshot().documents)).digest('hex');
    } finally { store.close(); }
    const orm = new JsonFileDatasetOrm(applied.paths.ormData);
    orm.register(registration);
    const resource = registration.reference;
    await orm.configureDatasetRuntime(resource, datasetSchemaGeneration(applied.pin)).run(async () => {
      const tx = await orm.beginTransaction();
      await orm.insert(resource, [
        { id: 'open', flag: false, defaulted: false, consent: true, secret: true, note: 'keep' },
        { id: 'locked', flag: true, defaulted: false, secret: false },
      ], tx);
      await tx.commit();
    });
    host = createSecuredDevelopmentHost({
      ...applied, systemResourceId: 'system', paths: { ...applied.paths, policyStore }, port: 0,
      identity: { enabled: true, allowLegacyToken: false, token: 'fixture-unused-legacy-token', userId, applicationId: appId,
        authorityId: V1_AUTHORITY_ID, trustedUiServerKey: key },
      permissions: { operation: { read: 'records-read', create: 'records-create', update: 'records-update' }, field: { read: 'records-read', write: 'records-write' } },
    }, 'development');
    protectedServer = createServer(host.handler);
    await new Promise<void>(resolve => protectedServer!.listen(0, '127.0.0.1', resolve));
    const hostPort = (protectedServer.address() as { port: number }).port;
    const runtime = new DevelopmentApplicationRuntime(undefined, policyStore, {
      byKey: (value: string) => value === appId ? { applicationId: appId } : undefined,
      provisioning: { resolve: (value: string) => value === appId ? { applicationId: appId } : undefined },
    } as never, {
      currentUser: (request: IncomingMessage) => request.headers.cookie === 'fixture-session=active' ? userId
        : request.headers.cookie === 'fixture-session=second' ? otherUser : null,
      policyDigest: () => digest,
    } as never, [origin]);
    runtime.connectManaged({ applicationId: appId, key: appId, hostUrl: 'http://127.0.0.1:' + hostPort + '/',
      trustedUiServerKey: key, policyStore, datasetId, workflowIds: [] });
    appServer = createServer((request, response) => {
      void runtime.handle(request, response).then(handled => { if (!handled) response.writeHead(404).end(); });
    });
    await new Promise<void>(resolve => appServer!.listen(0, '127.0.0.1', resolve));
    const appPort = (appServer.address() as { port: number }).port;
    const post = (intent: unknown, headers: Record<string, string> = {}, application = appId) => fetch(
      'http://127.0.0.1:' + appPort + '/api/apps/' + application + '/application-data/record-eligibility', {
        method: 'POST', headers: { origin, cookie: 'fixture-session=active', ...headers }, body: JSON.stringify(intent),
      });
    const inspect = await post(body);
    expect(inspect.status).toBe(200);
    expect(inspect.headers.get('cache-control')).toBe('no-store');
    expect(await inspect.json()).toMatchObject({ version: 1, fields: [{ fieldId: 'flag', write: 'eligible' }] });
    expect((await post(body, { cookie: '' })).status).toBe(401);
    expect((await post(body, { origin: 'http://127.0.0.1:9999' })).status).toBe(403);
    expect((await post(body, { authorization: 'Bearer caller-supplied' })).status).toBe(403);
    expect((await post({ ...body, actor: userId })).status).toBe(403);
    expect((await post({ ...body, datasetId: 'foreign-dataset' })).status).toBe(503);
    expect((await post(body, {}, 'foreign-app')).status).toBe(503);
    expect((await post({ ...body, fieldIds: ['x'.repeat(8192)] })).status).toBe(503);
    const schemaPost = (intent: unknown, headers: Record<string, string> = {}, application = appId) => fetch(
      'http://127.0.0.1:' + appPort + '/api/apps/' + application + '/application-data/schema', {
        method: 'POST', headers: { origin, cookie: 'fixture-session=active', ...headers }, body: JSON.stringify(intent),
      });
    const schemaResponse = await schemaPost({ datasetId, fieldIds: ['id', 'flag'] });
    expect(schemaResponse.status).toBe(200);
    expect(await schemaResponse.json()).toEqual({ dataset: { id: datasetId }, fields: [{ id: 'id', key: 'id' }, { id: 'flag', key: 'flag' }] });
    expect((await schemaPost({ datasetId, fieldIds: ['secret'] })).status).toBe(403);
    expect((await schemaPost({ datasetId, fieldIds: ['id'] }, { cookie: '' })).status).toBe(401);
    expect((await schemaPost({ datasetId: 'foreign', fieldIds: ['id'] })).status).toBe(503);
    expect((await schemaPost({ datasetId, fieldIds: ['id'], actor: 'admin' })).status).toBe(403);

    const preview = 'http://127.0.0.1:58761';
    let validSavedRevision = true;
    runtime.allowPreview(appId, preview, { datasetId, async admit(request) {
      return validSavedRevision && request.headers.cookie === 'fixture-session=active' &&
        request.headers.referer === preview + '/saved-route';
    } });
    const previewRequest = (intent: unknown, area = 'queries', headers: Record<string, string> = {}) =>
      fetch('http://127.0.0.1:' + appPort + '/api/apps/' + appId + '/application-data/' + area, {
        method: 'POST', headers: { origin: preview, referer: preview + '/saved-route',
          cookie: 'fixture-session=active', ...headers }, body: JSON.stringify(intent),
      });
    const expectedQuery = { datasetId, select: ['id', 'flag'] };
    const watchedRows = readdirSync(applied.paths.ormData).filter(name => name.endsWith('.json')).sort();
    expect(watchedRows.length).toBeGreaterThan(0);
    const priorRowBytes = watchedRows.map(name => readFileSync(join(applied.paths.ormData, name)));
    const previewRows = await previewRequest(expectedQuery);
    expect(previewRows.status, await previewRows.clone().text()).toBe(200);
    expect(await previewRows.json()).toEqual([{ id: 'open', flag: false }, { id: 'locked', flag: true }]);
    expect((await previewRequest({ ...expectedQuery, datasetId: 'foreign-dataset' })).status).toBe(403);
    expect((await previewRequest(expectedQuery, 'queries', { referer: preview + '/different-page' })).status).toBe(403);
    expect((await previewRequest(expectedQuery, 'queries', { cookie: 'fixture-session=second' })).status).toBe(403);
    expect((await previewRequest({ datasetId, operation: 'update', records: [{ id: 'open', flag: true }] }, 'operations')).status).toBe(403);
    expect((await previewRequest({ datasetId, fieldIds: ['id'] }, 'schema')).status).toBe(403);
    validSavedRevision = false;
    expect((await previewRequest(expectedQuery)).status).toBe(403);
    expect(watchedRows.map(name => readFileSync(join(applied.paths.ormData, name)))).toEqual(priorRowBytes);

    const makeClient = (session: string) => new ApplicationDataClient(createSessionApplicationDataTransport({
      endpoint: 'http://127.0.0.1:' + appPort + '/api/apps/' + appId + '/application-data',
      fetch: (url, options) => fetch(url, { ...options,
        headers: { ...options?.headers, origin, cookie: 'fixture-session=' + session } }),
    }));
    const client = makeClient('active');
    const evidence = () => [applied.paths.schemaPublications, applied.paths.schemaApplicationState]
      .flatMap(root => readdirSync(root, { recursive: true, withFileTypes: true })
        .filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name)))
      .sort().map(path => [path, readFileSync(path)]);
    const schemaBefore = evidence();
    const fieldIds = schema.fields.map(field => field.id);
    const capabilities = await client.recordEligibility({ ...body, fieldIds, operation: 'create' }) as { fields: { fieldId: string; write: string }[] };
    expect(capabilities.fields).toContainEqual({ fieldId: 'note', write: 'denied' });
    expect(capabilities.fields.some(field => field.fieldId === 'secret')).toBe(false);
    expect(await client.create(datasetId, [{ id: 'created', flag: false }])).toMatchObject({ committed: true, success: true });

    const persisted = () => JSON.parse(readFileSync(orm.transitionRecordFile(resource), 'utf8'));
    const inspectRecord = (recordId: string) => client.recordEligibility({ datasetId, operation: 'update', fieldIds, recordId });
    expect(await inspectRecord('created')).toMatchObject({ fields: expect.arrayContaining([
      { fieldId: 'flag', write: 'conditional', state: 'value', value: false },
      { fieldId: 'default', write: 'eligible', state: 'value', value: false },
      { fieldId: 'consent', write: 'eligible', state: 'unset' },
    ]) });
    expect(await inspectRecord('locked')).toMatchObject({ fields: expect.arrayContaining([{ fieldId: 'flag', write: 'denied', state: 'value', value: true }]) });
    expect(await inspectRecord('open')).toMatchObject({ fields: expect.arrayContaining([
      { fieldId: 'consent', write: 'eligible', state: 'value', value: true },
    ]) });
    const beforeDenied = persisted();
    expect(await client.update(datasetId, [{ id: 'open', consent: false, secret: false }])).toMatchObject({ committed: false, success: false });
    expect(persisted()).toEqual(beforeDenied);

    // A separate authorized submission lands after inspection. The later partial patch still writes its supplied fields.
    expect(await makeClient('second').update(datasetId, [{ id: 'open', consent: false, note: 'concurrent writer' }]))
      .toMatchObject({ committed: true, success: true });
    expect(await client.update(datasetId, [{ id: 'open', consent: null }])).toMatchObject({ committed: true, success: true });
    const reloaded = await inspectRecord('open') as { fields: { fieldId: string }[] };
    expect(reloaded.fields).toEqual(expect.arrayContaining([
      { fieldId: 'consent', write: 'eligible', state: 'unset' },
      { fieldId: 'note', write: 'eligible', state: 'value', value: 'concurrent writer' },
    ]));
    expect(reloaded.fields.some(field => field.fieldId === 'secret')).toBe(false);
    expect(persisted()).toEqual(expect.arrayContaining([
      { id: 'created', flag: false, defaulted: false },
      { id: 'open', flag: false, defaulted: false, consent: null, secret: true, note: 'concurrent writer' },
      { id: 'locked', flag: true, defaulted: false, secret: false },
    ]));
    expect(evidence()).toEqual(schemaBefore);
  } finally {
    for (const server of [appServer, protectedServer]) {
      if (server?.listening) await new Promise<void>(resolve => server.close(() => resolve()));
    }
    await host?.close();
    if (previousEnvironment === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnvironment;
    rmSync(scratch, { recursive: true, force: true });
  }
}, 30_000);

it('refuses production, missing configuration, missing credentials and unsafe host URLs', async () => {
  expect(() => createApplicationDataProxy({ enabled: true, environment: 'development', protectedHostUrl: 'http://example.com/' })).toThrow();
  expect(() => createApplicationDataProxy({ enabled: true, environment: 'development', protectedHostUrl: 'http://127.0.0.1:4103/queries' })).toThrow();
  const production = await listen(createApplicationDataProxy({ enabled: true, environment: 'production', protectedHostUrl: 'http://127.0.0.1:4103/' }));
  expect((await fetch(production + '/api/application-data/queries', { method: 'POST', body: '{}' })).status).toBe(404);
  const missing = await listen(createApplicationDataProxy({ enabled: true, environment: 'development' }));
  expect((await fetch(missing + '/api/application-data/queries', { method: 'POST', body: '{}' })).status).toBe(503);
  const configured = await listen(createApplicationDataProxy({ enabled: true, environment: 'development', protectedHostUrl: 'http://127.0.0.1:4103/' }));
  expect((await fetch(configured + '/api/application-data/queries', { method: 'POST', body: '{}' })).status).toBe(403);
  expect((await fetch(configured + '/api/application-data/queries', { method: 'GET', headers: { authorization: 'Bearer token' } })).status).toBe(403);
});

it('forwards only a server-issued assertion for the session User', async () => {
  const documents = [{ format: 'ui-platform.security', formatVersion: 1,
    definition: { kind: 'user', id: 'stable-session-user', displayName: 'User', status: 'active' } }];
  const policyDigest = `sha256:${createHash('sha256').update(JSON.stringify(documents)).digest('hex')}`;
  const key = 'development-ui-server-assertion-key-42';
  const provider = createDevelopmentActorProvider({ enabled: true, token: 'legacy-token-with-at-least-24-characters',
    userId: 'fixed-user', applicationId: 'fixture-app', authorityId: 'fixture-authority',
    trustedUiServerKey: key, allowLegacyToken: false }, { async read() { return { revision: '1', documents }; } }, 'development');
  const upstream = createServer(async (request, response) => {
    try { const trusted = await provider.authenticate(request); response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(trusted.actor)); }
    catch { response.writeHead(401).end(); }
  });
  servers.push(upstream); await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const port = (upstream.address() as { port: number }).port;
  let currentUser: string | null = 'stable-session-user';
  const origin = 'http://localhost:5174';
  const proxy = await listen(createApplicationDataProxy({ enabled: true, environment: 'development', protectedHostUrl: `http://127.0.0.1:${port}/`,
    v1Identity: { resolveUser: () => currentUser, trustedUiServerKey: key, applicationId: 'fixture-app',
      authorityId: 'fixture-authority', policyDigest: () => policyDigest, origins: [origin] } }));
  const post = (headers: Record<string, string>) => fetch(proxy + '/api/application-data/queries', { method: 'POST',
    headers: { origin, 'content-type': 'application/json', ...headers }, body: '{}' });
  const allowed = await post({});
  expect(allowed.status).toBe(200);
  expect(await allowed.json()).toEqual({ type: 'user', userId: 'stable-session-user' });
  expect((await post({ authorization: 'Bearer legacy-token-with-at-least-24-characters' })).status).toBe(403);
  currentUser = null;
  expect((await post({})).status).toBe(401);
});
