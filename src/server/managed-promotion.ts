import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { DisposableBooleanPromotion, type PortablePromotionEnvironment, type PortablePromotionIntent,
  type PortablePromotionAction } from '@ui-platform/dataset-operations';
import { withSchemaWriterLock } from '@ui-platform/versioned-definition-registry';
import { canonicalDescriptor } from '@ui-platform/schema-application';
import { assertIsolatedTree, environments, validateFixture, type AuthenticatePromotion,
  type FixtureDefinition, type TargetDefinition } from './builder-promotion.js';
import { PromotionRequests, type PromotionRequest } from './promotion-requests.js';

type Env = PortablePromotionEnvironment;
type Connection = { endpoint: string; transportKey: string; approvalKey: string; revision: string };
type Registry = FixtureDefinition & { builderEndpoint: string; connections: Record<Env, Connection> };
type Input = Record<string, unknown>;
type Operation = keyof typeof fields;
type Call = { id: string; expiresAt: number; actorId: string; appId: string; datasetId: string; applicationKey: string;
  environmentId: Env; revision: string; action: Operation; input: Input };
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const sha = /^[a-f0-9]{64}$/;
const fields = {
  plan: ['sourceEnvironmentId', 'publicationId'], preview: ['sourceEnvironmentId', 'publicationId', 'mode', 'defaultValue', 'idempotencyKey'],
  approval: ['previewId', 'approve', 'fillConfirmed', 'reject', 'revoke'], apply: ['previewId'],
  status: [], 'recovery-status': [], recover: [], requests: [], import: ['sourceEnvironmentId', 'publicationId'],
  export: ['targetEnvironmentId', 'publicationId'],
} as const;
const endpoint = '/internal/managed-schema-promotion/v1';
const authorityEndpoint = '/internal/managed-schema-promotion/authority/v1';
const isEndpoint = (value: unknown): value is string => typeof value === 'string' &&
  /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(value) && Number(new URL(value).port || 80) <= 65535;
const digest = (value: unknown) => createHash('sha256').update(canonicalDescriptor(value)).digest('hex');
const sign = (key: string, type: string, payload: string) => createHmac('sha256', Buffer.from(key, 'hex')).update(type + '\n' + payload).digest('hex');
const matches = (a: unknown, b: string) => typeof a === 'string' && sha.test(a) &&
  timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
