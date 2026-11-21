import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DisposableBooleanPromotion, type PortablePromotionAction, type PortablePromotionApproval,
  type PortablePromotionEnvironment, type PortablePromotionIntent } from '@ui-platform/dataset-operations';

export const environments = ['development', 'uat', 'qa', 'stage'] as const;
const identifier = /^[a-z0-9][a-z0-9_-]{0,100}$/i;
const publicationId = /^sha256:[0-9a-f]{64}$/;
const actions = ['plan', 'preview', 'approve', 'fill', 'apply', 'status', 'recovery-status', 'import', 'export', 'recover'] as const;
type Action = typeof actions[number];
type Environment = PortablePromotionEnvironment;
type Offer = { sourceEnvironmentId: Environment; publicationId: string };
export type TargetDefinition = {
  applicationKey: string; appId: string; datasetId: string; environmentId: Environment;
  offers: Offer[];
  grants: Record<string, Action[]>;
};
export interface FixtureDefinition {
  format: 'builder-disposable-promotion-v1';
  targets: TargetDefinition[];
  origins: Array<{ publicationId: string; environmentId: Environment; appId: string; datasetId: string }>;
}
type Admission = { actorId: string; assert(): Promise<void> };
export type PromotionAdmission = Admission & { appId: string; datasetId: string; expiresAt?: number };
export type AuthenticatePromotion = (req: IncomingMessage, appKey: string, locator: string) => Promise<PromotionAdmission>;
type Binding = TargetDefinition & { service: DisposableBooleanPromotion };
type Ticket = {
  target: Binding;
  intent: PortablePromotionIntent;
  owner: Admission;
  expiresAt: number;
  impact: { missingCount: number; invalidCount: number; requiredUpdates: number };
  from: { publicationId: string; checksum: string; generation: number };
  targetChecksum: string;
  migrationId: string;
  token: string;
  approving?: boolean;
  approved?: { proof: PortablePromotionApproval; approver: Admission };
};

function reject(code: string, status = 400): never { throw Object.assign(new Error(code), { status }); }
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function validOffer(value: unknown): value is Record<string, unknown> & Offer {
  return object(value) && environments.includes(value.sourceEnvironmentId as Environment) &&
    typeof value.publicationId === 'string' && publicationId.test(value.publicationId);
}
export function validateFixture(value: unknown): asserts value is FixtureDefinition {
  if (!object(value) || value.format !== 'builder-disposable-promotion-v1' ||
      !Array.isArray(value.targets) || !value.targets.length || value.targets.length > 32 ||
      !Array.isArray(value.origins) || value.origins.length > 256) reject('PROMOTION_FIXTURE_INVALID');
  for (const target of value.targets) {
    if (!object(target) || ![target.applicationKey, target.appId, target.datasetId].every(id => typeof id === 'string' && identifier.test(id)) ||
        !environments.includes(target.environmentId as Environment) || !Array.isArray(target.offers) || target.offers.length > 24 ||
        !target.offers.every(offer => validOffer(offer) && offer.sourceEnvironmentId !== target.environmentId) || !object(target.grants) ||
        !Object.values(target.grants).every(grant => Array.isArray(grant) && grant.every(action => actions.includes(action)))) {
      reject('PROMOTION_FIXTURE_INVALID');
    }
  }
  for (const origin of value.origins) {
    if (!object(origin) || typeof origin.publicationId !== 'string' || !publicationId.test(origin.publicationId) ||
        !environments.includes(origin.environmentId as Environment) ||
        ![origin.appId, origin.datasetId].every(id => typeof id === 'string' && identifier.test(id))) reject('PROMOTION_FIXTURE_INVALID');
  }
}

export async function assertIsolatedTree(file: string) {
  const metadata = await lstat(file);
  if (metadata.isSymbolicLink() || path.relative(file, await realpath(file)) ||
      (metadata.isFile() && metadata.nlink !== 1)) reject('PROMOTION_FIXTURE_INVALID');
  if (metadata.isDirectory()) {
    for (const name of await readdir(file)) await assertIsolatedTree(path.join(file, name));
  } else if (!metadata.isFile()) reject('PROMOTION_FIXTURE_INVALID');
}

