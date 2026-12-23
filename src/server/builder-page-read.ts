import { createHash } from 'node:crypto';
import path from 'node:path';
import { validateArtifact } from '@ui-platform/visual-artifacts';
import type { RuntimeArtifact } from '@ui-platform/visual-artifacts';
import { workspaceIdentityKey } from '../shared/builder-workspace.js';
import type { WorkspaceArtifact, WorkspaceIdentity, AuthorizedWorkspaceArtifact } from '../shared/builder-workspace.js';
import { appPath, readApplicationOwnerId } from './applications.js';
import { VisualArtifactService, platformComponentsRoot, toRuntime } from './visual-artifacts.js';
import { discoverComponents } from './component-registry.js';
import { V1_AUTHORITY_ID, V1_FIXTURE_APPLICATION_KEY, V1_FIXTURE_APPLICATION_ID } from './v1-development-policy.js';
import type { V1DevelopmentIdentity } from './v1-development-identity.js';
import type { ArtifactEditorSecurity } from './editor-security.js';
import type { IncomingMessage } from 'node:http';

const isRegistered = (identity: V1DevelopmentIdentity, key:string, appId:string) =>
  key===V1_FIXTURE_APPLICATION_KEY && appId===V1_FIXTURE_APPLICATION_ID || identity.registeredApplication(key)===appId;

export async function listBuilderPages(req:IncomingMessage,key:string,identity:V1DevelopmentIdentity,
  security:ArtifactEditorSecurity,record:(phase:string,started:number)=>void): Promise<WorkspaceArtifact[]> {
  const started=performance.now();
  const principal=security.workspacePrincipal(req), policy=identity.policyDigest();
  const appId=await readApplicationOwnerId(key);
  if (!isRegistered(identity,key,appId)) throw new Error('WORKSPACE_OWNER_DENIED');
  record('application-owner',started);
  const allowed = (permission:string,id:string) => identity.authorize(req,permission,
    {authorityId:V1_AUTHORITY_ID,applicationId:appId,kind:'page',id,parentId:appId});
  const auth=performance.now();
  const summaries = await identity.withWorkspaceReadAuthority(async () => {
    const [viewPages,editPages]=await Promise.all([allowed('ui.page.view','pages'),allowed('ui.page.edit','pages')]);
    record('authorization',auth);
    const scanned=performance.now();
    const entries=await new VisualArtifactService(path.join(appPath(key),'src/pages'),'page').metadataIndex();
    record('page-index',scanned);
    const permissions=performance.now();
    const summaries:WorkspaceArtifact[]=[];
    const counts=new Map<string,number>();
    for (const {metadata} of entries) if (metadata) counts.set(metadata.artifactId,(counts.get(metadata.artifactId)??0)+1);
    for (const {locator,metadata} of entries) {
      if (!metadata || metadata.kind!=='page' || counts.get(metadata.artifactId)!==1) continue;
      if (!viewPages && !await allowed('ui.page.view',metadata.artifactId)) continue;
      summaries.push({identity:{owner:{kind:'application',id:appId},format:'visual',id:metadata.artifactId},
        applicationKey:key,applicationId:appId,locator,name:metadata.displayName,group:'Pages',kind:'page',
        editable:editPages || await allowed('ui.page.edit',metadata.artifactId)});
    }
    record('artifact-authorization',permissions);
    return summaries;
  });
  if (await readApplicationOwnerId(key)!==appId || !isRegistered(identity,key,appId) ||
      identity.policyDigest()!==policy || security.workspacePrincipal(req).subjectId!==principal.subjectId) throw new Error('WORKSPACE_AUTHORITY_CHANGED');
  return summaries;
}

/** Run inside the same source graph lock and Site admission as workspace reads.
 * The caller provides an identity, never a source locator or an authority grant. */
