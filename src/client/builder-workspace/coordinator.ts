import { traceBuilder } from './performance-trace.js';
import { workspaceIdentityKey, type AuthorizedWorkspaceArtifact, type WorkspaceArtifact, type WorkspaceTarget } from '../../shared/builder-workspace.js';
import type { SavedCardTargetReader } from '../visual-artifacts/saved-card-target.js';

export interface WorkspaceEditorState { dirty: boolean; pending: boolean; conflict?: boolean; error?: string }
export interface WorkspaceEditorAdapter {
  readonly savedCardTarget?: SavedCardTargetReader;
  element: HTMLElement;
  focus(artifact: AuthorizedWorkspaceArtifact, target: WorkspaceTarget): Promise<void>;
  deactivate(): void;
  suspend(): void;
  state(): WorkspaceEditorState;
  guardClose(): Promise<boolean>;
  dispose(): Promise<void>;
}
export interface WorkspaceTab { key: string; artifact: AuthorizedWorkspaceArtifact; editor: WorkspaceEditorAdapter; suspended: boolean; ownerSubject: string }
export interface WorkspaceLinkOrigin { key: string; subject: string; applicationId: string; applicationKey: string; editor: WorkspaceEditorAdapter }

/** Navigation only. Editors retain their own drafts, save semantics and selection. */
export class BuilderWorkspaceCoordinator {
  readonly tabs = new Map<string, WorkspaceTab>();
  focused?: string;
  private sequence = 0;
  private disposed = false;
  private requested?: string;
  private selectionAbort?: AbortController;
  private listeners = new Set<() => void>();
  private opening = new Map<string, { promise: Promise<WorkspaceTab>; consumers: Set<number> }>();
  captureLinkOrigin(): WorkspaceLinkOrigin {
    const tab = this.focused && this.tabs.get(this.focused), subject = this.subject();
    if (!tab || !subject || tab.suspended || tab.ownerSubject !== subject || !tab.artifact.editable) throw new Error('LINK_ORIGIN_UNAVAILABLE');
    return { key: tab.key, subject, applicationId: tab.artifact.applicationId, applicationKey: tab.artifact.applicationKey, editor: tab.editor };
  }
  assertLinkOrigin(origin: WorkspaceLinkOrigin) {
    const tab = this.tabs.get(origin.key);
    if (this.disposed || this.subject() !== origin.subject || !tab || tab.suspended || tab.ownerSubject !== origin.subject || tab.editor !== origin.editor || tab.artifact.applicationId !== origin.applicationId || tab.artifact.applicationKey !== origin.applicationKey) throw new Error('LINK_ORIGIN_STALE');
    return tab;
  }
  constructor(private readonly authorize: (applicationKey: string, target: WorkspaceTarget, retained?: AuthorizedWorkspaceArtifact, signal?: AbortSignal) => Promise<AuthorizedWorkspaceArtifact>,
    private readonly mount: (artifact: AuthorizedWorkspaceArtifact) => Promise<WorkspaceEditorAdapter>, private readonly subject: () => string | undefined) {}
  subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  private emit() { for (const listener of this.listeners) listener(); }
  private deactivate() { if (this.focused) this.tabs.get(this.focused)?.editor.deactivate(); this.focused = undefined; }
  async open(applicationKey: string, target: WorkspaceTarget): Promise<boolean> {
    if (this.disposed) return false;
    const sequence = ++this.sequence, subject = this.subject();
    this.selectionAbort?.abort();
    const selectionAbort = this.selectionAbort = new AbortController();
    // Hide the outgoing editor during every authorization check, including denied navigation.
    this.deactivate(); this.emit();
    let key: string | undefined;
    try {
      if (!subject) throw new Error('WORKSPACE_IDENTITY_REQUIRED');
      this.requested = workspaceIdentityKey(target.identity);
      key = this.requested;
      const retained = this.tabs.get(this.requested);
      const previous = retained && !retained.suspended && retained.ownerSubject === subject &&
        retained.artifact.applicationKey === applicationKey ? retained.artifact : undefined;
      let authorized = await this.authorize(applicationKey, target, previous, selectionAbort.signal);
      if (authorized.unchanged) {
        if (!previous?.visual || !previous.pageRevision || previous.pageRevision !== authorized.pageRevision ||
            previous.applicationId !== authorized.applicationId || previous.locator !== authorized.locator)
          throw new Error('WORKSPACE_REVISION_CHANGED');
        authorized = { ...authorized, visual:previous.visual };
      }
      key = workspaceIdentityKey(authorized.identity);
      if (key !== workspaceIdentityKey(target.identity)) throw new Error('WORKSPACE_IDENTITY_CHANGED');
      if (sequence !== this.sequence || this.subject() !== subject || this.disposed) return false;
      let tab = this.tabs.get(key);
      if (tab && tab.ownerSubject !== subject) throw new Error('Return to the original identity to recover this retained tab, or discard it.');
      if (!tab) {
        traceBuilder('editor-mount');
        let pending = this.opening.get(key);
        if (!pending) {
          pending = { consumers: new Set<number>(), promise: this.mount(authorized).then(editor => ({ key: key!, artifact: authorized, editor, suspended: false, ownerSubject: subject })) };
          this.opening.set(key, pending);
        }
        pending.consumers.add(sequence);
        try {
          tab = await pending.promise;
          if (sequence !== this.sequence || this.subject() !== subject || this.disposed) return false;
          this.tabs.set(key, tab);
        } finally {
          pending.consumers.delete(sequence);
          if (!pending.consumers.size) {
            this.opening.delete(key);
            if (!this.tabs.has(key)) { const orphan = await pending.promise.catch(() => undefined); await orphan?.editor.dispose(); }
          }
        }
      }
      const focusStarted=performance.now();
      await tab.editor.focus(authorized, target);
      traceBuilder('editor-focus',{duration:performance.now()-focusStarted});
      if (sequence !== this.sequence || this.subject() !== subject || this.disposed) { if (this.focused !== key) tab.editor.deactivate(); return false; }
      tab.artifact = authorized; tab.suspended = false; this.focused = key; this.emit(); return true;
    } catch (error) {
      if (selectionAbort.signal.aborted || sequence !== this.sequence) return false;
      if (key && sequence === this.sequence) { const tab = this.tabs.get(key); if (tab) { tab.suspended = true; tab.editor.suspend(); } }
      if (sequence === this.sequence) this.emit();
      throw error;
    }
  }
  park() { this.selectionAbort?.abort(); this.sequence++; this.deactivate(); this.emit(); }
  suspend() {
    this.selectionAbort?.abort(); this.sequence++; this.deactivate();
    for (const tab of this.tabs.values()) { tab.suspended = true; tab.editor.suspend(); }
    this.emit();
  }
  async close(key: string, discard = false): Promise<boolean> {
    const tab = this.tabs.get(key); if (!tab) return true;
    if (!discard && !await tab.editor.guardClose()) return false;
    if (this.focused === key || this.requested === key) { this.selectionAbort?.abort(); this.sequence++; this.deactivate(); }
    this.tabs.delete(key);
    try { await tab.editor.dispose(); } finally { this.emit(); }
    return true;
  }
  async dispose() {
    this.disposed = true; this.suspend();
    await Promise.allSettled([...this.tabs.keys()].map(key => this.close(key, true)));
    this.listeners.clear();
  }
}
