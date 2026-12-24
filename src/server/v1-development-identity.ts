import { CliPairing } from './cli-pairing.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { SecurityAuthorizationEvaluator, type AccessRequest, type ResourceAuthority } from '@ui-platform/i-am/evaluator';
import type { DatasetScopeResourceAuthority } from '@ui-platform/dataset-operations';
import { validateDatasetFieldReferences } from '@ui-platform/i-am/dataset-security';
import type { SecurityResourceRef } from '@ui-platform/i-am/definitions';
import { SecurityDefinitionStore, securityChecksum } from '@ui-platform/i-am/definitions';
import { V1_AUTHORITY_ID, V1_FIXTURE_APPLICATION_ID, V1_FIXTURE_APPLICATION_KEY, developmentUsers, seedV1DevelopmentPolicy } from './v1-development-policy.js';
import { SecurityDefinitionService } from '@ui-platform/i-am/definitions';
import type { EditorOperation } from '../shared/editor-security.js';
import type { EditorScope } from './editor-security.js';

import { SecurityAdministrationService, adminAnchor, type AdministrationIdentityBoundary } from '@ui-platform/i-am/administration';
import type { SecurityDocument, SecurityRecord, SecurityScope } from '@ui-platform/i-am/definitions';
import { developmentSecurityConfiguration, developmentSecurityScopes } from './v1-security-administration.js';
import { pilot, pilotRecordIds } from '../shared/pilot-administration.js';
import { roleAdministrationState } from './role-administration.js';
import { datasetAdministrationResource } from './dataset-administration-resource.js';
import type { DevelopmentApplicationRegistry } from './development-application-registry.js';

type Session = { token: string; csrf: string; revision: string; userId: string | null; expires: number };
const cookieName = 'uib_v1_development_session';
const token = () => randomBytes(32).toString('hex');
const localAddress = (address?: string) => address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface V1DevelopmentIdentityOptions {
  enabled: boolean;
  environment: string;
  developmentRuntime: boolean;
  policyStorePath: string;
  origins: string[];
  sessionLifetimeMs?: number;
  /** Non-secret development deployment label, configured by the launcher. */
  deploymentId?: string;
  applicationRegistry?: DevelopmentApplicationRegistry;
  datasetScopeResources?: DatasetScopeResourceAuthority;
}

