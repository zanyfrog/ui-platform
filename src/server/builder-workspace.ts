import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { listBuilderPages, readBuilderPage } from './builder-page-read.js';
import { readdir } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AuthorizedWorkspaceArtifact, WorkspaceArtifact, WorkspaceIdentity } from '../shared/builder-workspace.js';
import { workspaceIdentityKey } from '../shared/builder-workspace.js';
import { appPath, getApp, getApp as application } from './applications.js';
import { visualWorkspace, VisualArtifactService, platformComponentsRoot } from './visual-artifacts.js';
import { discoverComponents } from './component-registry.js';
import { compositionWorkspace, readCompositionSource } from './application-composition.js';
import { getPageTree, getPageSource } from './page-builder.js';
import { AutomationStore } from './automation-store.js';
import { platformRoot } from './paths.js';
import type { V1DevelopmentIdentity } from './v1-development-identity.js';
import type { ArtifactEditorSecurity } from './editor-security.js';
import { V1_AUTHORITY_ID, V1_FIXTURE_APPLICATION_ID, V1_FIXTURE_APPLICATION_KEY } from './v1-development-policy.js';
import { withApplicationMutation } from './composition-lock.js';
import { captureProblemSources, ProblemsValidation } from './application-problems.js';
import { compositionChecksum } from './composition-snapshots.js';
import { RoleBundleRecoveryRequiredError } from '@ui-platform/artifacts/storage';
import { NativeUiBasePathError } from './native-ui-base.js';

