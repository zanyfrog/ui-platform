import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { build } from 'esbuild';
import { SecurityDefinitionService, SecurityDefinitionStore, type SecurityDocument, type SecurityRecord } from '@ui-platform/i-am/definitions';
import { JsonFileDatasetOrm } from '@ui-platform/orm';
import { canonicalDescriptor, schemaTransitionGeneration, type ActivationPin } from '@ui-platform/schema-application';
import { SchemaManager, type DatasetSchema, type PortableSchemaPolicy } from '@ui-platform/schema-manager';
import { bootstrapDevelopmentDataset, createSecuredDevelopmentHost, issueDevelopmentActorAssertion,
  prepareDevelopmentDataset, type SecuredDevelopmentHostConfig } from '@ui-platform/dataset-operations';
import { loadBuilderPromotion } from '../src/server/builder-promotion.js';

import { DevelopmentApplicationRegistry } from '../src/server/development-application-registry.js';
import { developmentUsers, seedV1DevelopmentPolicy, V1_AUTHORITY_ID } from '../src/server/v1-development-policy.js';
import { writeInitialAppManifest } from '../src/server/app-manifests.js';

const appId = '40430e21-0336-4df8-9c3c-bcb8cf5a9893', datasetId = 'dataset-tours', authorityId = 'resources', userId = developmentUsers[0].id, applicationKey = 'travel';
const token = 'disposable-runtime-transition-token';
const doc = (definition: SecurityRecord): SecurityDocument => ({ format: 'ui-platform.security', formatVersion: 1, definition });
function seedPolicy(file: string, managed = false) {
  const store = new SecurityDefinitionStore(file);
  try {
    const owner = { kind: 'application', applicationId: appId } as const;
    const app = { ...owner, authorityId, id: appId };
    const dataset = { authorityId, applicationId: appId, kind: 'dataset', id: datasetId } as const;
    const scope = { resource: app, descendants: true };
    const permissions = ['read', 'create', 'write', 'update'];
    const documents = [
      doc({ kind: 'user', id: userId, displayName: 'Developer', status: 'active' }),
      doc({ kind: 'user', id: managed ? developmentUsers[1].id : 'approver', displayName: 'Target approver', status: 'active' }),
      doc({ kind: 'user', id: managed ? developmentUsers[2].id : 'observer', displayName: 'Observer', status: 'active' }),
      doc({ kind: 'permission', id: 'p-admin', key: 'security-admin', name: 'Security Admin', status: 'active', owner, lifecycle: 'active', applicableKinds: ['application'] }),
      doc({ kind: 'application-security', id: appId, key: appId, name: 'Travel', owner, status: 'active', requiredAdministratorPermissionId: 'p-admin', sharedPackages: [] }),
      ...permissions.map(id => doc({ kind: 'permission', id: 'p-' + id, key: id, name: id, status: 'active', owner, lifecycle: 'active', applicableKinds: ['dataset'] })),
      doc({ kind: 'permission-set', id: 'permissions', key: 'permissions', name: 'Permissions', status: 'active', owner, includes: [],
        rules: [{ id: 'allow-admin', permissionId: 'p-admin', effect: 'allow', scope: { resource: app, descendants: false } },
          ...permissions.map(id => ({ id: 'allow-' + id, permissionId: 'p-' + id, effect: 'allow' as const, scope: { resource: dataset, descendants: true } }))] }),
      doc({ kind: 'role', id: 'role', key: 'role', name: 'Role', status: 'active', owner, permissionSets: [{ id: 'permissions' }] }),
      doc({ kind: 'role-assignment', id: 'assignment', status: 'active', userId, roleId: 'role', scope, startsAt: '2020-01-01T00:00:00Z', endsAt: null }),
    ];
    const service = new SecurityDefinitionService(store);
    const staged = service.stage({ changes: documents.map(document => ({ document })), source: 'api', actorId: 'fixture',
      expectedRevision: 0, idempotencyKey: randomUUID() });
    assert.deepEqual(staged.diagnostics, []);
    assert.equal(service.activate(staged.id, staged.checksum, 'fixture').status, 'activated');
  } finally { store.close(); }
}

const ref = { appId, dataset: 'tours' };
const sha = (value: unknown) => 'sha256:' + createHash('sha256').update(canonicalDescriptor(value)).digest('hex');
const trustedUiServerKey = 'fixture-server-only-key-' + randomUUID();
type Environment = 'development' | 'uat' | 'qa' | 'stage';