/** Development authentication only. Every request re-reads I-AM User and policy state. */
export class V1DevelopmentIdentity {
  private readonly sessions = new Map<string, Session>();
  private readonly cliPairing = new CliPairing<Session>(p => this.sessions.get(p.token) === p && !!p.userId && !!this.activeUser(p.userId));
  private readonly cliRequests = new WeakMap<IncomingMessage, { credential: string }>();
  private readonly datasetRecoveryAuthority = new AsyncLocalStorage<{ active: boolean }>();
  async withDatasetRecoveryAuthority<T>(action: () => Promise<T>): Promise<T> {
    const scope = { active: true };
    try { return await this.datasetRecoveryAuthority.run(scope, action); }
    finally { scope.active = false; }
  }
  bindCliRequest(request: IncomingMessage, forwarded: IncomingMessage) {
    this.boundary(request);
    if (request.headers.cookie || request.headers.origin || !request.headers.authorization?.startsWith('Bearer uip.')) throw new Error('CLI_UNAUTHENTICATED');
    const credential = request.headers.authorization.slice(7); this.cliPairing.parent(credential);
    this.cliRequests.set(forwarded, { credential });
  }
  cliOrigin() { return this.options.origins[0]!; }
  /** Host-only normal-editor principal bridge. Only branded paired requests qualify;
   * browser cookie/revision/CSRF handling remains in ArtifactEditorSecurity. */
  captureCliEditorPrincipal(req: IncomingMessage): () => void {
    if (!this.cliRequests.has(req)) throw new Error('CLI_UNAUTHENTICATED');
    const session = this.session(req), actor = this.currentUser(req), revision = session?.revision;
    if (!session || !actor) throw new Error('CLI_UNAUTHENTICATED');
    return () => {
      if (!this.cliRequests.has(req) || this.session(req) !== session || session.revision !== revision || this.currentUser(req) !== actor)
        throw new Error('CLI_UNAUTHENTICATED');
    };
  }
  private readonly store: SecurityDefinitionStore;
  private readonly evaluator: SecurityAuthorizationEvaluator;
  readonly enabled: boolean;
  private readonly administration?: SecurityAdministrationService;
  private withAdministration?: <T>(req: IncomingMessage, action: (service: SecurityAdministrationService, context: object) => Promise<T>) => Promise<T>;
  private runtimeReady?: (applicationId: string, req: IncomingMessage) => Promise<{ ready: boolean; diagnostic?: string }>;
  constructor(private readonly options: V1DevelopmentIdentityOptions) {
    if (options.enabled && (options.environment !== 'development' || !options.developmentRuntime || !options.origins.length))
      throw new Error('V1_DEVELOPMENT_IDENTITY_UNAVAILABLE');
    for (const origin of options.origins) {
      const url = new URL(origin);
      if (url.origin !== origin || url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
        throw new Error('V1_DEVELOPMENT_ORIGIN_INVALID');
    }
    this.enabled = options.enabled;
    this.store = new SecurityDefinitionStore(options.policyStorePath);
    if (this.enabled) seedV1DevelopmentPolicy(new SecurityDefinitionService(this.store));
    const contexts = new WeakMap<object, { userId: string; revision: string; session?: Session }>();
    const attested = new WeakSet<AccessRequest>();
    const root: SecurityResourceRef = { authorityId: V1_AUTHORITY_ID, applicationId: null, kind: 'system', id: 'platform' };
    const managementStamps = () => [this.store.revision(), options.applicationRegistry?.revision() ?? 'fixture'];
    const stamp = (values: unknown[]) => `sha256:${createHash('sha256').update(JSON.stringify(values)).digest('hex')}`;
    const resources: ResourceAuthority = {
      revision: async () => {
        const stamps = managementStamps();
        if (options.datasetScopeResources) stamps.push(await options.datasetScopeResources.revision());
        return stamp(stamps);
      },
      resolve: async ref => {
        if (ref.authorityId !== V1_AUTHORITY_ID) return undefined;
        if (ref.kind === 'dataset' || ref.kind === 'field') return options.datasetScopeResources?.resolve(ref);
        if (ref.kind === 'system' && ref.applicationId === null && ref.id === root.id) return { ref: root, status: 'active' };
        if (ref.kind === 'application' && ref.applicationId === ref.id && (ref.id === V1_FIXTURE_APPLICATION_ID || !!options.applicationRegistry?.provisioning.resolve(ref.id)))
          return { ref, parent: root, status: 'active' };
        if ((ref.applicationId === V1_FIXTURE_APPLICATION_ID || !!(ref.applicationId && options.applicationRegistry?.provisioning.resolve(ref.applicationId))) && ref.parentId === ref.applicationId &&
            ['page', 'form', 'workflow', 'artifact', 'security-definition'].includes(ref.kind))
          return { ref, parent: { authorityId: V1_AUTHORITY_ID, applicationId: ref.applicationId, kind: 'application', id: ref.applicationId }, status: 'active' };
        return undefined;
      },
    };
    const dependencies: ConstructorParameters<typeof SecurityAuthorizationEvaluator>[0] = {
      policy: { read: async () => { const snapshot = this.store.snapshot(); return { revision: String(snapshot.revision), documents: snapshot.documents }; } },
      resources,
      facts: { revision: async () => 'v1-no-facts', resolve: async () => ({ present: false as const }) },
      identity: {
        verify: async context => {
          if (!context || typeof context !== 'object') throw new Error('IDENTITY_UNTRUSTED');
          const state = contexts.get(context);
          if (!state || !this.activeUser(state.userId) || state.session && (state.session.revision !== state.revision || state.session.userId !== state.userId || state.session.expires <= Date.now())) throw new Error('IDENTITY_UNTRUSTED');
          return { principal: { type: 'user' as const, id: state.userId }, principalRevision: String(this.store.revision()), sessionRevision: state.revision };
        },
        assertRequest: async request => { if (!attested.has(request)) throw new Error('REQUEST_UNATTESTED'); },
      },
      freshnessMs: 1_000,
    };
    this.evaluator = new SecurityAuthorizationEvaluator(dependencies);
    const recoveryEvaluator = new SecurityAuthorizationEvaluator({ ...dependencies, resources: {
      ...resources, revision: async () => stamp(managementStamps()),
    } });
    if (this.enabled && options.applicationRegistry) {
      const identity: AdministrationIdentityBoundary = {
        verify: async context => {
          const state = context && typeof context === 'object' ? contexts.get(context) : undefined;
          if (!state || !this.activeUser(state.userId) || state.session && (state.session.revision !== state.revision || state.session.userId !== state.userId || state.session.expires <= Date.now())) throw new Error('ADMIN_IDENTITY_INVALID');
          return { actorId: state.userId, principalRevision: String(this.store.revision()), sessionRevision: state.revision };
        },
        attestDecisionRequest: (context, resource, permissionId, operationId) => {
          const request: AccessRequest = { context, resource, permissionId, operationId, fields: [] };
          attested.add(request); return request;
        },
      };
      this.administration = new SecurityAdministrationService(new SecurityDefinitionService(this.store), this.evaluator, identity,
        { async verify() { throw new Error('RECOVERY_LOCAL_SETUP_REQUIRED'); } }, developmentSecurityScopes,
        { ...developmentSecurityConfiguration, applicationProvisioning: options.applicationRegistry.provisioning,
          ...(options.datasetScopeResources ? {
            resourceReferences: { validate: documents => validateDatasetFieldReferences(documents, resources, V1_AUTHORITY_ID) },
          } : {}),
        });
      this.withAdministration = async (req, action) => {
        const userId = this.currentUser(req), session = this.session(req);
        if (!userId || !session) throw new Error('ADMIN_IDENTITY_INVALID');
        this.csrf(req, session);
        const context = Object.freeze({}); contexts.set(context, { userId, revision: session.revision, session });
        try { return await action(this.administration!, context); } finally { contexts.delete(context); }
      };
    }
    this.authorizeUser = async (userId, revision, permissionId, resource) => {
      const context = Object.freeze({});
      contexts.set(context, { userId, revision });
      try {
        const request: AccessRequest = { context, permissionId, resource, operationId: permissionId, fields: [] };
        attested.add(request);
        const recoveryArtifact = this.datasetRecoveryAuthority.getStore()?.active && resource.kind === 'artifact' &&
          (permissionId === 'ui.artifact.admin' || permissionId === 'ui.artifact.view');
        const decision = recoveryArtifact ? await recoveryEvaluator.authorizeRecoveryArtifact(request) : await this.evaluator.authorize(request);
        return decision.effect === 'allow';
      } finally { contexts.delete(context); }
    };
  }
  close() { this.cliPairing.close(); this.sessions.clear(); this.store.close(); }
  /** Reuse the dataset authority's before/after-verified resource revision
   * during a single group of read decisions. Decisions and sessions are never cached. */
  async withWorkspaceReadAuthority<T>(action: () => Promise<T>): Promise<T> {
    const authority = this.options.datasetScopeResources;
    return authority?.withVerifiedSnapshot ? authority.withVerifiedSnapshot(action) : action();
  }
  policyDigest(): string { return `sha256:${createHash('sha256').update(JSON.stringify(this.store.snapshot().documents)).digest('hex')}`; }
  setRuntimeReadiness(check: (applicationId: string, req: IncomingMessage) => Promise<{ ready: boolean; diagnostic?: string }>) { this.runtimeReady = check; }
  registeredApplication(key: string): string | undefined { return this.options.applicationRegistry?.byKey(key)?.applicationId; }
  async handleAdministration(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const parts = new URL(req.url ?? '/', 'http://localhost').pathname.split('/').filter(Boolean);
    if (this.administration && parts[0] === 'api' && parts[1] === 'platform' && parts[2] === 'security' && parts.length === 4) {
      try {
        if (req.method !== 'POST' || !await this.authorize(req, developmentSecurityConfiguration.platformAdministratorPermissionId,
          { authorityId: V1_AUTHORITY_ID, applicationId: null, kind: 'system', id: 'platform' })) throw new Error('ADMIN_AUTHORITY_DENIED');
        let size = 0; const chunks: Buffer[] = [];
        for await (const chunk of req) { const bytes = Buffer.from(chunk); size += bytes.length; if (size > 100_000) throw new Error('ADMIN_REQUEST_INVALID'); chunks.push(bytes); }
        const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const result = await this.withAdministration!(req, async (service, context) => {
          if (parts[3] === 'stage') return service.stage({ changes: input.changes, expectedRevision: input.expectedRevision,
            actorId: this.currentUser(req)!, source: 'api', idempotencyKey: randomUUID(), ...(input.reason === undefined ? {} : { reason: input.reason }) });
          if (parts[3] === 'activate') return service.activate({ context, applicationId: null, candidateId: input.candidateId,
            checksum: input.checksum, expectedRevision: input.expectedRevision, reason: input.reason });
          throw new Error('ADMIN_REQUEST_INVALID');
        });
        res.writeHead('status' in result && result.status !== 'activated' ? 403 : 200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(result));
      } catch { res.writeHead(403, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ code: 'ADMIN_AUTHORITY_DENIED' })); }
      return true;
    }
    if (!this.administration || parts[0] !== 'api' || parts[1] !== 'apps' || !parts[2] || !['onboarding', 'security'].includes(parts[3] ?? '')) return false;
    try {
      const applicationId = this.registeredApplication(decodeURIComponent(parts[2]));
      if (!applicationId) throw new Error('ADMIN_APPLICATION_UNKNOWN');
      const root: SecurityResourceRef = { authorityId: V1_AUTHORITY_ID, applicationId: null, kind: 'system', id: 'platform' };
      const resource: SecurityResourceRef = { authorityId: V1_AUTHORITY_ID, applicationId, kind: 'application', id: applicationId };
      const session = this.session(req), userId = this.currentUser(req), sessionRevision = session?.revision, policyRevision = this.store.revision();
      const platform = await this.authorize(req, developmentSecurityConfiguration.platformAdministratorPermissionId, root);
      const appAdmin = await this.authorize(req, developmentSecurityConfiguration.applicationAdministratorPermissionId, resource);
      if (this.session(req) !== session || session?.revision !== sessionRevision || this.currentUser(req) !== userId || this.store.revision() !== policyRevision) throw new Error('ADMIN_AUTHORITY_CHANGED');
      if (!platform && !appAdmin) throw new Error('ADMIN_AUTHORITY_DENIED');
      if (parts[3] === 'security' && parts[4] === 'roles' && parts.length === 5 && req.method === 'GET') {
        const snapshot = this.store.snapshot();
        if (snapshot.revision !== policyRevision) throw new Error('ADMIN_AUTHORITY_CHANGED');
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(
          roleAdministrationState(snapshot.documents, applicationId, this.currentUser(req)!, snapshot.revision,
            developmentSecurityConfiguration, developmentSecurityScopes,
            [{ name: 'Dataset administration', resource: datasetAdministrationResource(V1_AUTHORITY_ID, applicationId) }])));
        return true;
      }
      if (parts[3] === 'security' && parts[4] === 'pilot-status' && parts.length === 5 && req.method === 'GET') {
        if (this.options.deploymentId !== pilot.deploymentId || parts[2] !== pilot.key || applicationId !== pilot.applicationId ||
          this.currentUser(req) !== pilot.securityAdmin || !platform) throw new Error('PILOT_ADMIN_AUTHORITY_DENIED');
        const snapshot = this.store.snapshot();
        const anchor = adminAnchor(snapshot.documents.map(d => d.definition), applicationId, V1_AUTHORITY_ID, new Date(), developmentSecurityScopes) ?? null;
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({
          applicationKey: pilot.key, applicationId, deploymentId: pilot.deploymentId, authorityId: V1_AUTHORITY_ID,
          principalId: pilot.securityAdmin, revision: snapshot.revision, anchor,
          recordChecksums: Object.fromEntries(pilotRecordIds.map(id => {
            const document = snapshot.documents.find(document => document.definition.id === id);
            return [id, document ? securityChecksum(document) : null];
          })),
        }));
        return true;
      }
      if (parts[3] === 'onboarding' && parts.length === 4 && req.method === 'GET') {
        const configured = !!adminAnchor(this.store.snapshot().documents.map(d => d.definition), applicationId, V1_AUTHORITY_ID, new Date(), developmentSecurityScopes);
        const readiness = configured ? await this.runtimeReady?.(applicationId, req) : undefined;
        const runtime = !!readiness?.ready;
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ applicationId, sourceCreated: true,
          authorityConfigured: configured, runtimeConnected: runtime, status: !configured ? 'authority-required' : runtime ? 'ready' : readiness?.diagnostic ? 'failed-incomplete' : 'runtime-required',
          ...(readiness?.diagnostic ? { diagnostic: readiness.diagnostic } : {}) }));
        return true;
      }
      if (req.method !== 'POST') throw new Error('ADMIN_REQUEST_INVALID');
      let size = 0; const chunks: Buffer[] = [];
      for await (const chunk of req) { const bytes = Buffer.from(chunk); size += bytes.length; if (size > 100_000) throw new Error('ADMIN_REQUEST_INVALID'); chunks.push(bytes); }
      const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (input.expectedApplicationId !== undefined && input.expectedApplicationId !== applicationId) throw new Error('ADMIN_APPLICATION_CHANGED');
      if (this.session(req) !== session || session?.revision !== sessionRevision || this.currentUser(req) !== userId || this.store.revision() !== policyRevision) throw new Error('ADMIN_AUTHORITY_CHANGED');
      const result = await this.withAdministration!(req, async (service, context) => {
        if (parts[3] === 'security' && parts.length === 5 && ['assign', 'revoke'].includes(parts[4])) {
          const snapshot = this.store.snapshot();
          if (input.expectedRevision !== snapshot.revision || typeof input.reason !== 'string' || !input.reason.trim()) throw new Error('ADMIN_REQUEST_STALE_OR_INVALID');
          let document: SecurityDocument, expectedChecksum: string | undefined;
          if (parts[4] === 'assign') {
            const role = snapshot.documents.find(d => d.definition.kind === 'role' && d.definition.id === input.roleId)?.definition;
            const user = snapshot.documents.find(d => d.definition.kind === 'user' && d.definition.id === input.userId)?.definition;
            const scope = input.scope as SecurityScope;
            if (role?.kind !== 'role' || role.status !== 'active' || role.owner.kind !== 'application' || role.owner.applicationId !== applicationId || user?.kind !== 'user' || user.status !== 'active' ||
              !scope || typeof scope.descendants !== 'boolean' || scope.resource?.authorityId !== V1_AUTHORITY_ID || scope.resource.applicationId !== applicationId ||
              !['application', 'page', 'form', 'artifact'].includes(scope.resource.kind) || typeof scope.resource.id !== 'string' || !scope.resource.id ||
              (scope.resource.kind === 'application' ? scope.resource.id !== applicationId : scope.resource.parentId !== applicationId)) throw new Error('ADMIN_ASSIGNMENT_INVALID');
            document = { format: 'ui-platform.security', formatVersion: 1, definition: { kind: 'role-assignment', id: randomUUID(), userId: user.id, roleId: role.id, status: 'active', scope, startsAt: new Date().toISOString(), endsAt: null } };
          } else {
            const previous = snapshot.documents.find(d => d.definition.kind === 'role-assignment' && d.definition.id === input.assignmentId);
            if (previous?.definition.kind !== 'role-assignment' || previous.definition.scope.resource.applicationId !== applicationId || previous.definition.status !== 'active') throw new Error('ADMIN_ASSIGNMENT_INVALID');
            expectedChecksum = securityChecksum(previous);
            document = { ...previous, definition: { ...previous.definition, status: 'inactive' } };
          }
          return service.stage({ changes: [{ document, ...(expectedChecksum ? { expectedChecksum } : {}) }], expectedRevision: snapshot.revision,
            actorId: this.currentUser(req)!, source: 'ui', idempotencyKey: randomUUID(), reason: input.reason.trim() });
        }
        if (parts[3] === 'onboarding' && parts.length === 4) {
          if (!platform || typeof input.administratorUserId !== 'string' || !input.reason?.trim()) throw new Error('ADMIN_REQUEST_INVALID');
          const owner = { kind: 'application' as const, applicationId };
          const scope: SecurityScope = { resource, descendants: false };
          const prefix = `initial.${applicationId}`;
          const base = (id: string) => ({ id, key: id, name: id, status: 'active' as const });
          const permissionId = developmentSecurityConfiguration.applicationAdministratorPermissionId;
          const records: SecurityRecord[] = [
            { ...base(applicationId), kind: 'application-security', owner, requiredAdministratorPermissionId: permissionId, sharedPackages: [] },
            { ...base(`${prefix}.set`), kind: 'permission-set', owner, includes: [], rules: [{ id: `${prefix}.rule`, permissionId, effect: 'allow', scope }] },
            { ...base(`${prefix}.role`), kind: 'role', owner, permissionSets: [{ id: `${prefix}.set` }] },
            { kind: 'role-assignment', id: `${prefix}.assignment`, status: 'active', userId: input.administratorUserId, roleId: `${prefix}.role`, scope, startsAt: new Date().toISOString(), endsAt: null },
            { ...base(`${prefix}.boundary`), kind: 'grant-boundary', owner: { kind: 'platform' }, beneficiary: { kind: 'role', id: `${prefix}.role` }, scope,
              operations: ['create', 'edit', 'assign', 'revoke', 'activate', 'archive'], permissions: [{ permissionId, scope, predicateTemplateIds: [] }], serviceUseApprovalIds: [] },
          ];
          const candidate = service.stage({ changes: records.map(definition => ({ document: { format: 'ui-platform.security', formatVersion: 1, definition } as SecurityDocument })),
            expectedRevision: this.store.revision(), actorId: this.currentUser(req)!, source: 'api', idempotencyKey: randomUUID(), ...(input.reason === undefined ? {} : { reason: input.reason }) });
          return service.provisionApplication({ context, applicationId, candidateId: candidate.id, checksum: candidate.checksum,
            expectedRevision: candidate.baseRevision, administratorUserId: input.administratorUserId, administratorAssignmentId: `${prefix}.assignment`, reason: input.reason });
        }
        if (parts[3] === 'security' && parts.length === 5 && parts[4] === 'stage') return service.stage({ changes: input.changes,
          expectedRevision: input.expectedRevision, actorId: this.currentUser(req)!, source: 'api', idempotencyKey: randomUUID(), ...(input.reason === undefined ? {} : { reason: input.reason }) });
        if (parts[3] === 'security' && parts.length === 5 && parts[4] === 'activate') return service.activate({ context, applicationId,
          candidateId: input.candidateId, checksum: input.checksum, expectedRevision: input.expectedRevision, reason: input.reason });
        throw new Error('ADMIN_REQUEST_INVALID');
      });
      res.writeHead('status' in result && result.status !== 'activated' ? 403 : 200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(result));
    } catch (error) {
      res.writeHead(403, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ code: error instanceof Error ? error.message : 'ADMIN_AUTHORITY_UNAVAILABLE' }));
    }
    return true;
  }
  private activeUser(userId: string) {
    return this.store.snapshot().documents.map(doc => doc.definition).find(record => record.kind === 'user' && record.id === userId && record.status === 'active');
  }
  private session(req: IncomingMessage, pruneExpired = true): Session | undefined {
    const cli = this.cliRequests.get(req); if (cli) return this.cliPairing.parent(cli.credential);
    const cookie = req.headers.cookie?.split(';').map(value => value.trim()).find(value => value.startsWith(`${cookieName}=`));
    const session = cookie ? this.sessions.get(cookie.slice(cookieName.length + 1)) : undefined;
    if (session && session.expires <= Date.now()) { if (pruneExpired) this.sessions.delete(session.token); return undefined; }
    return session;
  }
  private boundary(req: IncomingMessage) {
    if (!this.enabled || !localAddress(req.socket.remoteAddress) || req.headers.forwarded || req.headers['x-forwarded-for'] || req.headers['x-forwarded-host'])
      throw new Error('V1_DEVELOPMENT_IDENTITY_UNAVAILABLE');
  }
  private csrf(req: IncomingMessage, session: Session) {
    if (typeof req.headers.origin !== 'string' || !this.options.origins.includes(req.headers.origin) ||
        req.headers['x-v1-csrf'] !== session.csrf || !req.headers['content-type']?.startsWith('application/json'))
      throw new Error('V1_DEVELOPMENT_CSRF_DENIED');
  }
  currentUser(req: IncomingMessage, pruneExpired = true): string | null {
    this.boundary(req);
    const session = this.session(req, pruneExpired);
    return session?.userId && this.activeUser(session.userId) ? session.userId : null;
  }
  /** Trusted host-only evaluation; callers cannot pass an actor through HTTP input. */
  private authorizeUser: (userId: string, revision: string, permissionId: string, resource: SecurityResourceRef) => Promise<boolean>;
  async authorize(req: IncomingMessage, permissionId: string, resource: SecurityResourceRef, pruneExpired = true): Promise<boolean> {
    const session = this.session(req, pruneExpired);
    const userId = this.currentUser(req, pruneExpired);
    if (!session || !userId) return false;
    return this.authorizeUser(userId, session.revision, permissionId, resource);
  }
  sessionExpiresAt(req: IncomingMessage) { return this.session(req)?.expires; }

  /** Bind normal Preview to this exact browser session and its current revision. */
  bindPreviewSession(req: IncomingMessage) {
    const original = this.session(req), revision = original?.revision, userId = this.currentUser(req);
    if (!original || !userId || this.cliRequests.has(req)) throw new Error('V1_PREVIEW_SESSION_REQUIRED');
    return (current: IncomingMessage) => this.session(current) === original &&
      original.revision === revision && this.currentUser(current) === userId;
  }

  captureAdmission(req: IncomingMessage, permissionId: string, resource: SecurityResourceRef): () => Promise<void> {
    const session = this.session(req), userId = this.currentUser(req), revision = session?.revision, scope = structuredClone(resource);
    const assert = () => { this.boundary(req); if (!session || !userId || this.session(req) !== session || session.revision !== revision || this.currentUser(req) !== userId) throw new Error('V1_ORIGINAL_AUTHORITY_REVOKED'); };
    assert();
    return async () => { assert(); if (!await this.authorizeUser(userId!, revision!, permissionId, scope)) throw new Error('V1_PERMISSION_DENIED'); assert(); };
  }
  /** Only trusted server adapters call this after binding the editor principal to the V1 session. */
  async authorizeEditor(userId: string, operation: EditorOperation, scope: EditorScope): Promise<boolean> {
    const applicationId = scope.applicationKey === V1_FIXTURE_APPLICATION_KEY ? V1_FIXTURE_APPLICATION_ID : this.options.applicationRegistry?.byKey(scope.applicationKey)?.applicationId;
    if (!applicationId || !this.activeUser(userId)) return false;
    if (operation === 'discover') {
      // Application navigation permits discovery, while visible() still checks
      // each artifact's permanent ID before returning any source or metadata.
      if (await this.authorizeUser(userId, String(this.store.revision()), 'ui.application.view',
        { authorityId: V1_AUTHORITY_ID, applicationId, kind: 'application', id: applicationId })) return true;
      if (await this.authorizeEditor(userId, 'security', scope)) return true;
      for (const area of ['page', 'form', 'workflow', 'artifact'] as const) {
        if (await this.authorizeUser(userId, String(this.store.revision()), `ui.${area}.view`,
          { authorityId: V1_AUTHORITY_ID, applicationId, kind: area,
            id: `v1-${area}`, parentId: applicationId })) return true;
      }
      return false;
    }
    if (operation === 'security') return this.authorizeUser(userId, String(this.store.revision()), 'ui.security.admin',
      { authorityId: V1_AUTHORITY_ID, applicationId, kind: 'security-definition',
        id: 'v1-security', parentId: applicationId });
    const area = scope.artifactType === 'form' ? 'form' : scope.artifactType === 'workflow' ? 'workflow' :
      ['page', 'route', 'routeGroup'].includes(scope.artifactType ?? '') ? 'page' : 'artifact';
    const action = operation === 'edit' ? 'edit' : operation === 'admin' ? 'admin' : 'view';
    if (scope.ownership && scope.ownership !== 'application' && action !== 'admin') return false;
    return this.authorizeUser(userId, String(this.store.revision()), `ui.${area}.${action}`,
      { authorityId: V1_AUTHORITY_ID, applicationId, kind: area,
        id: scope.artifactId ?? `v1-${area}`, parentId: applicationId });
  }
  async handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const cliPath = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (['/api/development-identity/cli-pairing', '/api/cli/pair'].includes(cliPath)) {
      try {
        this.boundary(req);
        if (req.method !== 'POST' || !req.headers['content-type']?.startsWith('application/json')) throw Error('CLI_PAIRING_DENIED');
        const browser = cliPath === '/api/development-identity/cli-pairing';
        const parent = browser ? this.session(req) : undefined;
        const parentRevision = parent?.revision, parentUser = parent?.userId;
        if (browser) { if (req.headers.authorization || !parent || !this.currentUser(req)) throw Error('CLI_UNAUTHENTICATED'); this.csrf(req, parent); }
        else if (req.headers.cookie || req.headers.authorization || req.headers.origin) throw Error('CLI_PAIRING_DENIED');
        let body = ''; for await (const chunk of req) { body += chunk; if (body.length > 1024) throw Error('CLI_PAIRING_DENIED'); }
        if (browser && (parent?.revision !== parentRevision || parent?.userId !== parentUser || this.session(req) !== parent)) throw Error('CLI_PAIRING_DENIED');
        const input = JSON.parse(body);
        if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !(browser ? ['challenge'] : ['code','proof']).includes(k))) throw Error('CLI_PAIRING_DENIED');
        const value = browser ? this.cliPairing.create(parent!, input.challenge) : this.cliPairing.redeem(input.code,input.proof);
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(value));
      } catch { res.writeHead(403, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ code: 'CLI_PAIRING_DENIED' })); }
      return true;
    }
    if (new URL(req.url ?? '/', 'http://localhost').pathname === '/api/development-identity/status') {
      res.setHeader('cache-control', 'no-store');
      res.setHeader('content-type', 'application/json; charset=utf-8');
      res.setHeader('x-content-type-options', 'nosniff');
      try {
        this.boundary(req);
        if (req.method !== 'GET') { res.writeHead(405).end(JSON.stringify({ status: 'unavailable' })); return true; }
        const session = this.session(req, false);
        const revision = session?.revision;
        const principalId = session?.userId && this.activeUser(session.userId) ? session.userId : null;
        if (!principalId) { res.end(JSON.stringify({ status: 'unauthenticated', authenticated: false, principalId: null })); return true; }
        const resource: SecurityResourceRef = { authorityId: V1_AUTHORITY_ID, applicationId: null, kind: 'system', id: 'platform' };
        const capabilities = {
          'ui.platform.security.admin': await this.authorize(req, 'ui.platform.security.admin', resource, false),
          'ui.platform.automation.admin': await this.authorize(req, 'ui.platform.automation.admin', resource, false),
          'ui.platform.application.create': await this.authorize(req, 'ui.platform.application.create', resource, false),
        };
        // Do not report an identity whose session changed while evaluation awaited.
        if (this.session(req, false) !== session || session!.revision !== revision || session!.userId !== principalId || !this.activeUser(principalId)) throw new Error('SESSION_CHANGED');
        res.end(JSON.stringify({ status: 'authenticated', authenticated: true, principalId,
          deploymentId: this.options.deploymentId ?? 'development', authorityId: V1_AUTHORITY_ID,
          registeredApplications: !!this.options.applicationRegistry, capabilities }));
      } catch { res.writeHead(503).end(JSON.stringify({ status: 'unavailable', authenticated: false, principalId: null })); }
      return true;
    }
    if (new URL(req.url ?? '/', 'http://localhost').pathname !== '/api/development-identity/session') return false;
    if (!this.enabled) { res.writeHead(404).end(); return true; }
    try {
      this.boundary(req);
      let session = this.session(req);
      if (req.method === 'GET') {
        if (!session) {
          for (const [id, existing] of this.sessions) if (existing.expires <= Date.now()) this.sessions.delete(id);
          if (this.sessions.size >= 256) throw new Error('V1_DEVELOPMENT_SESSION_LIMIT');
          session = { token: token(), csrf: token(), revision: token(), userId: null,
            expires: Date.now() + (this.options.sessionLifetimeMs ?? 8 * 60 * 60 * 1_000) };
          this.sessions.set(session.token, session);
          res.setHeader('set-cookie', `${cookieName}=${session.token}; HttpOnly; SameSite=Strict; Path=/api`);
        }
      } else if (req.method === 'POST' || req.method === 'DELETE') {
        if (!session) throw new Error('V1_DEVELOPMENT_SESSION_MISSING');
        this.csrf(req, session);
        if (req.method === 'DELETE') session.userId = null;
        else {
          let size = 0; const chunks: Buffer[] = [];
          for await (const chunk of req) { const bytes = Buffer.from(chunk); size += bytes.length; if (size > 1024) throw new Error('V1_DEVELOPMENT_LOGIN_INVALID'); chunks.push(bytes); }
          let email: unknown;
          try { email = JSON.parse(Buffer.concat(chunks).toString('utf8')).email; } catch { throw new Error('V1_DEVELOPMENT_LOGIN_INVALID'); }
          if (typeof email !== 'string' || !emailPattern.test(email) || email.length > 254) throw new Error('V1_DEVELOPMENT_LOGIN_INVALID');
          const matches = this.store.snapshot().documents.map(doc => doc.definition).filter((record): record is Extract<typeof record, { kind: 'user' }> =>
            record.kind === 'user' && developmentUsers.some(user => user.id === record.id) && record.email?.toLowerCase() === email.toLowerCase());
          if (matches.length !== 1 || matches[0]!.status !== 'active') throw new Error('V1_DEVELOPMENT_LOGIN_DENIED');
          session.userId = matches[0]!.id;
        }
        session.revision = token();
      } else { res.writeHead(405).end(); return true; }
      const userId = session!.userId && this.activeUser(session!.userId) ? session!.userId : null;
      if (!userId) session!.userId = null;
      const user = userId ? this.activeUser(userId) : undefined;
      const users = this.store.snapshot().documents.map(doc => doc.definition).filter(record => record.kind === 'user' &&
        developmentUsers.some(user => user.id === record.id) && record.email && record.status === 'active');
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      res.end(JSON.stringify({ csrfToken: session!.csrf, revision: session!.revision,
        user: user && user.kind === 'user' ? { userId: user.id, email: user.email, displayName: user.displayName } : null,
        identities: users.map(record => record.kind === 'user' ? { email: record.email, displayName: record.displayName } : null).filter(Boolean) }));
    } catch (error) {
      const code = error instanceof Error ? error.message : 'V1_DEVELOPMENT_IDENTITY_UNAVAILABLE';
      const status = code.includes('MISSING') ? 401 : code.includes('DENIED') || code.includes('CSRF') ? 403 : code.includes('INVALID') ? 400 : 503;
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ code }));
    }
    return true;
  }
}