/** Read-only orchestration over owner services. No second discovery registry. */
export function createBuilderWorkspaceHandler(identity: V1DevelopmentIdentity, security: ArtifactEditorSecurity, promotionRehearsal = false) {
  const validations = new Map<string, ProblemsValidation>();
  return async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const url = new URL(req.url ?? '/', 'http://localhost'), parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] !== 'api' || parts[1] !== 'apps' || parts[3] !== 'builder-workspace') return false;
    // Local disposable request diagnostics only. Timing values contain no identities or source.
    const timed = process.env.UI_PLATFORM_LOCAL_V1 === '1';
    const requestStarted = performance.now();
    const requestId = timed ? randomUUID() : undefined;
    const timings = new Map<string,number>();
    const record = (name: string, start: number) => { if (timed) timings.set(name,performance.now() - start); };
    const send = (status: number, value: unknown) => {
      const start = performance.now(), body = JSON.stringify(value);
      record('serialize',start);
      const headers: Record<string,string> = { 'content-type': 'application/json', 'cache-control': 'no-store' };
      record('total',requestStarted);
      if (requestId) headers['x-uip-request-id'] = requestId;
      if (timed) headers['server-timing'] = [...timings].map(([name,ms]) => name+';dur='+ms.toFixed(2)).join(', ');
      res.writeHead(status,headers).end(body);
    };
    try {
      if (process.env.NODE_ENV !== 'development' || (!promotionRehearsal && !import.meta.url.endsWith('.ts'))) throw new Error('WORKSPACE_DEVELOPMENT_ONLY');
      const admission = performance.now();
      security.workspacePrincipal(req, req.method === 'POST');
      record('session-admission',admission);
      const requestBodyStarted=performance.now();
      const targetedPage=req.method==='POST' && parts.length===5 && parts[4]==='page';
      let pageTarget: Parameters<typeof readBuilderPage>[2] | undefined;
      if (targetedPage) {
        let text='';
        for await (const chunk of req) { text += chunk; if (text.length>16000) throw new Error('WORKSPACE_REQUEST_INVALID'); }
        pageTarget=JSON.parse(text);
        record('request-body',requestBodyStarted);
      }
      const lockQueued = performance.now();
      return await withApplicationMutation(appPath(decodeURIComponent(parts[2])), async () => {
      record('graph-lock',lockQueued);
      if (req.method==='GET' && parts.length===5 && parts[4]==='pages') {
        send(200,await listBuilderPages(req,decodeURIComponent(parts[2]),identity,security,record));
        return true;
      }
      if (targetedPage) {
        send(200,await readBuilderPage(req,decodeURIComponent(parts[2]),pageTarget!,identity,security,record));
        return true;
      }
      const graphStart = performance.now();
      const policyDigest = identity.policyDigest();
      const appStarted = performance.now();
      const key = decodeURIComponent(parts[2]), app = await getApp(key);
      record('application-retrieval',appStarted);
      if (!(key === V1_FIXTURE_APPLICATION_KEY && app.appId === V1_FIXTURE_APPLICATION_ID) && identity.registeredApplication(key) !== app.appId) throw new Error('WORKSPACE_OWNER_DENIED');
      const permitted = async (permissionId: string, kind: 'application' | 'page' | 'artifact' | 'system', id = app.appId) => identity.authorize(req, permissionId,
        kind === 'system' ? { authorityId: V1_AUTHORITY_ID, applicationId: null, kind, id: 'platform' } :
          { authorityId: V1_AUTHORITY_ID, applicationId: app.appId, kind, id, ...(kind === 'application' ? {} : { parentId: app.appId }) });
      const authorizationStarted = performance.now();
      const [pages, presentation, components, automation, packages] = await Promise.all([
        permitted('ui.page.view', 'page', 'pages'), permitted('ui.presentation.view', 'artifact', 'presentation'), permitted('ui.application.view', 'application'),
        permitted('ui.platform.automation.admin', 'system'), permitted('ui.package.view', 'artifact', 'packages'),
      ]);
      record('scoped-authorization',authorizationStarted);
      const validating = req.method === 'GET' && parts.length === 5 && parts[4] === 'validate';
      const visualReadOptions = { recovery: 'refuse' as const };
      const graphRevision = validating && presentation ? await compositionChecksum(appPath(key), visualReadOptions).catch(() => undefined) : undefined;
      const componentCatalogStart = performance.now();
      const catalog = pages || presentation || components || packages ? await discoverComponents(key) : [];
      record('component-catalog',componentCatalogStart);
      const visualStart = performance.now();
      const visual = pages || presentation || components ? await visualWorkspace(key, catalog, visualReadOptions,
        timed ? (start => record('page-bundles',start)) : undefined) : { pages: [], shells: [], components: [], packages: [] };
      record('visual-bundles',visualStart);
      // Filter source before it crosses the API. Dependencies remain subject to their own read permission.
      const visiblePages = [];
      for (const bundle of visual.pages) if (pages || bundle.metadata?.artifactId && await permitted('ui.page.view', 'page', bundle.metadata.artifactId)) visiblePages.push(bundle);
      const visualContext = { pages: visiblePages, shells: presentation ? visual.shells : [], components: components ? visual.components : [], packages: catalog };
      const records: Array<{ summary: WorkspaceArtifact; load: () => Promise<Partial<AuthorizedWorkspaceArtifact>> }> = [];
      let incompleteAccess = !pages || !presentation || !components || !automation || !packages || validating && presentation && !graphRevision;
      let capturedComposition: Awaited<ReturnType<typeof compositionWorkspace>> = null;
      const add = (owner: WorkspaceIdentity['owner'], format: WorkspaceIdentity['format'], id: string | undefined, locator: string, group: string, kind: string, name: string, editable: boolean,
        load: () => Promise<Partial<AuthorizedWorkspaceArtifact>>, componentId?: string) => {
        const identity: WorkspaceIdentity = { owner, format, ...(id ? { id } : { repairLocator: locator }) };
        records.push({ summary: { identity, applicationKey: key, applicationId: app.appId, locator, group, kind, name, editable, ...(componentId ? { componentId } : {}) }, load });
      };
      for (const [kind, bundles, group, permission] of [
        ['page', visualContext.pages, 'Pages', 'ui.page.edit'], ['shell', visualContext.shells, 'Shells', 'ui.presentation.edit'], ['component', visualContext.components, 'Components and Forms', 'ui.platform.component.admin'],
      ] as const) for (const bundle of bundles) {
        const editable = await permitted(permission, kind === 'component' ? 'system' : kind === 'page' ? 'page' : 'artifact', kind === 'page' ? 'pages' : 'presentation') || kind === 'page' && !!bundle.metadata?.artifactId && await permitted(permission, 'page', bundle.metadata.artifactId);
        add(kind === 'component' ? { kind: 'platform', id: V1_AUTHORITY_ID } : { kind: 'application', id: app.appId }, 'visual', bundle.metadata?.artifactId,
          bundle.locator, group, kind, bundle.metadata?.displayName ?? 'Visual source needing repair', editable, async () => ({ visual: visualContext }), bundle.metadata?.componentId);
      }
      const genericStart = performance.now();
      let genericDiscovery: Awaited<ReturnType<ArtifactEditorSecurity['workspaceArtifactDiscovery']>>;
      try {
        genericDiscovery = await security.workspaceArtifactDiscovery(req, key);
      } catch (error) {
        const systemError = error instanceof Error ? error as NodeJS.ErrnoException : undefined;
        if (timed && systemError?.syscall === 'link') {
          console.info(JSON.stringify({requestId, phase: 'generic-artifact-discovery', code: systemError.code, syscall: 'link'}));
        }
        const publicationUnavailable = systemError?.syscall === 'link' &&
          ['EPERM', 'EACCES', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'EBUSY'].includes(systemError.code ?? '');
        if (!publicationUnavailable || req.method !== 'GET' || parts.length !== 4 || !components) throw error;

        // Report only application-wide source availability, after rechecking the same authority.
        security.workspacePrincipal(req);
        const currentApp = await application(key);
        const registered = key === V1_FIXTURE_APPLICATION_KEY && currentApp.appId === V1_FIXTURE_APPLICATION_ID ||
          identity.registeredApplication(key) === currentApp.appId;
        if (currentApp.appId !== app.appId || !registered || !(await permitted('ui.application.view', 'application'))) throw error;
        security.workspacePrincipal(req);
        if (identity.policyDigest() !== policyDigest) throw error;
        send(503, { code: 'WORKSPACE_SOURCE_UNAVAILABLE', error: 'Workspace discovery is unavailable because the source could not be verified.' });
        return true;
      }
      const generic = genericDiscovery.artifacts;
      if (!genericDiscovery.complete) incompleteAccess = true;
      if (!pages && !presentation && !components && !automation && !packages && !generic.length) throw new Error('WORKSPACE_TARGET_DENIED');
      for (const entry of generic) {
        let artifact: Awaited<ReturnType<typeof security.workspaceArtifact>>;
        try { artifact = await security.workspaceArtifact(req, key, entry.locator); }
        catch { incompleteAccess = true; continue; }
        const kind = entry.artifactType ?? 'repair';
        // Generic bundles belong to their authoritative Application workspace root.
        // A Platform-only administration requirement is not a shared definition registry.
        add({ kind: 'application', id: app.appId }, 'generic', entry.artifactId, entry.locator,
          kind === 'dataset' || kind === 'schema' ? 'Datasets' : kind === 'workflow' ? 'Workflows' : kind === 'trigger' ? 'Triggers' : 'Other artifacts', kind,
          entry.name ?? 'Artifact needing repair', artifact.capabilities.edit, async () => ({ generic: artifact }));
      }
      record('generic-artifacts',genericStart);
      const compositionStart = performance.now();
      if (presentation) {
        const composition = await compositionWorkspace(key, catalog, undefined, visualReadOptions).catch(() => null);
        capturedComposition = composition;
        if (composition) {
          composition.pages = pages ? composition.pages : [];
          for (const menu of composition.menus) if (menu.sourcePath) add({ kind: 'application', id: app.appId }, 'composition', menu.menuId, menu.sourcePath, 'Menus', 'menu', menu.name,
            await permitted('ui.presentation.edit', 'artifact', 'presentation'), async () => ({ composition, source: await readCompositionSource(key, menu.sourcePath!) }));
          add({ kind: 'application', id: app.appId }, 'composition', 'application-presentation-settings', 'app.settings.json', 'Application presentation/settings', 'settings', 'Application presentation/settings',
            await permitted('ui.presentation.edit', 'artifact', 'presentation'), async () => ({ composition, source: await readCompositionSource(key, 'app.settings.json') }));
          for (const style of composition.settings.siteStyles) add({ kind: 'application', id: app.appId }, 'composition', undefined, style, 'Application presentation/settings', 'style', style,
            await permitted('ui.presentation.edit', 'artifact', 'presentation'), async () => ({ composition, source: await readCompositionSource(key, style) }));
        }
        // Source enumeration must survive a malformed sibling. The owning parser/validator
        // diagnoses each unit; unusable composition falls back to read-only inspection.
        const menuFiles = (await readdir(path.join(appPath(key), 'menus')).catch(() => [])).filter(file => /^[a-z0-9-]+\.json$/.test(file));
        const styleFiles = (await readdir(path.join(appPath(key), 'styles')).catch(() => [])).filter(file => /^[a-z0-9-]+\.css$/.test(file)).map(file => `styles/${file}`);
        try { const settings = JSON.parse((await readCompositionSource(key, 'app.settings.json')).content); for (const style of settings.presentation?.siteStyles ?? []) if (typeof style === 'string' && /^styles\/[a-z0-9-]+\.css$/.test(style) && !styleFiles.includes(style)) styleFiles.push(style); } catch {}
        for (const locator of ['app.settings.json', ...menuFiles.map(file => `menus/${file}`), ...styleFiles]) if (!records.some(r => r.summary.locator === locator && r.summary.identity.format === 'composition')) {
          let id: string | undefined = locator === 'app.settings.json' ? 'application-presentation-settings' : undefined;
          if (!id && locator.startsWith('menus/')) { try { const parsed = JSON.parse((await readCompositionSource(key, locator)).content); if (typeof parsed.menuId === 'string' && parsed.menuId) id = parsed.menuId; } catch {} }
          add({ kind: 'application', id: app.appId }, 'composition', id, locator, locator.startsWith('menus/') ? 'Menus' : 'Application presentation/settings', locator === 'app.settings.json' ? 'settings' : locator.startsWith('styles/') ? 'style' : 'menu', locator, false,
            async () => ({ source: await readCompositionSource(key, locator) }));
        }
      }
      record('composition',compositionStart);
      if (automation) for (const kind of ['workflow', 'trigger'] as const) {
        const store = new AutomationStore(path.join(platformRoot, `${kind}s`), kind);
        for (const bundle of await store.list()) {
          if (!bundle.definition || typeof bundle.definition.appId !== 'string') incompleteAccess = true;
          if (bundle.definition?.appId === app.appId) add({ kind: 'platform', id: V1_AUTHORITY_ID }, 'automation', bundle.definition.id,
          bundle.locator, kind === 'workflow' ? 'Workflows' : 'Triggers', kind, bundle.definition.displayName, true, async () => ({ automation: bundle }));
        }
      }
      if (packages) for (const pkg of catalog) add({ kind: 'package', id: pkg.packageName, revision: pkg.packageVersion }, 'package', pkg.definition?.identity.componentId,
        pkg.id, 'Components and Forms', 'package', pkg.name ?? pkg.tagName, false, async () => ({ package: pkg }), pkg.definition?.identity.componentId);
      if (pages) {
        const tree = await getPageTree(key);
        for (const page of tree.pages) if (!visualContext.pages.some(b => page.source.startsWith('src/pages/' + path.posix.dirname(b.locator) + '/'))) add({ kind: 'application', id: app.appId }, 'legacy', undefined,
          page.source, 'Pages', 'legacy', `${page.label} (source inspection)`, false, async () => ({ legacy: await getPageSource(key, page.source) }));
      }
      const unique = new Map<string, typeof records>();
      for (const item of records) { const id = workspaceIdentityKey(item.summary.identity); unique.set(id, [...unique.get(id) ?? [], item]); }
      const valid = [...unique.values()].filter(items => items.length === 1).map(items => items[0]);
      record('workspace-reconstruction',graphStart);
      security.workspacePrincipal(req, req.method === 'POST');
      if (identity.policyDigest() !== policyDigest) throw new Error('WORKSPACE_AUTHORITY_CHANGED');
      if (req.method === 'GET' && parts.length === 4) { send(200, valid.map(item => item.summary)); return true; }
      if (req.method === 'GET' && parts.length === 5 && parts[4] === 'validate') {
        const principal = security.workspacePrincipal(req), cacheKey = JSON.stringify([principal.subjectId, app.appId, policyDigest]);
        const assertAuthority = async () => {
          if (security.workspacePrincipal(req).subjectId !== principal.subjectId || identity.policyDigest() !== policyDigest ||
              (await application(key)).appId !== app.appId || key !== V1_FIXTURE_APPLICATION_KEY && identity.registeredApplication(key) !== app.appId) throw new Error('WORKSPACE_AUTHORITY_CHANGED');
        };
        const sources = await captureProblemSources(valid, visualContext, capturedComposition);
        let validator = validations.get(cacheKey);
        if (!validator) { validator = new ProblemsValidation(); if (validations.size >= 32) validations.delete(validations.keys().next().value!); validations.set(cacheKey, validator); }
        const allowed = new Set(valid.map(r => workspaceIdentityKey(r.summary.identity)));
        const membership = async () => JSON.stringify({
          packages: (await discoverComponents(key)).map(p => [p.id, p.packageVersion]).sort(),
          generic: (await security.workspaceArtifacts(req, key)).map(r => [r.locator, r.artifactId]).sort(),
          menus: presentation ? (await readdir(path.join(appPath(key), 'menus')).catch(() => [])).sort() : [],
          automation: automation ? (await Promise.all((['trigger', 'workflow'] as const).map(kind => new AutomationStore(path.join(platformRoot, `${kind}s`), kind).list()))).flat().filter(b => b.definition?.appId === app.appId).map(b => [b.locator, b.hash]).sort() : [],
        });
        const before = await membership();
        const report = await validator.validate(sources, sources.map(s => s.identity), {
          assertAuthority, async canRead(target) { return allowed.has(workspaceIdentityKey(target)); },
          async revisionsCurrent() {
            if (graphRevision && graphRevision !== await compositionChecksum(appPath(key), visualReadOptions).catch(() => undefined)) return false;
            const freshVisual = { ...visualContext,
              pages: pages ? await new VisualArtifactService(path.join(appPath(key), 'src/pages'), 'page').list(visualReadOptions) : [],
              shells: presentation ? await new VisualArtifactService(path.join(appPath(key), 'shells'), 'shell').list(visualReadOptions) : [],
              components: components ? await new VisualArtifactService(platformComponentsRoot, 'component').list(visualReadOptions) : [],
            };
            const shape = (context: typeof visualContext) => JSON.stringify([context.pages, context.shells, context.components].map(group => group.map(b => [b.locator, b.hash])));
            if (shape(freshVisual) !== shape(visualContext)) return false;
            const after = await captureProblemSources(valid, freshVisual, capturedComposition);
            return before === await membership() && JSON.stringify(after.map(s => [workspaceIdentityKey(s.identity), s.revision])) === JSON.stringify(sources.map(s => [workspaceIdentityKey(s.identity), s.revision]));
          },
        }, url.searchParams.get('full') === '1', JSON.stringify({ compositionAvailable: !!capturedComposition }));
        if (report.status !== 'stale' && (incompleteAccess || records.length !== valid.length)) {
          report.status = 'incomplete'; report.diagnostics.push({ severity: 'warning', code: 'application.validation-incomplete', message: 'Some validation scopes are unavailable to this session. Only authorized sources are shown.', subsystem: 'application' });
        }
        // Problems is subsystem feedback, never the WP5-H release admission gate.
        report.publishable = false;
        await assertAuthority(); send(200, report); return true;
      }
      if (req.method !== 'POST' || parts.length !== 5 || parts[4] !== 'authorize') throw new Error('WORKSPACE_REQUEST_INVALID');
      let text = ''; for await (const chunk of req) { text += chunk; if (text.length > 16000) throw new Error('WORKSPACE_REQUEST_INVALID'); }
      const target = JSON.parse(text), wanted = workspaceIdentityKey(target.identity);
      const item = valid.find(item => workspaceIdentityKey(item.summary.identity) === wanted);
      if (!item) throw new Error('WORKSPACE_TARGET_DENIED');
      const payload = await item.load();
      security.workspacePrincipal(req, true);
      if (identity.policyDigest() !== policyDigest) throw new Error('WORKSPACE_AUTHORITY_CHANGED');
      // Owner identity is checked again after asynchronous reads.
      if ((await application(key)).appId !== app.appId || key !== V1_FIXTURE_APPLICATION_KEY && identity.registeredApplication(key) !== app.appId) throw new Error('WORKSPACE_OWNER_CHANGED');
      send(200, { ...item.summary, ...payload }); return true;
      });
    } catch (error) {
      if (error instanceof RoleBundleRecoveryRequiredError) {
        send(409, { code: 'WORKSPACE_SOURCE_RECOVERY_REQUIRED', error: 'Visual source requires recovery before validation.' });
        return true;
      }
      if (error instanceof NativeUiBasePathError) {
        send(503, { code: 'WORKSPACE_NATIVE_INSTALLATION_INVALID',
          error: 'Workspace discovery is blocked: the installed native UI Base package must use physical installed paths. Installation review is required; additional permissions will not resolve this failure.' });
        return true;
      }
      if (error instanceof Error && error.message === 'Artifact is locked by another writer.') {
        send(503, { code: 'WORKSPACE_SOURCE_BUSY', error: 'Source is busy. Authorization has not completed; retry the read.' }); return true;
      }
      send(403, { code: 'WORKSPACE_TARGET_DENIED', error: 'Workspace access denied. Refresh authorization or recover under the original identity.' }); return true;
    }
  };
}