async function setup(base: string, managed?: Record<Environment, { endpoint: string; transportKey: string; approvalKey: string; revision: string }>,
  builderEndpoint?: string, compiled = false) {
  const origins: { publicationId: string; environmentId: Environment; appId: string; datasetId: string }[] = [];
  const policy = (environmentId: Environment): PortableSchemaPolicy => ({ environmentId, authorize: () => true,
    verifyOrigin: claim => origins.some(origin => origin.publicationId === claim.publicationId && origin.environmentId === claim.originEnvironmentId) });
  const author = new SchemaManager(path.join(base, 'author')).portablePublications(policy('uat'));
  const before: DatasetSchema = { definitionType: 'dataset-schema', definitionFormatVersion: 1,
    dataset: { id: datasetId, key: ref.dataset, name: 'Tour', pluralName: 'Tours' },
    fields: [{ id: 'field-id', key: 'id', type: 'id', required: true }, { id: 'field-active', key: 'active', type: 'boolean' },
      { id: 'field-available', key: 'available', type: 'boolean' }] };
  async function publish(versionLabel: string, schema: DatasetSchema, parentPublicationId: string | null,
    migrations: Parameters<typeof author.publish>[1]['migrations']) {
    const manifest = { format: 'portable-dataset-schema-v1', applicationId: appId, datasetId,
      originEnvironmentId: 'uat', versionLabel, checksumFormat: 'canonical-json-v1', schemaChecksum: sha(schema),
      parentPublicationId, migrationIds: migrations.map(sha) };
    origins.push({ publicationId: sha(manifest), environmentId: 'uat', appId, datasetId });
    return author.publish(ref, { datasetId, versionLabel, schema, parentPublicationId, migrations });
  }
  function next(schema: DatasetSchema, index: number, defaultValue: boolean) {
    const result = structuredClone(schema);
    Object.assign(result.fields[index]!, { required: true, default: defaultValue });
    return result;
  }
  const edge = (parent: string, schema: DatasetSchema, fieldId: string, defaultValue: boolean) => ({
    format: 'dataset-schema-migration-v1' as const, kind: 'boolean-optional-to-required' as const,
    fromPublicationId: parent, targetSchemaChecksum: sha(schema), parameters: { fieldId, defaultValue },
  });
  const initial = await publish('v1', before, null, []);
  const after = next(before, 1, false), alternative = next(before, 1, true), extended = next(after, 2, true);
  const target = await publish('v2', after, initial.publicationId, [edge(initial.publicationId, after, 'field-active', false)]);
  const branch = await publish('v2', alternative, initial.publicationId, [edge(initial.publicationId, alternative, 'field-active', true)]);
  const third = await publish('v3', extended, target.publicationId, [edge(target.publicationId, extended, 'field-available', true)]);
  const unknownId = 'sha256:' + '9'.repeat(64);
  const owner = { applicationIdForKey: (key: string) => key === applicationKey ? appId : undefined, isCurrentOwner: (id: string) => id === appId };

  async function environment(environmentId: Environment, generation: number, missing: boolean) {
    const dir = path.join(base, environmentId, appId, datasetId), initialRoot = path.join(dir, 'initial');
    const staging = new SchemaManager(initialRoot), staged = staging.portablePublications(policy(environmentId));
    const appliedTarget = compiled && environmentId === 'uat';
    const publication = appliedTarget ? target : initial, schema = appliedTarget ? after : before, version = appliedTarget ? 2 : 1;
    await staged.import(ref, datasetId, 'uat', await author.export(ref, datasetId, publication.publicationId, environmentId));
    const files = staging.schemaVersionFiles(ref, version);
    await mkdir(path.dirname(files.definition), { recursive: true });
    await writeFile(files.definition, canonicalDescriptor(schema));
    await writeFile(files.metadata, canonicalDescriptor({ ref: { definitionType: 'dataset-schema', appId, key: ref.dataset, definitionId: appId + ':' + ref.dataset },
      version, status: 'active', checksum: publication.manifest.schemaChecksum, checksumFormat: 'canonical-json-v1',
      publishedAt: new Date().toISOString(), portablePublicationId: publication.publicationId }));
    const root = path.join(dir, 'dataset'), deploymentFile = path.join(dir, 'host.json');
    const pin: ActivationPin = { environmentId, appId, datasetId, reference: ref,
      publication: { definitionType: 'dataset-schema', definitionFormatVersion: 1, version, checksumFormat: 'canonical-json-v1',
        checksum: publication.manifest.schemaChecksum, portable: { publicationId: publication.publicationId, generation } } };
    const boot = await bootstrapDevelopmentDataset({ owner, authorityId, systemResourceId: 'platform', applicationKey, root,
      schema, registration: await prepareDevelopmentDataset(appId, schema), staged: { pin, publications: initialRoot,
        async verifyPortablePin(value) { return staged.verifyStored(value.reference, value.datasetId, value.publication.portable!.publicationId); } } });
    const applied = new SchemaManager(boot.paths.schemaPublications).portablePublications(policy(environmentId));
    const beforeImport = canonicalDescriptor(pin);
    const policyStore = path.join(dir, 'policy.sqlite'); seedPolicy(policyStore, !!managed);
    const config = { pin, serving: boot.serving, registration: boot.registration,
      paths: { ...boot.paths, policyStore }, identity: { enabled: true, token, authorityId, applicationId: appId, userId,
        allowLegacyToken: false, trustedUiServerKey },
      systemResourceId: 'platform', permissions: { operation: { read: 'p-read', create: 'p-create', update: 'p-update' },
        field: { read: 'p-read', write: 'p-write' } }, port: 0 };
    await writeFile(deploymentFile, JSON.stringify({ sourceChecksum: pin.publication.checksum, config }));
    for (const publication of !managed || environmentId === 'uat' ? [target, third, branch] : []) {
      await applied.import(ref, datasetId, 'uat', await author.export(ref, datasetId, publication.publicationId, environmentId));
    }
    const deployment = async (): Promise<SecuredDevelopmentHostConfig> => JSON.parse(await readFile(deploymentFile, 'utf8')).config;
    assert.equal(canonicalDescriptor((await deployment()).pin), beforeImport);
    const orm = new JsonFileDatasetOrm(config.paths.ormData);
    orm.register(boot.registration);
    const fence = orm.configureDatasetRuntime(ref, schemaTransitionGeneration(pin));
    const recordFile = orm.transitionRecordFile(ref);
    const insert = (rows: Record<string, unknown>[]) => fence.run(async () => {
      const tx = await orm.beginTransaction();
      await orm.insert(ref, rows, tx);
      await tx.commit();
    });
    await insert([{ id: 'yes', active: true }, { id: 'no', active: false },
      ...(missing ? [{ id: 'absent' }, { id: 'null', active: null }] : [])]);
    async function protectedRequest(insert?: { id: string }) {
      const selected = await deployment(), host = createSecuredDevelopmentHost(selected);
      const policy = new SecurityDefinitionStore(selected.paths.policyStore);
      try {
        const authorization = 'Bearer ' + issueDevelopmentActorAssertion(trustedUiServerKey, { userId,
          applicationId: appId, authorityId, policyDigest: 'sha256:' + createHash('sha256').update(JSON.stringify(policy.snapshot().documents)).digest('hex') });
        return await new Promise<unknown>((resolve, reject) => {
          const body = insert ? { datasetId, operation: 'insert', records: [insert] } : { datasetId, select: ['id', 'active'] };
          const req = Object.assign(Readable.from([JSON.stringify(body)]), {
            method: 'POST', url: insert ? '/operations' : '/queries', headers: { authorization }, socket: new Socket(),
          });
          const res = { status: 0, writeHead(status: number) { this.status = status; return this; },
            end(value: string) {
              req.socket.destroy();
              if (this.status !== 200) return reject(new Error('Protected read failed: ' + value));
              resolve(JSON.parse(value));
            } };
          void host.handler(req as unknown as IncomingMessage, res as unknown as ServerResponse).catch(reject);
        });
      } finally { policy.close(); await host.close(); }
    }
    const sibling = { ...boot.registration, reference: { ...ref, dataset: 'linked' }, fields: [
      { name: 'id', type: 'string' as const, required: true }, { name: 'tour', type: 'string' as const, required: true },
    ] };
    orm.register(sibling);
    const siblingFence = orm.configureDatasetRuntime(sibling.reference, '1:linked');
    await siblingFence.run(async () => {
      const tx = await orm.beginTransaction();
      await orm.insert(sibling.reference, [{ id: 'linked-tour', tour: 'yes' }], tx);
      await tx.commit();
    });
    const siblingRows = () => siblingFence.run(() => orm.query({ resource: sibling.reference }));
    return { recordFile, deployment, insert, protectedRows: () => protectedRequest(),
      protectedInsert: (id: string) => protectedRequest({ id }), policyStore, dir, siblingRows };
  }

  const stage = await environment('stage', 90, true), qa = await environment('qa', 500, false);
  const specFile = path.join(base, 'promotion.json');
  if (managed) {
    const development = await environment('development', 15, false);
    const uat = await environment('uat', compiled ? 71 : 70, false);
    const configFile = path.join(base, 'managed-promotion.json');
    const offers = [{ publicationId: target.publicationId, sourceEnvironmentId: 'uat' }];
    const common = { appId, applicationKey, datasetId, offers };
    const grants = {
      [userId]: ['plan', 'preview', 'import', 'apply', 'status', 'recovery-status', 'recover'],
      [developmentUsers[1].id]: ['plan', 'preview', 'approve', 'fill'],
      [developmentUsers[2].id]: ['plan'],
    };
    await writeFile(configFile, JSON.stringify({ format: 'builder-disposable-promotion-v1', origins, builderEndpoint, connections: managed, targets: [
      { ...common, environmentId: 'uat', offers: [], grants: { [userId]: ['export'] } },
      { ...common, environmentId: 'development', grants: { [developmentUsers[2].id]: ['plan'] } },
      { ...common, environmentId: 'stage', grants },
      { ...common, environmentId: 'qa', grants },
    ] }));
    return { managed: true as const, configFile, stage, qa, development, uat, initial, target, schema: before };
  }
  await writeFile(specFile, JSON.stringify({ format: 'builder-disposable-promotion-v1', origins,
    targets: ['stage', 'qa'].map(environmentId => ({ environmentId, appId, applicationKey, datasetId,
      offers: [...[initial, target, third, branch].map(item => item.publicationId), unknownId].map(publicationId => ({ publicationId, sourceEnvironmentId: 'uat' })),
      grants: { [userId]: ['plan', 'preview', 'apply', 'status', 'recovery-status'],
        approver: ['plan', 'preview', 'approve', 'fill'], observer: ['plan'] } })) }));
  const handler = await loadBuilderPromotion(specFile, async (req, key, locator) => {
    const actorId = req.headers['x-test-actor'] as string;
    const assertAdmission = async () => {
      if (key !== applicationKey || locator !== 'datasets/tours' || ![userId, 'approver', 'observer'].includes(actorId))
        throw Object.assign(new Error('PORTABLE_PROMOTION_DENIED'), { status: 403 });
    };
    await assertAdmission();
    return { actorId, appId, datasetId, assert: assertAdmission };
  });

  function invoke(actor: string, action: string, payload: Record<string, unknown>) {
    return new Promise<{ status: number; body: any }>((resolve, reject) => {
      const req = Object.assign(Readable.from([JSON.stringify({ locator: 'datasets/tours', ...payload })]), {
        method: 'POST', url: '/api/apps/travel/datasets/promotion/' + action, headers: { 'x-test-actor': actor }, socket: new Socket(),
      });
      const res = { status: 0, writeHead(status: number) { this.status = status; return this; },
        end(value: string) { req.socket.destroy(); resolve({ status: this.status, body: JSON.parse(value) }); } };
      void handler(req as unknown as IncomingMessage, res as unknown as ServerResponse).then(handled => {
        if (!handled) reject(new Error('Promotion route not handled'));
      }, reject);
    });
  }
  return { managed: false as const, invoke, stage, qa, initial, target, third, branch, unknownId };
}

