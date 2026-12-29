import '@ui-base/forms/rich-text';
import { sanitizeInlineRichTextHtml } from '@ui-base/forms/rich-text';
import '@ui-base/forms/textbox';
import { canvasDevelopmentEnabled, createCanvasAdmission, canvasPageMatches } from './canvas-admission.js';
import { placeManagedNode } from './placement.js';
import { createAuthoringCanvas, type AuthoringSnapshot } from './authoring-canvas.js';
import { WorkingCopySelection } from './working-copy-selection.js';
import { assertNoConfiguredPasswordValue } from './password-source-validation.js';
import { traceBuilder } from '../builder-workspace/performance-trace.js';
import { mountPageEditingLayout } from './page-editing-layout.js';
import { isPageRootSection, removeNodeAttribute, removeManagedNode, insertNode, isWrapper, moveNode, duplicateSection, parseMetadata, parseSource, readNodeSettings, setNodeSetting, setNodeAttribute, setHeadingLevel, regions, recommendedRegionIds, legacyPackageSettingContracts } from '@ui-platform/visual-artifacts';
import { chooseNamedValue } from './menu-controls.js';
import { openRegionDialog } from './region-dialog.js';
import { mainContentRegion } from './main-content.js';
import { appearanceTarget, readAppearance, changeAppearance } from './appearance-css.js';
import { appearanceControls, layoutControls } from './style-controls.js';
import { chooseApplicationImage } from './image-selection.js';
import { isPlainPageRoute, validatePageLinks } from '../../../packages/visual-artifacts/src/page-links.js';
import { renderEditorProblems } from './editor-problems.js';
import type { WorkspacePageLink } from '../../shared/builder-workspace.js';
import type { ArtifactBundle, ArtifactFiles, ArtifactMetadata, PackageComponent } from '@ui-platform/visual-artifacts';
import type { ComponentCatalogEntry } from '../../shared/types.js';
import { EditingLifecycle, editingStatus, protectEditingDraft } from '../artifact-editor/editing-lifecycle.js';
import { specializedTransport, type SourceRequest } from '../artifact-editor/specialized-transport.js';
import { compositionAuthoring, valueControls } from './authoring-controls.js';
import { chooseFormCreation } from '../artifact-editor/form-creation.js';
import { identifyRetainedSavedCard, immutableSavedCard, savedCardContextKey, type SavedCardContext, type SavedCardTargetSnapshot, type SavedCardTargetReader, type SavedCardRefusal } from './saved-card-target.js';

export interface Workspace { pages: ArtifactBundle[]; components: ArtifactBundle[]; shells: ArtifactBundle[]; packages: ComponentCatalogEntry[]; pageLinks?: WorkspacePageLink[] }
export interface VisualWorkspaceOptions {
  verifyCanvasAuthority?: (signal: AbortSignal) => Promise<boolean>;
  request?: typeof api; workspace?: Workspace; focusedPageAuthority?: boolean; initial?: { kind: 'page' | 'component' | 'shell'; locator: string };
  captureRequest?: () => SourceRequest;
  captureAssetRequest?: () => SourceRequest;
  applicationId?: string;
  canEdit?: () => boolean;
  onWorkspaceReadDenied?: () => void;
  onDefinition?: (id: string, kind?: 'component' | 'shell') => void; onStateChange?: () => void;
  applicationKey?: () => string;
  savedCardContext?: { get(): SavedCardContext | undefined; subscribe(invalidate: () => void): () => void };
}
const esc = (value: unknown) => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const headingLabels = ['H1 — Page title', 'H2 — Section heading', 'H3 — Subsection heading', 'H4 — Heading level 4', 'H5 — Heading level 5', 'H6 — Heading level 6'];
async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { 'content-type': 'application/json', ...init?.headers } });
  const data = await response.json(); if (!response.ok) throw new Error(data.error ?? 'Visual Artifact request failed.'); return data;
}
function savedProtectedDataset(metadata: ArtifactMetadata): string | undefined {
  const ids = new Set<string>();
  for (const action of metadata.onLoad ?? []) {
    if (action.kind !== 'service' || action.reference !== 'dataset.read') continue;
    if (!action.input || typeof action.input !== 'object' || !('literal' in action.input) ||
        Object.keys(action.input).length !== 1) return;
    const input = action.input.literal;
    if (!input || typeof input !== 'object' || Array.isArray(input) || !('datasetId' in input) ||
        typeof input.datasetId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$/.test(input.datasetId)) return;
    ids.add(input.datasetId);
  }
  if (ids.size === 1) return ids.values().next().value;
}

function protectedPreviewUrl(value: string, location: URL, expectedPath: string): URL {
  const url = new URL(value);
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname) ||
      url.hostname !== location.hostname || !url.port || url.origin === location.origin ||
      url.username || url.password || url.search || url.hash || url.href !== url.origin + expectedPath) {
    throw new Error('Protected Preview returned an unexpected address.');
  }
  return url;
}