/** Fixture paths and environment grants are server configuration. Requests select IDs only. */
export async function loadBuilderPromotion(fixtureFile: string, authenticate:
  (req: IncomingMessage, appKey: string, locator: string) => Promise<Admission & { appId: string; datasetId: string }>) {
  const file = path.resolve(fixtureFile), fixture = path.dirname(file);
  const temporary = await realpath(tmpdir());
  if (process.env.NODE_ENV !== 'development' || path.basename(file) !== 'promotion.json' ||
      path.relative(temporary, path.dirname(fixture)) !== '' || !/^builder-promotion-[a-z0-9]+$/i.test(path.basename(fixture)) ||
      path.relative(file, await realpath(file))) reject('PROMOTION_FIXTURE_INVALID');
  await assertIsolatedTree(fixture);
  const spec: unknown = JSON.parse(await readFile(file, 'utf8'));
  validateFixture(spec);
  const targets: Binding[] = [];
  const scope = new AsyncLocalStorage<{ req: IncomingMessage; actors: Admission[] }>();
  for (const definition of spec.targets) {
    const base = path.join(fixture, definition.environmentId, definition.appId, definition.datasetId);
    if (targets.some(t => t.environmentId === definition.environmentId && t.appId === definition.appId && t.datasetId === definition.datasetId) ||
        path.relative(base, await realpath(base))) reject('PROMOTION_FIXTURE_INVALID');
    const root = path.join(base, 'dataset'), deploymentFile = path.join(base, 'host.json');
    const allowed = (actorId: string, action: PortablePromotionAction) =>
      Object.hasOwn(definition.grants, actorId) && definition.grants[actorId]!.includes(action as Action);
    const service: DisposableBooleanPromotion = new DisposableBooleanPromotion({
      root, deploymentFile, applicationKey: definition.applicationKey, appId: definition.appId, datasetId: definition.datasetId,
      policy: {
        environmentId: definition.environmentId,
        authorize: request => request.action === 'plan' && request.targetEnvironmentId === definition.environmentId &&
          request.applicationId === definition.appId && request.datasetId === definition.datasetId &&
          definition.offers.some(offer => offer.sourceEnvironmentId === request.sourceEnvironmentId),
        verifyOrigin: claim => spec.origins.some(origin => origin.publicationId === claim.publicationId &&
          origin.environmentId === claim.originEnvironmentId && origin.appId === claim.applicationId && origin.datasetId === claim.datasetId),
      },
      async authorize(action, actorId) {
        const current = scope.getStore(), actor = current?.actors.find(item => item.actorId === actorId);
        if (!current || !actor || !allowed(actorId, action)) return false;
        await actor.assert();
        await service.protectedCaller(actorId, current.req.socket);
        return definition.environmentId + '-fixture-policy';
      },
    });
    targets.push({ ...definition, service });
  }
  const tickets = new Map<string, Ticket>();
  const has = (target: Binding, actorId: string, action: Action) =>
    Object.hasOwn(target.grants, actorId) && target.grants[actorId]!.includes(action);
  const requireGrant = (target: Binding, actorId: string, action: Action) => {
    if (!has(target, actorId, action)) reject('PORTABLE_PROMOTION_DENIED', 403);
  };

  return async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const route = /^\/api\/apps\/([^/]+)\/datasets\/promotion\/(plan|preview|approval|apply|status|recovery-status)$/.exec(new URL(req.url ?? '/', 'http://localhost').pathname);
    if (!route) return false;
    const send = (status: number, value: unknown) => res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(value));
    try {
      if (req.method !== 'POST') reject('PROMOTION_METHOD_NOT_ALLOWED', 405);
      let bytes = 0, raw = '';
      for await (const chunk of req) {
        bytes += Buffer.byteLength(chunk);
        if (bytes > 8192) reject('PROMOTION_REQUEST_INVALID', 413);
        raw += chunk;
      }
      const input: unknown = JSON.parse(raw);
      if (!object(input) || typeof input.locator !== 'string') return reject('PROMOTION_REQUEST_INVALID');
      const action = route[2]!;
      const fields: Record<string, string[]> = {
        plan: ['sourceEnvironmentId', 'publicationId'], preview: ['sourceEnvironmentId', 'publicationId', 'mode', 'defaultValue'],
        approval: ['previewId', 'approve', 'fillConfirmed'], apply: ['previewId'], status: [], 'recovery-status': [],
      };
      if (Object.keys(input).some(key => !['locator', 'targetEnvironmentId', ...fields[action]!].includes(key))) reject('PROMOTION_REQUEST_INVALID');
      const key = decodeURIComponent(route[1]!);
      const actor = await authenticate(req, key, input.locator);
      const candidates = targets.filter(target => target.applicationKey === key && target.appId === actor.appId && target.datasetId === actor.datasetId);
      const target = candidates.find(candidate => candidate.environmentId === input.targetEnvironmentId);
      for (const [id, ticket] of tickets) if (ticket.expiresAt <= Date.now()) tickets.delete(id);
      if (action === 'plan' && input.targetEnvironmentId === undefined) {
        const offers = [];
        for (const target of candidates.filter(item => has(item, actor.actorId, 'plan'))) {
          for (const offer of target.offers) {
            const result = await scope.run({ req, actors: [actor] }, () =>
              target.service.plan(offer.sourceEnvironmentId, offer.publicationId, actor.actorId));
            offers.push({ ...offer, targetEnvironmentId: target.environmentId, publication: 'requested' in result ? result.requested : undefined });
          }
        }
        await actor.assert();
        send(200, { datasetId: actor.datasetId, offers }); return true;
      }
      if (!target) return reject('PORTABLE_PROMOTION_DENIED', 403);
      const ticket = typeof input.previewId === 'string' ? tickets.get(input.previewId) : undefined;
      const result = await scope.run({ req, actors: [actor, ...(ticket?.target === target ? [ticket.owner, ...(ticket.approved ? [ticket.approved.approver] : [])] : [])] }, async () => {
        if (action === 'status' || action === 'recovery-status') {
          requireGrant(target, actor.actorId, action);
          return target.service.status(await target.service.protectedCaller(actor.actorId, req.socket), action === 'recovery-status');
        }
        if (action === 'approval' || action === 'apply') {
          requireGrant(target, actor.actorId, action === 'apply' ? 'apply' : 'preview');
          if (!ticket || ticket.target !== target) return reject('PROMOTION_PREVIEW_REQUIRED', 409);
          const isOwner = ticket.owner.actorId === actor.actorId;
          if (action === 'apply') {
            if (!isOwner || !ticket.approved) return reject('PROMOTION_APPROVAL_REQUIRED', 403);
            const result = await target.service.apply(ticket.approved.proof, await target.service.protectedCaller(actor.actorId, req.socket));
            if (result.status === 'applied') {
              await result.host.close();
              return { status: result.status, operationId: result.operationId };
            }
            return { status: result.status };
          }
          if ((input.approve !== undefined && typeof input.approve !== 'boolean') ||
              (input.fillConfirmed !== undefined && typeof input.fillConfirmed !== 'boolean')) return reject('PROMOTION_REQUEST_INVALID');
          if (!isOwner || input.approve === true) requireGrant(target, actor.actorId, 'approve');
          await target.service.protectedCaller(actor.actorId, req.socket);
          await ticket.owner.assert();
          if (input.approve === true && !ticket.approved) {
            if (ticket.approving) return reject('PROMOTION_APPROVAL_IN_PROGRESS', 409);
            ticket.approving = true;
            try {
              if (ticket.intent.mode === 'fill-missing') requireGrant(target, actor.actorId, 'fill');
              const proof = await target.service.approve(ticket.intent,
                await target.service.protectedCaller(ticket.owner.actorId, req.socket), actor.actorId, ticket.token, input.fillConfirmed === true);
              ticket.approved = { proof, approver: actor };
            } finally { ticket.approving = false; }
          }
          return { approved: !!ticket.approved, approverId: ticket.approved?.approver.actorId, expiresAt: ticket.expiresAt,
            source: ticket.intent.sourceEnvironmentId, target: target.environmentId, datasetId: target.datasetId,
            publicationId: ticket.intent.publicationId, mode: ticket.intent.mode, defaultValue: ticket.intent.defaultValue,
            from: ticket.from, targetChecksum: ticket.targetChecksum, migrationId: ticket.migrationId, ...ticket.impact };
        }

        if (!validOffer(input) || !target.offers.some(offer => offer.sourceEnvironmentId === input.sourceEnvironmentId && offer.publicationId === input.publicationId)) {
          return reject('PROMOTION_PUBLICATION_NOT_OFFERED', 403);
        }
        if (action === 'plan') return target.service.plan(input.sourceEnvironmentId, input.publicationId, actor.actorId);
        requireGrant(target, actor.actorId, 'preview');
        if ((input.mode !== 'require-clean' && input.mode !== 'fill-missing') || typeof input.defaultValue !== 'boolean') return reject('PROMOTION_REQUEST_INVALID');
        const intent: PortablePromotionIntent = { sourceEnvironmentId: input.sourceEnvironmentId, publicationId: input.publicationId, mode: input.mode, defaultValue: input.defaultValue };
        const { previewToken, ...preview } = await target.service.preview(intent, await target.service.protectedCaller(actor.actorId, req.socket));
        if (!previewToken) return { status: preview.status, blockers: preview.blockers, missingCount: preview.missingCount,
          invalidCount: preview.invalidCount, requiredUpdates: preview.requiredUpdates };
        if (tickets.size >= 256) return reject('PROMOTION_PREVIEW_CAPACITY', 429);
        const id = randomUUID(), expiresAt = Number(previewToken.split('.')[1]);
        const impact = { missingCount: preview.missingCount!, invalidCount: preview.invalidCount!, requiredUpdates: preview.requiredUpdates! };
        const pin = preview.pin?.publication;
        if (!pin?.portable || !preview.targetChecksum || !preview.migrationId || !Number.isFinite(expiresAt)) {
          return reject('PROMOTION_PREVIEW_EVIDENCE_INVALID', 409);
        }
        tickets.set(id, { target, intent, owner: actor, expiresAt, impact, token: previewToken,
          from: { publicationId: pin.portable.publicationId, checksum: pin.checksum, generation: pin.portable.generation },
          targetChecksum: preview.targetChecksum, migrationId: preview.migrationId });
        return { status: preview.status, blockers: preview.blockers, previewId: id, expiresAt, ...impact };
      });
      await actor.assert();
      send(200, result);
    } catch (error) {
      const failure = error as { status?: number; message?: string; code?: string };
      const code = failure.code ?? (/^[A-Z0-9_]+$/.test(failure.message ?? '') ? failure.message : undefined) ?? 'PROMOTION_REQUEST_FAILED';
      const status = failure.status ?? (/DENIED|REVOKED|UNAUTHENTICATED/.test(code) ? 403 : error instanceof SyntaxError ? 400 : 409);
      send(status, { code, error: code });
    }
    return true;
  };
}