test('Builder promotes one UAT publication independently through target-local authorization', { timeout: 90_000 }, async t => {
  const base = await mkdtemp(path.join(await realpath(tmpdir()), 'builder-promotion-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const fixture = await setup(base);
  if (fixture.managed) throw new Error('Expected in-process fixture');
  const { invoke, initial, target, third, branch, unknownId } = fixture;
  const offer = (targetEnvironmentId: string, publicationId = target.publicationId) =>
    ({ targetEnvironmentId, sourceEnvironmentId: 'uat', publicationId });

  assert.equal((await invoke('observer', 'preview', { ...offer('stage'), mode: 'fill-missing', defaultValue: false })).status, 403);
  assert.equal((await invoke('observer', 'status', { targetEnvironmentId: 'stage' })).status, 403);
  assert.equal((await invoke('observer', 'recovery-status', { targetEnvironmentId: 'stage' })).status, 403);
  assert.equal((await invoke('observer', 'apply', { targetEnvironmentId: 'stage', previewId: 'unknown' })).status, 403);
  assert.equal((await invoke(userId, 'plan', offer('stage', third.publicationId))).body.plan.status, 'multi-step');
  assert.equal((await invoke(userId, 'plan', offer('stage', unknownId))).body.plan.status, 'blocked');

  const unsupported = await invoke(userId, 'preview', { ...offer('stage', third.publicationId), mode: 'require-clean', defaultValue: false });
  assert.equal(unsupported.body.status, 'multi-step');
  assert.equal(unsupported.body.previewId, undefined);
  const alternative = await invoke(userId, 'preview', { ...offer('stage', branch.publicationId), mode: 'fill-missing', defaultValue: true });
  assert.ok(alternative.body.previewId);
  assert.equal((await invoke('approver', 'approval', { targetEnvironmentId: 'stage', previewId: alternative.body.previewId,
    approve: true, fillConfirmed: true })).body.approved, true);
  const browserBundle = await build({ stdin: { resolveDir: process.cwd(), contents: `
    import { renderDatasetPromotion } from './src/client/artifact-editor/dataset-promotion.ts';
    renderDatasetPromotion(document.querySelector('main'), { applicationKey: 'travel', snapshot: { artifact: { locator: 'datasets/tours' } } }, { onCleanup() {} });
  ` }, bundle: true, write: false });
  const { chromium } = createRequire(new URL('../../ui-base/package.json', import.meta.url))('playwright');
  const browser = await chromium.launch({ executablePath: process.env.UI_BASE_CHROMIUM_PATH });
  t.after(() => browser.close());
  async function panel(actor: string) {
    const page = await browser.newPage();
    page.setDefaultTimeout(10_000);
    await page.route('http://localhost/**', async (route: any) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/') {
        await route.fulfill({ contentType: 'text/html', body: '<main></main>' });
      } else if (url.pathname === '/api/editor/session') {
        await route.fulfill({ json: { revision: '1', csrfToken: 'fixture-csrf', principal: { subjectId: actor } } });
      } else {
        const action = url.pathname.split('/').at(-1)!;
        const result = await invoke(actor, action, route.request().postDataJSON());
        await route.fulfill({ status: result.status, json: result.body });
      }
    });
    await page.goto('http://localhost/');
    await page.addScriptTag({ content: browserBundle.outputFiles[0]!.text });
    await page.getByRole('button', { name: 'Load available publications' }).click();
    await page.getByLabel('Source environment').selectOption('uat');
    return page;
  }
  async function choose(page: any, publicationId: string, environment: string) {
    await page.getByLabel('Published schema').selectOption(publicationId);
    await page.getByLabel('Target environment').selectOption(environment);
  }
  async function plan(page: any, expected: string) {
    await page.getByRole('button', { name: 'Plan promotion' }).click();
    await page.getByRole('heading', { name: 'Promotion plan ' + expected }).waitFor();
  }
  const actor = await panel(userId), approver = await panel('approver');

  await choose(actor, third.publicationId, 'stage');
  await plan(actor, 'multi-step');
  assert.equal(await actor.getByRole('button', { name: 'Preview target records' }).count(), 0);
  await choose(actor, unknownId, 'stage');
  await plan(actor, 'blocked');
  await choose(actor, target.publicationId, 'stage');
  await plan(actor, 'direct');
  await actor.getByText('Applied v1 · ' + initial.publicationId.slice(7, 19), { exact: false }).waitFor();
  await actor.getByText('Requested v2 · ' + target.publicationId.slice(7, 19), { exact: false }).waitFor();
  await actor.getByLabel('Resolution').selectOption('fill-missing');
  assert.equal(await actor.getByRole('button', { name: 'Preview target records' }).isDisabled(), true);
  await actor.getByLabel('Published Boolean default').selectOption('false');
  await actor.getByRole('button', { name: 'Preview target records' }).click();
  await actor.getByText('Missing values 2 · Invalid values 0 · Required updates 2', { exact: false }).waitFor();
  const previewId = await actor.getByLabel('Approval request ID').inputValue();
  assert.ok(previewId);
  assert.equal(await actor.getByRole('button', { name: 'Apply approved promotion' }).count(), 0);
  assert.equal((await invoke(userId, 'apply', { targetEnvironmentId: 'stage', previewId })).status, 403);
  assert.equal((await invoke('approver', 'approval', { targetEnvironmentId: 'qa', previewId, approve: true, fillConfirmed: true })).status, 409);
  const unconfirmed = await invoke('approver', 'approval', { targetEnvironmentId: 'stage', previewId, approve: true });
  assert.equal(unconfirmed.body.code, 'DATASET_MIGRATION_FILL_APPROVAL_REQUIRED');

  await choose(approver, target.publicationId, 'stage');
  await approver.getByLabel('Approval request ID').fill(previewId);
  await approver.getByRole('button', { name: 'Inspect approval request' }).click();
  const approve = approver.getByRole('button', { name: 'Approve target migration' });
  await approve.waitFor();
  assert.equal(await approve.isDisabled(), true);
  await approver.getByRole('checkbox', { name: 'I authorize filling 2 missing values with No (false)' }).check();
  await approve.click();
  await approver.getByText('Approved by approver', { exact: false }).waitFor();
  await actor.getByRole('button', { name: 'Inspect approval request' }).click();
  await actor.getByRole('button', { name: 'Apply approved promotion' }).click();
  await actor.getByText('verified · v2', { exact: false }).waitFor();
  await actor.getByText('Records changed 2 · Generation 91', { exact: false }).waitFor();
  await actor.getByRole('button', { name: 'Inspect recovery status' }).click();
  await actor.getByText('Recovery none · applied', { exact: false }).waitFor();
  assert.equal((await fixture.qa.deployment()).pin.publication.portable?.publicationId, initial.publicationId);
  assert.deepEqual((await invoke(userId, 'apply', { targetEnvironmentId: 'stage', previewId })).body, { status: 'already-applied' });
  const stageStatus = (await invoke(userId, 'status', { targetEnvironmentId: 'stage' })).body;
  assert.equal(stageStatus.history.length, 1);
  assert.equal(stageStatus.applied.checksum, target.manifest.schemaChecksum);
  const staleGeneration = await invoke(userId, 'apply', { targetEnvironmentId: 'stage', previewId: alternative.body.previewId });
  assert.equal(staleGeneration.body.code, 'PORTABLE_APPROVAL_STALE');
  assert.deepEqual(await fixture.stage.protectedRows(), [
    { id: 'yes', active: true }, { id: 'no', active: false }, { id: 'absent', active: false }, { id: 'null', active: false },
  ]);
  const stored = JSON.parse(await readFile(fixture.stage.recordFile, 'utf8'));
  assert.deepEqual(stored.map((row: { id: string; active: boolean }) => [row.id, row.active]),
    [['yes', true], ['no', false], ['absent', false], ['null', false]]);

  await choose(actor, branch.publicationId, 'stage');
  await plan(actor, 'diverged');
  await actor.getByText('Common ancestor ' + initial.publicationId, { exact: true }).waitFor();
  assert.equal(await actor.getByRole('button', { name: 'Preview target records' }).count(), 0);
  await choose(actor, initial.publicationId, 'stage');
  await plan(actor, 'target-ahead');
  await choose(actor, target.publicationId, 'stage');
  await plan(actor, 'already-applied');

  const qaIntent = { ...offer('qa'), mode: 'require-clean', defaultValue: false };
  const stale = await invoke(userId, 'preview', qaIntent);
  const staleId = stale.body.previewId;
  assert.ok(staleId);
  assert.equal((await invoke('approver', 'approval', { targetEnvironmentId: 'qa', previewId: staleId, approve: true })).body.approved, true);
  await fixture.qa.insert([{ id: 'concurrent', active: true }]);
  const rejected = await invoke(userId, 'apply', { targetEnvironmentId: 'qa', previewId: staleId });
  assert.equal(rejected.status, 409);
  assert.match(rejected.body.code, /STALE/);
  assert.equal((await fixture.qa.deployment()).pin.publication.portable?.publicationId, initial.publicationId);

  await choose(actor, target.publicationId, 'qa');
  await plan(actor, 'direct');
  await actor.getByLabel('Resolution').selectOption('require-clean');
  await actor.getByLabel('Published Boolean default').selectOption('false');
  await actor.getByRole('button', { name: 'Preview target records' }).click();
  await actor.getByText('Missing values 0 · Invalid values 0 · Required updates 0', { exact: false }).waitFor();
  const qaId = await actor.getByLabel('Approval request ID').inputValue();
  await choose(approver, target.publicationId, 'qa');
  await approver.getByLabel('Approval request ID').fill(qaId);
  await approver.getByRole('button', { name: 'Inspect approval request' }).click();
  await approve.click();
  await approver.getByText('Approved by approver', { exact: false }).waitFor();
  const qaRecords = await readFile(fixture.qa.recordFile);
  await actor.getByRole('button', { name: 'Inspect approval request' }).click();
  await actor.getByRole('button', { name: 'Apply approved promotion' }).click();
  await actor.getByText('Records changed 0 · Generation 501', { exact: false }).waitFor();
  assert.deepEqual(await readFile(fixture.qa.recordFile), qaRecords);
  const qaStatus = (await invoke(userId, 'status', { targetEnvironmentId: 'qa' })).body;
  assert.equal(qaStatus.readiness, 'verified');
  assert.deepEqual(qaStatus.applied, stageStatus.applied);
  assert.notEqual(qaStatus.history[0].deploymentId, stageStatus.history[0].deploymentId);
  assert.deepEqual(await fixture.qa.protectedRows(), [
    { id: 'yes', active: true }, { id: 'no', active: false }, { id: 'concurrent', active: true },
  ]);
  const qaPaths = (await fixture.qa.deployment()).paths;
  const historyFile = path.join(path.dirname(qaPaths.schemaApplicationState), 'evidence', 'promotion-' + qaStatus.history[0].operationId + '.json');
  await writeFile(historyFile, '{}');
  assert.equal((await invoke(userId, 'status', { targetEnvironmentId: 'qa' })).body.code, 'PORTABLE_PROMOTION_HISTORY_INVALID');
});