export async function mountVisualEditor(target: HTMLElement, appKey: string, options: VisualWorkspaceOptions = {}) {
  const copies = new Map<string, { bundle: ArtifactBundle; kind: 'page' | 'component' | 'shell'; lifecycle: EditingLifecycle<ArtifactFiles>; saveRequest?: SourceRequest; selection: WorkingCopySelection }>();
  let copy: ReturnType<typeof copies.get>;
  const transport = await specializedTransport(options, () => { for (const item of copies.values()) item.lifecycle.suspend(); target.hidden = true; });
  const request = transport.request;
  let active = !options.initial, disposed = false, operations = 0;
  const base = `/api/apps/${encodeURIComponent(appKey)}`;
  let workspace: Workspace, selected: ArtifactBundle | undefined, selectedKind: 'page' | 'component' | 'shell' = 'page';
  let files: ArtifactFiles, baseline: ArtifactFiles, hash = '', role: keyof ArtifactFiles = 'source', conflict = false, saving = false;
  let selection = new WorkingCopySelection();
  let preview: HTMLIFrameElement | undefined, polling = false;
  let protectedAttempt: { busy: boolean } | undefined;
  let previewSession = '', previewSequence = 0, previewPhase = 'unavailable', previewError = '';
  let previewDocument = '';
  const retiredPreviewDocuments = new Set<string>();
  let mountedPreview: { locator: string; kind: string; hash: string; name: string; route: string; savedHash?: string } | undefined;
  function paintPreview(): void {
    paintProtectedPreview();
    const life = copy?.lifecycle, mounted = mountedPreview;
    let state = 'Saved Preview unavailable. Save, then open saved Preview.';
    if (life?.suspended || !active) state = 'Saved Preview unavailable while editing access is suspended.';
    else if (life?.failure || life?.state === 'conflict') state = 'Blocked: ' + (life.failure ?? 'Resolve the save conflict.');
    else if (previewPhase === 'blocked') state = 'Blocked: ' + previewError + ' Address the refusal, then refresh saved Preview.';
    else if (life?.state === 'saving' || life?.inFlight) state = 'Saving. Wait for Save to complete.';
    else if (life?.dirty) state = 'Newer editor changes not yet displayed. Edits are not yet saved; use Save Now.';
    else if (previewPhase === 'loading') state = 'Loading saved Preview…';
    else if (mounted) {
      const same = mounted.locator === selected?.locator && mounted.kind === selectedKind;
      const savedHash = same ? hash : mounted.savedHash;
      state = !savedHash ? 'Saved revision freshness unconfirmed.' : savedHash === mounted.hash ? 'Displaying saved changes.' : 'Saved changes not yet shown. Refresh saved Preview.';
      if (!same) state = 'Preview is displaying another Page. ' + state;
    }
    const text = 'Editing: ' + (selected?.metadata?.displayName ?? selected?.locator ?? 'none') + ' (' + (selected?.metadata?.route ?? selectedKind) + '). ' + (mounted ? 'Preview: ' + mounted.name + ' (' + (mounted.route || mounted.kind) + '). ' : 'Preview Page not yet confirmed. ') + state;
    find('[data-preview-status]').textContent = text;
    const feedback = target.querySelector('[data-preview-host] [role="status"]'); if (feedback) feedback.textContent = text;
  }
  const actionDrafts = new Map<string, NonNullable<import('./authoring-controls.js').AuthoringOptions['draft']>>();
  const layoutViewports = new Map<string, 'base' | 'tablet' | 'mobile'>();
  const readCardContext = () => { try { return options.savedCardContext?.get(); } catch { return undefined; } };
  const originalCardContextKey = savedCardContextKey(readCardContext());
  let cardEpoch = 0, cardSelectionGeneration = 0, cardSourceGeneration = 0, cardPending = false, cardTerminal = false;
  const cardListeners = new Set<(snapshot: SavedCardTargetSnapshot) => void>();
  const cardGenerations = () => ({ selection: cardSelectionGeneration, source: cardSourceGeneration });
  let cardValue: SavedCardTargetSnapshot = immutableSavedCard({ state: 'unavailable', reason: 'NO_SELECTION', generation: cardGenerations(), target: null });
  let cardCompletion: { record: object; epoch: number; selection: number; context: string | undefined; editing: number } | undefined;
  function publishCard(value: SavedCardTargetSnapshot) {
    cardValue = immutableSavedCard(value);
    for (const listener of [...cardListeners]) { if (cardValue !== value) break; if (!cardListeners.has(listener)) continue; try { listener(value); } catch { /* Metadata observers cannot interrupt editing. */ } }
  }
  function invalidateCard(reason: SavedCardRefusal, selection = false) {
    if (cardTerminal) return;
    clearProtectedPreview();
    cardEpoch++; if (selection) cardSelectionGeneration++; else cardSourceGeneration++;
    cardPending = false; cardCompletion = undefined;
    publishCard({ state: 'unavailable', reason, generation: cardGenerations(), target: null });
  }
  function cardRefusal(): SavedCardRefusal | undefined {
    if (disposed || cardTerminal) return 'DISPOSED';
    if (!originalCardContextKey) return 'NO_CONTEXT';
    if (savedCardContextKey(readCardContext()) !== originalCardContextKey || readCardContext()?.applicationId !== options.applicationId) return 'CONTEXT_CHANGED';
    if (copy?.lifecycle.suspended) return 'SUSPENDED';
    if (!active || !target.isConnected || target.hidden || document.visibilityState === 'hidden') return 'NOT_ACTIVE';
    if (!copy || selectedKind !== 'page' || !selection.nodeId) return 'NO_SELECTION';
    if (copy.lifecycle.inFlight || copy.lifecycle.state === 'saving') return 'SAVE_PENDING';
    if (copy.lifecycle.state === 'conflict') return 'SOURCE_UNCERTAIN';
    if (copy.lifecycle.failure || copy.lifecycle.state === 'error') return 'SAVE_FAILED';
    if (copy.lifecycle.dirty) return 'DIRTY_DRAFT';
  }
  function cardSignature() {
    return JSON.stringify([savedCardContextKey(readCardContext()), selection.nodeId, copy?.bundle, copy?.lifecycle.baseline,
      copy?.lifecycle.generation, copy?.lifecycle.savedGeneration, copy?.lifecycle.state, copy?.lifecycle.dirty,
      workspace.packages, workspace.components.map(bundle => bundle.metadata?.componentId)]);
  }
  function evaluateCard() {
    if (cardTerminal) return;
    const refusal = cardRefusal();
    if (refusal) { publishCard({ state: 'unavailable', reason: refusal, generation: cardGenerations(), target: null }); return; }
    const epoch = cardEpoch, signature = cardSignature(); cardPending = true;
    // Only the already-retained committed bundle/baseline is copied. No current
    // draft bytes, Component source, URL, transport or executable capability.
    const input = structuredClone({ context: readCardContext()!, bundle: copy!.bundle, baseline: copy!.lifecycle.baseline,
      candidate: selection.nodeId, packages: workspace.packages, componentIds: workspace.components.map(bundle => bundle.metadata?.componentId), generation: cardGenerations() });
    void identifyRetainedSavedCard(input).then(value => {
      if (cardTerminal || epoch !== cardEpoch) return;
      cardPending = false;
      if (cardRefusal() || signature !== cardSignature()) { invalidateCard('SOURCE_UNCERTAIN'); return; }
      publishCard(value);
    });
  }
  const cardVisibility = () => { invalidateCard('NOT_ACTIVE'); if (document.visibilityState !== 'visible') { canvasAdmission?.stop(); canvas?.invalidate(); } else admitCanvas(); };
  function currentCardSnapshot() {
    const reason = cardRefusal();
    if ((cardValue.state === 'identified' || cardPending) && reason) invalidateCard(reason);
    return cardValue;
  }
  const savedCardTarget: SavedCardTargetReader = Object.freeze({
    get snapshot() { return currentCardSnapshot(); },
    subscribe(listener: (snapshot: SavedCardTargetSnapshot) => void) {
      const current = currentCardSnapshot();
      if (!cardTerminal) cardListeners.add(listener);
      try { listener(current); } catch { /* Observers do not affect editing. */ }
      return () => { cardListeners.delete(listener); };
    },
  });
  const dirty = () => !!copy?.lifecycle.dirty;
  const list = (kind: string) => kind === 'page' ? workspace.pages : kind === 'shell' ? workspace.shells : workspace.components;
  const plural = (kind: string) => kind === 'page' ? 'pages' : kind === 'shell' ? 'shells' : 'components';
  const url = () => `${base}/visual-${plural(selectedKind)}?locator=${encodeURIComponent(selected!.locator)}`;
  target.innerHTML = `<div class="stack"><div class="pane-heading"><strong>Visual Artifacts</strong><span data-status aria-live="polite"></span></div>
    <div class="editor-actions"><button data-create="page">Create Page</button><button data-create="component">Create Platform Component</button><button data-create="form-dataset">Create Form from Dataset</button><button data-create="form">Create blank Form</button><select aria-label="Visual Artifact" data-artifacts><option value="">Select an artifact</option></select></div>
    <div data-work hidden><div class="editor-actions"><button data-undo>Undo</button><button data-redo>Redo</button><button data-save>Save Now</button><button data-repair>Advanced source repair save</button><button data-reload>Reload / discard editor changes</button><button data-recover>Download editor recovery</button><button data-delete>Delete artifact</button><button data-preview>Open/Refresh saved Preview</button><span data-preview-status role="status" aria-live="polite"></span><button type="button" data-protected-preview hidden>Open protected Preview</button><a data-protected-preview-link target="_blank" rel="noopener" hidden>View protected Preview</a><span data-protected-preview-status role="status" aria-live="polite"></span><button data-change-shell>Change Page Shell</button><button data-add-region>Add Region</button><button data-remove-node>Remove selected node</button></div>
    <p class="note">Saved Design Preview displays saved content. Save changes before opening it. Fixture demonstration is a separate testing facility; restricted Saved Preview readiness does not control Design Preview.</p><section data-main-content aria-label="Page main content" hidden></section><div data-diagnostics></div><div class="builder-layout" style="grid-template-columns:minmax(180px,1fr) minmax(220px,2fr)"><div class="stack"><strong>Structure</strong><select data-nodes size="8" aria-label="Visual node"></select>
    <label>Insert into selected container, or artifact root<select data-insert aria-label="Insert element"></select></label><p class="note">Choose an item here, then click Insert selected item. The navigation list inspects component definitions.</p><button data-add>Insert selected item</button><button data-root>Select artifact root</button><button data-move="up">Move layout item up</button><button data-move="down">Move layout item down</button><button data-duplicate-section>Duplicate section</button><div data-inspector></div></div>
    <div class="stack"><label>Source file<select data-file aria-label="Visual source file">${['source', 'css', 'metadata', 'fixtures', 'code'].map(name => `<option>${name}</option>`).join('')}</select></label><textarea data-source aria-label="Visual source" class="source-editor" spellcheck="false"></textarea><p class="note">Use the authoring controls for public settings, bindings, slots and events. Advanced source is preserved. Design preview does not persist data or run custom functions.</p></div></div><div data-preview-host></div></div></div>`;
  const find = <T extends HTMLElement>(selector: string) => target.querySelector<T>(selector)!;
  const status = (message: string) => { find('[data-status]').textContent = message; options.onStateChange?.(); };
  const safe = (run: () => Promise<void> | void) => async () => { if (disposed || !active) return; operations++; try { await run(); } catch (error) { status(error instanceof Error ? error.message : String(error)); } finally { operations--; options.onStateChange?.(); } };
  find('[data-create="page"]').insertAdjacentHTML('afterend', '<button data-create="shell">Create Shell</button>');
  find('[data-change-shell]').insertAdjacentHTML('afterend', '<button data-enable-composition>Set up shared website</button>');
  find('[data-enable-composition]').addEventListener('click', safe(async () => {
    if (dirty() || conflict) throw new Error('Save or recover changes before setting up the website.');
    const shellId = await chooseNamedValue('Shared website Shell', workspace.shells.filter(shell => shell.metadata && !shell.diagnostics.some(d => d.severity === 'error')).map(shell => ({ value: shell.metadata!.artifactId, label: shell.metadata!.displayName })));
    if (!shellId) return;
    const source = await request<{ hash: string }>(`${base}/composition-source?path=app.settings.json`);
    await request(`${base}/composition`, { method: 'POST', body: JSON.stringify({ shellId, expectedHash: source.hash }) });
    status('Shared website enabled. Use Change Page Shell to adopt each saved Page.');
    document.dispatchEvent(new Event('ui-platform-workspace-change'));
  }));
  find('[data-add-region]').insertAdjacentHTML('afterend', '<button data-place-menu>Place Application Menu</button>');
  find('[data-place-menu]').addEventListener('click', safe(async () => {
    const composition = await request<import('@ui-platform/visual-artifacts').CompositionDefinition>(`${base}/composition`);
    const menuId = await chooseNamedValue('Application Menu', composition.menus.map(menu => ({ value: menu.menuId, label: menu.name }))); if (!menuId || !active || disposed) return;
    if (!composition.menus.some(menu => menu.menuId === menuId)) throw new Error('Choose an Application Menu.');
    const wrapperId = `node_${crypto.randomUUID()}`, nodeId = `node_${crypto.randomUUID()}`, ids = [wrapperId, nodeId];
    files.source = insertNode(files.source, 'nav', undefined, selection.nodeId || undefined, () => ids.shift()!);
    files.source = setNodeAttribute(files.source, nodeId, 'data-uip-menu', menuId);
    files.source = setNodeAttribute(files.source, nodeId, 'aria-label', composition.menus.find(menu => menu.menuId === menuId)!.name);
    find<HTMLTextAreaElement>('[data-source]').value = files[role]; changed();
  }));
  let regionDialogOpen = false;
  find('[data-add-region]').addEventListener('click', safe(async () => {
    if (regionDialogOpen || !copy || options.canEdit?.() === false) return;
    const openingCopy = copy, openingSource = files.source, kind = selectedKind;
    const shellId = kind === 'page' ? workingMetadata().shellId : undefined;
    const shell = shellId ? workspace.shells.find(item => item.metadata?.artifactId === shellId) : undefined;
    const used = new Set(regions(files.source).map(region => region.regionId));
    const choices = shellId ? shell ? regions(shell.files.source).map(region => ({ id: region.regionId, name: region.displayName, used: used.has(region.regionId) })) : []
      : recommendedRegionIds.map(id => ({ id, name: id, used: used.has(id) }));
    regionDialogOpen = true;
    try { await openRegionDialog(target.ownerDocument, choices, kind !== 'page' || !shellId, (id, name) => {
      if (disposed || !active || copy !== openingCopy || selectedKind !== kind || files.source !== openingSource || options.canEdit?.() === false) throw new Error('The Page changed or editing access ended. Close this dialog and try again.');
      addRegion(id, name);
      status('Region added. Save the Page to keep your changes.');
    }); } finally { regionDialogOpen = false; }
  }));
  function addRegion(id: string, name: string): void {
    const shell = selectedKind === 'page' ? workspace.shells.find(shell => shell.metadata?.artifactId === workingMetadata().shellId) : undefined;
    if (selectedKind === 'page' && workingMetadata().shellId && (!shell || !regions(shell.files.source).some(region => region.regionId === id))) throw new Error('Choose an available Region from the Page Shell.');
    if (!name.trim()) throw new Error('Enter a Region display name.');
    if (regions(files.source).some(region => region.regionId === id)) throw new Error('Region already exists.');
    const nodeId = `node_${crypto.randomUUID()}`;
    const candidate = files.source + `\n<section class="uip-layout-item" data-uip-node="${nodeId}" data-uip-region="${esc(id)}" data-uip-region-name="${esc(name)}"></section>\n`;
    regions(candidate); files.source = candidate; selectAfterEdit(nodeId);
    find<HTMLTextAreaElement>('[data-source]').value = files[role]; changed();
  }
  let organized: ReturnType<typeof mountPageEditingLayout> | undefined;
  const canvasLocation = target.ownerDocument.location;
  const canvasEnabled = canvasDevelopmentEnabled(import.meta.env.DEV, appKey, canvasLocation);
  let canvas: ReturnType<typeof createAuthoringCanvas> | undefined;
  const canvasAdmission = canvasEnabled && options.verifyCanvasAuthority
    ? createCanvasAdmission(options.verifyCanvasAuthority,()=>canvas?.refresh()) : undefined;
  function admitCanvas() {
    if (!canvasAdmission) return;
    queueMicrotask(() => {
      if (canvas && active && !disposed && !target.hidden && target.isConnected && !copy?.lifecycle.suspended &&
          document.visibilityState === 'visible' && selectedKind === 'page' &&
          canvasPageMatches(originalCardContextKey, savedCardContextKey(readCardContext()), selected?.metadata?.artifactId, readCardContext()?.page.id)) canvasAdmission.start();
    });
  }
  if (canvasAdmission) target.addEventListener('uib-workspace-editor-attached',admitCanvas);
  function authoringSnapshot(): AuthoringSnapshot | undefined {
    if (!canvasAdmission?.valid() || !active || disposed || target.hidden || !target.isConnected || document.visibilityState !== 'visible' ||
        !copy || copy.lifecycle.suspended || selectedKind !== 'page') return;
    const admission = readCardContext();
    const authority = savedCardContextKey(admission);
    const artifactId = selected?.metadata?.artifactId;
    if (!canvasPageMatches(originalCardContextKey, authority, artifactId, admission?.page.id)) return;
    const metadata = parseMetadata(files.metadata).metadata;
    if (!metadata || metadata.artifactId !== artifactId || metadata.kind !== 'page') return;
    let canAddRegion = false;
    try { canAddRegion = options.canEdit?.() !== false && regions(files.source).length === 0; } catch { /* Invalid source must be repaired before structured editing. */ }
    return { key:JSON.stringify([authority, artifactId, copy.lifecycle.generation, canAddRegion]), source:files.source,
      metadata:files.metadata, css:files.css, artifactId, partial:!!metadata.shellId, canAddRegion,
      forms: workspace.components.filter(bundle => bundle.metadata?.kind === 'component' && bundle.metadata.form && !bundle.diagnostics.some(issue => issue.severity === 'error')).map(bundle => ({ metadata: bundle.metadata!, source: bundle.files.source })),
      components: workspace.packages.filter(pkg => !pkg.activationIssues?.length).map(pkg => ({
        id:pkg.id, name:pkg.name ?? pkg.tagName, tagName:pkg.tagName,
        definition:pkg.definition, presentation:pkg.presentation,
      })) };
  }
  let dependencyFinding = '';
  type SourceNode = ReturnType<typeof parseSource>['nodes'][number];
  let parsedSource: { source: string; result: ReturnType<typeof parseSource> } | undefined;
  function readStructure() {
    if (parsedSource?.source !== files.source) parsedSource = { source: files.source, result: parseSource(files.source) };
    const { result } = parsedSource;
    if (selection.update(files.source, result.nodes)) invalidateCard('SELECTION_CHANGED', true);
    return result;
  }
  function selectAfterEdit(id: string) {
    readStructure();
    selection.select(id);
  }
  function selectedSourceNode(parsed: ReturnType<typeof parseSource>) {
    return parsed.nodes.find((_, index) => selection.keyAt(index) === selection.nodeId);
  }
  function insertionRefusal(node?: SourceNode): string {
    if (options.canEdit?.() === false) return 'This Page is read-only.';
    if (selection.nodeId && (!node || node.manual)) return 'Select a managed Section or container to insert content.';
    if (selectedKind === 'page' && workingMetadata().shellId) {
      let region = node;
      while (region && !region.attributes['data-uip-region']) region = region.parent;
      if (!region) return 'Select an existing Page-owned Region or a container inside it.';
    }
    if (!node) return '';
    const ref = node.attributes['data-uip-component'];
    if (ref) {
      const slots = workspace.components.find(item => item.metadata?.componentId === ref)?.metadata?.public?.slots ??
        workspace.packages.find(item => item.id === ref)?.definition?.runtime.slots.map(slot => slot.name);
      return slots?.length ? '' : 'This Component has no public insertion slots. Select its surrounding Section to insert another item.';
    }
    return new Set(['section','div','main','aside','article','header','footer','nav','li']).has(node.tag)
      ? '' : 'Select a Section or container. This element cannot contain a new layout item.';
  }
  function friendlyName(value: string): string {
    const text = value.replace(/^uib-(?:forms-)?/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ');
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  function structureLabel(node: SourceNode): string {
    const component = node.attributes['data-uip-component'];
    const template = document.createElement('template');
    if (!node.children.length && !component) template.innerHTML = files.source.slice(node.openEnd,node.closeStart);
    const text = (template.content.textContent ?? '').replace(/\s+/g,' ').trim();
    const name = node.attributes['data-uip-region-name'] ??
      (node.tag === 'div' && node.attributes['aria-label'] === 'Repeater' ? 'Repeater' : undefined) ??
      workspace.components.find(item => item.metadata?.componentId === component)?.metadata?.displayName ??
      (component ? friendlyName(workspace.packages.find(item => item.id === component)?.name ?? node.tag) : undefined) ??
      (/^h[1-6]$/.test(node.tag) ? 'Heading ' + node.tag[1] : node.tag === 'section' ? 'Section' : node.tag);
    return text ? name + ' — ' + text : name;
  }
  function structureIcon(node: SourceNode): string {
    if (node.attributes['data-uip-component']) return 'workspace-shape-component';
    if (node.attributes['data-uip-region']) return 'workspace-shape-region';
    if (/^h[1-6]$/.test(node.tag)) return 'workspace-shape-heading';
    if (node.tag === 'section' || node.tag === 'div') return 'workspace-shape-section';
    return 'workspace-shape-text';
  }
  function refreshStructureRows(parsed: ReturnType<typeof parseSource>) {
    if (!organized) return;
    const keys = new Map<SourceNode,string>();
    parsed.nodes.forEach((node,index) => {
      const key = selection.keyAt(index);
      keys.set(node,key);
    });
    const current = selectedSourceNode(parsed);
    const selected = isWrapper(current?.parent) ? current?.parent : current;
    const siblings = selected ? parsed.nodes.filter(item => item.parent === selected.parent) : [];
    const index = selected ? siblings.indexOf(selected) : -1;
    const canEdit = options.canEdit?.() !== false;
    const managed = canEdit && !!current?.id && !selection.nodeId.startsWith('manual:') && !current.manual && !parsed.diagnostics.some(d => d.severity === 'error');
    const eligible = (item?: SourceNode) => !!item?.id && !item.manual;
    let duplicate = false;
    if (managed && selectedKind === 'page' && current?.tag === 'section') {
      try { duplicateSection(files,current.id!,workspace.packages); duplicate = true; } catch { /* Explain eligibility through the authoritative command if invoked. */ }
    }
    const component = current?.attributes['data-uip-component'];
    const openDefinition = component && options.onDefinition &&
      workspace.components.some(item => item.metadata?.componentId === component)
      ? () => { status('Opening the reusable Component definition…'); options.onDefinition!(component); } : undefined;
    organized.structure(parsed.nodes.map(node => ({id:keys.get(node)!,parent:node.parent ? keys.get(node.parent) : '',label:structureLabel(node),icon:structureIcon(node)})),
      selection.nodeId, {up:managed && index>0 && eligible(siblings[index-1]),down:managed && index>=0 && eligible(siblings[index+1]),
        into:managed && selectedKind === 'page', duplicate,remove:managed}, openDefinition, insertionRefusal(current));
  }
  const pageConfiguration = new Map<string,{state?:string;query?:number}>();
  const componentSlots = (ref: string): readonly string[] => workspace.components.find(item => item.metadata?.componentId === ref)?.metadata?.public?.slots ??
    workspace.packages.find(item => item.id === ref)?.definition?.runtime.slots.map(slot => slot.name) ?? [];
  function movePlacement(id: string, targetId: string, position: 'before'|'after'|'inside', slot = 'default') {
    if (!authoringSnapshot() || options.canEdit?.() === false || selectedKind !== 'page') throw new Error('This Page is not available for editing.');
    const parsed = parseSource(files.source), sourceNode = parsed.nodes.find(node => node.id === id), destination = parsed.nodes.find(node => node.id === targetId);
    if (!sourceNode || !destination) throw new Error('Choose managed Page elements.');
    const hasRegion = (node?: SourceNode) => { while (node && !node.attributes['data-uip-region']) node = node.parent; return !!node; };
    if (workingMetadata().shellId && (!hasRegion(sourceNode) || !hasRegion(destination))) throw new Error('Choose Page-owned Regions.');
    const candidate = placeManagedNode(files.source,id,targetId,position,componentSlots,slot);
    if (candidate === files.source) return;
    files.source = candidate; selectAfterEdit(id); find<HTMLTextAreaElement>('[data-source]').value = files[role]; changed();
    status('Placement updated. Save to keep your changes.');
  }
  target.addEventListener('uib-organize-page-editor', () => {
    if (!organized) {
      organized = mountPageEditingLayout(target, selectStructureNode, () => { void moveIntoContainer(); }, (id,destination,position) => {
        try { movePlacement(id,destination,position); } catch (error) { status(error instanceof Error ? error.message : String(error)); }
      });
      if (canvasEnabled) {
        canvas = createAuthoringCanvas(target.ownerDocument,authoringSnapshot,{
          capture:()=>selection.captureProjection(),
          resolve:(stamp,nodeId)=>selection.resolveProjectedNode(stamp,nodeId),
          selected:()=>selection.nodeId,
          identify:()=>target.querySelector('[data-inspected-item]')?.getAttribute('title') || 'Selected element',
          select:selectStructureNode,
          addRegion: () => find<HTMLButtonElement>('[data-add-region]').click(),
          drop: (kind,value,targetId,position) => {
            try {
              if (!authoringSnapshot() || options.canEdit?.() === false || selectedKind !== 'page') throw new Error('This Page is not available for editing.');
              const parsed = parseSource(files.source);
              const targetNode = parsed.nodes.find(node => node.id === targetId);
              if (!targetNode || targetNode.manual) throw new Error('Choose a managed Page element.');
              let region = targetNode;
              while (region && !region.attributes['data-uip-region']) region = region.parent!;
              if (workingMetadata().shellId && !region) throw new Error('Choose a Page-owned Region.');
              let candidate: string, selectedId: string;
              if (kind === 'node') {
                if (value !== selection.nodeId) throw new Error('Select the element before moving it.');
                movePlacement(value,targetId,position); return;
              } else {
                const choice = find<HTMLSelectElement>('[data-insert]');
                if (!Array.from(choice.options).some(option => option.value === value && !option.disabled)) throw new Error('This component is not available.');
                const sibling = isWrapper(targetNode.parent) ? targetNode.parent! : targetNode;
                const parent = position === 'inside' ? targetNode : sibling.parent;
                const parentRef = parent?.attributes['data-uip-component'];
                const slots = workspace.components.find(item => item.metadata?.componentId === parentRef)?.metadata?.public?.slots ??
                  workspace.packages.find(item => item.id === parentRef)?.definition?.runtime.slots.map(slot => slot.name);
                if (!parent?.id || parent.manual || (parentRef ? !slots?.includes('default') : !['section','div','main','aside','article','header','footer','nav','li'].includes(parent.tag))) throw new Error('Choose a Page-owned container with an available default slot.');
                const [type,...parts] = value.split(':'), ref = parts.join(':');
                const pkg = workspace.packages.find(item => item.id === ref);
                const tag = type === 'template' && ref === 'repeater' ? 'div' : type === 'html' ? ref : type === 'package' ? pkg?.tagName : type === 'component' ? 'uip-component' : undefined;
                if (!tag) throw new Error('This component is not available.');
                const ids = [`node_${crypto.randomUUID()}`,`node_${crypto.randomUUID()}`]; selectedId = ids[1];
                candidate = insertNode(files.source,tag,type === 'html' || type === 'template' ? undefined : ref,parent.id,()=>ids.shift()!,parentRef ? '' : undefined);
                if (type === 'template' && ref === 'repeater') candidate = setNodeAttribute(candidate,selectedId,'aria-label','Repeater');
                if (ref === '@ui-base/ui:uib-heading') { const inserted = parseSource(candidate).nodes.find(item => item.id === selectedId); if (inserted) candidate = candidate.slice(0,inserted.openEnd)+'Heading'+candidate.slice(inserted.closeStart); }
                if (position !== 'inside') candidate = placeManagedNode(candidate,selectedId,targetId,position,componentSlots);
              }
              if (candidate === files.source) return;
              files.source = candidate; selectAfterEdit(selectedId); find<HTMLTextAreaElement>('[data-source]').value = files[role]; changed();
              status('Placement updated. Save to keep your changes.');
            } catch (error) { status(error instanceof Error ? error.message : String(error)); }
          },
        });
        organized.addAuthoringCanvas(canvas.host);
        admitCanvas();
      }
    }
    renderStructure();
  });
  async function moveIntoContainer() {
    try {
      if (!authoringSnapshot() || options.canEdit?.() === false || selectedKind !== 'page') throw new Error('This Page is not available for editing.');
      const source = files.source, id = selection.nodeId, originalCopy = copy;
      const choices = parseSource(source).nodes.filter(node => node.id && !node.manual).flatMap(node => {
        const ref = node.attributes['data-uip-component'];
        const names = ref ? componentSlots(ref) : ['default'];
        return names.flatMap(slot => { try { placeManagedNode(source,id,node.id!,'inside',componentSlots,slot); return [{value:JSON.stringify([node.id,slot]),label:structureLabel(node)+(ref ? ' — '+slot+' slot' : '')}]; } catch { return []; } });
      });
      if (!choices.length) throw new Error('No eligible Page-owned containers are available.');
      const destination = await chooseNamedValue('Move into container',choices);
      if (!destination || source !== files.source || copy !== originalCopy || id !== selection.nodeId || !authoringSnapshot() || options.canEdit?.() === false) return;
      const [targetId,slot] = JSON.parse(destination) as [string,string]; movePlacement(id,targetId,'inside',slot);
    } catch (error) { status(error instanceof Error ? error.message : String(error)); }
  }
  function renderMainContent(): void {
    dependencyFinding = '';
    const host = find<HTMLElement>('[data-main-content]'); host.replaceChildren();
    host.hidden = selectedKind !== 'page' || !workingMetadata().shellId;
    if (host.hidden) return;
    const pageRegions = () => {
      const owned = regions(files.source).filter(region => region.nodeId);
      for (const region of owned) {
        const action = document.createElement('button');
        action.type='button';
        action.dataset.structureSelect=region.nodeId;
        action.textContent = 'Select ' + region.displayName;
        action.onclick = () => {
          selection.select(region.nodeId!);
          renderStructure();
          organized?.focusStructure(selection.nodeId);
        };
        host.append(action);
      }
    };
    try {
      const shells = workspace.shells.filter(shell => shell.metadata?.artifactId === workingMetadata().shellId);
      if (!shells.length) throw new Error('The assigned Shell is unavailable in this editor. It may be outside your presentation access or absent from the workspace.');
      if (shells.length > 1) throw new Error('Multiple available Shells share the assigned identity.');
      if (shells[0].diagnostics.some(d => d.severity === 'error')) throw new Error('The assigned Shell contains validation errors. Review it in the Shell editor.');
      const region = mainContentRegion(shells[0].files.source);
      const owned = regions(files.source).find(item => item.regionId === region.regionId);
      const label = region.displayName === region.regionId ? 'Main content' : region.displayName;
      const note = document.createElement('p'); note.textContent = `${label}: ${owned ? 'This Page uses Page-specific main content.' : 'This Page inherits the shared Shell default main content. No Page override exists.'}`; host.append(note);
      const button = document.createElement('button'); button.textContent = owned ? 'Edit Page-specific main content' : 'Create Page-specific main content';
      button.addEventListener('click', safe(() => {
        const current = mainContentRegion(shells[0].files.source);
        const existing = regions(files.source).find(item => item.regionId === current.regionId);
        if (existing) { if (!existing.nodeId) throw new Error('The Page content area needs a managed identity. Repair source first.'); selection.select(existing.nodeId); renderStructure(); }
        else addRegion(current.regionId, label);
        if (organized) organized.focusStructure(selection.nodeId); else find<HTMLSelectElement>('[data-nodes]').focus();
      })); host.append(button);
      if (!owned) {
        const useDefault = document.createElement('button'); useDefault.textContent = 'Use shared Shell default main content';
        useDefault.addEventListener('click', () => status('Using shared default main content. No Page override has been created.')); host.append(useDefault);
      }
      const guidance = document.createElement('p'); guidance.textContent = owned ? 'Add a Heading, Paragraph or Link here. Select an element in Structure to edit it.' : 'Creating Page-specific content replaces the inherited default in this area. The shared Shell is preserved.'; host.append(guidance);
      for (const [tag, label] of [['h1', 'Heading'], ['p', 'Paragraph'], ['a', 'Link']]) {
        const add = document.createElement('button'); add.textContent = `Add ${label}`; add.disabled = !owned?.nodeId;
        add.addEventListener('click', safe(() => {
          const current = regions(files.source).find(item => item.regionId === region.regionId);
          if (!current?.nodeId) throw new Error('Choose Page-specific main content first.');
          selection.select(current.nodeId); find<HTMLSelectElement>('[data-insert]').value = `html:${tag}`; find<HTMLButtonElement>('[data-add]').click();
        })); host.append(add);
      }
    } catch (error) { dependencyFinding = error instanceof Error ? error.message : String(error); host.textContent = dependencyFinding;
      if (organized) pageRegions();
    }
  }
  find('[data-remove-node]').addEventListener('click', safe(async () => {
    const nodeId = selection.nodeId, originalCopy = copy, source = files.source;
    const node = parseSource(source).nodes.find(node => node.id === nodeId);
    if (!node) throw new Error('Select a Page-owned or Shell-owned node.');
    const message = 'Remove selected node and its children? Removing a Page Region restores the Shell default; keeping an empty Region suppresses it.';
    const confirmed = organized ? await organized.confirmRemoval(message) : confirm(message);
    if (!active || disposed || target.hidden || copy !== originalCopy || selection.nodeId !== nodeId || files.source !== source) return;
    if (!confirmed) { if (organized) { organized.focusStructure(nodeId); status('Removal canceled.'); } return; }
    files.source = selectedKind === 'page' ? removeManagedNode(source, nodeId) : source.slice(0, node.start) + source.slice(node.end);
    readStructure();
    find<HTMLTextAreaElement>('[data-source]').value = files[role];
    changed();
    if (organized) { organized.focusStructure(selection.nodeId); status('Removed element. Save to keep your changes.'); }
  }));
  find('[data-change-shell]').addEventListener('click', safe(async () => {
    if (dirty() || conflict) throw new Error('Save or recover changes before changing Shell.');
    const shellId = await chooseNamedValue('Page Shell', workspace.shells.filter(shell => shell.metadata).map(shell => ({ value: shell.metadata!.artifactId, label: shell.metadata!.displayName }))); if (!shellId) return;
    const shell = workspace.shells.find(shell => shell.metadata?.artifactId === shellId); if (!shell) throw new Error('Shell is missing.');
    const available = regions(shell.files.source).map(region => region.regionId), decisions: Record<string, string | null> = {};
    for (const region of regions(files.source)) if (!available.includes(region.regionId)) {
      const mapping = prompt(`Map ${region.regionId} to one of:\n${available.join('\n')}\nType DISCARD to explicitly discard this Region. Cancel keeps the current Shell.`); if (mapping === null) return;
      decisions[region.regionId] = mapping === 'DISCARD' ? null : mapping;
    }
    const bundle = await request<ArtifactBundle>(`${base}/page-shell`, { method: 'POST', body: JSON.stringify({ locator: selected!.locator, shellId, decisions, expectedHash: hash }) });
    workspace = await request<Workspace>(`${base}/visual-artifacts`); open(bundle, 'page');
  }));
  function renderList(): void {
    const insert = find<HTMLSelectElement>('[data-insert]');
    const insertion = insert.value;
    find('[data-create="shell"]').hidden = false;
    const select = find<HTMLSelectElement>('[data-artifacts]');
    select.innerHTML = '<option value="">Select an artifact</option>' + [['Pages', workspace.pages], ['Shells', workspace.shells ?? []], ['Platform Components', workspace.components]].map(([label, items]) => `<optgroup label="${label}">${(items as ArtifactBundle[]).map(b => `<option value="${label === 'Pages' ? 'page' : label === 'Shells' ? 'shell' : 'component'}:${esc(b.locator)}">${esc(b.metadata?.displayName ?? b.locator)}${b.diagnostics.some(d => d.severity === 'error') ? ' (needs repair)' : ''}</option>`).join('')}</optgroup>`).join('');
    if (selected) select.value = `${selectedKind}:${selected.locator}`;
    find<HTMLSelectElement>('[data-insert]').innerHTML = '<optgroup label="Data presentation"><option value="template:repeater">Repeater</option></optgroup><optgroup label="HTML">' + ['section', 'header', 'nav', 'footer', 'div', 'article', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'a', 'button', 'img', 'ul', 'li', 'span', 'uip-slot'].map(tag => `<option value="html:${tag}">${/^h[1-6]$/.test(tag) ? headingLabels[Number(tag[1]) - 1] : tag}</option>`).join('') + '</optgroup><optgroup label="Package Components">' + workspace.packages.filter(p => !p.activationIssues?.length).map(p => `<option value="package:${esc(p.id)}">${esc(p.name ?? p.tagName)}</option>`).join('') + '</optgroup><optgroup label="Platform Components">' + workspace.components.filter(b => b.metadata && !b.diagnostics.some(d => d.severity === 'error')).map(b => `<option value="component:${esc(b.metadata!.componentId)}">${esc(b.metadata!.displayName)}</option>`).join('') + '</optgroup>';
    for (const option of Array.from(insert.querySelectorAll<HTMLOptionElement>('optgroup[label=\"Package Components\"] option'))) {
      const item = workspace.packages.find(pkg => `package:${pkg.id}` === option.value);
      if (item?.category) option.dataset.category = item.category;
    }
    if (Array.from(insert.options).some(option => option.value === insertion)) insert.value = insertion;
  }
  function workingMetadata(): ArtifactMetadata { const metadata = parseMetadata(files.metadata).metadata; if (!metadata) throw new Error('Repair metadata JSON first.'); return metadata; }
  function changeMetadata(change: (metadata: ArtifactMetadata) => void): void { const metadata = workingMetadata(); change(metadata); files.metadata = JSON.stringify(metadata, null, 2) + '\n'; changed(); }
  function paintState(): void {
    paintPreview();
    const lifecycle = copy?.lifecycle;
    conflict = lifecycle?.state === 'conflict'; saving = lifecycle?.state === 'saving';
    status(lifecycle ? [editingStatus(lifecycle.state, lifecycle.dirty), lifecycle.failure, lifecycle.notice].filter(Boolean).join(' · ') : 'Select an artifact');
    find<HTMLButtonElement>('[data-save]').disabled = conflict || !lifecycle?.dirty;
    find<HTMLButtonElement>('[data-undo]').disabled = !lifecycle?.canUndo;
    find<HTMLButtonElement>('[data-redo]').disabled = !lifecycle?.canRedo;
  }
  function changed(group?: string, preserveInspector = false): void {
    selection.invalidateProjection();
    invalidateCard('SOURCE_CHANGED');
    if (copy && JSON.stringify(files) !== JSON.stringify(copy.lifecycle.current)) { copy.saveRequest = transport.capture(); copy.lifecycle.edit(files, group); }
    paintState(); if (role !== 'source') find<HTMLTextAreaElement>('[data-source]').value = files[role];
    try { renderStructure(preserveInspector); } catch { status('Invalid local source retained. Repair source before using structured controls.'); }
  }
  function renderStructure(preserveInspector = false): void {
    const parsed = readStructure();
    const selector = find<HTMLSelectElement>('[data-nodes]');
    const shell = selectedKind === 'page' ? workspace.shells?.find(shell => shell.metadata?.artifactId === workingMetadata().shellId) : undefined;
    const label = (n: typeof parsed.nodes[number]): string => {
      let depth = 0; for (let parent = n.parent; parent; parent = parent.parent) depth++;
      const heading = parsed.nodes.find(child => child.start >= n.openEnd && child.end <= n.closeStart && /^h[1-6]$/.test(child.tag));
      const text = (item: typeof n) => { const template = document.createElement('template'); template.innerHTML = files.source.slice(item.openEnd, item.closeStart); return template.content.textContent ?? ''; };
      const summary = (n.attributes.heading || n.attributes.alt || (heading ? text(heading) : text(n))).replace(/\s+/g, ' ').trim().slice(0, 60);
      const componentId = n.attributes['data-uip-component'];
      const name = n.attributes['data-uip-region-name'] || (n.tag === 'div' && n.attributes['aria-label'] === 'Repeater' ? 'Repeater' : '') || workspace.components.find(item => item.metadata?.componentId === componentId)?.metadata?.displayName ||
        workspace.packages.find(item => item.id === componentId)?.name || n.tag;
      return '\u00a0\u00a0'.repeat(depth) + name + (summary ? ` — ${summary}` : '') + (!n.id || n.manual ? ' (manual)' : '');
    };
    selector.innerHTML = (shell ? '<optgroup label="Shell context — locked; edit the Shell">' + parseSource(shell.files.source).nodes.filter(n => !n.attributes['data-uip-region']).map(n => `<option disabled>🔒 ${esc(n.attributes.heading || n.attributes.alt || n.tag)}</option>`).join('') + '</optgroup>' : '') + parsed.nodes.map((n, index) => `<option value="${esc(selection.keyAt(index))}" title="${esc(n.id ?? 'Unmanaged HTML')}">${esc(label(n))}</option>`).join('');
    selector.value = selection.nodeId;
    renderMainContent();
    renderEditorProblems(find('[data-diagnostics]'), {
      saved: selected?.diagnostics ?? [], local: parsed.diagnostics, dependency: dependencyFinding ? [{severity:'warning',message:dependencyFinding}] : [], revision: selected?.hash,
      targets: new Map(parsed.nodes.filter(n => n.id && !n.manual).map(n => [n.id!, label(n)])),
      select: id => {
        if (!parseSource(files.source).nodes.some(n => n.id === id && !n.manual) || ![...selector.options].some(o => o.value === id)) return false;
        organized?.showDesign(); selectStructureNode(id); if (organized) organized.focusStructure(id); else selector.focus(); return true;
      },
    });
    if (preserveInspector) { refreshStructureRows(parsed); canvas?.refreshParagraph(selection.nodeId); }
    else renderInspector(parsed);
  }
  function renderPageProperties(inspector: HTMLElement) {
      const metadata = workingMetadata();
      const configurationKey = selected?.locator ?? '';
      const configuration = pageConfiguration.get(configurationKey) ?? {};
      if (!pageConfiguration.has(configurationKey)) pageConfiguration.set(configurationKey,configuration);
      compositionAuthoring(inspector, { metadata, change: changeMetadata, organized: !!organized, configuration,
        draft: actionDrafts.get('') ?? (() => { const draft = {}; actionDrafts.set('', draft); return draft; })(), refresh: () => { if (active && !disposed) renderInspector(); },
        workflows: async () => (await request<import('../../shared/automation-service-contract.js').AutomationAuthoringCatalog>(`${base}/automation-catalog`)).workflows, datasets: () => request(`${base}/datasets/discovery`), error: cause => status(String(cause)) });
      if (selectedKind === 'page' && metadata.shellId) {
        const shells = workspace.shells.filter(shell=>shell.metadata?.artifactId === metadata.shellId);
        const shell = shells.length === 1 ? shells[0] : undefined;
        const note = document.createElement('p');
        note.textContent = shell ? 'Shell: '+shell.metadata!.displayName : 'Shell unavailable · see Problems';
        inspector.append(note);
        if (shell && options.onDefinition) {
          const open = document.createElement('button');
          open.type = 'button';
          open.textContent = 'Open Shell definition';
          open.addEventListener('click',safe(()=>options.onDefinition!(shell.metadata!.artifactId,'shell')));
          inspector.append(open);
        }
        const override = document.createElement('button'); override.textContent = 'Set Page Menu Item visibility / availability';
        override.addEventListener('click', safe(() => {
          const menuId = prompt('Application Menu ID:'); if (!menuId) return;
          const itemId = prompt('Existing Menu Item ID:'); if (!itemId) return;
          const setting = prompt('Override: hidden or disabled', 'hidden'); if (!setting || !['hidden', 'disabled'].includes(setting)) return;
          const value = prompt('true or false', 'true'); if (value !== 'true' && value !== 'false') return;
          changeMetadata(metadata => { metadata.menuOverrides ??= {}; const menu = metadata.menuOverrides[menuId] ??= {}; menu.items ??= {}; menu.items[itemId] ??= {}; Object.assign(menu.items[itemId], { [setting]: value === 'true' }); });
        })); override.dataset.authoringArea = 'navigation'; inspector.append(override);
        const local = document.createElement('button'); local.textContent = 'Add Page-local Menu Item';
        local.addEventListener('click', safe(() => {
          const menuId = prompt('Application Menu ID:'); if (!menuId) return;
          const label = prompt('Page-local item label:'); if (!label) return;
          const destination = prompt('Destination JSON:', '{"kind":"page","pageId":"' + metadata.artifactId + '"}'); if (!destination) return;
          const parentItemId = prompt('Parent Menu Item ID (empty for root):', ''); if (parentItemId === null) return;
          const item = { itemId: `local-${crypto.randomUUID()}`, label, destination: JSON.parse(destination) };
          changeMetadata(metadata => { metadata.menuOverrides ??= {}; const menu = metadata.menuOverrides[menuId] ??= {}; (menu.additions ??= []).push({ ...(parentItemId ? { parentItemId } : {}), item }); });
        })); local.dataset.navigationCreate = '';
        if (organized) {
          const navigation = document.createElement('section');
          navigation.dataset.authoringArea = 'navigation';
          navigation.className = 'page-navigation-config';
          const bar = document.createElement('header'), name = document.createElement('h3');
          name.textContent = 'Page-local menu configuration';
          bar.append(name,local,override); navigation.append(bar);
          const entries = Object.values(metadata.menuOverrides ?? {});
          const additions = entries.flatMap(entry => entry.additions ?? []);
          const hiddenCount = entries.reduce((total,entry) => total + Object.values(entry.items ?? {}).filter(item => item.hidden).length,0);
          const disabledCount = entries.reduce((total,entry) => total + Object.values(entry.items ?? {}).filter(item => item.disabled).length,0);
          const list = document.createElement('ul');
          for (const {item} of additions) {
            const row = document.createElement('li'); row.textContent = item.label; list.append(row);
          }
          const summary = document.createElement('p');
          summary.textContent = additions.length + ' local items, ' + hiddenCount + ' visibility overrides, ' + disabledCount + ' availability overrides';
          navigation.append(summary,list); inspector.append(navigation);
        } else inspector.append(local);
      }
      if (metadata.form) {
        for (const [labelText, value, change] of [
          ['Dataset target', metadata.form.datasetId, (m: ArtifactMetadata, v: string) => { m.form!.datasetId = v; }],
          ['Submit service', metadata.form.submit.service, (m: ArtifactMetadata, v: string) => { m.form!.submit.service = v; }],
          ['Read service', metadata.form.submit.readService, (m: ArtifactMetadata, v: string) => { m.form!.submit.readService = v; }],
          ['Default mode', metadata.modes!.default, (m: ArtifactMetadata, v: string) => { m.modes!.default = v; m.modes!.overrides[v] ??= {}; m.public!.properties.mode.default = v; }],
        ] as Array<[string, string, (m: ArtifactMetadata, v: string) => void]>) {
          const label = document.createElement('label'); label.textContent = labelText;
          const input = document.createElement('input'); input.value = value; input.setAttribute('aria-label', labelText);
          input.addEventListener('change', safe(() => changeMetadata(m => change(m, input.value)))); label.append(input); inspector.append(label);
        }
        const addMode = document.createElement('button'); addMode.textContent = 'Add mode';
        addMode.addEventListener('click', safe(() => { const name = prompt('Mode name:'); if (name) changeMetadata(m => { m.modes!.overrides[name] ??= {}; }); })); inspector.append(addMode);
      }
  }
  function renderInspector(parsed = readStructure()): void {
    const inspector = find<HTMLElement>('[data-inspector]');
    const node = selectedSourceNode(parsed);
    renderSelectedProperties(parsed);
    if (!organized) return;
    const page = document.createElement('div');
    if (selection.nodeId) renderPageProperties(page);
    const manual = selection.nodeId.startsWith('manual:');
    const kind = !node ? 'Page root' : manual ? 'Manual element' :
      node.attributes['data-uip-component'] ? 'Component' :
      node.attributes['data-uip-region'] ? 'Region' :
      /^h[1-6]$/.test(node.tag) ? 'Heading ' + node.tag[1] :
      node.tag === 'p' ? 'Paragraph' : node.tag[0].toUpperCase() + node.tag.slice(1);
    if (node?.id && !manual) {
      const identifier = document.createElement('p');
      identifier.dataset.inspectorGroup = 'advanced';
      identifier.textContent = 'Element ID · ' + node.id;
      inspector.append(identifier);
    }
    organized.update(workingMetadata().displayName, {
      label: node ? structureLabel(node).slice(0, 120) : workingMetadata().displayName, kind, nodeId: selection.nodeId,
    }, inspector, page, dependencyFinding);
    refreshStructureRows(parsed);
    canvas?.refresh();
  }
  function renderSelectedProperties(parsed: ReturnType<typeof parseSource>): void {
    const inspector = find<HTMLElement>('[data-inspector]');
    const node = selectedSourceNode(parsed);
    inspector.innerHTML = '';
    const definitionId = node?.attributes['data-uip-component'];
    const sharedDefinition = definitionId && workspace.components.find(component => component.metadata?.componentId === definitionId);
    if (definitionId && sharedDefinition && options.onDefinition) {
      const edit = document.createElement('button');
      edit.type = 'button';
      const isForm = sharedDefinition.metadata?.capabilities?.includes('form') || !!sharedDefinition.metadata?.form;
      edit.textContent = organized ? (isForm ? 'Edit shared Form' : 'Edit shared Component') : 'Edit Definition';
      edit.title = 'Open the shared definition; changes affect every use.';
      edit.onclick = () => options.onDefinition!(definitionId);
      inspector.append(edit);
      if (organized) {
        const note = document.createElement('p');
        note.textContent = 'Settings below apply to this instance. Editing the shared definition affects every use.';
        inspector.append(note);
      }
    }
    if (!node) { renderPageProperties(inspector); return; }
    if (node.manual || selection.nodeId.startsWith('manual:')) {
      const note = document.createElement('p');
      note.textContent = 'This element is outside managed editing. Use Source for manual markup.';
      inspector.append(note);
      return;
    }
    if (selectedKind === 'page') {
      try {
        appearanceTarget(files.source, selection.nodeId, !!workingMetadata().shellId);
        const original = { copy, node: selection.nodeId, source: files.source, css: files.css, metadata: files.metadata, app: options.applicationKey?.(), selection: cardSelectionGeneration, editing: copy?.lifecycle.generation, context: savedCardContextKey(readCardContext()) };
        const current = () => !disposed && active && !target.hidden && target.isConnected && !copy?.lifecycle.suspended && copy === original.copy && selection.nodeId === original.node && files.source === original.source && files.css === original.css && files.metadata === original.metadata && cardSelectionGeneration === original.selection && copy?.lifecycle.generation === original.editing && savedCardContextKey(readCardContext()) === original.context && options.applicationKey?.() === original.app;
        appearanceControls(inspector, selection.nodeId, readAppearance(files.css, selection.nodeId), (property, value) => { void safe(async () => {
          if (!current()) throw new Error('Selection or source changed. Reselect the HTML element before styling.');
          let sharedCss = '';
          if (workingMetadata().shellId) {
            const definition = await request<import('@ui-platform/visual-artifacts').CompositionDefinition>(`${base}/composition`);
            if (!current()) throw new Error('Selection, Application or editor session changed. Reselect before styling.');
            const shells = definition?.shells.filter(shell => shell.metadata.artifactId === workingMetadata().shellId) ?? [];
            if (shells.length !== 1) throw new Error('The shared Shell is missing or ambiguous.');
            const allowed = new Set(regions(shells[0].source).map(region => region.regionId));
            if (regions(files.source).some(region => !allowed.has(region.regionId))) throw new Error('Page Region membership needs repair before styling.');
            sharedCss = definition.siteCss + '\n' + shells[0].css;
          }
          const next = changeAppearance(files.css, files.source, original.node, !!workingMetadata().shellId, property, value, sharedCss);
          if (!current()) throw new Error('Selection or source changed. Reopen Appearance.');
          if (next !== files.css) { files.css = next; find<HTMLTextAreaElement>('[data-source]').value = files[role]; changed(); }
        })(); });
      } catch (error) {
        if (!node.attributes['data-uip-component']) { const note = document.createElement('p'); note.dataset.inspectorGroup = 'advanced'; note.textContent = `Appearance unavailable: ${error instanceof Error ? error.message : String(error)}`; inspector.append(note); }
      }
    }
    if (selectedKind === 'page' && !workingMetadata().shellId && isPageRootSection(node)) {
      const label = document.createElement('label'); label.textContent = 'Anchor ID';
      const input = document.createElement('input'); input.setAttribute('aria-label', 'Anchor ID'); input.value = node.attributes.id ?? ''; input.placeholder = 'features';
      input.addEventListener('change', safe(() => { files.source = input.value ? setNodeAttribute(files.source, selection.nodeId, 'id', input.value, 'page') : removeNodeAttribute(files.source, selection.nodeId, 'id', 'page'); find<HTMLTextAreaElement>('[data-source]').value = files[role]; changed(); }));
      label.append(input); inspector.append(label);
    }
    if (/^h[1-6]$/.test(node.tag) && !node.attributes['data-uip-component']) {
      const label = document.createElement('label'); label.textContent = 'Heading level';
      const select = document.createElement('select'); select.setAttribute('aria-label', 'Heading level');
      headingLabels.forEach((text, index) => select.add(new Option(text, `h${index + 1}`))); select.value = node.tag;
      select.addEventListener('change', safe(() => { files.source = setHeadingLevel(files.source, selection.nodeId, select.value); find<HTMLTextAreaElement>('[data-source]').value = files[role]; changed(); }));
      label.append(select); inspector.append(label);
    }
    for (const name of node.tag === 'a' ? ['href'] : node.tag === 'img' ? ['src', 'alt'] : []) {
      const label = document.createElement('label'); label.textContent = name === 'href' ? 'Link destination (href)' : name === 'src' ? 'Image source (src)' : 'Alternative text (alt)';
      const input = document.createElement('input'); input.value = Object.entries(node.attributes).find(([key]) => key.toLowerCase() === name)?.[1] ?? ''; input.setAttribute('aria-label', label.textContent);
      const setValue = (value: string) => { const next = setNodeAttribute(files.source, selection.nodeId, name, value, selectedKind); if (selectedKind === 'page' && name === 'href') validatePageLinks(files.source, next, workspace.pageLinks ?? workspace.pages, { allowComposed: !!workingMetadata().shellId }); files.source = next; input.value = value; find<HTMLTextAreaElement>('[data-source]').value = files[role]; changed(); };
      input.addEventListener('change', safe(() => setValue(input.value)));
      label.append(input); inspector.append(label);
      if (name === 'src' && !node.attributes['data-uip-branding']) {
        const choose = document.createElement('button'); choose.textContent = 'Choose Application image';
        choose.addEventListener('click', safe(async () => {
          const original = { copy, source: files.source, metadata: files.metadata, node: selection.nodeId, kind: selectedKind, application: options.applicationKey?.(), epoch: cardEpoch };
          const current = () => !disposed && active && !target.hidden && target.isConnected && !copy?.lifecycle.suspended && !conflict && copy === original.copy && selectedKind === original.kind && selection.nodeId === original.node && files.source === original.source && files.metadata === original.metadata && cardEpoch === original.epoch && options.applicationKey?.() === original.application;
          const assetRequest = options.captureAssetRequest?.() ?? transport.capture();
          const path = await chooseApplicationImage(base, assetRequest, current);
          if (!path) return;
          if (!current()) throw new Error('Image selection changed. Reopen Choose Application image.');
          setValue(path);
        })); inspector.append(choose);
      }
      if (name === 'href' && selectedKind === 'page') {
        const destination = document.createElement('select'); destination.setAttribute('aria-label', 'Saved Page destination'); destination.add(new Option('Choose a saved Page', ''));
        const linkPages = workspace.pageLinks ?? workspace.pages;
        for (const page of linkPages) if (isPlainPageRoute(page.metadata?.route) && (!page.metadata?.shellId || !!workingMetadata().shellId && !!page.metadata.routeId && workspace.shells.filter(shell => shell.metadata?.artifactId === page.metadata!.shellId && !shell.diagnostics.some(d => d.severity === 'error')).length === 1) && !page.diagnostics.some(d => d.severity === 'error') && linkPages.filter(p => p.metadata?.route === page.metadata!.route).length === 1) destination.add(new Option(`${page.metadata.displayName} — ${page.metadata.route}`, page.metadata.route));
        destination.value = input.value; destination.addEventListener('change', safe(() => { if (destination.value) setValue(destination.value); })); inspector.append(destination);
      }
    }
    const classLabel = document.createElement('label'); classLabel.dataset.inspectorGroup = 'advanced'; classLabel.textContent = 'CSS classes'; const classInput = document.createElement('input'); classInput.value = node.attributes.class ?? '';
    classInput.addEventListener('change', safe(() => { files.source = setNodeAttribute(files.source, selection.nodeId, 'class', classInput.value); find<HTMLTextAreaElement>('[data-source]').value = files[role]; changed(); })); classLabel.append(classInput); inspector.append(classLabel);
    if (selectedKind === 'shell' && ['img', 'strong', 'span', 'p', 'h1', 'h2', 'h3'].includes(node.tag)) {
      const label = document.createElement('label'); label.textContent = 'Application branding'; const select = document.createElement('select');
      select.setAttribute('aria-label', 'Application branding');
      for (const key of ['', ...(node.tag === 'img' ? ['primaryLogo', 'secondaryLogo', 'favicon'] : ['applicationName', 'shortName'])]) select.add(new Option(key || 'No branding binding', key));
      select.value = node.attributes['data-uip-branding'] ?? '';
      select.onchange = safe(() => { files.source = setNodeAttribute(files.source, selection.nodeId, 'data-uip-branding', select.value); find<HTMLTextAreaElement>('[data-source]').value = files[role]; changed(); }); label.append(select); inspector.append(label);
    }
    if (node.attributes['data-uip-region']) {
      const label = document.createElement('label'); label.textContent = 'Region display name (stable ID unchanged)';
      const input = document.createElement('input'); input.value = node.attributes['data-uip-region-name'] ?? node.attributes['data-uip-region'];
      input.addEventListener('change', safe(() => { files.source = setNodeAttribute(files.source, selection.nodeId, 'data-uip-region-name', input.value); find<HTMLTextAreaElement>('[data-source]').value = files[role]; changed(); })); label.append(input); inspector.append(label);
    }
    const field = workingMetadata().form?.fields.find(f => f.node === selection.nodeId);
    if (field) {
      const mode = document.createElement('select'); mode.setAttribute('aria-label', 'Field override mode');
      for (const name of ['base', ...Object.keys(workingMetadata().modes!.overrides)]) { const option = document.createElement('option'); option.textContent = name; mode.append(option); }
      inspector.append(mode);
      for (const key of ['label', 'help', 'visible', 'editable', 'required'] as const) {
        const label = document.createElement('label'); label.textContent = `Field ${key}`;
        const input = document.createElement('input'); input.type = ['visible', 'editable', 'required'].includes(key) ? 'checkbox' : 'text';
        const refresh = () => { const m = workingMetadata(); const value = mode.value === 'base' ? field[key] : m.modes!.overrides[mode.value][field.node]?.[key] ?? field[key]; input.value = String(value ?? ''); input.checked = value !== false && (key !== 'required' || Boolean(value)); };
        refresh(); mode.addEventListener('change', refresh); input.setAttribute('aria-label', `Field ${key}`);
        input.addEventListener('change', safe(() => changeMetadata(m => {
          const target = mode.value === 'base' ? m.form!.fields.find(f => f.id === field.id)! : (m.modes!.overrides[mode.value][field.node] ??= {});
          Object.assign(target, { [key]: input.type === 'checkbox' ? input.checked : input.value });
        }))); label.append(input); inspector.append(label);
      }
    }
    const pkg = workspace.packages.find(p => p.id === node.attributes['data-uip-component']);
    const component = workspace.components.find(c => c.metadata?.componentId === node.attributes['data-uip-component']);
    const contracts = pkg?.definition?.builder.settings ?? (pkg ? legacyPackageSettingContracts(pkg) : component?.metadata?.public?.properties ?? {});
    let settings: Record<string, unknown>;
    try { settings = pkg ? readNodeSettings(files.source, selection.nodeId, pkg.definition, contracts) : JSON.parse(node.attributes['data-uip-settings'] ?? '{}'); } catch { inspector.textContent = 'Repair settings/source before editing properties.'; return; }
    const writeSetting = (key: string, value: unknown) => {
      settings[key] = value;
      if (pkg) files.source = setNodeSetting(files.source, selection.nodeId, key, value, pkg.definition, contracts);
      else files.source = setNodeAttribute(files.source, selection.nodeId, 'data-uip-settings', JSON.stringify(settings));
    };
    if (pkg && !pkg.definition) {
      inspector.append(Object.assign(document.createElement('p'), { textContent: 'Legacy package metadata: only declared attributes/properties are configurable. Typed public slots/events are unavailable unless explicitly declared.' }));
      const unavailable = Object.keys(pkg.presentation?.settings ?? {}).filter(key => !contracts[key]);
      if (unavailable.length) inspector.append(Object.assign(document.createElement('p'), { textContent: `No declared direct instance mapping: ${unavailable.join(', ')}. These presentation record fields are unavailable here; no attribute conversion is inferred.` }));
      for (const key of new Set([...(pkg.attributes ?? []), ...(pkg.properties ?? [])])) {
        if (contracts[key]) continue;
        const label = document.createElement('label'); label.textContent = key; const input = document.createElement('input'); input.setAttribute('aria-label', `Setting ${key}`); input.value = String(settings[key] ?? node.attributes[key] ?? '');
        input.onchange = safe(() => { settings[key] = input.value; files.source = setNodeAttribute(files.source, selection.nodeId, 'data-uip-settings', JSON.stringify(settings)); changed(); }); label.append(input); inspector.append(label);
      }
    }
    for (const [key, contract] of Object.entries(contracts)) {
      const packageSetting = pkg?.definition?.builder.settings[key];
      if (packageSetting?.binding?.kind === 'event') {
        inspector.append(Object.assign(document.createElement('p'), { textContent: `${key}: registered handler selection is unavailable in this host. Use the declared public event action controls.` })); continue;
      }
      if (packageSetting?.visibleWhen && (settings[packageSetting.visibleWhen.setting] ?? contracts[packageSetting.visibleWhen.setting]?.default) !== packageSetting.visibleWhen.equals) continue;
      if (contract.type === 'object' || contract.type === 'array') {
        valueControls(inspector, `Setting ${key}`, settings[key] ?? contract.default ?? (contract.type === 'array' ? [] : {}), value => {
          writeSetting(key, value); find<HTMLTextAreaElement>('[data-source]').value = files[role]; changed();
        }); continue;
      }
      const values = key === 'mode' && component?.metadata?.modes ? Object.keys(component.metadata.modes.overrides) : contract.enum;
      if (contract.type === 'string' && !values && !contract.format && packageSetting?.binding?.kind !== 'slot') {
        const control = document.createElement('uib-forms-textbox') as HTMLElement & { value: string };
        control.setAttribute('label', friendlyName(key)); control.setAttribute('value', String(settings[key] ?? contract.default ?? ''));
        const editingCopy = copy, editingNode = selection.nodeId;
        control.addEventListener('uib-forms-textbox-change', safe(() => {
          if (copy !== editingCopy || selection.nodeId !== editingNode) throw new Error('Reselect the component before editing.');
          writeSetting(key, control.value); find<HTMLTextAreaElement>('[data-source]').value = files[role];
          const changesVisibleControls = Object.values(pkg?.definition?.builder.settings ?? {}).some(item => item.visibleWhen?.setting === key);
          changed(`setting:${editingNode}:${key}`, !changesVisibleControls);
        })); inspector.append(control);
        const attribute = packageSetting?.binding?.kind === 'attribute' ? packageSetting.binding.name : pkg && !pkg.definition && /^[a-z][a-z0-9-]*$/.test(key) ? key : undefined;
        if (contract.default !== undefined || (attribute && !contract.required)) {
          const reset = document.createElement('button'); reset.type = 'button'; reset.textContent = 'Reset ' + friendlyName(key);
          reset.addEventListener('click', safe(() => {
            if (copy !== editingCopy || selection.nodeId !== editingNode) throw new Error('Reselect the component before editing.');
            if (contract.default !== undefined) writeSetting(key,contract.default);
            else if (attribute) {
              files.source = removeNodeAttribute(files.source,editingNode,attribute);
              const current = parseSource(files.source).nodes.find(item => item.id === editingNode);
              const stored = JSON.parse(current?.attributes['data-uip-settings'] ?? '{}'); delete stored[key];
              files.source = Object.keys(stored).length ? setNodeAttribute(files.source,editingNode,'data-uip-settings',JSON.stringify(stored)) : removeNodeAttribute(files.source,editingNode,'data-uip-settings');
            }
            find<HTMLTextAreaElement>('[data-source]').value = files[role]; changed();
          })); inspector.append(reset);
        }
        continue;
      }
      const label = document.createElement('label'); label.textContent = friendlyName(key);
      const input = values ? document.createElement('select') : packageSetting?.binding?.kind === 'slot' && packageSetting.binding.content === 'text' ? document.createElement('textarea') : document.createElement('input');
      if (input instanceof HTMLSelectElement) { if (settings[key] === undefined && contract.default === undefined) { const option = document.createElement('option'); option.value = ''; option.textContent = 'Component default'; option.disabled = true; input.append(option); } values!.forEach(value => { const option = document.createElement('option'); option.value = JSON.stringify(value); option.textContent = String(value); input.append(option); }); }
      if (input instanceof HTMLInputElement) input.type = contract.type === 'boolean' ? 'checkbox' : contract.type === 'number' ? 'number' : 'text';
      const value = settings[key] ?? contract.default;
      if (input instanceof HTMLSelectElement) input.value = value === undefined ? '' : JSON.stringify(value);
      else if (input instanceof HTMLInputElement && input.type === 'checkbox') input.checked = Boolean(value);
      else input.value = typeof value === 'object' ? JSON.stringify(value) : String(value ?? '');
      input.setAttribute('aria-label', `Setting ${key}`);
      input.addEventListener('change', safe(() => {
        writeSetting(key, input instanceof HTMLSelectElement ? JSON.parse(input.value) : input instanceof HTMLInputElement && input.type === 'checkbox' ? input.checked : input.type === 'number' ? Number(input.value) : ['object', 'array'].includes(contract.type) ? JSON.parse(input.value) : input.value);
        // Reset mode-specific settings exactly as the installed Definition requires.
        if (packageSetting?.binding?.kind === 'mode') for (const [name, item] of Object.entries(pkg?.definition?.builder.settings ?? {})) if (item.visibleWhen && (settings[item.visibleWhen.setting] ?? pkg!.definition!.builder.settings[item.visibleWhen.setting].default) !== item.visibleWhen.equals) writeSetting(name, item.default);
        find<HTMLTextAreaElement>('[data-source]').value = files[role]; changed();
      }));
      label.append(input); inspector.append(label);
      const attribute = packageSetting?.binding?.kind === 'attribute' ? packageSetting.binding.name : pkg && !pkg.definition && /^[a-z][a-z0-9-]*$/.test(key) ? key : undefined;
      if (contract.default !== undefined || (attribute && !contract.required)) {
        const reset = document.createElement('button'); reset.type = 'button'; reset.textContent = 'Reset ' + friendlyName(key);
        reset.addEventListener('click', safe(() => {
          if (contract.default !== undefined) writeSetting(key, contract.default);
          else if (attribute) {
            files.source = removeNodeAttribute(files.source, selection.nodeId, attribute);
            const current = parseSource(files.source).nodes.find(item => item.id === selection.nodeId);
            const stored = JSON.parse(current?.attributes['data-uip-settings'] ?? '{}');
            delete stored[key];
            files.source = Object.keys(stored).length ? setNodeAttribute(files.source, selection.nodeId, 'data-uip-settings', JSON.stringify(stored)) : removeNodeAttribute(files.source, selection.nodeId, 'data-uip-settings');
          }
          find<HTMLTextAreaElement>('[data-source]').value = files[role]; changed();
        })); inspector.append(reset);
      }
      if (contract.type === 'string' && contract.format === 'image-url' && !values) {
        const choose = document.createElement('button'); choose.textContent = `Choose Application image for ${key}`;
        choose.addEventListener('click', safe(async () => {
          const original = { copy, source: files.source, metadata: files.metadata, node: selection.nodeId, kind: selectedKind, application: options.applicationKey?.(), selection: cardSelectionGeneration };
          const current = () => !disposed && active && !target.hidden && target.isConnected && !copy?.lifecycle.suspended && !conflict && copy === original.copy && selectedKind === original.kind && selection.nodeId === original.node && files.source === original.source && files.metadata === original.metadata && cardSelectionGeneration === original.selection && options.applicationKey?.() === original.application;
          const path = await chooseApplicationImage(base, options.captureAssetRequest?.() ?? transport.capture(), current);
          if (!path) return;
          if (!current()) throw new Error('Selection changed. Reopen the image chooser.');
          writeSetting(key, path); input.value = path;
          find<HTMLTextAreaElement>('[data-source]').value = files[role]; changed();
        }));
        inspector.append(choose);
      }
    }
    if (node.attributes['data-uip-component'] === '@ui-base/ui:uib-heading' && node.tag === 'uib-heading' && !node.children.length) {
      const label = document.createElement('label'); label.textContent = 'Heading text';
      const input = document.createElement('input'); input.setAttribute('aria-label','Heading text');
      const text = document.createElement('template'); text.innerHTML = files.source.slice(node.openEnd,node.closeStart); input.value = text.content.textContent ?? '';
      const originalCopy = copy, originalNode = selection.nodeId;
      input.addEventListener('change', safe(() => {
        if (copy !== originalCopy || selection.nodeId !== originalNode) throw new Error('Reselect the Heading before editing its text.');
        const matches = parseSource(files.source).nodes.filter(item => item.id === originalNode);
        const current = matches.length === 1 ? matches[0] : undefined;
        if (!current || current.manual || current.children.length || current.tag !== 'uib-heading' || current.attributes['data-uip-component'] !== '@ui-base/ui:uib-heading') throw new Error('Heading is no longer editable.');
        files.source = files.source.slice(0,current.openEnd) + esc(input.value) + files.source.slice(current.closeStart);
        find<HTMLTextAreaElement>('[data-source]').value = files[role]; changed();
      })); label.append(input); inspector.append(label);
    }
    // Only paragraphs consisting of unowned inline markup may be edited as a unit.
    // Managed descendants and attributes must never be discarded by the sanitizer.
    const inlineTags = new Set(['a','abbr','b','br','code','em','i','small','span','strong','sub','sup','u']);
    const descendants = parsed.nodes.filter(item => item.start >= node.openEnd && item.end <= node.closeStart);
    const inlineEligible = node.tag === 'p' && !node.attributes['data-uip-component'] &&
      descendants.every(item => !item.id && inlineTags.has(item.tag) &&
        Object.keys(item.attributes).every(name => item.tag === 'a' && ['href','target','rel'].includes(name)));
    if (inlineEligible) {
      const control = document.createElement('uib-forms-rich-text') as HTMLElement & {value: string};
      control.setAttribute('content-mode', 'inline'); control.setAttribute('label', 'Paragraph text');
      control.style.setProperty('--uib-forms-rich-text-min-height','6rem');
      const currentHtml = files.source.slice(node.openEnd,node.closeStart);
      const sanitized = sanitizeInlineRichTextHtml(currentHtml, document);
      const normalized = document.createElement('template'); normalized.innerHTML = currentHtml;
      if (sanitized !== normalized.innerHTML) {
        const note = document.createElement('p'); note.textContent = 'This paragraph contains formatting or attributes that require Source editing to preserve them.'; inspector.append(note);
      } else {
        control.setAttribute('value',currentHtml);
        const textCopy = copy, textNodeId = selection.nodeId;
        control.addEventListener('input', (event: Event) => { void safe(() => {
          if (!(event instanceof CustomEvent) || typeof event.detail?.newValue !== 'string') return;
          if (copy !== textCopy || selection.nodeId !== textNodeId) throw new Error('Reselect the Paragraph before editing.');
          const sourceNodes = parseSource(files.source).nodes;
          const matches = sourceNodes.filter(item => item.id === textNodeId);
          const current = matches.length === 1 ? matches[0] : undefined;
          if (!current || current.manual || current.tag !== 'p' || current.attributes['data-uip-component']) throw new Error('Paragraph is no longer editable.');
          const children = sourceNodes.filter(item => item.start >= current.openEnd && item.end <= current.closeStart);
          if (children.some(item => item.id || !inlineTags.has(item.tag))) throw new Error('Paragraph contains managed or block content.');
          const html = sanitizeInlineRichTextHtml(event.detail.newValue, document);
          files.source = files.source.slice(0,current.openEnd) + html + files.source.slice(current.closeStart);
          find<HTMLTextAreaElement>('[data-source]').value = files[role]; changed('paragraph:' + textNodeId, true);
        })(); });
        inspector.append(control);
      }
    }
    if (node.tag !== 'p' && !node.attributes['data-uip-component'] && !isWrapper(node) && !node.children.length) {
      const label = document.createElement('label'); label.textContent = 'Text content'; const input = document.createElement('input'); input.value = files.source.slice(node.openEnd, node.closeStart);
      const textCopy = copy, textNodeId = selection.nodeId;
      input.addEventListener('change', safe(() => {
        if (copy !== textCopy || selection.nodeId !== textNodeId) throw new Error('Text selection changed. Reselect the element before editing text.');
        // A destination/property change may have rebuilt the inspector before blur.
        // Resolve offsets against the current source, never its rendered snapshot.
        const currentNodes = parseSource(files.source).nodes.filter(item => item.id === textNodeId);
        const currentNode = currentNodes.length === 1 ? currentNodes[0] : undefined;
        if (!currentNode || currentNode.manual || currentNode.children.length || currentNode.attributes['data-uip-component'] || isWrapper(currentNode)) throw new Error('Reselect a managed leaf before editing text.');
        files.source = files.source.slice(0, currentNode.openEnd) + esc(input.value) + files.source.slice(currentNode.closeStart);
        find<HTMLTextAreaElement>('[data-source]').value = files[role]; changed();
      })); label.append(input); inspector.append(label);
    }
    let slotChild = node, ancestor = node.parent;
    while (ancestor && !ancestor.attributes['data-uip-component']) { slotChild = ancestor; ancestor = ancestor.parent; }
    const parentComponent = workspace.components.find(item => item.metadata?.componentId === ancestor?.attributes['data-uip-component']);
    const parentPackage = workspace.packages.find(item => item.id === ancestor?.attributes['data-uip-component']);
    const slots = component?.metadata?.public?.slots ?? pkg?.definition?.runtime.slots.map(slot => slot.name) ?? pkg?.slots;
    const parentSlots = parentComponent?.metadata?.public?.slots ?? parentPackage?.definition?.runtime.slots.map(slot => slot.name) ?? parentPackage?.slots;
    let repeatAncestor = node.parent;
    const repeaters = workingMetadata().repeaters ?? [];
    while (repeatAncestor && !repeaters.some(item => item.node === repeatAncestor!.id)) repeatAncestor = repeatAncestor.parent;
    const enclosingRepeater = repeaters.find(item => item.node === repeatAncestor?.id);
    const resultState = typeof enclosingRepeater?.collection === 'string' ? /^local\.([A-Za-z]\w*)\.rows$/.exec(enclosingRepeater.collection)?.[1] : undefined;
    compositionAuthoring(inspector, {
      metadata: workingMetadata(), node: selection.nodeId, change: changeMetadata, slots,
      dataGrid: definitionId === '@ui-base/ui:uib-data-grid',
      ...(enclosingRepeater && resultState ? { repeatScope: { item: enclosingRepeater.item, resultState, repeaterNode: enclosingRepeater.node } } : {}),
      draft: actionDrafts.get(selection.nodeId) ?? (() => { const draft = {}; actionDrafts.set(selection.nodeId, draft); return draft; })(), refresh: () => { if (active && !disposed) renderInspector(); },
      bindingTargets: component ? Object.keys(contracts).map(key => `property:${key}`) : pkg?.definition ? Object.keys(contracts).filter(key => contracts[key] && pkg.definition!.builder.settings[key].binding?.kind !== 'event').map(key => `setting:${key}`) : pkg ? [...new Set([...(pkg.attributes ?? []), ...Object.keys(contracts)])].map(key => `attribute:${key}`) : ['text', 'attribute:href', 'attribute:aria-label', 'property:disabled'],
      fieldBindingTargets: component ? Object.keys(contracts).filter(key => contracts[key]?.type === 'string').map(key => `property:${key}`) : pkg?.definition ? Object.keys(contracts).filter(key => contracts[key]?.type === 'string' && pkg.definition!.builder.settings[key].binding?.kind !== 'event').map(key => `setting:${key}`) : pkg ? [] : ['text', 'attribute:aria-label'],
      formTargets: parsed.nodes.filter(item => item.id && workspace.components.some(bundle => bundle.metadata?.form && bundle.metadata.componentId === item.attributes['data-uip-component'])).map(item => ({ id: item.id!, label: structureLabel(item) + ' (' + item.id + ')' })),
      events: component ? Object.keys(component.metadata!.public?.events ?? {}) : pkg ? Object.keys(pkg.definition?.runtime.events ?? {}).concat(pkg.events ?? []) : ['click', 'change', 'input', 'submit'],
      ...(parentSlots && slotChild.id ? { slot: { value: slotChild.attributes.slot || (parentPackage ? 'default' : ''), choices: parentSlots, change: value => { files.source = setNodeAttribute(files.source, slotChild.id!, 'slot', parentPackage && value === 'default' ? '' : value); changed(); } } } : {}),
      workflows: async () => (await request<import('../../shared/automation-service-contract.js').AutomationAuthoringCatalog>(`${base}/automation-catalog`)).workflows, datasets: () => request(`${base}/datasets/discovery`), error: cause => status(String(cause)),
    });
    if (node.tag === 'uip-slot') {
      const label = document.createElement('label'); label.textContent = 'Public slot outlet'; const slot = document.createElement('select'); slot.setAttribute('aria-label', 'Public slot outlet');
      for (const name of workingMetadata().public?.slots ?? []) slot.add(new Option(name, name)); slot.value = node.attributes.name ?? '';
      slot.onchange = safe(() => { files.source = setNodeAttribute(files.source, selection.nodeId, 'name', slot.value); changed(); }); label.append(slot); inspector.append(label);
    }
    const wrapper = isWrapper(node) ? node : isWrapper(node.parent) ? node.parent : undefined;
    if (!wrapper?.id) { inspector.insertAdjacentHTML('beforeend', '<p class="note">Layout is manual for this node.</p>'); return; }
    const layoutSelection = selection.nodeId, layoutSource = files.source, layoutWrapper = wrapper.id!;
    layoutControls(inspector, layoutWrapper, selection.nodeId, workingMetadata, (breakpoint, updates) => { void safe(() => {
      if (selection.nodeId !== layoutSelection || files.source !== layoutSource || !inspector.isConnected) throw new Error('Layout selection changed. Reselect its wrapper.');
      const currentNodes = parseSource(files.source).nodes.filter(item => item.id === layoutSelection);
      if (currentNodes.length !== 1 || currentNodes[0].manual) throw new Error('Select one managed layout target.');
      if (selectedKind === 'page' && workingMetadata().shellId) {
        let parent: typeof node | undefined = currentNodes[0]; while (parent && !parent.attributes['data-uip-region']) parent = parent.parent;
        if (!parent) throw new Error('Select layout inside a Page-owned Region.');
      }
      changeMetadata(m => { m.layout ??= {}; m.layout[layoutWrapper] ??= {}; m.layout[layoutWrapper][breakpoint] ??= {}; const values = m.layout[layoutWrapper][breakpoint] as Record<string, string>;
        for (const [key, value] of Object.entries(updates)) { if (value) values[key] = value; else delete values[key]; }
      });
    })(); }, layoutViewports.get(layoutWrapper), viewport => layoutViewports.set(layoutWrapper, viewport));
  }
  function open(bundle: ArtifactBundle, kind: 'page' | 'component' | 'shell', replace = false): void {
    canvasAdmission?.stop();
    canvas?.invalidate();
    invalidateCard('SOURCE_CHANGED');
    bundle = structuredClone(bundle);
    const key = `${kind}:${bundle.locator}`;
    let retained = copies.get(key);
    if (!retained) {
      const record = { bundle, kind, lifecycle: undefined! as EditingLifecycle<ArtifactFiles>, saveRequest: undefined as SourceRequest | undefined, selection: new WorkingCopySelection() };
      record.lifecycle = new EditingLifecycle(bundle.files, async candidate => {
        assertNoConfiguredPasswordValue(candidate.source);
        const authorized = record.saveRequest;
        if (!authorized) throw new Error('The original authorized editing context is required.');
        const stamp = { record, epoch: cardEpoch, selection: cardSelectionGeneration, context: savedCardContextKey(readCardContext()), editing: record.lifecycle.generation };
        const saved = await authorized<ArtifactBundle>(`${base}/visual-${plural(record.kind)}?locator=${encodeURIComponent(record.bundle.locator)}`, { method: 'PUT', body: JSON.stringify({ mode: 'normal', files: candidate, expectedHash: record.bundle.hash }) });
        record.bundle = structuredClone(saved);
        if (!cardTerminal && stamp.epoch === cardEpoch && stamp.selection === cardSelectionGeneration && stamp.context === savedCardContextKey(readCardContext())) cardCompletion = stamp;
        return saved.files;
      });
      record.lifecycle.subscribe(() => {
        const completion = cardCompletion;
        const completed = copy === record && completion?.record === record && completion.epoch === cardEpoch &&
          completion.selection === cardSelectionGeneration && completion.context === savedCardContextKey(readCardContext()) &&
          completion.editing === record.lifecycle.generation && record.lifecycle.savedGeneration === record.lifecycle.generation &&
          !record.lifecycle.inFlight && !record.lifecycle.dirty && record.lifecycle.state === 'saved' && !record.lifecycle.failure;
        invalidateCard(record.lifecycle.suspended ? 'SUSPENDED' : record.lifecycle.state === 'saving' ? 'SAVE_PENDING' : record.lifecycle.failure ? 'SAVE_FAILED' : 'SOURCE_CHANGED');
        if (copy === record) {
          const changedSource = JSON.stringify(files) !== JSON.stringify(record.lifecycle.current);
          files = structuredClone(record.lifecycle.current); baseline = structuredClone(record.lifecycle.baseline); selected = record.bundle; hash = record.bundle.hash;
          if (changedSource) { selection.invalidateProjection(); find<HTMLTextAreaElement>('[data-source]').value = files[role]; try { renderStructure(); } catch { /* Invalid draft remains editable. */ } }
          paintState();
        } else options.onStateChange?.();
        if (completed) evaluateCard();
      });
      copies.set(key, record); retained = record;
    } else if (!retained.lifecycle.inFlight) {
      if (replace || bundle.hash !== retained.bundle.hash && !retained.lifecycle.dirty) { retained.bundle = bundle; retained.lifecycle.reset(bundle.files); }
      else if (bundle.hash !== retained.bundle.hash) retained.lifecycle.conflict();
    }
    copy = retained; selected = retained.bundle; selectedKind = kind; files = structuredClone(retained.lifecycle.current); baseline = structuredClone(retained.lifecycle.baseline); hash = retained.bundle.hash; conflict = retained.lifecycle.state === 'conflict'; selection.invalidateProjection(); selection = retained.selection; role = 'source';
    find('[data-work]').hidden = false; find<HTMLSelectElement>('[data-file]').value = role; find<HTMLTextAreaElement>('[data-source]').value = files.source;
    renderList(); changed();
    find('[data-change-shell]').hidden = kind !== 'page';
    find('[data-add-region]').hidden = kind === 'component' || kind === 'page' && !bundle.metadata?.shellId;
    find('[data-place-menu]').hidden = kind !== 'shell';

  }
  let selectionGeneration = 0;
  find('[data-artifacts]').addEventListener('change', safe(async () => {
    const generation = ++selectionGeneration;
    const [kind, ...path] = find<HTMLSelectElement>('[data-artifacts]').value.split(':');
    const locator = path.join(':'); if (!list(kind).some(bundle => bundle.locator === locator)) return;
    const bundle = await request<ArtifactBundle>(`${base}/visual-${plural(kind)}?locator=${encodeURIComponent(locator)}`);
    if (generation === selectionGeneration && active && !disposed) open(bundle, kind as 'page');
  }));
  target.querySelectorAll<HTMLButtonElement>('[data-create]').forEach(button => button.addEventListener('click', safe(async () => {
    if (dirty()) throw new Error('Save or recover editor changes before creating another artifact.');
    if (button.dataset.create!.startsWith('form')) {
      const creation = await chooseFormCreation(options.applicationKey?.() ?? appKey); if (!creation) return;
      const bundle = await request<ArtifactBundle>(`${base}/visual-components`, { method: 'POST', body: JSON.stringify(creation) });
      workspace = await request<Workspace>(`${base}/visual-artifacts`); open(bundle, 'component'); return;
    }
    const name = prompt('Artifact name (lowercase-with-hyphens):'); if (!name) return;
    const kind = button.dataset.create === 'page' ? 'page' : button.dataset.create === 'shell' ? 'shell' : 'component'; const route = kind === 'page' ? prompt('Page route:', `/${name}`) : undefined; if (route === null) return;
    const shellId = kind === 'page' && workspace.shells?.length ? prompt('Shell ID (leave empty for Application default):\n' + workspace.shells.map(shell => `${shell.metadata?.displayName}: ${shell.metadata?.artifactId}`).join('\n'), '') : undefined;
    if (shellId === null) return;
    const bundle = await request<ArtifactBundle>(`${base}/visual-${plural(kind)}`, { method: 'POST', body: JSON.stringify({ name, route, shellId }) });
    workspace = await request<Workspace>(`${base}/visual-artifacts`); open(bundle, kind);
  })));
  find('[data-file]').addEventListener('change', () => { role = find<HTMLSelectElement>('[data-file]').value as keyof ArtifactFiles; find<HTMLTextAreaElement>('[data-source]').value = files[role]; });
  find('[data-source]').addEventListener('input', () => { files[role] = find<HTMLTextAreaElement>('[data-source]').value; changed(`source:${role}`); });
  const structureSelector = find<HTMLSelectElement>('[data-nodes]');
  function selectStructureNode(id: string): void {
    if (!active || disposed || target.hidden || !target.isConnected || !selection.select(id)) return;
    const started = performance.now();
    invalidateCard('SELECTION_CHANGED', true);
    structureSelector.value = id;
    renderInspector();
    traceBuilder('structure-inspector-dom-ready', { duration: performance.now() - started });
    evaluateCard();
  }
  structureSelector.addEventListener('change', () => selectStructureNode(structureSelector.value));
  find('[data-root]').addEventListener('click', () => selectStructureNode(''));
  target.querySelectorAll<HTMLButtonElement>('[data-move]').forEach(button => button.addEventListener('click', safe(() => { const next=moveNode(files.source, selection.nodeId, button.dataset.move as 'up' | 'down'); if (next===files.source) throw new Error('No sibling in that direction.'); files.source=next; find<HTMLTextAreaElement>('[data-source]').value = files[role]; changed(); if (organized) status('Moved element '+button.dataset.move+'. Save to keep your changes.'); })));
  find('[data-duplicate-section]').addEventListener('click', safe(() => {
    if (selectedKind !== 'page') throw new Error('Duplicate section is available only for Page sections.');
    const result = duplicateSection(files, selection.nodeId, workspace.packages);
    files = result.files; selectAfterEdit(result.selectedNode);
    find<HTMLTextAreaElement>('[data-source]').value = files[role]; changed();
    if (organized) status('Duplicated section. Save to keep your changes.');
  }));
  find('[data-add]').addEventListener('click', safe(() => {
    if (selectedKind === 'page' && workingMetadata().shellId) {
      let container = parseSource(files.source).nodes.find(node => node.id === selection.nodeId);
      while (container && !container.attributes['data-uip-region']) container = container.parent;
      if (!container) throw new Error('Add or select a Page Region before inserting content. Fixed surrounding content belongs to the Shell.');
    }
    const parent = parseSource(files.source).nodes.find(node => node.id === selection.nodeId);
    if (organized) { const refusal = insertionRefusal(parent); if (refusal) throw new Error(refusal); }
    const choice = find<HTMLSelectElement>('[data-insert]');
    const [kind, ...rest] = choice.value.split(':'); const reference = rest.join(':');
    if (!reference) throw new Error('Choose an item to insert.');
    const pkg = workspace.packages.find(p => p.id === reference);
    const tag = kind === 'template' && reference === 'repeater' ? 'div' : kind === 'html' ? reference : kind === 'package' ? pkg!.tagName : 'uip-component';
    const ids = [`node_${crypto.randomUUID()}`, `node_${crypto.randomUUID()}`], childId = ids[1];
    const parentReference = parent?.attributes['data-uip-component'];
    const parentSlots = workspace.components.find(item => item.metadata?.componentId === parentReference)?.metadata?.public?.slots ?? workspace.packages.find(item => item.id === parentReference)?.definition?.runtime.slots.map(slot => slot.name);
    if (parentReference && !parentSlots?.length) throw new Error('This Component has no declared public insertion slots.');
    const slot = parentReference ? parentSlots![0] : undefined;
    files.source = insertNode(files.source, tag, kind === 'html' || kind === 'template' ? undefined : reference, selection.nodeId || undefined, () => ids.shift()!, workspace.packages.some(item => item.id === parentReference) && slot === 'default' ? '' : slot);
    if (kind === 'template' && reference === 'repeater') files.source = setNodeAttribute(files.source, childId, 'aria-label', 'Repeater');
    if (reference === '@ui-base/ui:uib-heading' && tag === 'uib-heading') {
      const inserted = parseSource(files.source).nodes.find(item => item.id === childId);
      if (inserted) files.source = files.source.slice(0,inserted.openEnd) + 'Heading' + files.source.slice(inserted.closeStart);
    }
    if (tag === 'uip-slot') files.source = setNodeAttribute(files.source, childId, 'name', workingMetadata().public?.slots[0] ?? '');
    selectAfterEdit(childId); find<HTMLTextAreaElement>('[data-source]').value = files[role]; changed();
    if (organized) status('Inserted ' + (choice.selectedOptions[0]?.textContent ?? tag) + '. Save to keep your changes.');
  }));
  find('[data-save]').addEventListener('click', safe(async () => {
    if (!copy) return; copy.saveRequest = transport.capture(); await copy.lifecycle.flush();
  }));
  for (const action of ['undo', 'redo'] as const) find(`[data-${action}]`).addEventListener('click', safe(() => { if (!copy) return; copy.saveRequest = transport.capture(); copy.lifecycle[action](); }));
  find('[data-repair]').addEventListener('click', safe(async () => {
    if (!copy || conflict || !confirm('Save this complete source candidate through Advanced Repair? Invalid source may block previews.')) return;
    const original = copy, authorized = transport.capture(); original.lifecycle.suspend(); find('[data-work]').inert = true;
    try {
      await original.lifecycle.inFlight;
      const saved = await authorized<ArtifactBundle>(url(), { method: 'PUT', body: JSON.stringify({ mode: 'repair', files: original.lifecycle.current, expectedHash: original.bundle.hash }) });
      original.bundle = saved; original.lifecycle.reset(saved.files);
    } finally { original.lifecycle.resume(); find('[data-work]').inert = false; }
  }));
  find('[data-reload]').addEventListener('click', safe(async () => {
    if (!copy || dirty() && !confirm('Discard editor changes and reload disk source?')) return;
    const original = copy, kind = selectedKind, section = role, authorized = transport.capture();
    find('[data-work]').inert = true; original.lifecycle.suspend();
    try {
      await original.lifecycle.inFlight;
      const saved = await authorized<ArtifactBundle>(`${base}/visual-${plural(kind)}?locator=${encodeURIComponent(original.bundle.locator)}`);
      if (copy === original) { open(saved, kind, true); role = section; find<HTMLSelectElement>('[data-file]').value = role; find<HTMLTextAreaElement>('[data-source]').value = files[role]; }
      else { original.bundle = saved; original.lifecycle.reset(saved.files); }
    } finally { original.lifecycle.resume(); find('[data-work]').inert = false; }
  }));
  find('[data-recover]').addEventListener('click', () => {
    const blob = URL.createObjectURL(new Blob([JSON.stringify({ locator: selected?.locator, files, originalHash: hash }, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = blob; link.download = 'visual-artifact-recovery.json'; link.click(); setTimeout(() => URL.revokeObjectURL(blob), 1000);
  });
  find('[data-delete]').addEventListener('click', safe(async () => {
    if (dirty() || conflict) throw new Error('Save or recover changes before deletion.'); if (!confirm('Move this artifact bundle to the Recycle Bin?')) return;
    await request(url(), { method: 'DELETE', body: JSON.stringify({ expectedHash: hash }) }); if (copy) { await copy.lifecycle.dispose(); copies.delete(`${selectedKind}:${selected!.locator}`); } copy = undefined; selected = undefined; find('[data-work]').hidden = true; workspace = await request<Workspace>(`${base}/visual-artifacts`); renderList(); status('Deleted');
  }));
  function protectedSelection() {
    const context = readCardContext(), metadata = copy?.bundle.metadata, lifecycle = copy?.lifecycle;
    if (!import.meta.env.DEV || !active || disposed || !target.isConnected || target.hidden || selectedKind !== 'page' ||
        !options.applicationId || !context || context.applicationId !== options.applicationId ||
        context.page.owner.id !== options.applicationId || savedCardContextKey(context) !== originalCardContextKey ||
        metadata?.kind !== 'page' || context.page.id !== metadata.artifactId || !metadata.route ||
        !/^\/(?:[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*)?$/.test(metadata.route) ||
        !lifecycle || lifecycle.dirty || lifecycle.inFlight || lifecycle.suspended || lifecycle.failure ||
        lifecycle.state === 'conflict' || lifecycle.state === 'error' ||
        !copy || copy.bundle.diagnostics.some(item => item.severity === 'error') ||
        !/^[a-f0-9]{64}$/.test(copy.bundle.hash) || copy.bundle.hash !== hash) return;
    const datasetId = savedProtectedDataset(metadata);
    const key = options.applicationKey?.() ?? appKey;
    if (!datasetId || key !== appKey) return;
    return { applicationId: context.applicationId, key, route: metadata.route, pageId: metadata.artifactId,
      savedHash: copy.bundle.hash, datasetId };
  }
  function clearProtectedPreview() {
    protectedAttempt = undefined;
    const link = target.querySelector<HTMLAnchorElement>('[data-protected-preview-link]');
    if (link) { link.hidden = true; link.removeAttribute('href'); }
    const feedback = target.querySelector('[data-protected-preview-status]');
    if (feedback) feedback.textContent = '';
    if (target.querySelector('[data-protected-preview]')) paintProtectedPreview();
  }
  function paintProtectedPreview() {
    const button = find<HTMLButtonElement>('[data-protected-preview]');
    button.hidden = !import.meta.env.DEV || !options.savedCardContext || selectedKind !== 'page';
    button.disabled = !!protectedAttempt?.busy || !protectedSelection();
  }
  find('[data-protected-preview]').addEventListener('click', () => {
    const selection = protectedSelection();
    if (!selection || protectedAttempt?.busy) return;
    clearProtectedPreview();
    const attempt = { busy: true };
    protectedAttempt = attempt;
    const current = () => protectedAttempt === attempt &&
      JSON.stringify(protectedSelection()) === JSON.stringify(selection);
    const feedback = find('[data-protected-preview-status]');
    feedback.textContent = 'Starting protected Preview.';
    paintProtectedPreview();
    void (async () => {
      // The artifact transport limits POST to Page Shell actions. Use the existing
      // session-bound transport for this fixed, separately authorized endpoint.
      let scoped: Awaited<ReturnType<typeof specializedTransport>> | undefined;
      try {
        scoped = await specializedTransport({ applicationId: selection.applicationId }, clearProtectedPreview);
        if (!current()) return;
        const { applicationId, key, route, pageId, savedHash, datasetId } = selection;
        const response = await scoped.request<{ url: string; applicationId: string; pageId: string; savedHash: string; datasetId: string }>(
          '/api/apps/' + encodeURIComponent(key) + '/preview',
          { method: 'POST', body: JSON.stringify({ pageId, savedHash, datasetId }) });
        if (!current()) return;
        if (response.applicationId !== applicationId || response.pageId !== pageId ||
            response.savedHash !== savedHash || response.datasetId !== datasetId) {
          throw new Error('Protected Preview returned a different Page, revision or Dataset.');
        }
        const address = protectedPreviewUrl(response.url, new URL(location.href), '/' + encodeURIComponent(key) + route);
        const link = find<HTMLAnchorElement>('[data-protected-preview-link]');
        link.href = address.href;
        link.hidden = false;
        feedback.textContent = 'Protected Preview is ready.';
      } catch (error) {
        if (current()) {
          const code = (error as { code?: string }).code;
          feedback.textContent = code === 'LOCAL_V1_PREVIEW_SOURCE_STALE' ? 'Saved Page changed. Reload it before opening protected Preview.'
            : code === 'LOCAL_V1_PREVIEW_DATASET_UNAVAILABLE' ? 'Connect the saved Page Dataset before opening protected Preview.'
            : 'Protected Preview could not be opened.';
        }
      } finally {
        scoped?.dispose();
        if (protectedAttempt === attempt) {
          attempt.busy = false;
          paintProtectedPreview();
        }
      }
    })();
  });
  async function showPreview(reveal = false): Promise<void> {
    if (!active || disposed) return;
    if (dirty() || conflict || copy?.lifecycle.failure || copy?.lifecycle.suspended) throw new Error(copy?.lifecycle.failure ?? 'Save source before previewing.');
    const host = find<HTMLElement>('[data-preview-host]');
    host.replaceChildren(); host.tabIndex = -1; host.setAttribute('aria-label', 'Saved Design Preview');
    previewSession = crypto.randomUUID(); previewDocument = ''; retiredPreviewDocuments.clear(); previewSequence = 0; previewPhase = 'loading'; previewError = ''; mountedPreview = undefined;
    host.dataset.savedRevision = '';
    const heading = document.createElement('h3'); heading.textContent = 'Saved Design Preview';
    const feedback = document.createElement('p'); feedback.setAttribute('role', 'status'); feedback.textContent = 'Loading saved design preview…';
    host.append(heading, feedback);
    if (organized) organized.showDesign();
    else find('[data-diagnostics]').before(host);
    preview?.remove(); preview = document.createElement('iframe'); preview.title = 'Nonpersisting Visual Artifact design preview'; preview.src = '/visual-preview.html'; preview.style.cssText = 'width:100%;min-height:500px;border:1px solid #ccc';
    if (!active || disposed || !preview) return;
    const frame = preview, previewApplicationKey = options.applicationKey?.() ?? appKey;
    const request = { type: 'uip-preview', design: true, locator: selected!.locator, kind: selectedKind, hash, appKey: previewApplicationKey, session: previewSession };
    frame.addEventListener('load', () => {
      if (!active || disposed || target.hidden || copy?.lifecycle.suspended || frame !== preview) return;
      // Every document load gets fresh admission; late replies from a retired
      // document cannot introduce an unseen document ID into the new session.
      previewSession = crypto.randomUUID(); previewDocument = ''; retiredPreviewDocuments.clear(); previewSequence = 0;
      previewPhase = 'loading'; mountedPreview = undefined; paintPreview();
      frame.contentWindow!.postMessage({ ...request, session: previewSession }, location.origin);
    });
    frame.addEventListener('error', () => { if (frame === preview) { previewPhase = 'blocked'; previewError = 'Design preview could not load. Refresh saved Preview.'; paintPreview(); } });
    host.append(preview); paintPreview();
    if (reveal) { host.scrollIntoView({ block: 'start' }); host.focus({ preventScroll: true }); }
  }
  const previewFeedback = (event: MessageEvent) => {
    if (disposed || !active || target.hidden || copy?.lifecycle.suspended || !preview || event.origin !== location.origin || event.source !== preview.contentWindow || event.data?.type !== 'uip-design-preview-state') return;
    const data = event.data;
    if (data.session !== previewSession || data.appKey !== (options.applicationKey?.() ?? appKey) || !Number.isSafeInteger(data.sequence) || typeof data.documentId !== 'string') return;
    if (data.documentId !== previewDocument) {
      if (retiredPreviewDocuments.has(data.documentId) || data.state !== 'loading' || data.sequence !== 1) return;
      if (previewDocument) retiredPreviewDocuments.add(previewDocument);
      previewDocument = data.documentId; previewSequence = 0;
    }
    if (data.sequence < previewSequence) return;
    if (data.sequence === previewSequence && previewPhase !== 'loading') return;
    if (!['loading', 'mounted', 'blocked'].includes(data.state)) return;
    if (data.state === 'mounted' && (typeof data.locator !== 'string' || typeof data.kind !== 'string' || !/^[a-f0-9]{64}$/.test(data.hash))) return;
    previewSequence = data.sequence; previewPhase = data.state;
    if (data.state === 'loading') mountedPreview = undefined;
    if (data.state === 'blocked') previewError = String(data.error ?? 'Saved Preview unavailable.');
    if (data.state === 'mounted') {
      mountedPreview = { locator: data.locator, kind: data.kind, hash: data.hash, name: String(data.name ?? data.locator), route: String(data.route ?? ''), savedHash: typeof data.savedHash === 'string' ? data.savedHash : undefined };
      const host = find<HTMLElement>('[data-preview-host]'); host.dataset.savedRevision = data.hash;
      host.querySelector('details')?.remove();
      const details = document.createElement('details'), summary = document.createElement('summary'); summary.textContent = 'Preview revision diagnostics'; details.append(summary, document.createTextNode(data.hash)); host.append(details);
    }
    paintPreview();
  };
  window.addEventListener('message', previewFeedback);
  find('[data-preview]').addEventListener('click', safe(async () => {
    const original = copy;
    if (original?.lifecycle.inFlight) await original.lifecycle.inFlight;
    if (copy !== original || disposed || !active) return;
    try { await showPreview(true); } catch (error) { previewPhase = 'blocked'; previewError = String(error); paintPreview(); throw error; }
  }));
  async function refresh(event?: Event): Promise<void> {
    if (event) invalidateCard('SOURCE_CHANGED');
    if (disposed || options.initial && !active) return;
    if (!target.isConnected) return;
    if (polling || saving || operations > 0) return; polling = true;
    try {
      const next = await request<Workspace>(`${base}/visual-artifacts`);
      if (disposed || options.initial && !active) return;
      const dependenciesChanged = JSON.stringify([workspace.shells, workspace.components].flat().map(bundle => bundle?.hash)) !== JSON.stringify([next.shells, next.components].flat().map(bundle => bundle?.hash)) || JSON.stringify(workspace.packages) !== JSON.stringify(next.packages);
      if (dependenciesChanged || list(selectedKind).find(bundle => bundle.locator === selected?.locator)?.hash !== (selectedKind === 'page' ? next.pages : selectedKind === 'shell' ? next.shells : next.components).find(bundle => bundle.locator === selected?.locator)?.hash) invalidateCard('SOURCE_CHANGED');
      workspace = structuredClone(next); renderList();
      if (selected) {
        const disk = list(selectedKind).find(b => b.locator === selected!.locator);
        if (!disk || disk.hash !== hash) {
          if (dirty()) { copy?.lifecycle.conflict(); changed(); }
          else if (disk) { open(disk, selectedKind); status('Reloaded external source changes'); }
          else { conflict = true; status('Artifact was removed externally. Download recovery before changing selection.'); }
        } else if (!dirty() && !conflict && selected.metadata?.shellId && dependenciesChanged) { renderStructure(); paintPreview(); }
      }
    } catch (error) {
      const failure=error as {status?:number};
      if (options.focusedPageAuthority && active && (failure.status===401 || failure.status===403)) {
        options.onWorkspaceReadDenied?.();
      }
      status(String(error));
    } finally { polling = false; }
  }
  workspace = structuredClone(options.workspace ?? await request<Workspace>(`${base}/visual-artifacts`)); renderList(); status('Select or create a Visual Artifact');
  if (options.initial) { find('[data-enable-composition]').hidden = true; find('[data-artifacts]').parentElement!.hidden = true; const bundle = list(options.initial.kind).find(b => b.locator === options.initial!.locator); if (!bundle) throw new Error('Artifact unavailable.'); open(bundle, options.initial.kind); }
  const unprotect = protectEditingDraft(() => [...copies.values()].some(item => item.lifecycle.dirty || item.lifecycle.state === 'conflict'));
  // Workspace navigation supplies freshly authorized source; save events refresh it.
  // Standalone editors retain their source watcher.
  const timer = options.initial ? undefined : setInterval(() => { void refresh(); }, 3000);
  const resumeRefresh = () => { if (document.visibilityState !== 'hidden') void refresh(); };
  if (!options.focusedPageAuthority) window.addEventListener('focus', resumeRefresh);
  document.addEventListener('ui-platform-workspace-change', refresh);
  const unsubscribeCardContext = options.savedCardContext?.subscribe(() => { canvasAdmission?.stop(); canvas?.invalidate(); invalidateCard('CONTEXT_CHANGED'); }) ?? (() => {});
  document.addEventListener('visibilitychange', cardVisibility);
  return {
    savedCardTarget,
    state: () => ({ dirty: [...copies.values()].some(item => item.lifecycle.dirty), pending: saving || operations > 0, conflict }),
    deactivate() { canvasAdmission?.stop(); canvas?.invalidate(); selection.invalidateProjection(); organized?.cancelRemoval(); invalidateCard('NOT_ACTIVE'); active = false; preview?.remove(); preview = undefined; previewSession = ''; mountedPreview = undefined; previewPhase = 'unavailable'; paintPreview(); },
    suspend() { canvasAdmission?.stop(); canvas?.invalidate(); selection.invalidateProjection(); organized?.cancelRemoval(); invalidateCard('SUSPENDED'); actionDrafts.clear(); for (const item of copies.values()) item.lifecycle.suspend(); target.hidden = true; },
    focus(next: Workspace, navigation: { node?: string; section?: string } = {}, unchanged = false) {
      if (disposed) return;
      invalidateCard('SELECTION_CHANGED', true);
      if (unchanged && !navigation.node && !navigation.section && selected && !target.hidden) {
        active = true; copy?.lifecycle.resume(); paintPreview(); admitCanvas(); canvas?.refresh();
        return;
      }
      workspace = structuredClone(next);
      const disk = list(selectedKind).find(b => b.locator === selected?.locator);
      if (!disk) throw new Error('Artifact unavailable.');
      if (disk.hash !== hash && !copy?.lifecycle.inFlight) {
        if (dirty()) { copy?.lifecycle.conflict(); changed(); }
        else { const section = role; open(disk, selectedKind); role = section; }
      }
      active = true;
      target.hidden = false; copy?.lifecycle.resume(); paintPreview();
      if (navigation.node !== undefined) { readStructure(); selection.select(navigation.node); }
      if (navigation.section && ['source', 'css', 'metadata', 'fixtures', 'code'].includes(navigation.section)) {
        role = navigation.section as keyof ArtifactFiles;
        organized?.showSource();
      }
      find<HTMLSelectElement>('[data-file]').value = role;
      find<HTMLTextAreaElement>('[data-source]').value = files[role];
      try { renderStructure(); } catch { status('Invalid local source retained. Repair source before using structured controls.'); }
      admitCanvas();
      if (navigation.node !== undefined) evaluateCard();
    },
    async dispose() { target.removeEventListener("uib-workspace-editor-attached",admitCanvas); canvasAdmission?.stop(); canvas?.dispose(); selection.invalidateProjection(); organized?.cancelRemoval(); clearProtectedPreview(); disposed = true; active = false; if (!cardTerminal) { cardTerminal = true; cardEpoch++; cardSourceGeneration++; cardPending = false; cardCompletion = undefined; publishCard({ state: 'unavailable', reason: 'DISPOSED', generation: cardGenerations(), target: null }); } unsubscribeCardContext(); window.removeEventListener('message', previewFeedback); document.removeEventListener('visibilitychange', cardVisibility); cardListeners.clear(); clearInterval(timer); window.removeEventListener('focus', resumeRefresh); document.removeEventListener('ui-platform-workspace-change', refresh); unprotect(); transport.dispose(); await Promise.all([...copies.values()].map(item => item.lifecycle.dispose())); preview?.remove(); target.replaceChildren(); },
  };
}
