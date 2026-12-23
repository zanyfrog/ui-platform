import { traceBuilder, traceWorkspaceResponse } from './performance-trace.js';
import { createEditorSessionBinding, refreshEditorSession } from '../artifact-editor/session.js';
import type { AuthorizedWorkspaceArtifact, WorkspaceTarget } from '../../shared/builder-workspace.js';

export async function workspaceRequest<T>(applicationKey: string, action = '', target?: WorkspaceTarget & {revision?: string}, refresh = true, signal?: AbortSignal): Promise<T> {
  if (refresh) {
    const started=performance.now();
    await refreshEditorSession();
    traceBuilder('session-refresh',{duration:performance.now()-started});
  }
  const binding = createEditorSessionBinding(), headers = await binding.headers();
  for (let attempt = 0; ; attempt++) {
  binding.assert(); signal?.throwIfAborted();
  const started=performance.now(), body=target ? JSON.stringify(target) : undefined;
  const response = await fetch(`/api/apps/${encodeURIComponent(applicationKey)}/builder-workspace${action}`, {
    method: target ? 'POST' : 'GET', cache: 'no-store', headers: { ...headers, 'content-type': 'application/json' },
    body, signal,
  });
  const text=await response.text(), result=JSON.parse(text); binding.assert();
  if (import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).has('r2Trace')) {
    const encoder=new TextEncoder();
    traceWorkspaceResponse(action,started,response,encoder.encode(text).length,encoder.encode(body??'').length);
  }
  // Discovery/focus are reads, including POST /authorize. Repeat only explicit pre-read busy admission.
  // Original session binding remains fixed; denial, corrupt locks and policy changes never retry.
  if (response.status === 503 && result.code === 'WORKSPACE_SOURCE_BUSY' && attempt < 19) {
    await new Promise(resolve => setTimeout(resolve, 100)); continue;
  }
  if (!response.ok) throw Object.assign(new Error(result.error ?? 'Workspace access denied.'), {status:response.status,code:result.code});
  return result;
  }
}
export const authorizePage = (key: string, target: WorkspaceTarget, revision?: string, signal?: AbortSignal) =>
  workspaceRequest<AuthorizedWorkspaceArtifact>(key, '/page', { identity:target.identity, revision }, false, signal);
export const authorizeWorkspace = (key: string, target: WorkspaceTarget) => workspaceRequest<AuthorizedWorkspaceArtifact>(key, '/authorize', target);