async function freePort() {
  const probe = createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>(resolve => probe.close(() => resolve()));
  return port;
}

test('Managed promotion survives real Builder sign-in, HTTP worker restarts and interrupted decisions', { timeout: 225_000 }, async t => {
  const compiled = process.env.UI_PLATFORM_TEST_COMPILED_PROMOTION === '1';
  const root = await mkdtemp(path.join(await realpath(tmpdir()), 'builder-promotion-'));
  const children = new Set<ChildProcess>();
  let browser: { close(): Promise<void> } | undefined;
  async function stop(child: ChildProcess) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  }
  async function gracefulStop(child: ChildProcess) {
    const exited = once(child, 'exit');
    child.send('shutdown');
    const timeout = setTimeout(() => child.kill(), 10_000);
    try { assert.deepEqual(await exited, [0, null]); }
    finally { clearTimeout(timeout); }
  }
  t.after(async () => {
    await browser?.close();
    await Promise.all([...children].map(stop));
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const connections = Object.fromEntries(await Promise.all((['development', 'uat', 'qa', 'stage'] as const).map(async id => [id, {
    endpoint: 'http://127.0.0.1:' + await freePort(), transportKey: randomBytes(32).toString('hex'), approvalKey: randomBytes(32).toString('hex'),
    revision: 'restored-test-1',
  }]))) as Record<Environment, { endpoint: string; transportKey: string; approvalKey: string; revision: string }>;
  const builderPort = await freePort(), origin = 'http://127.0.0.1:' + builderPort;
  const fixture = await setup(root, connections, origin, compiled);
  if (!fixture.managed) throw new Error('Expected managed fixture');
  const { configFile, target, initial, stage, qa } = fixture;
  const apps = path.join(root, 'apps'), runtime = path.join(root, 'runtime'), policyFile = path.join(root, 'builder-policy.sqlite');
  const app = path.join(apps, applicationKey), dataset = path.join(app, 'datasets', 'tours');
  await mkdir(dataset, { recursive: true });
  await mkdir(path.join(app, 'src'));
  await writeInitialAppManifest(app, { appId, template: 'standard', templateVersion: '1.0.0' });
  await writeFile(path.join(app, 'app.settings.json'), JSON.stringify({ application: { name: 'Travel', status: 'active' } }));
  for (const name of ['package.json', 'tsconfig.json', 'app-services.json']) await writeFile(path.join(app, name), '{}');
  await writeFile(path.join(app, 'src/main.ts'), '');
  await writeFile(path.join(dataset, 'artifact.json'), JSON.stringify({ schemaVersion: 1, definitionVersion: 1,
    artifactId: datasetId, artifactType: 'dataset', name: 'Tours', files: { definition: 'dataset.json' } }));
  await writeFile(path.join(dataset, 'dataset.json'), JSON.stringify(fixture.schema));
  const registry = new DevelopmentApplicationRegistry(path.join(runtime, 'development-applications.sqlite'), apps);
  try { registry.registerCreated({ key: applicationKey, appId, valid: true, status: 'active' }, userId); }
  finally { registry.close(); }
  const policy = new SecurityDefinitionStore(policyFile);
  try {
    const security = new SecurityDefinitionService(policy);
    seedV1DevelopmentPolicy(security);
    const base = (id: string) => ({ id, key: id, name: id, status: 'active' as const });
    const owner = { kind: 'application' as const, applicationId: appId };
    const scope = { resource: { authorityId: V1_AUTHORITY_ID, applicationId: appId, kind: 'application' as const, id: appId }, descendants: true };
    const records: SecurityRecord[] = [
      { kind: 'application-security', ...base(appId), owner, requiredAdministratorPermissionId: 'ui.application.admin', sharedPackages: [] },
      { kind: 'permission-set', ...base('travel-auth'), owner, includes: [], rules:
        ['ui.application.admin', 'ui.application.view', 'ui.artifact.view'].map((permissionId, index) =>
          ({ permissionId, id: 'allow-' + index, effect: 'allow' as const, scope })) },
      { kind: 'role', ...base('travel-role'), owner, permissionSets: [{ id: 'travel-auth' }] },
      ...developmentUsers.slice(0, 3).map((user, index): SecurityRecord => ({ kind: 'role-assignment', id: 'travel-user-' + index,
        userId: user.id, roleId: 'travel-role', status: 'active', scope, startsAt: '2020-01-01T00:00:00Z', endsAt: null })),
    ];
    const candidate = security.stage({ changes: records.map(record => ({ document: doc(record) })), source: 'api', actorId: userId,
      expectedRevision: policy.revision(), idempotencyKey: randomUUID() });
    assert.deepEqual(candidate.diagnostics, []);
    assert.equal(security.activate(candidate.id, candidate.checksum, userId).status, 'activated');
  } finally { policy.close(); }

  async function launch(args: string[], marker: string, env: Record<string, string> = {}, lifecycle = false) {
    const childEnv = { ...process.env, NODE_ENV: 'development', ...env };
    if (compiled) {
      delete childEnv.TSX_TSCONFIG_PATH;
      delete childEnv.NODE_OPTIONS;
      delete childEnv.NODE_PATH;
    }
    // Forward a test-only process message to the actual signal handler. On Windows child.kill() terminates immediately.
    const launchArgs = lifecycle ? ['--input-type=module', '-e',
      "process.on('message', message => { if (message === 'shutdown') { process.disconnect(); process.emit('SIGTERM'); } }); " +
      "await import('./' + process.argv[1]);", ...args] : compiled ? args : ['--import', 'tsx', ...args];
    if (lifecycle) launchArgs.splice(3, 0, '--');
    const child = spawn(process.execPath, launchArgs, {
      windowsHide: true, stdio: lifecycle ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'pipe', 'pipe'], env: childEnv,
    });
    children.add(child);
    let output = '';
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Startup timed out: ' + output)), 20_000);
      const log = (bytes: Buffer) => { output += String(bytes); if (output.includes(marker)) { clearTimeout(timer); resolve(); } };
      child.stdout!.on('data', log); child.stderr!.on('data', log);
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('exit', code => { clearTimeout(timer); reject(new Error('Startup exited ' + code + ': ' + output)); });
    });
    return child;
  }
  const pauseMarker = path.join(root, 'pause-before-commit'), releaseMarker = path.join(root, 'release-commit');
  function startTarget(id: Environment, checkpoint?: 'before-commit' | 'commit' | 'pause') {
    if (!checkpoint) return launch([compiled ? 'dist-server/server/managed-promotion-target.js' : 'scripts/managed-promotion-target.ts', configFile, id], 'Managed schema promotion target ready');
    const atBoundary = checkpoint === 'pause'
      ? 'if (stage === "before-commit") { await writeFile(' + JSON.stringify(pauseMarker) + ', "ready"); ' +
        'for (let i = 0; i < 100; i++) { if (await access(' + JSON.stringify(releaseMarker) + ').then(() => true, () => false)) return; ' +
        'await new Promise(resolve => setTimeout(resolve, 30)); } throw new Error("Pause timed out"); }'
      : 'if (stage === ' + JSON.stringify(checkpoint) + ') process.exit(23);';
    const script = [
      "import { access, writeFile } from 'node:fs/promises';",
      compiled ? "import { createManagedPromotionTarget } from './dist-server/server/managed-promotion.js';" :
        "import { createManagedPromotionTarget } from './src/server/managed-promotion.ts';",
      'const target = await createManagedPromotionTarget(' + JSON.stringify(configFile) + ', ' + JSON.stringify(id) +
        ', { async checkpoint(stage) { ' + atBoundary + ' } });',
      "target.server.listen(target.port, '127.0.0.1', () => console.log('Ready for crash test'));",
    ].join('\n');
    return launch(['--input-type=module', '-e', script], 'Ready for crash test');
  }
  function startBuilder(sessionMs?: number, lifecycle = false) {
    return launch([compiled ? 'dist-server/server/index.js' : 'src/server/index.ts'], 'UI Platform API listening', {
      UI_PLATFORM_V1_DEVELOPMENT_IDENTITY: '1', UI_PLATFORM_BUILDER_WP0: compiled ? '' : '1',
      UI_PLATFORM_COMPILED_PROMOTION_REHEARSAL: compiled ? '1' : '', UI_PLATFORM_MANAGED_PROMOTION_CONFIG: configFile,
      UI_PLATFORM_DISPOSABLE_PROMOTION_FIXTURE: '', UI_PLATFORM_MANAGED_SESSION_MS: sessionMs?.toString() ?? '',
      UI_PLATFORM_V1_POLICY_STORE: policyFile, UI_APPS_DIR: apps, UI_RUNTIME_DIR: runtime,
      UI_PLATFORM_BUILDER_HOSTS_FILE: path.join(root, 'unused-builder-hosts.json'),
      UI_PLATFORM_API_PORT: String(builderPort), UI_PLATFORM_UI_PORT: String(builderPort), npm_config_offline: 'true',
    }, lifecycle);
  }
  const [, , firstQa, firstStage] = await Promise.all((['development', 'uat', 'qa', 'stage'] as const).map(id => startTarget(id)));
  let qaWorker = firstQa!, stageWorker = firstStage!, builder = await startBuilder();
  const sessionPath = '/api/development-identity/session', editorPath = '/api/editor/session';
  const prefix = '/api/apps/travel/datasets/promotion/';
  async function login(index: number) {
    const first = await fetch(origin + sessionPath);
    const v1cookie = first.headers.get('set-cookie')!.split(';')[0]!;
    const v1 = await first.json();
    const signed = await fetch(origin + sessionPath, { method: 'POST',
      headers: { origin, cookie: v1cookie, 'x-v1-csrf': v1.csrfToken, 'content-type': 'application/json' },
      body: JSON.stringify({ email: developmentUsers[index]!.email }) });
    const signIn = await signed.json();
    assert.equal(signed.status, 200, JSON.stringify(signIn));
    assert.equal(signIn.user.userId, developmentUsers[index]!.id);
    const editor = await fetch(origin + editorPath, { headers: { cookie: v1cookie } });
    const cookie = v1cookie + '; ' + editor.headers.get('set-cookie')!.split(';')[0];
    const { revision, csrfToken, principal } = await editor.json();
    assert.equal(principal.subjectId, developmentUsers[index]!.id);
    const headers = { cookie, origin, 'x-editor-revision': revision, 'x-editor-csrf': csrfToken, 'content-type': 'application/json' };
    const artifacts = await fetch(origin + '/api/apps/travel/artifacts', { headers });
    const listing = await artifacts.json();
    assert.equal(artifacts.status, 200, JSON.stringify(listing));
    assert.equal(listing[0]?.artifactId, datasetId);
    const locator: string = listing[0].locator;
    return { async signOut() {
      const response = await fetch(origin + sessionPath, { method: 'DELETE',
        headers: { origin, cookie: v1cookie, 'x-v1-csrf': v1.csrfToken, 'content-type': 'application/json' }, body: '{}' });
      assert.equal(response.status, 200);
    }, async post(action: string, body: Record<string, unknown>) {
      const response = await fetch(origin + prefix + action, { method: 'POST', headers, body: JSON.stringify({ locator, ...body }) });
      return { status: response.status, body: await response.json() };
    } };
  }
  let operator = await login(0), approver = await login(1), observer = await login(2);
  const offer = (id: Environment) => ({ targetEnvironmentId: id, sourceEnvironmentId: 'uat', publicationId: target.publicationId });
  const targetOnly = (id: Environment) => ({ targetEnvironmentId: id });
  const requestId = (id: Environment, previewId: string) => ({ ...targetOnly(id), previewId });
  async function preview(id: 'qa' | 'stage', idempotencyKey = randomUUID()) {
    const result = await operator.post('preview', { ...offer(id), defaultValue: false, mode: id === 'qa' ? 'require-clean' : 'fill-missing', idempotencyKey });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.state, 'pending-approval');
    return result.body.previewId as string;
  }
  async function approve(id: 'qa' | 'stage', previewId: string, fillConfirmed = id === 'stage') {
    return approver.post('approval', { ...requestId(id, previewId), approve: true, fillConfirmed });
  }
  async function inspect(id: 'qa' | 'stage', previewId: string) {
    const result = await operator.post('approval', requestId(id, previewId));
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body;
  }
  assert.equal((await operator.post('plan', offer('development'))).status, 403);
  assert.equal((await observer.post('preview', { ...offer('qa'), mode: 'require-clean', defaultValue: false, idempotencyKey: randomUUID() })).status, 403);
  assert.equal((await operator.post('plan', { ...offer('qa'), endpoint: connections.stage.endpoint })).status, 400);
  assert.equal((await fetch(connections.qa.endpoint + '/internal/managed-schema-promotion/v1', { method: 'POST', body: '{}' })).status, 403);
  assert.equal((await operator.post('plan', offer('qa'))).body.plan.status, 'blocked');
  if (compiled) {
    const request = await fetch(origin + prefix + 'plan', { method: 'POST',
      headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ locator: 'datasets/tours', ...offer('qa') }) });
    assert.ok([401, 403].includes(request.status));
    for (const route of ['/api/apps/travel/datasets', '/api/cli/pair', '/api/platform/settings']) {
      const response = await fetch(origin + route, { method: 'PUT' });
      assert.equal((await response.json()).code, 'COMPILED_PROMOTION_ROUTE_UNAVAILABLE');
    }
  }

  const bundled = compiled ? undefined : await build({ stdin: { resolveDir: process.cwd(), contents: `
    import { mountDevelopmentIdentity } from './src/client/artifact-editor/identity-selector.ts';
    import { createEditorSessionBinding, retainDevelopmentWorkspaceSession } from './src/client/artifact-editor/session.ts';
    import { renderDatasetPromotion } from './src/client/artifact-editor/dataset-promotion.ts';
    retainDevelopmentWorkspaceSession();
    mountDevelopmentIdentity(document.querySelector('header'));
    document.querySelector('#open').addEventListener('click', async () => {
      const headers = await createEditorSessionBinding().headers();
      const [dataset] = await fetch('/api/apps/travel/artifacts', { headers }).then(res => res.json());
      renderDatasetPromotion(document.querySelector('main'), { applicationKey: 'travel', snapshot: { artifact: dataset } }, { onCleanup() {} });
    });
  ` }, bundle: true, write: false });
  const { chromium } = createRequire(process.env.UI_PLATFORM_TEST_PLAYWRIGHT_FROM ??
    new URL('../../ui-base/package.json', import.meta.url))('playwright');
  const chrome = await chromium.launch({ executablePath: process.env.UI_BASE_CHROMIUM_PATH });
  browser = chrome;
  const page = await chrome.newPage();
  page.setDefaultTimeout(15_000);
  if (!compiled) await page.route(origin + '/', (route: any) => route.fulfill({ contentType: 'text/html',
    body: '<header></header><button id="open">Open promotion</button><main></main>' }));
  async function openPanel(email = developmentUsers[0].email) {
    await page.context().clearCookies();
    await page.goto(origin + (compiled ? '/promotion-rehearsal.html' : ''));
    if (bundled) await page.addScriptTag({ content: bundled.outputFiles[0]!.text });
    const response = page.waitForResponse(async (r: any) => r.url().endsWith(editorPath) && r.request().method() === 'GET' && r.ok() &&
      (await r.json()).principal?.subjectId === userId);
    await page.getByLabel('Development identity', { exact: true }).selectOption(email);
    await response;
    if (compiled) {
      await page.getByLabel('Application', { exact: true }).selectOption(applicationKey);
      await page.getByRole('button', { name: /^Tours(?: \(read-only\))?$/ }).click();
      await page.locator('uib-tab').filter({ hasText: /^Schema promotion$/ }).click();
    } else {
      const artifacts = page.waitForResponse((r: any) => r.url().endsWith('/api/apps/travel/artifacts'));
      await page.getByRole('button', { name: 'Open promotion' }).click();
      const listed = await artifacts;
      assert.equal(listed.status(), 200, await listed.text());
    }
    await page.getByRole('button', { name: 'Load available publications' }).click();
    await page.getByLabel('Source environment').selectOption('uat');
    await page.getByLabel('Published schema').selectOption(target.publicationId);
    await page.getByLabel('Target environment').selectOption('stage');
  }
  await openPanel();
  await page.getByRole('button', { name: 'Import publication into target' }).click();
  await page.getByRole('heading', { name: 'Promotion plan direct' }).waitFor();
  assert.equal((await stage.deployment()).pin.publication.portable?.publicationId, initial.publicationId);
  assert.equal((await qa.deployment()).pin.publication.portable?.publicationId, initial.publicationId);
  await page.getByLabel('Resolution').selectOption('fill-missing');
  await page.getByLabel('Published Boolean default').selectOption('false');
  await page.getByRole('button', { name: 'Preview target records' }).click();
  await page.getByText('Missing values 2', { exact: false }).waitFor();
  const stageId = await page.getByLabel('Approval request ID').inputValue();
  assert.ok(stageId);
  assert.equal((await approve('stage', stageId, false)).body.code, 'DATASET_MIGRATION_FILL_APPROVAL_REQUIRED');
  assert.equal((await approve('qa', stageId)).status, 409);

  await stop(builder); await stop(stageWorker);
  stageWorker = await startTarget('stage'); builder = await startBuilder();
  operator = await login(0); approver = await login(1); observer = await login(2);
  assert.equal((await inspect('stage', stageId)).state, 'pending-approval');
  assert.equal((await approve('stage', stageId)).body.state, 'approved');

  const changed = await preview('stage');
  assert.equal((await approve('stage', changed)).body.state, 'approved');
  const spec = JSON.parse(await readFile(configFile, 'utf8'));
  spec.connections.stage.revision = 'restored-test-2';
  await writeFile(configFile, JSON.stringify(spec));
  assert.equal((await operator.post('apply', requestId('stage', changed))).body.code, 'MANAGED_PROMOTION_CONFIG_CHANGED');
  await stop(stageWorker); stageWorker = await startTarget('stage');
  assert.equal((await inspect('stage', changed)).state, 'stale');
  assert.equal((await inspect('stage', stageId)).state, 'stale');

  const revoked = await preview('stage');
  assert.equal((await approve('stage', revoked)).body.state, 'approved');
  assert.equal((await approver.post('approval', { ...requestId('stage', revoked), revoke: true })).body.state, 'rejected');
  assert.equal((await operator.post('apply', requestId('stage', revoked))).status, 403);
  assert.ok((await inspect('stage', revoked)).events.some((event: { detail: string }) => event.detail === 'revoked'));
  const expired = await preview('stage');
  assert.equal((await approve('stage', expired)).body.state, 'approved');
  const expiryDb = new DatabaseSync(path.join(stage.dir, 'promotion-requests.sqlite'));
  try { expiryDb.prepare("UPDATE promotion_requests SET payload=json_set(payload, '$.expiresAt', ?) WHERE id=?").run(Date.now() - 1, expired); }
  finally { expiryDb.close(); }
  assert.equal((await operator.post('apply', requestId('stage', expired))).body.code, 'PORTABLE_APPROVAL_STALE');

  const stableKey = randomUUID(), ready = await preview('stage', stableKey);
  assert.equal(await preview('stage', stableKey), ready);
  assert.equal((await approve('stage', ready)).body.state, 'approved');
  const superseded = await preview('stage');
  assert.equal((await approve('stage', superseded)).body.state, 'approved');
  await stop(stageWorker); stageWorker = await startTarget('stage');
  await openPanel();
  await page.getByRole('button', { name: 'Load my saved requests' }).click();
  await page.getByRole('button', { name: new RegExp('approved .*' + ready) }).click();
  await page.getByRole('button', { name: 'Apply approved promotion' }).click();
  await page.getByText('Records changed 2', { exact: false }).waitFor();
  assert.equal((await operator.post('apply', requestId('stage', ready))).body.status, 'already-applied');
  assert.equal((await operator.post('apply', requestId('stage', superseded))).body.code, 'PORTABLE_APPROVAL_STALE');
  assert.equal((await stage.deployment()).pin.publication.portable?.generation, 91);
  assert.deepEqual(await stage.protectedRows(), [{ id: 'yes', active: true }, { id: 'no', active: false },
    { id: 'absent', active: false }, { id: 'null', active: false }]);
  assert.equal((await operator.post('status', targetOnly('stage'))).body.history.length, 1);

  assert.equal((await operator.post('import', offer('qa'))).body.publicationId, target.publicationId);
  assert.equal((await qa.deployment()).pin.publication.portable?.publicationId, initial.publicationId);
  const recordChanged = await preview('qa');
  assert.equal((await approve('qa', recordChanged)).body.state, 'approved');
  await qa.insert([{ id: 'concurrent', active: true }]);
  assert.equal((await operator.post('apply', requestId('qa', recordChanged))).body.code, 'DATASET_MIGRATION_PREVIEW_STALE');
  const policyChanged = await preview('qa');
  assert.equal((await approve('qa', policyChanged)).body.state, 'approved');
  const targetPolicy = new DatabaseSync(qa.policyStore);
  try { targetPolicy.exec("UPDATE security_state SET revision=revision+1 WHERE key='active'"); }
  finally { targetPolicy.close(); }
  assert.match((await operator.post('apply', requestId('qa', policyChanged))).body.code, /STALE/);

  const signedOut = await preview('qa');
  assert.equal((await approve('qa', signedOut)).body.state, 'approved');
  await stop(qaWorker); qaWorker = await startTarget('qa', 'pause');
  const inFlight = operator.post('apply', requestId('qa', signedOut));
  let paused = false;
  for (let i = 0; i < 120; i++) {
    paused = await readFile(pauseMarker).then(() => true, () => false);
    if (paused) break;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.equal(paused, true);
  await operator.signOut();
  await writeFile(releaseMarker, 'released');
  assert.ok([401, 403].includes((await inFlight).status));
  operator = await login(0);
  assert.equal((await inspect('qa', signedOut)).state, 'stale');
  assert.equal((await qa.deployment()).pin.publication.portable?.generation, 500);
  assert.equal((await operator.post('status', targetOnly('qa'))).body.history.length, 0);
  for (const boundary of ['before-commit', 'commit'] as const) {
    const id = await preview('qa');
    assert.equal((await approve('qa', id)).body.state, 'approved');
    await stop(qaWorker); qaWorker = await startTarget('qa', boundary);
    const exited = once(qaWorker, 'exit');
    assert.equal((await operator.post('apply', requestId('qa', id))).status, 503);
    assert.equal((await exited)[0], 23);
    qaWorker = await startTarget('qa');
    assert.equal((await inspect('qa', id)).state, 'recovery-required');
    assert.equal((await operator.post('status', targetOnly('qa'))).body.readiness, 'unavailable');
    const recovery = await operator.post('recover', targetOnly('qa'));
    assert.equal(recovery.status, 200, JSON.stringify(recovery.body));
    const after = await inspect('qa', id);
    assert.equal(after.state, boundary === 'commit' ? 'applied' : 'stale');
    assert.equal(after.recovery.outcome, boundary === 'commit' ? 'completed' : 'restored');
    assert.equal((await operator.post('status', targetOnly('qa'))).body.readiness, 'verified');
    assert.equal((await qa.deployment()).pin.publication.portable?.generation, boundary === 'commit' ? 501 : 500);
  }
  if (compiled) {
    const expectedRows = [{ id: 'linked-tour', tour: 'yes' }];
    for (const targetEnvironment of [fixture.development, fixture.uat, stage, qa]) {
      assert.deepEqual(await targetEnvironment.siblingRows(), expectedRows);
      assert.deepEqual((await targetEnvironment.deployment()).pin.reference, ref);
    }
    for (const targetEnvironment of [fixture.uat, stage, qa]) {
      const publication = (await targetEnvironment.deployment()).pin.publication;
      assert.equal(publication.portable?.publicationId, target.publicationId);
      assert.equal(publication.checksum, target.manifest.schemaChecksum);
    }
    assert.equal((await fixture.development.deployment()).pin.publication.portable?.generation, 15);
    assert.equal((await fixture.uat.deployment()).pin.publication.portable?.generation, 71);
    console.info('Verified publication ' + target.publicationId + ', checksum ' + target.manifest.schemaChecksum +
      ', generations Dev=15 UAT=71 Stage=91 QA=501');
  }
  const finalQa = await operator.post('status', targetOnly('qa'));
  assert.equal(finalQa.body.history.length, 1);
  assert.equal(finalQa.body.history[0].publication.publicationId, target.publicationId);
  assert.deepEqual(await qa.protectedRows(), [{ id: 'yes', active: true }, { id: 'no', active: false }, { id: 'concurrent', active: true }]);
  if (compiled) {
    const insert = await qa.protectedInsert('verified-default');
    assert.equal((insert as { success?: boolean }).success, true);
    assert.ok((await qa.protectedRows() as Array<{ id: string; active: boolean }>)
      .some(row => row.id === 'verified-default' && row.active === false));
  }
  await stop(builder); builder = await startBuilder(1500, compiled);
  const short = await login(0);
  await new Promise(resolve => setTimeout(resolve, 1600));
  assert.ok([401, 403].includes((await short.post('status', targetOnly('qa'))).status));
  if (compiled) {
    await gracefulStop(builder);
    builder = await startBuilder();
    const restarted = await login(0);
    const verified = await restarted.post('status', targetOnly('qa'));
    assert.equal(verified.body.readiness, 'verified');
    assert.equal(verified.body.history[0].publication.publicationId, target.publicationId);
  }
});