const isEnv = (value: unknown): value is Env => environments.includes(value as Env);
function reject(code: string, status = 409): never { throw Object.assign(new Error(code), { code, status }); }
function failure(error: unknown) {
  const e = error as { code?: string; status?: number; message?: string };
  const raw = e.code ?? e.message ?? '';
  const code = /^[A-Z0-9_.-]+$/i.test(raw) ? raw : 'PROMOTION_REQUEST_FAILED';
  return { status: e.status ?? (/DENIED|REVOKED|UNAUTHENTICATED/.test(code) ? 403 : error instanceof SyntaxError ? 400 : 409), body: { code } };
}
function reply(res: ServerResponse, status: number, payload: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers }).end(JSON.stringify(payload));
}
async function parse(req: IncomingMessage, limit: number) {
  const chunks: Buffer[] = []; let bytes = 0;
  for await (const chunk of req) {
    const buffer = Buffer.from(chunk); bytes += buffer.length;
    if (bytes > limit) reject('PROMOTION_REQUEST_TOO_LARGE', 413);
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}
function sameScope(a: TargetDefinition, b: { appId: string; datasetId: string; applicationKey: string }) {
  return a.appId === b.appId && a.datasetId === b.datasetId && a.applicationKey === b.applicationKey;
}
function requestBinding(row: PromotionRequest) {
  return digest({ id: row.id, idempotencyKey: row.idempotencyKey, routeRevision: row.routeRevision, target: row.target,
    ownerId: row.ownerId, expiresAt: row.expiresAt, intent: row.intent, impact: row.impact, from: row.from,
    targetChecksum: row.targetChecksum, migrationId: row.migrationId, policyRevision: row.policyRevision,
    recordDigest: row.recordDigest, previewDigest: row.previewDigest });
}
function bound(registry: Registry, target: TargetDefinition) {
  return digest({ target, builderEndpoint: registry.builderEndpoint, connection: registry.connections[target.environmentId],
    sources: [...new Set(target.offers.map(offer => offer.sourceEnvironmentId))].sort().map(id => [id, registry.connections[id],
      registry.targets.find(source => source.environmentId === id && sameScope(source, target))]),
    origins: registry.origins.filter(origin => origin.appId === target.appId && origin.datasetId === target.datasetId) });
}
async function openRegistry(configFile: string) {
  const file = path.resolve(configFile), root = path.dirname(file);
  if (process.env.NODE_ENV !== 'development' || path.basename(file) !== 'managed-promotion.json' ||
      path.relative(await realpath(tmpdir()), path.dirname(root)) || !/^builder-promotion-[a-z0-9]+$/i.test(path.basename(root))) {
    reject('MANAGED_PROMOTION_CONFIG_INVALID');
  }
  await assertIsolatedTree(root);
  const read = async (): Promise<Registry> => {
    const stat = await lstat(file);
    if (!stat.isFile() || stat.nlink !== 1 || path.relative(file, await realpath(file))) reject('MANAGED_PROMOTION_CONFIG_INVALID');
    const json = JSON.parse(await readFile(file, 'utf8')) as Registry;
    validateFixture(json);
    const connections = json.connections;
    if (!isEndpoint(json.builderEndpoint) || !connections || Object.keys(connections).some(key => !isEnv(key)) ||
        Object.values(connections).some(c => !c || typeof c.revision !== 'string' || !c.revision ||
          typeof c.transportKey !== 'string' || typeof c.approvalKey !== 'string' ||
          !sha.test(c.transportKey) || !sha.test(c.approvalKey) || c.transportKey === c.approvalKey ||
          !isEndpoint(c.endpoint) || c.endpoint === json.builderEndpoint) ||
        new Set(Object.values(connections).map(c => c.endpoint)).size !== Object.keys(connections).length ||
        new Set(Object.values(connections).flatMap(c => [c.transportKey, c.approvalKey])).size !== 2 * Object.keys(connections).length ||
        new Set(json.targets.map(t => digest([t.environmentId, t.appId, t.datasetId]))).size !== json.targets.length ||
        json.targets.some(t => !connections[t.environmentId] || t.offers.some(offer =>
          !connections[offer.sourceEnvironmentId] || !json.targets.some(source => sameScope(source, t) && source.environmentId === offer.sourceEnvironmentId)))) {
      reject('MANAGED_PROMOTION_CONFIG_INVALID');
    }
    return json;
  };
  return { root, file, read };
}

const has = (target: TargetDefinition, actor: string, action: PortablePromotionAction) =>
  Object.hasOwn(target.grants, actor) && (target.grants[actor] as readonly string[]).includes(action);
const offered = (target: TargetDefinition, input: Input) =>
  target.offers.some(offer => offer.sourceEnvironmentId === input.sourceEnvironmentId && offer.publicationId === input.publicationId);

export async function verifyManagedPromotionBuilder(configFile: string, expectedBuilderEndpoint: string) {
  const registry = await openRegistry(configFile);
  if ((await registry.read()).builderEndpoint !== expectedBuilderEndpoint) reject('MANAGED_PROMOTION_CONFIG_INVALID');
}

export async function loadManagedPromotion(configFile: string, authenticate: AuthenticatePromotion, expectedBuilderEndpoint?: string) {
  const registry = await openRegistry(configFile);
  const readRegistry = async () => {
    const current = await registry.read();
    if (expectedBuilderEndpoint && current.builderEndpoint !== expectedBuilderEndpoint) reject('MANAGED_PROMOTION_CONFIG_INVALID');
    return current;
  };
  await readRegistry();
  const admitted = new Map<string, { assert(): Promise<void>; transportKey: string; expiresAt: number }>();
  return async (req: IncomingMessage, res: ServerResponse) => {
    if (req.url === authorityEndpoint) {
      try {
        if (req.method !== 'POST' || req.socket.remoteAddress !== '127.0.0.1') return reject('MANAGED_PROMOTION_ASSERTION_DENIED', 403);
        const id = await parse(req, 64), active = admitted.get(id);
        if (!active || active.expiresAt <= Date.now() ||
            !matches(req.headers['x-promotion-signature'], sign(active.transportKey, 'authority-request', id))) {
          return reject('MANAGED_PROMOTION_ASSERTION_DENIED', 403);
        }
        await active.assert();
        if (active.expiresAt <= Date.now()) return reject('MANAGED_PROMOTION_ASSERTION_DENIED', 403);
        res.writeHead(204, { 'cache-control': 'no-store', 'x-promotion-signature': sign(active.transportKey, 'authority-response', id) }).end();
      } catch { reply(res, 403, { code: 'MANAGED_PROMOTION_ASSERTION_DENIED' }); }
      return true;
    }
    const route = /^\/api\/apps\/([^/]+)\/datasets\/promotion\/([^/]+)$/.exec(new URL(req.url ?? '/', 'http://localhost').pathname);
    if (!route || !Object.hasOwn(fields, route[2]!) || route[2] === 'export') return false;
    try {
      if (req.method !== 'POST') reject('PROMOTION_METHOD_NOT_ALLOWED', 405);
      const action = route[2] as Operation;
      const { locator, targetEnvironmentId, ...input } = JSON.parse(await parse(req, 8192)) as Input;
      if (typeof locator !== 'string' || Object.keys(input).some(key => !(fields[action] as readonly string[]).includes(key))) reject('PROMOTION_REQUEST_INVALID', 400);
      const applicationKey = decodeURIComponent(route[1]!);
      const actor = await authenticate(req, applicationKey, locator);
      const expiresAt = actor.expiresAt;
      if (!expiresAt || expiresAt <= Date.now()) return reject('MANAGED_PROMOTION_SESSION_EXPIRED', 401);
      const spec = await readRegistry();
      const candidates = spec.targets.filter(target => sameScope(target, { ...actor, applicationKey }));
      const send = async (target: TargetDefinition, action: Operation, payload: Input) => {
        await actor.assert();
        const connection = spec.connections[target.environmentId];
        const call: Call = { id: randomUUID(), actorId: actor.actorId, appId: actor.appId, datasetId: actor.datasetId, applicationKey,
          environmentId: target.environmentId, revision: bound(spec, target), expiresAt: Math.min(expiresAt, Date.now() + 25_000),
          action, input: payload };
        const body = JSON.stringify(call);
        let response: Response, responseBody: string;
        if (action === 'apply') {
          if (admitted.size >= 256) return reject('PROMOTION_REQUEST_CAPACITY', 429);
          admitted.set(call.id, { assert: actor.assert, transportKey: connection.transportKey, expiresAt: call.expiresAt });
        }
        try {
          response = await fetch(connection.endpoint + endpoint, { method: 'POST', redirect: 'error', cache: 'no-store',
            headers: { 'content-type': 'application/json', 'x-promotion-signature': sign(connection.transportKey, 'request', body) },
            body, signal: AbortSignal.timeout(30_000) });
          responseBody = await response.text();
        } catch { return reject('MANAGED_PROMOTION_TARGET_UNAVAILABLE', 503); }
        finally { admitted.delete(call.id); }
        await actor.assert();
        if (!matches(response.headers.get('x-promotion-signature'),
          sign(connection.transportKey, 'response:' + call.id + ':' + response.status, responseBody))) reject('MANAGED_PROMOTION_TARGET_UNVERIFIED', 503);
        const result = JSON.parse(responseBody);
        if (!response.ok) reject(result.code ?? 'PROMOTION_REQUEST_FAILED', response.status);
        return result;
      };
      if (action === 'plan' && targetEnvironmentId === undefined) {
        const offers = [];
        for (const target of candidates.filter(item => has(item, actor.actorId, 'plan'))) {
          for (const offer of target.offers) {
            const result = await send(target, 'plan', offer).catch((error: Error & { status?: number; code?: string }) => {
              if (error.status === 403 || error.code === 'MANAGED_PROMOTION_TARGET_UNAVAILABLE' || error.code === 'MANAGED_PROMOTION_TARGET_UNVERIFIED') return;
              throw error;
            });
            if (result) offers.push({ ...offer, targetEnvironmentId: target.environmentId, publication: result.requested,
              canImport: has(target, actor.actorId, 'import') });
          }
        }
        const targets = candidates.filter(target => ['plan', 'preview', 'apply', 'approve'].some(action =>
          has(target, actor.actorId, action as PortablePromotionAction))).map(target => target.environmentId);
        reply(res, 200, { datasetId: actor.datasetId, offers, targets, managed: true });
        return true;
      }
      const target = candidates.find(item => item.environmentId === targetEnvironmentId);
      if (!target) return reject('PORTABLE_PROMOTION_DENIED', 403);
      if (action === 'import') {
        const source = candidates.find(item => item.environmentId === input.sourceEnvironmentId);
        if (!source || !has(target, actor.actorId, 'import') || !has(source, actor.actorId, 'export') || !offered(target, input)) {
          return reject('PORTABLE_PROMOTION_DENIED', 403);
        }
        const bundle = await send(source, 'export', { targetEnvironmentId, publicationId: input.publicationId });
        reply(res, 200, await send(target, 'import', { ...input, bundle }));
      } else reply(res, 200, await send(target, action, input));
    } catch (error) { const problem = failure(error); reply(res, problem.status, problem.body); }
    return true;
  };
}

export async function createManagedPromotionTarget(configFile: string, environmentId: Env,
  options: { checkpoint?: (stage: string) => Promise<void> } = {}) {
  const registry = await openRegistry(configFile), spec = await registry.read();
  const connection = spec.connections[environmentId];
  if (!isEnv(environmentId) || !connection) return reject('MANAGED_PROMOTION_CONFIG_INVALID');
  const context = new AsyncLocalStorage<{ req: IncomingMessage; call: Call; participants: Set<string> }>();
  const bindings = spec.targets.filter(target => target.environmentId === environmentId).map(target => {
    const base = path.join(registry.root, environmentId, target.appId, target.datasetId);
    const revision = bound(spec, target);
    async function assertRoute() {
      const current = await registry.read();
      const binding = current.targets.find(item => item.environmentId === environmentId && sameScope(item, target));
      if (!binding || bound(current, binding) !== revision) reject('MANAGED_PROMOTION_CONFIG_CHANGED');
    }
    const service: DisposableBooleanPromotion = new DisposableBooleanPromotion({
      root: path.join(base, 'dataset'), deploymentFile: path.join(base, 'host.json'), applicationKey: target.applicationKey,
      appId: target.appId, datasetId: target.datasetId, checkpoint: options.checkpoint,
      async assertCommitAuthority() {
        const active = context.getStore();
        if (!active || active.call.expiresAt <= Date.now()) return reject('PORTABLE_APPROVAL_STALE');
        const id = active.call.id;
        let response: Response;
        try {
          response = await fetch(spec.builderEndpoint + authorityEndpoint, { method: 'POST', redirect: 'error',
            headers: { 'x-promotion-signature': sign(connection.transportKey, 'authority-request', id) }, body: id,
            signal: AbortSignal.timeout(2500) });
        } catch { return reject('MANAGED_PROMOTION_COMMIT_AUTHORITY_UNAVAILABLE'); }
        if (response.status !== 204 || !matches(response.headers.get('x-promotion-signature'),
          sign(connection.transportKey, 'authority-response', id))) return reject('MANAGED_PROMOTION_COMMIT_AUTHORITY_REVOKED', 403);
        const current = JSON.parse(readFileSync(registry.file, 'utf8')) as Registry;
        const binding = current.targets.find(item => item.environmentId === environmentId && sameScope(item, target));
        if (!active || active.call.expiresAt <= Date.now() || !binding || bound(current, binding) !== revision) {
          reject('PORTABLE_APPROVAL_STALE');
        }
      },
      durableKey: createHmac('sha256', Buffer.from(connection.approvalKey, 'hex')).update(digest([environmentId, target.appId, target.datasetId])).digest(),
      policy: {
        environmentId,
        authorize: request => request.applicationId === target.appId && request.datasetId === target.datasetId &&
          (request.action === 'export' ? request.sourceEnvironmentId === environmentId && spec.targets.some(
            peer => sameScope(peer, target) && peer.environmentId === request.targetEnvironmentId &&
              peer.offers.some(offer => offer.sourceEnvironmentId === environmentId)) :
            request.targetEnvironmentId === environmentId && target.offers.some(offer => offer.sourceEnvironmentId === request.sourceEnvironmentId)),
        verifyOrigin: claim => spec.origins.some(origin => origin.publicationId === claim.publicationId &&
          origin.environmentId === claim.originEnvironmentId && origin.appId === claim.applicationId && origin.datasetId === claim.datasetId),
      },
      async authorize(action, actorId) {
        const active = context.getStore();
        if (!active || active.call.expiresAt <= Date.now() || !active.participants.has(actorId) || !has(target, actorId, action)) return false;
        await assertRoute();
        await service.protectedCaller(actorId, active.req.socket);
        return active.call.expiresAt > Date.now() ? revision : false;
      },
    });
    const store = new PromotionRequests(path.join(base, 'promotion-requests.sqlite'));
    return { target, revision, assertRoute, service, store, base };
  });
  if (!bindings.length) return reject('MANAGED_PROMOTION_CONFIG_INVALID');
  type Binding = typeof bindings[number];
  const used = new Map<string, number>();
  const grant = (target: TargetDefinition, actor: string, action: PortablePromotionAction) => {
    if (!has(target, actor, action)) reject('PORTABLE_PROMOTION_DENIED', 403);
  };
  const exclusive = <T>(binding: Binding, action: () => Promise<T>) => withSchemaWriterLock(binding.base, 'promotion-requests.lock',
    () => Object.assign(new Error('PROMOTION_REQUEST_BUSY'), { code: 'PROMOTION_REQUEST_BUSY' }), action);

  async function examine(binding: Binding, row: PromotionRequest, actorId: string, req: IncomingMessage, operation: 'apply' | 'recover' = 'apply') {
    if (row.state === 'recovery-required') {
      const actor = await binding.service.protectedCaller(actorId, req.socket);
      const status = await binding.service.status(actor, false, operation);
      if ('history' in status && status.history?.some(item => item.operationId === row.id)) {
        return binding.store.save({ ...row, state: 'applied', recovery: { operationId: row.id,
          outcome: status.latest?.operationId === row.id ? status.recovery : 'verified-activation' } }, actorId, 'verified-activation');
      }
      if (status.latest?.operationId === row.id && status.latest.phase === 'rolled-back' && status.recovery !== 'pending' &&
          status.recovery !== 'evidence-invalid') {
        return binding.store.save({ ...row, state: 'stale', recovery: { operationId: row.id, phase: status.latest.phase,
          outcome: status.recovery } }, actorId, 'transition-restored');
      }
      if (status.recovery !== 'pending' && status.recovery !== 'evidence-invalid') {
        return binding.store.save({ ...row, state: 'stale' }, actorId, 'execution-interrupted-before-intent');
      }
      return row;
    }
    if ((row.state === 'pending-approval' || row.state === 'approved') &&
        (row.routeRevision !== binding.revision || row.expiresAt <= Date.now())) {
      return binding.store.save({ ...row, state: 'stale' }, actorId, row.routeRevision !== binding.revision ? 'configuration-changed' : 'expired');
    }
    return row;
  }

  async function execute(binding: Binding, req: IncomingMessage, call: Call) {
    const { actorId, action, input } = call, { service, target, store } = binding;
    await binding.assertRoute();
    if (call.revision !== binding.revision) return reject('MANAGED_PROMOTION_CONFIG_CHANGED');
    const caller = () => service.protectedCaller(actorId, req.socket);
    if (action === 'plan' || action === 'preview' || action === 'import') {
      grant(target, actorId, action);
      if (!offered(target, input)) return reject('PROMOTION_PUBLICATION_NOT_OFFERED', 403);
    }
    if (action === 'plan') return service.plan(input.sourceEnvironmentId as Env, input.publicationId as string, actorId);
    if (action === 'status' || action === 'recovery-status') return service.status(await caller(), action === 'recovery-status');
    if (action === 'recover') return exclusive(binding, async () => {
      const outcome = await service.recover(actorId);
      await outcome.host.close();
      for (const row of store.interrupted()) await examine(binding, row, actorId, req, 'recover');
      return service.status(await caller(), true, 'recover');
    });
    if (action === 'import') return service.importPublication(actorId, input.publicationId as string, input.sourceEnvironmentId as Env,
      input.bundle as Parameters<DisposableBooleanPromotion['importPublication']>[3]);
    if (action === 'export') {
      grant(target, actorId, 'export');
      const remote = spec.targets.find(peer => sameScope(peer, target) && peer.environmentId === input.targetEnvironmentId);
      if (!remote || !has(remote, actorId, 'import') || !offered(remote, { ...input, sourceEnvironmentId: environmentId })) {
        return reject('PROMOTION_PUBLICATION_NOT_OFFERED', 403);
      }
      return service.exportPublication(actorId, input.publicationId as string, remote.environmentId);
    }
    if (action === 'requests') {
      grant(target, actorId, 'preview');
      await caller();
      return { requests: store.owned(actorId).map(row => ({ id: row.id, sourceEnvironmentId: row.intent.sourceEnvironmentId,
        publicationId: row.intent.publicationId, state: (row.state === 'approved' || row.state === 'pending-approval') &&
          (row.routeRevision !== binding.revision || row.expiresAt <= Date.now()) ? 'stale' : row.state, expiresAt: row.expiresAt })) };
    }

    const view = (row: PromotionRequest) => ({ previewId: row.id, approved: row.state === 'approved', state: row.state,
      approverId: row.approval?.claims.approverId, expiresAt: row.expiresAt, from: row.from, source: row.intent.sourceEnvironmentId,
      target: target.environmentId, datasetId: target.datasetId, publicationId: row.intent.publicationId, mode: row.intent.mode,
      defaultValue: row.intent.defaultValue, targetChecksum: row.targetChecksum, migrationId: row.migrationId, ...row.impact,
      owner: row.ownerId === actorId, canApprove: has(target, actorId, 'approve'), canApply: row.ownerId === actorId && has(target, actorId, 'apply'),
      recovery: row.recovery, events: store.history(row.id) });

    if (action === 'preview') {
      if ((input.mode !== 'require-clean' && input.mode !== 'fill-missing') || typeof input.defaultValue !== 'boolean' ||
          typeof input.idempotencyKey !== 'string' || !uuid.test(input.idempotencyKey)) return reject('PROMOTION_REQUEST_INVALID', 400);
      const key = input.idempotencyKey;
      const intent: PortablePromotionIntent = { sourceEnvironmentId: input.sourceEnvironmentId as Env, publicationId: input.publicationId as string,
        mode: input.mode, defaultValue: input.defaultValue };
      return exclusive(binding, async () => {
        const previous = store.byKey(actorId, key);
        if (previous) {
          if (digest(previous.intent) !== digest(intent)) return reject('PROMOTION_IDEMPOTENCY_CONFLICT');
          return { status: 'direct', ...view(await examine(binding, previous, actorId, req)) };
        }
        const preview = await service.preview(intent, await caller());
        if (!('previewToken' in preview) || !preview.previewToken || !preview.pin?.publication.portable ||
            !preview.targetChecksum || !preview.migrationId || !preview.policyRevision || !preview.recordDigest) {
          return { status: preview.status, ...('blockers' in preview ? { blockers: preview.blockers, missingCount: preview.missingCount,
            invalidCount: preview.invalidCount, requiredUpdates: preview.requiredUpdates } : {}) };
        }
        const token = preview.previewToken, publication = preview.pin.publication;
        const row: PromotionRequest = { id: randomUUID(), idempotencyKey: key, routeRevision: binding.revision, ownerId: actorId,
          expiresAt: Number(token.split('.')[1]), intent, token, from: { publicationId: publication.portable!.publicationId,
            generation: publication.portable!.generation, checksum: publication.checksum },
          targetChecksum: preview.targetChecksum, migrationId: preview.migrationId, policyRevision: preview.policyRevision,
          recordDigest: preview.recordDigest, previewDigest: digest(token),
          impact: { missingCount: preview.missingCount!, invalidCount: preview.invalidCount!, requiredUpdates: preview.requiredUpdates! },
          target: { environmentId, appId: target.appId, datasetId: target.datasetId }, state: 'pending-approval' };
        await binding.assertRoute();
        return { status: 'direct', ...view(store.save(row, actorId, 'protected-preview-saved')) };
      });
    }

    grant(target, actorId, action === 'apply' ? 'apply' : 'preview');
    await caller();
    if (typeof input.previewId !== 'string' || !uuid.test(input.previewId)) return reject('PROMOTION_PREVIEW_REQUIRED');
    const id = input.previewId;
    return exclusive(binding, async () => {
      let row = store.get(id);
      if (!row || row.target?.environmentId !== environmentId || row.target.appId !== target.appId || row.target.datasetId !== target.datasetId) {
        return reject('PROMOTION_PREVIEW_REQUIRED');
      }
      const owner = row.ownerId === actorId;
      if (action === 'apply' && !owner) return reject('PORTABLE_PROMOTION_DENIED', 403);
      if (action === 'approval' && (!owner || input.approve || input.reject || input.revoke)) grant(target, actorId, 'approve');
      if (row.state !== 'recovery-required' || has(target, actorId, 'apply')) row = await examine(binding, row, actorId, req);
      const active = context.getStore()!;
      active.participants.add(row.ownerId);
      if (row.approval) active.participants.add(row.approval.claims.approverId);
      const ownerCaller = () => service.protectedCaller(row!.ownerId, req.socket);
      if (action === 'approval') {
        const commands = [input.approve, input.reject, input.revoke];
        if ([...commands, input.fillConfirmed].some(value => value !== undefined && typeof value !== 'boolean') ||
            commands.filter(Boolean).length > 1) return reject('PROMOTION_REQUEST_INVALID', 400);
        if (!commands.some(Boolean)) return view(row);
        if (input.reject || input.revoke) {
          if (row.state !== (input.reject ? 'pending-approval' : 'approved')) return reject('PROMOTION_REQUEST_NOT_ACTIONABLE');
          return view(store.save({ ...row, state: 'rejected' }, actorId, input.reject ? 'rejected' : 'revoked'));
        }
        if (row.state === 'approved') return view(row);
        if (row.state !== 'pending-approval') return reject('PORTABLE_APPROVAL_STALE');
        try {
          const approval = await service.approve(row.intent, await ownerCaller(), actorId, row.token, input.fillConfirmed === true, row.id, requestBinding(row));
          return view(store.save({ ...row, approval, state: 'approved' }, actorId, 'approved'));
        } catch (error) {
          if (/STALE|NOT_DIRECT/.test(failure(error).body.code)) store.save({ ...row, state: 'stale' }, actorId, 'preview-changed');
          throw error;
        }
      }

      if (row.state === 'applied') return { status: 'already-applied', operationId: row.id };
      if (row.state === 'recovery-required') return reject('PROMOTION_RECOVERY_REQUIRED');
      if (row.state === 'stale') return reject('PORTABLE_APPROVAL_STALE');
      if (row.state !== 'approved' || !row.approval) return reject('PROMOTION_APPROVAL_REQUIRED', 403);
      const approval = row.approval;
      if (approval.claims.operationId !== row.id || approval.claims.requestDigest !== requestBinding(row) || row.previewDigest !== digest(row.token)) {
        store.save({ ...row, state: 'stale' }, actorId, 'request-evidence-invalid');
        return reject('PORTABLE_APPROVAL_STALE');
      }
      const readiness = await service.status(await ownerCaller(), false, 'apply');
      if (!('readiness' in readiness) || readiness.readiness !== 'verified') return reject('PROMOTION_TARGET_READINESS_UNVERIFIED');
      if (readiness.applied?.publicationId !== row.from.publicationId || readiness.generation !== row.from.generation) {
        store.save({ ...row, state: 'stale' }, actorId, 'target-changed');
        return reject('PORTABLE_APPROVAL_STALE');
      }
      row = store.save({ ...row, state: 'recovery-required' }, actorId, 'execution-started');
      try {
        const result = await service.apply(approval, await ownerCaller());
        if (result.status === 'applied') await result.host.close();
        const verified = await examine(binding, row, actorId, req);
        if (verified.state !== 'applied') return reject('PORTABLE_APPROVAL_STALE');
        return { status: result.status, operationId: row.id };
      } catch (error) {
        await examine(binding, store.get(row.id)!, actorId, req).catch(() => {});
        throw error;
      }
    });
  }
  const server = createServer(async (req, res) => {
    let call: Call | undefined;
    try {
      if (req.method !== 'POST' || req.url !== endpoint || req.socket.remoteAddress !== '127.0.0.1') return reply(res, 404, {});
      const raw = await parse(req, 1024 * 1024);
      if (!matches(req.headers['x-promotion-signature'], sign(connection.transportKey, 'request', raw))) return reply(res, 403, {});
      call = JSON.parse(raw) as Call;
      const now = Date.now();
      for (const [id, expiry] of used) if (expiry <= now) used.delete(id);
      if (call.environmentId !== environmentId || !uuid.test(call.id) || used.has(call.id) ||
          !Number.isSafeInteger(call.expiresAt) || call.expiresAt <= now || call.expiresAt > now + 25_000 ||
          used.size >= 4096 || !Object.hasOwn(fields, call.action)) return reject('MANAGED_PROMOTION_ASSERTION_DENIED', 403);
      used.set(call.id, call.expiresAt);
      const binding = bindings.find(item => sameScope(item.target, call!));
      if (!binding) return reject('PORTABLE_PROMOTION_DENIED', 403);
      const body = await context.run({ req, call, participants: new Set([call.actorId]) }, () => execute(binding, req, call!));
      reply(res, 200, body, { 'x-promotion-signature': sign(connection.transportKey, 'response:' + call.id + ':200', JSON.stringify(body)) });
    } catch (error) {
      const problem = failure(error);
      reply(res, problem.status, problem.body, call ? { 'x-promotion-signature': sign(connection.transportKey,
        'response:' + call.id + ':' + problem.status, JSON.stringify(problem.body)) } : {});
    }
  });
  return { server, port: Number(new URL(connection.endpoint).port || 80) };
}