export async function readBuilderPage(req: IncomingMessage, key: string,
  input: {identity: WorkspaceIdentity; revision?: string}, identity: V1DevelopmentIdentity,
  security: ArtifactEditorSecurity, record: (phase: string, started: number) => void) {
  const started = performance.now();
  const principal = security.workspacePrincipal(req, true), policy = identity.policyDigest();
  const appId = await readApplicationOwnerId(key);
  const registered = () => isRegistered(identity,key,appId);
  if (!registered()) throw new Error('WORKSPACE_OWNER_DENIED');
  const requested = input.identity;
  const expected: WorkspaceIdentity = { owner: {kind:'application',id:appId}, format:'visual', id:requested?.id };
  if (!requested?.id || workspaceIdentityKey(expected) !== workspaceIdentityKey(requested)) throw new Error('WORKSPACE_TARGET_DENIED');
  record('application-owner', started);

  const pageId=requested.id;
  const authStarted = performance.now();
  const authorized = (permission: string, kind: 'page'|'artifact'|'application', id: string) =>
    identity.authorize(req, permission, {authorityId:V1_AUTHORITY_ID,applicationId:appId,kind,id,
      ...(kind==='application'?{}:{parentId:appId})});
  let snapshotClose = authStarted;
  const response = await identity.withWorkspaceReadAuthority(async () => {
    record('resource-snapshot-open',authStarted);
    const checkStarted=performance.now();
    const [pageScope, editScope, presentation, application, packaging] = await Promise.all([
      authorized('ui.page.view','page','pages'),
      authorized('ui.page.edit','page','pages'),
      authorized('ui.presentation.view','artifact','presentation'),
      authorized('ui.application.view','application',appId),
      authorized('ui.package.view','artifact','packages'),
    ]);
    const [canRead,canEdit] = await Promise.all([
      pageScope || authorized('ui.page.view','page',pageId),
      editScope || authorized('ui.page.edit','page',pageId),
    ]);
    record('authorization',checkStarted);
    if (!canRead) throw new Error('WORKSPACE_TARGET_DENIED');

    const readOptions = {recovery:'refuse' as const};
    const directory = appPath(key);
    const pages = new VisualArtifactService(path.join(directory,'src/pages'),'page');
    const indexStarted = performance.now();
    const index = await pages.metadataIndex(readOptions);
    const matches = index.filter(entry=>entry.metadata?.artifactId===pageId);
    record('page-index',indexStarted);
    if (matches.length!==1) throw new Error('WORKSPACE_TARGET_DENIED');

    const pageStarted = performance.now();
    const page = await pages.read(matches[0].locator,readOptions);
    record('page-bundle',pageStarted);
    const metadata=page.metadata;
    if (!metadata || metadata.artifactId!==pageId || metadata.kind!=='page') throw new Error('WORKSPACE_TARGET_DENIED');

    // Keep insertion and Shell assignment capabilities. Definitions are loaded
    // only through the independently admitted presentation/Application scopes.
    const dependencyStarted = performance.now();
    const shellService = new VisualArtifactService(path.join(directory,'shells'),'shell');
    const measure = async <T>(label: string, work: Promise<T>) => {
      const time = performance.now();
      try { return await work; } finally { record(label,time); }
    };
    const dependencies = await Promise.allSettled([
      measure('shell-region-bundles',presentation ? shellService.list(readOptions) : Promise.resolve([])),
      measure('component-bundles',application ? new VisualArtifactService(platformComponentsRoot,'component').list(readOptions) : Promise.resolve([])),
      measure('component-catalog',application || presentation || packaging || pageScope ? discoverComponents(key) : Promise.resolve([])),
    ]);
    const unwrap = <T>(result: PromiseSettledResult<T>): T => {
      if (result.status==='rejected') throw result.reason;
      return result.value;
    };
    const shells = unwrap(dependencies[0]), components = unwrap(dependencies[1]), packages = unwrap(dependencies[2]);
    if (shells.some(shell=>shell.metadata?.artifactId===requested.id)) throw new Error('WORKSPACE_TARGET_DENIED');

    // Other Page routes remain available for the link picker without transferring
    // their source. The save service continues validating authoritative targets.
    const links = (await Promise.all(index.map(async entry=>{
      if (!entry.metadata || !pageScope && !await authorized('ui.page.view','page',entry.metadata.artifactId)) return undefined;
      return { ...entry, metadata: { artifactId:entry.metadata.artifactId, kind:entry.metadata.kind,
        name:entry.metadata.name, displayName:entry.metadata.displayName, schemaVersion:entry.metadata.schemaVersion,
        route:entry.metadata.route, shellId:entry.metadata.shellId, routeId:entry.metadata.routeId } };
    }))).filter(entry=>entry!==undefined);
    record('dependencies',dependencyStarted);
    const revision = createHash('sha256').update(JSON.stringify([
      principal.subjectId,appId,policy,page.hash,canEdit,shells.map(b=>[b.locator,b.hash]),components.map(b=>[b.locator,b.hash]),
      packages,links,
    ])).digest('hex');
    const unchanged=revision===input.revision;
    const validateStarted=performance.now();
    if (!unchanged) {
      const runtime = components.map(toRuntime).filter((item): item is RuntimeArtifact=>!!item);
      for (const bundle of [page,...shells,...components]) if (bundle.metadata) {
        try { bundle.diagnostics.push(...validateArtifact(toRuntime(bundle)!,runtime,packages)); }
        catch { bundle.diagnostics.push({severity:'error',message:'Visual validation is unavailable until invalid metadata is repaired.'}); }
      }
    }
    record('editor-validation',validateStarted);
    const response: AuthorizedWorkspaceArtifact = {
      identity:expected,applicationKey:key,applicationId:appId,name:metadata.displayName,group:'Pages',kind:'page',
      locator:page.locator,editable:canEdit,pageRevision:revision,unchanged,
      ...(unchanged?{}:{visual:{pages:[page],shells,components,packages,pageLinks:links}}),
    };
    snapshotClose=performance.now();
    return response;
  });
  record('resource-snapshot-close',snapshotClose);
  const authorityStarted=performance.now();
  if (await readApplicationOwnerId(key)!==appId || !registered() ||
      identity.policyDigest()!==policy || security.workspacePrincipal(req,true).subjectId!==principal.subjectId)
    throw new Error('WORKSPACE_AUTHORITY_CHANGED');
  record('final-authority',authorityStarted);
  return response;
}
