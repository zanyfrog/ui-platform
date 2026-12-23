import '@ui-base/core/styles.css';
import '@ui-base/design-system/styles.css';
import '@ui-base/theme/styles.css';
import '@ui-base/icons';
import '@ui-base/ui/styles.css';
import '@ui-base/ui';
import '@ui-base/forms';
import '@ui-base/calendar';
import '@ui-base/hero';
import '@ui-base/tour-ui';
import '@ui-base/assets';
import '@ui-base/ui-layout';
import './styles.css';
import './platform-manager.css';
import { traceBuilder, tracePaint } from './builder-workspace/performance-trace.js';
import { iconAction } from './components/compact-workspace';
import { toolDisclosure } from './components/tool-disclosure';
import { contextualMenu } from './components/ui-context-menu';
import { mountListView, type ListColumn, type ListViewState } from './components/list-view';
import type { ApplicationSummary, DiscoveredApp, TemplateDefinition, TemplateSettingDefinition } from '../shared/types';
import { mountBuilder, parkBuilder } from './builder';
import { mountCompositionManager } from './visual-artifacts/composition-manager';
import { presentationSession } from './artifact-editor/presentation-session';
import { settingsSession } from './artifact-editor/settings-session';
import { mountAppPackages, mountGlobalPackages } from './packages-ui';

const root = document.querySelector<HTMLDivElement>('#app');
if (!root) throw new Error('Missing #app root.');

let destroyUx11: (() => void) | undefined;
let destroyPlatformLayout: (() => void) | undefined;
let destroyApplicationsHeading: (() => void) | undefined;
let artifactEditorMounted = false;
let currentView = 'applications';
const platformComposition = import.meta.env.DEV ? await import('./ux11/platform-composition') : undefined;
const toolsRegion = document.createElement('div');
toolsRegion.className = 'platform-tools';
const identityHeader = document.createElement('div');
identityHeader.className = 'development-identity';
const roleAdministrationTarget = document.createElement('div');
const developerTools = toolDisclosure('Developer Tools', 'workspace-terminal', identityHeader);
const securityTools = toolDisclosure('Security Administration', 'workspace-lock', roleAdministrationTarget);
developerTools.hidden = securityTools.hidden = true;
toolsRegion.append(developerTools, securityTools);
let platformCapabilities: Record<string, boolean> | undefined;
const automationPanel = document.createElement('section');
automationPanel.hidden = true;
let automationCleanup: Awaited<ReturnType<typeof import('./automation/editor')['mountAutomationEditor']>> | undefined;
let automationIdentity = 0;
if (import.meta.env.DEV) {
  const { mountDevelopmentIdentity } = await import('./artifact-editor/identity-selector');
  await mountDevelopmentIdentity(identityHeader, mayCloseAutomation, roleAdministrationTarget);
  developerTools.hidden = !identityHeader.hasChildNodes();
  securityTools.hidden = !roleAdministrationTarget.hasChildNodes();
  const { startPlatformSettings } = await import('./platform-settings.js');
  await startPlatformSettings(identityHeader);
  await refreshPlatformCapabilities();
  const { editorSessionSnapshot } = await import('./artifact-editor/session');
  if (editorSessionSnapshot()?.fixtures.length) {
    root.before(toolsRegion);
    const { mountArtifactEditor } = await import('./artifact-editor/shell');
    await import('./artifact-editor/editor.css');
    mountArtifactEditor(root);
    artifactEditorMounted = true;
  }
}

async function refreshPlatformCapabilities() {
  const generation = automationIdentity;
  const result = await fetch('/api/development-identity/status', { cache: 'no-store' })
    .then(async response => response.ok ? await response.json() : undefined).catch(() => undefined);
  if (generation === automationIdentity) platformCapabilities = result?.authenticated ? result.capabilities : undefined;
}

let apps: ApplicationSummary[] = [];
let templates: TemplateDefinition[] = [];
let currentKey: string | null = null;
let keyWasEdited = false;
function appName(app: Pick<DiscoveredApp, 'name' | 'key'>) { return String(app.name || '').trim() || app.key; }

const applicationColumns: readonly ListColumn<ApplicationSummary>[] = [
  { id: 'name', label: 'Application', required: true, value: appName, render: app => {
    const open = document.createElement('button');
    open.type = 'button'; open.dataset.app = app.key;
    open.textContent = appName(app); open.title = 'Open ' + appName(app);
    open.onclick = () => void openListedApp(app);
    return open;
  } },
  { id: 'status', label: 'Status', value: app => app.status },
  { id: 'template', label: 'Template', value: app => templates.find(template => template.id === app.template)?.name ?? app.template },
  { id: 'readiness', label: 'Source status', value: app => app.valid ? 'Ready' : app.issueCount + (app.issueCount === 1 ? ' issue' : ' issues') },
  { id: 'version', label: 'Template version', value: app => app.templateVersion, initiallyHidden: true },
  { id: 'key', label: 'URL key', value: app => app.key, initiallyHidden: true },
];
const listState: ListViewState = {
  query: '', sort: 'name', descending: false,
  hidden: new Set(applicationColumns.filter(column => column.initiallyHidden).map(column => column.id)),
};

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) }, ...init });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(payload.error ?? `Request failed: ${response.status}`), { status: response.status });
  return payload as T;
}

function esc(value: unknown): string {
  return String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
}
function slug(value: string): string { return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }
function getPath(obj: any, path: string): any { return path.split('.').reduce((value, part) => value?.[part], obj); }
function setPath(obj: any, path: string, value: any): void {
  const parts = path.split('.'); let current = obj;
  for (const part of parts.slice(0,-1)) current = current[part] ??= {};
  current[parts.at(-1)!] = value;
}

function icon(name: string): string {
  return `<uib-icon name="${esc(name)}" decorative></uib-icon>`;
}

function appInitial(app: { name?: string; key?: string }): string {
  return String(app.name || app.key || 'A').trim().charAt(0).toUpperCase() || 'A';
}

function appStatusBadge(status: string): string {
  const normalized = String(status || '').toLowerCase();
  return `<span class="status-pill ${normalized === 'active' ? 'status-active' : ''}"><span></span>${esc(status || 'Unknown')}</span>`;
}

function actionButton(action: string, label: string, options: { disabled?: boolean; icon?: string; variant?: 'primary' | 'danger' | 'muted'; type?: 'button' | 'submit' } = {}): string {
  const type = options.type ?? 'button';
  const classes = ['action-button', options.variant ? `action-button-${options.variant}` : ''].filter(Boolean).join(' ');
  return `<button class="${classes}" type="${type}" data-action="${esc(action)}"${options.disabled ? ' disabled' : ''}>${options.icon ? icon(options.icon) : ''}<span>${esc(label)}</span></button>`;
}

async function refresh(): Promise<void> {
  const generation = automationIdentity;
  const [nextApps, nextTemplates] = await Promise.all([
    api<ApplicationSummary[]>('/api/apps?manager=true'),
    api<TemplateDefinition[]>('/api/templates'),
  ]);
  if (generation !== automationIdentity) return;
  apps = nextApps;
  templates = nextTemplates;
}

function iconNode(name: string) {
  const image = document.createElement('uib-icon');
  image.setAttribute('name', name);
  image.setAttribute('decorative', '');
  return image;
}

async function openListedApp(app: ApplicationSummary, preview = false) {
  try { await renderApp(app.key, preview); }
  catch {
    if (currentKey === app.key && currentView === 'applications') {
      currentKey = null;
      listStatus('This Application could not be opened. Refresh the list and check your access.');
    }
  }
}

async function exportApplication(key: string) {
  const out = await api<{ url: string; downloadName: string }>(`/api/apps/${encodeURIComponent(key)}/export`, { method: 'POST' });
  const link = document.createElement('a');
  link.href = out.url;
  link.download = out.downloadName;
  link.click();
}

async function removeApplication(app: Pick<DiscoveredApp, 'name' | 'key'>) {
  if (!confirm(`Move ${appName(app)} to the operating system Trash/Recycle Bin?`)) return false;
  await api(`/api/apps/${encodeURIComponent(app.key)}`, { method: 'DELETE' });
  return true;
}

function listStatus(message: string) {
  const status = root!.querySelector('[data-list-feedback]');
  if (status) status.textContent = message;
}

function listAction(run: () => Promise<void>, failure: string) {
  return () => void run().catch(() => listStatus(failure));
}

async function applicationAccess(key: string, expectedId: string) {
  if (identityHeader.dataset.developmentMode !== 'v1') return { preview: true, remove: true, editSettings: true };
  const rows = await api<ApplicationSummary[]>('/api/apps?manager=true&selected=' + encodeURIComponent(key));
  return rows.find(row => row.key === key && row.appId === expectedId)?.managerActions;
}

function mayCloseAutomation() {
  const state = automationCleanup?.state();
  if (!state) return true;
  if (state.pending) {
    alert('An automation operation is in progress. Wait for it to finish before closing the editor or switching identity.');
    return false;
  }
  return !(state.dirty || state.conflict) || confirm('Discard retained automation drafts and close this editor session?');
}

async function closeAutomation() {
  const cleanup = automationCleanup;
  automationCleanup = undefined;
  if (cleanup) await cleanup();
  automationPanel.hidden = true;
}

async function openPlatformSettings() {
  if (!import.meta.env.DEV) return;
  currentKey = null;
  currentView = 'settings';
  shell('<div data-platform-settings></div>');
  const { mountPlatformSettings } = await import('./platform-settings.js');
  const target = root!.querySelector<HTMLElement>('[data-platform-settings]');
  if (target) mountPlatformSettings(target);
}

async function toggleAutomation() {
  if (currentView === 'automation') {
    if (mayCloseAutomation()) { await closeAutomation(); renderHome(); }
    return;
  }
  if (!platformCapabilities?.['ui.platform.automation.admin']) return;
  currentKey = null;
  currentView = 'automation';
  shell('<div data-platform-automation></div>');
  root!.querySelector('[data-platform-automation]')?.append(automationPanel);
  automationPanel.hidden = false;
  if (automationCleanup) return;
  const generation = automationIdentity;
  const editor = document.createElement('div');
  automationPanel.innerHTML = '<h1>Platform Automation</h1>';
  automationPanel.append(editor);
  editor.setAttribute('aria-busy', 'true');
  try {
    const { mountAutomationEditor } = await import('./automation/editor');
    const cleanup = await mountAutomationEditor(editor);
    if (generation !== automationIdentity) await cleanup();
    else automationCleanup = cleanup;
  } catch { editor.textContent = 'Platform Automation is unavailable for this session. Verify your access and try again.'; }
  finally { editor.removeAttribute('aria-busy'); }
}

function renderUserPreferences() {
  currentKey = null;
  currentView = 'preferences';
  shell('<h1>User Preferences</h1><p>Application list columns, search and sorting apply to this browser session.</p>');
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Configure Application list columns';
  button.onclick = () => {
    renderHome();
    const columns = root!.querySelector<HTMLDetailsElement>('.list-view-chooser');
    if (columns) { columns.open = true; columns.querySelector('summary')?.focus(); }
  };
  root!.querySelector('.platform-content')?.append(button);
}

function shell(content: string, platformScope = true): void {
  parkBuilder();
  destroyUx11?.(); destroyUx11 = undefined;
  destroyApplicationsHeading?.(); destroyApplicationsHeading = undefined;
  destroyPlatformLayout?.(); destroyPlatformLayout = undefined;
  const navigation = document.createElement('header');
  navigation.className = 'platform-navigation';
  navigation.innerHTML = `<button class="brand-lockup" type="button" aria-label="Modular UI Platform home">
    <span class="brand-mark">M</span><strong>UI Platform</strong></button>
    <uib-menu label="Platform navigation" open breakpoint="320px"></uib-menu>`;
  navigation.querySelector('button')!.onclick = () => renderHome();
  const menu = navigation.querySelector('uib-menu')!;
  const addEntry = (label: string, iconName: string, run: () => void, view: string) => {
    const item = document.createElement('uib-menuitem');
    item.setAttribute('name', view);
    item.toggleAttribute('active', currentView === view);
    item.append(iconNode(iconName), document.createTextNode(label));
    item.addEventListener('uib-menuitem-select', run);
    menu.append(item);
  };
  addEntry('Applications', 'menu', () => renderHome(), 'applications');
  addEntry('Packages', 'info', () => renderPackages(), 'packages');
  if (platformCapabilities?.['ui.platform.automation.admin'])
    addEntry('Platform Automation', 'workspace-terminal', () => void toggleAutomation(), 'automation');
  const settings = [{ label: 'User Preferences', run: renderUserPreferences }];
  if (import.meta.env.DEV && !developerTools.hidden)
    settings.unshift({ label: 'Platform Settings', run: () => void openPlatformSettings() });
  navigation.append(contextualMenu('Settings', settings, 'workspace-gear'));
  const workspace = document.createElement('section');
  workspace.className = 'platform-content';
  workspace.innerHTML = content;
  if (platformScope && platformComposition) {
    const layout = platformComposition.mountPlatformLayout(navigation, toolsRegion, workspace);
    root!.replaceChildren(layout.host);
    destroyPlatformLayout = layout.destroy;
  } else root!.replaceChildren(navigation, toolsRegion, workspace);
}

function renderHome(updateUrl = true): void {
  currentView = 'applications';
  currentKey = null;
  if (updateUrl && window.location.pathname !== '/') window.history.pushState({}, '', '/');
  shell('<div class="platform-list-heading"></div><p class="platform-management-status" data-list-feedback role="status"></p><div id="appTilesRegion"></div>');
  tracePaint('platform-list-painted');
  const heading = root!.querySelector<HTMLElement>('.platform-list-heading')!;
  if (platformComposition) {
    const page = platformComposition.mountApplicationsHeading();
    heading.append(page.host);
    destroyApplicationsHeading = page.destroy;
  } else heading.innerHTML = '<h1>Applications</h1>';

  const add = (label: string, image: string, run: () => void) => {
    const command = document.createElement('button');
    command.type = 'button'; command.tabIndex = -1; command.setAttribute('aria-hidden', 'true');
    command.onclick = run;
    heading.append(command, iconAction(command, image, label));
  };
  if (!import.meta.env.DEV || platformCapabilities?.['ui.platform.application.create'] || identityHeader.dataset.developmentMode !== 'v1')
    add('Create Application', 'plus', renderCreate);
  add('Refresh Applications', 'refresh', listAction(async () => {
    await refresh();
    if (currentView !== 'applications') return;
    renderApplicationRows();
    listStatus('Applications refreshed.');
  }, 'Applications could not be refreshed.'));
  renderApplicationRows();
  if (identityHeader.dataset.developmentMode === 'v1' && !platformCapabilities)
    listStatus('Select a development identity in Developer Tools to see authorized Applications.');
}

function renderApplicationRows() {
  const target = root!.querySelector<HTMLElement>('#appTilesRegion');
  if (!target) return;
  mountListView(target, { label: 'Applications', columns: applicationColumns, rows: apps, state: listState,
    columnsIcon: iconNode('workspace-columns'),
    actions: app => {
      const menu = contextualMenu('Actions for ' + appName(app), [
        { label: 'Open', run: () => void openListedApp(app) },
        { label: 'Export ZIP', run: listAction(() => exportApplication(app.key), 'Export is unavailable. Check your access and try again.') },
      ]);
      let loaded = false;
      let checking = false;
      menu.addEventListener('toggle', async () => {
        if (!menu.open || loaded || checking) return;
        checking = true;
        const generation = automationIdentity;
        listStatus('Checking available actions for ' + appName(app) + '…');
        try {
          const access = await applicationAccess(app.key, app.appId);
          if (generation !== automationIdentity || !menu.isConnected) return;
          loaded = true;
          if (access?.preview) menu.addAction({ label: 'Preview', run: () => void openListedApp(app, true) });
          if (access?.remove) menu.addAction({ label: 'Move to Trash', run: listAction(async () => {
            if (!await removeApplication(app)) return;
            await refresh();
            renderApplicationRows();
            listStatus('Application moved to Trash.');
          }, 'Removal was refused or unavailable. Check your access and try again.') });
          listStatus(access ? '' : 'Additional actions are unavailable for this Application.');
        } catch {
          if (generation === automationIdentity && menu.isConnected) listStatus('Additional actions could not be checked. Reopen the menu to retry.');
        } finally { checking = false; }
      });
      return menu;
    },
  });
}

function renderPackages(updateUrl = true): void {
  currentView = 'packages';
  currentKey = null;
  if (updateUrl && window.location.pathname !== '/packages') window.history.pushState({}, '', '/packages');
  shell(`
    <div class="breadcrumb"><button type="button" data-action="home">Applications</button><span>/</span><strong>Packages</strong></div>
    <uib-panel class="content-panel" heading="Packages">
      <div id="packagesTarget"></div>
    </uib-panel>`);
  root!.querySelector('.breadcrumb button')?.addEventListener('click', () => renderHome());
  void mountGlobalPackages(root!.querySelector<HTMLElement>('#packagesTarget')!);
}

function renderCreate(): void {
  currentView = 'create';
  currentKey = null; keyWasEdited = false;
  const templateField = templates.length === 1
    ? `<uib-forms-display-field label="Template" display-value="${esc(templates[0].name)}"></uib-forms-display-field><input type="hidden" name="templateId" value="${esc(templates[0].id)}" />`
    : `<uib-forms-select id="templateId" name="templateId" label="Template" required options="${esc(templates.map(t => t.id).join(','))}"></uib-forms-select>`;
  shell(`
    <div class="breadcrumb"><button type="button" data-action="home">Applications</button><span>/</span><strong>New Application</strong></div>
    <form id="createForm">
      <uib-panel class="content-panel form-panel" heading="Create Application">
        <p class="note">Only the required creation fields are shown here. After creation, all persistent settings are displayed.</p>
        <div class="settings-grid">
          <uib-forms-textbox id="appName" name="name" label="Application Name" required></uib-forms-textbox>
          <uib-forms-textbox id="appKey" name="key" label="URL / Folder Name" pattern="[a-z0-9]+(?:-[a-z0-9]+)*" required help="Permanent after creation. This becomes the default URL."></uib-forms-textbox>
          ${templateField}
        </div>
        <div class="actions">
          ${actionButton('create', 'Create', { variant: 'primary', type: 'submit' })}
          ${actionButton('cancel', 'Cancel', { variant: 'muted' })}
        </div>
        <div id="createError"></div>
      </uib-panel>
    </form>`);
  root!.querySelector('.breadcrumb button')?.addEventListener('click', () => renderHome());
  const form = root!.querySelector<HTMLFormElement>('#createForm')!;
  const name = root!.querySelector<any>('#appName')!;
  const key = root!.querySelector<any>('#appKey')!;
  name.addEventListener('input', () => { if (!keyWasEdited) key.value = slug(name.value); });
  key.addEventListener('input', () => { keyWasEdited = true; });
  root!.querySelector('[data-action="cancel"]')?.addEventListener('click', () => renderHome());
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    button.disabled = true; button.querySelector('span')!.textContent = 'Creating / installing...';
    try {
      const templateControl = form.querySelector<any>('[name="templateId"]');
      const templateId = templateControl?.value;
      const created = await api<DiscoveredApp>('/api/apps', { method:'POST', body:JSON.stringify({ name:name.value, key:key.value, templateId }) });
      await refresh();
      await renderApp(created.key, true);
    } catch (error) {
      root!.querySelector('#createError')!.innerHTML = `<div class="error">${esc(error instanceof Error ? error.message : error)}</div>`;
      button.disabled = false; button.querySelector('span')!.textContent = 'Create';
    }
  });
}

function settingControl(def: TemplateSettingDefinition, settings: any, editable = true): string {
  const value = getPath(settings, def.path);
  const common = `${editable ? '' : 'disabled'} data-setting="${esc(def.path)}" name="${esc(def.path)}" label="${esc(def.label)}" ${def.required?'required':''} ${def.help ? `help="${esc(def.help)}"` : ''}`;
  if (def.type === 'boolean') return `<uib-checkbox ${common} ${value ? 'checked':''}></uib-checkbox>`;
  if (def.type === 'select') return `<uib-forms-select ${common} value="${esc(value ?? '')}" options="${esc((def.options ?? []).join(','))}"></uib-forms-select>`;
  if (def.type === 'multiline') return `<uib-forms-textarea ${common} value="${esc(value ?? '')}"></uib-forms-textarea>`;
  if (def.type === 'email') return `<uib-forms-email ${common} value="${esc(value ?? '')}"></uib-forms-email>`;
  if (def.type === 'number') return `<uib-forms-number ${common} value="${esc(value ?? '')}"></uib-forms-number>`;
  return `<uib-forms-textbox ${common} value="${esc(value ?? '')}"></uib-forms-textbox>`;
}

async function mountPresentation(target: HTMLElement, key: string): Promise<void> {
  const endpoint = `/api/apps/${encodeURIComponent(key)}/presentation`;
  try {
    const status = await api<any>(endpoint);
    const composition = await api<any>(`/api/apps/${encodeURIComponent(key)}/composition`);
    if (!status.initialized) {
      target.innerHTML = `<section class="presentation-empty"><div><span class="presentation-orb">${icon('calendar')}</span><h2>Establish your application presentation</h2><p>Set shared styling, assets, and application-wide display defaults. Nothing changes in the app until you publish.</p></div>${actionButton('presentation-initialize', 'Initialize Presentation', { variant: 'primary' })}</section>`;
      target.querySelector('[data-action="presentation-initialize"]')?.addEventListener('click', async () => { await api(`${endpoint}/initialize`, { method: 'POST' }); await mountPresentation(target, key); });
      if (composition) target.querySelector('p')!.textContent = 'Application source is already available in development preview. Initialize the existing presentation lifecycle to publish it.';
      return;
    }
    if (composition) {
      const active = status.manifest.activeVersion === null ? 'Draft only' : `v${status.manifest.activeVersion} active`;
      target.innerHTML = `<section class="presentation-overview"><header class="presentation-header"><div><h2>Presentation</h2><p>Shells, Menus, branding and styles belong to this Application. Saved source updates development preview.</p></div><div class="presentation-actions"><span class="presentation-version">${esc(active)}</span>${actionButton('presentation-publish', 'Publish Changes', { variant: 'primary' })}</div></header><p>${status.draftDiffersFromActive ? 'Source differs from published presentation.' : 'Published presentation matches saved source.'}</p><div data-composition-manager></div></section>`;
      target.querySelector('[data-action="presentation-publish"]')?.addEventListener('click', async () => { try { await api(`${endpoint}/publish`, { method: 'POST' }); await mountPresentation(target, key); } catch (error) { alert(String(error)); } });
      await mountCompositionManager(target.querySelector<HTMLElement>('[data-composition-manager]')!, key, { applicationId: status.manifest.applicationId });
      return;
    }
    const editing = await presentationSession(key, status.manifest.applicationId, status);
    const draft = editing.draft;
    const colors = Object.entries(draft.tokens).filter(([name]) => name.includes('color')).slice(0, 6);
    const active = status.manifest.activeVersion === null ? 'Draft only' : `v${status.manifest.activeVersion} active`;
    target.innerHTML = `<section class="presentation-overview">
      <header class="presentation-header"><div><h2>Presentation</h2><p>Manage the visual design, layout, and presentation settings for this application.</p></div><div class="presentation-actions"><span class="presentation-version">${esc(active)}</span><span class="presentation-published">${status.manifest.versions.at(-1)?.publishedAt ? `Published ${esc(new Date(status.manifest.versions.at(-1).publishedAt).toLocaleString())}` : 'Not published yet'}</span>${actionButton('presentation-publish', 'Publish Changes', { variant: 'primary' })}</div></header>
      <div class="presentation-grid"><div class="presentation-sections">
        <article class="presentation-card"><button class="presentation-card-heading" data-presentation-edit="styling"><span class="presentation-orb">${icon('calendar')}</span><span><strong>Styling</strong><small>Customize your brand, colors, typography, and visual style.</small></span><b>›</b></button><div class="presentation-card-body styling-summary"><div><strong>Brand Colors</strong><span class="color-swatches">${colors.map(([, value]) => `<i style="background:${esc(value)}"></i>`).join('') || '<em>No colors yet</em>'}</span></div><div><strong>Typography</strong><span class="type-sample">Aa</span><small>${esc(draft.typography['--app-font-body'] ?? draft.tokens['--app-font-body'] ?? 'System')}</small></div><button type="button" data-presentation-edit="styling"><strong>Design Tokens & CSS</strong><small>${Object.keys(draft.tokens).length} tokens · ${draft.css.trim() ? 'custom CSS' : 'no custom CSS'}</small></button></div></article>
        <article class="presentation-card"><button class="presentation-card-heading" data-presentation-layout><span class="presentation-orb">${icon('calendar')}</span><span><strong>Layout &amp; Structure</strong><small>Shared shell/template runtime and route-derived navigation are active.</small></span><b>›</b></button><div class="presentation-card-body structure-summary">${[['Application Shell',`${draft.layout.defaultShell} is the default shell.`],['Navigation','Generated from application routes.'],['Heroes','Reusable hero editor is next.'],['Page Templates',`${draft.layout.defaultTemplate} is the default template.`]].map(([title, detail], index) => `<div><strong>${title}</strong><small>${detail}</small><em>${index < 2 ? 'Active default' : 'Next phase'}</em></div>`).join('')}</div></article>
        <article class="presentation-card"><button class="presentation-card-heading" data-presentation-assets><span class="presentation-orb">${icon('info')}</span><span><strong>Assets</strong><small>Manage logos, images, icons, and other brand assets.</small></span><b>›</b></button><div class="presentation-card-body asset-summary">${draft.assets.length ? draft.assets.slice(0, 4).map((asset: any) => `<div class="asset-chip"><strong>${esc(asset.name)}</strong><small>${esc(asset.type)}</small><button type="button" data-remove-asset="${esc(asset.id)}" aria-label="Remove ${esc(asset.name)}">×</button></div>`).join('') : '<p class="note">No local assets yet.</p>'}<button type="button" class="asset-upload-button" data-presentation-assets>＋ Upload asset</button></div></article>
      </div><aside class="presentation-preview"><div class="preview-heading"><span class="presentation-orb">${icon('external-link')}</span><span><strong>Preview</strong><small>See how your draft changes look in the application.</small></span></div><div class="preview-modes"><button data-preview-mode="desktop" class="is-selected">Desktop</button><button data-preview-mode="tablet">Tablet</button><button data-preview-mode="mobile">Mobile</button></div><div class="presentation-preview-canvas"><p>Starting draft preview…</p></div><p class="draft-note">Your changes are saved as a draft until you publish.</p></aside></div></section>`;
    target.querySelector('[data-action="presentation-publish"]')?.addEventListener('click', async () => { await api(`${endpoint}/publish`, { method: 'POST' }); await mountPresentation(target, key); });
    target.querySelectorAll('[data-presentation-edit]').forEach((button) => button.addEventListener('click', () => void mountPresentationEditor(target, key)));
    target.querySelectorAll('[data-presentation-layout]').forEach((button) => button.addEventListener('click', () => void mountPresentationLayout(target, key)));
    target.querySelectorAll('[data-presentation-assets]').forEach((button) => button.addEventListener('click', () => void mountPresentationAssets(target, key)));
    target.querySelectorAll<HTMLButtonElement>('[data-remove-asset]').forEach((button) => button.addEventListener('click', async () => { if (!confirm('Remove this local asset?')) return; await api(`${endpoint}/assets/${encodeURIComponent(button.dataset.removeAsset!)}`, { method: 'DELETE' }); await mountPresentation(target, key); }));
    const canvas = target.querySelector<HTMLElement>('.presentation-preview-canvas')!;
    const preview = async (mode: string) => {
      canvas.className = `presentation-preview-canvas mode-${mode}`;
      const started = await api<{ url: string }>(`/api/apps/${encodeURIComponent(key)}/preview`, { method: 'POST' });
      const url = new URL(started.url); url.searchParams.set('ui-presentation-draft-css', new URL(`${endpoint}/draft.css`, window.location.origin).toString());
      canvas.innerHTML = `<iframe class="presentation-preview-frame" title="${esc(draft.name)} ${esc(mode)} preview" src="${esc(url.toString())}"></iframe>`;
    };
    target.querySelectorAll<HTMLButtonElement>('[data-preview-mode]').forEach((button) => button.addEventListener('click', () => { target.querySelectorAll('[data-preview-mode]').forEach((item) => item.classList.toggle('is-selected', item === button)); void preview(button.dataset.previewMode!); }));
    void preview('desktop');
  } catch (error) { target.innerHTML = `<div class="error">${esc(error instanceof Error ? error.message : error)}</div>`; }
}

async function mountPresentationAssets(target: HTMLElement, key: string): Promise<void> {
  const endpoint = `/api/apps/${encodeURIComponent(key)}/presentation`;
  target.innerHTML = `<section class="presentation-editor"><button type="button" class="back-link" data-presentation-back>‹ Presentation overview</button><h2>Assets</h2><p class="note">Assets stay with this application and are portable when it is exported.</p><form id="assetUploadForm" class="asset-upload-form"><label>Asset ID<input name="id" required pattern="[a-z0-9]+(?:-[a-z0-9]+)*" placeholder="brand-logo"></label><label>Name<input name="name" required placeholder="Brand logo"></label><label>Type<select name="type"><option value="logo">Logo</option><option value="image">Image</option><option value="icon">Icon</option><option value="illustration">Illustration</option><option value="background">Background</option><option value="favicon">Favicon</option><option value="other">Other</option></select></label><label>Alt text<input name="alt" placeholder="Company logo"></label><label>File<input name="asset" type="file" required></label>${actionButton('asset-upload', 'Upload asset', { variant: 'primary', type: 'submit' })}<div id="assetUploadMessage"></div></form></section>`;
  target.querySelector('[data-presentation-back]')?.addEventListener('click', () => void mountPresentation(target, key));
  target.querySelector<HTMLFormElement>('#assetUploadForm')?.addEventListener('submit', async (event) => { event.preventDefault(); const form = event.currentTarget as HTMLFormElement; try { await fetch(`${endpoint}/assets`, { method: 'POST', body: new FormData(form) }).then(async (response) => { if (!response.ok) throw new Error((await response.json()).error ?? 'Upload failed.'); }); await mountPresentation(target, key); } catch (error) { target.querySelector('#assetUploadMessage')!.innerHTML = `<div class="error">${esc(error instanceof Error ? error.message : error)}</div>`; } });
}

async function mountPresentationLayout(target: HTMLElement, key: string): Promise<void> {
  const endpoint = `/api/apps/${encodeURIComponent(key)}/presentation`;
  const [status, app] = await Promise.all([api<any>(endpoint), api<any>(`/api/apps/${encodeURIComponent(key)}`)]);
  const editing = await presentationSession(key, status.manifest.applicationId, status);
  const draft = editing.draft; const layout = draft.layout;
  const options = (values: string[], selected: string) => values.map((value) => `<option value="${value}"${value === selected ? ' selected' : ''}>${value.replace(/-/g, ' ')}</option>`).join('');
  const configured = new Map<string, any>(layout.navigation.map((item: any) => [item.route, item]));
  target.innerHTML = `<section class="presentation-editor layout-editor"><button type="button" class="back-link" data-presentation-back>‹ Presentation overview</button><h2>Layout &amp; Structure</h2><p class="note">These defaults wrap existing page content without changing page source files.</p><form id="presentationLayoutForm" class="stack"><div class="presentation-quick-fields"><label>Default shell<select name="defaultShell">${options(['public','authenticated','minimal'], layout.defaultShell)}</select></label><label>Default template<select name="defaultTemplate">${options(['standard','two-column','dashboard','form','detail-record'], layout.defaultTemplate)}</select></label></div><h3>Shells</h3><div class="shell-settings">${(['public','authenticated','minimal'] as const).map((shell) => { const settings = layout.shells[shell]; return `<fieldset><legend>${shell}</legend><label>Logo asset ID<input name="${shell}-logo" value="${esc(settings.logoAssetId ?? '')}" placeholder="brand-logo"></label><label><input type="checkbox" name="${shell}-navigation"${settings.showNavigation ? ' checked' : ''}> Show navigation</label><label>Navigation placement<select name="${shell}-placement">${options(['top','side'], settings.navigationPlacement)}</select></label><label><input type="checkbox" name="${shell}-footer"${settings.showFooter ? ' checked' : ''}> Show footer</label><label>Footer text<input name="${shell}-footerText" value="${esc(settings.footerText)}"></label></fieldset>`; }).join('')}</div><h3>Route navigation and overrides</h3><div class="route-layout-list">${app.pages.map((route: string, index: number) => { const item: any = configured.get(route) ?? {}; const assignment = layout.routes[route] ?? {}; return `<fieldset><legend>${esc(route)}</legend><label>Label<input name="route-${index}-label" value="${esc(item.label ?? (route === '/' ? 'Home' : route.split('/').filter(Boolean).join(' ')))}"></label><label>Icon<input name="route-${index}-icon" value="${esc(item.icon ?? '')}" placeholder="semantic icon"></label><label>Order<input name="route-${index}-order" type="number" value="${esc(item.order ?? index)}"></label><label><input type="checkbox" name="route-${index}-visible"${item.visible !== false ? ' checked' : ''}> Show in navigation</label><label>Shell override<select name="route-${index}-shell"><option value="">Use default</option>${options(['public','authenticated','minimal'], assignment.shell ?? '')}</select></label><label>Template override<select name="route-${index}-template"><option value="">Use default</option>${options(['standard','two-column','dashboard','form','detail-record'], assignment.template ?? '')}</select></label></fieldset>`; }).join('')}</div>${actionButton('presentation-layout-save', 'Save Layout Draft', { variant: 'primary', type: 'submit' })}<div id="layoutMessage"></div></form></section>`;
  target.querySelector('[data-presentation-back]')?.addEventListener('click', () => void mountPresentation(target, key));
  const heroesButton = document.createElement('button'); heroesButton.type = 'button'; heroesButton.className = 'back-link'; heroesButton.textContent = 'Manage reusable heroes';
  target.querySelector('h2')?.after(heroesButton); heroesButton.addEventListener('click', () => void mountPresentationHeroes(target, key));
  const layoutForm = target.querySelector<HTMLFormElement>('#presentationLayoutForm')!;
  const readLayout = () => { const form = layoutForm; const data = new FormData(form); const shells = Object.fromEntries(['public','authenticated','minimal'].map((shell) => [shell, { logoAssetId: String(data.get(`${shell}-logo`) ?? '') || undefined, showNavigation: data.has(`${shell}-navigation`), navigationPlacement: String(data.get(`${shell}-placement`)), showFooter: data.has(`${shell}-footer`), footerText: String(data.get(`${shell}-footerText`) ?? '') }])); const navigation = app.pages.map((route: string, index: number) => ({ route, label: String(data.get(`route-${index}-label`) ?? ''), icon: String(data.get(`route-${index}-icon`) ?? '') || undefined, visible: data.has(`route-${index}-visible`), order: Number(data.get(`route-${index}-order`) ?? index) })); const routes = Object.fromEntries(app.pages.map((route: string, index: number) => [route, { ...(data.get(`route-${index}-shell`) ? { shell: String(data.get(`route-${index}-shell`)) } : {}), ...(data.get(`route-${index}-template`) ? { template: String(data.get(`route-${index}-template`)) } : {}) }])); return { ...editing.draft, layout: { defaultShell: data.get('defaultShell'), defaultTemplate: data.get('defaultTemplate'), shells, navigation, routes } } as import('../shared/presentation').ApplicationPresentation; };
  editing.bind(layoutForm, 'layout', readLayout, value => ({
    defaultShell: value.layout.defaultShell, defaultTemplate: value.layout.defaultTemplate,
    ...Object.fromEntries(Object.entries(value.layout.shells).flatMap(([shell, item]) => [[shell+'-logo',item.logoAssetId ?? ''],[shell+'-navigation',item.showNavigation],[shell+'-placement',item.navigationPlacement],[shell+'-footer',item.showFooter],[shell+'-footerText',item.footerText]])),
    ...Object.fromEntries(app.pages.flatMap((route: string, index: number) => { const item = value.layout.navigation.find(item => item.route === route); const assignment = value.layout.routes[route] ?? {}; return [[`route-${index}-label`, item?.label ?? (route === '/' ? 'Home' : route.split('/').filter(Boolean).join(' '))],[`route-${index}-icon`,item?.icon ?? ''],[`route-${index}-order`,String(item?.order ?? index)],[`route-${index}-visible`,item?.visible !== false],[`route-${index}-shell`,assignment.shell ?? ''],[`route-${index}-template`,assignment.template ?? '']]; }))
  }));
  layoutForm.addEventListener('submit', event => { event.preventDefault(); void editing.flush(); });
}

async function mountPresentationHeroes(target: HTMLElement, key: string): Promise<void> {
  const endpoint = `/api/apps/${encodeURIComponent(key)}/presentation`;
  const [status, app] = await Promise.all([api<any>(endpoint), api<any>(`/api/apps/${encodeURIComponent(key)}`)]);
  const editing = await presentationSession(key, status.manifest.applicationId, status);
  const route = app.pages[0] ?? '/'; const heroId = editing.draft.layout.routes[route]?.heroId ?? 'default-hero'; const hero = editing.draft.heroes[heroId];
  const assetMap = Object.fromEntries(status.draft.assets.filter((asset: any) => asset.active).map((asset: any) => [asset.id, `/api/apps/${encodeURIComponent(key)}/presentation/assets/${encodeURIComponent(asset.id)}`]));
  target.innerHTML = `<section class="presentation-editor"><button type="button" class="back-link" data-presentation-back>‹ Layout &amp; Structure</button><h2>Reusable Heroes</h2><p class="note">The UI Base Hero editor owns the hero authoring controls. Saving stores the definition in this application's presentation draft.</p><label>Apply to route<select id="heroRoute">${app.pages.map((item: string) => `<option value="${esc(item)}"${item === route ? ' selected' : ''}>${esc(item)}</option>`).join('')}</select></label><label><input id="heroEnabled" type="checkbox"${hero?.enabled !== false ? ' checked' : ''}> Show the selected route's hero</label><uib-hero-editor id="presentationHeroEditor" application-key="${esc(key)}"></uib-hero-editor><div id="heroMessage"></div></section>`;
  target.querySelector('[data-presentation-back]')?.addEventListener('click', () => void mountPresentationLayout(target, key));
  const editor = target.querySelector<any>('#presentationHeroEditor')!;
  editor.setAttribute('asset-map', JSON.stringify(assetMap));
  editor.heroData = hero?.data ?? { hero_key: heroId, name: 'Application Hero', headline: 'Welcome', subheadline: '', theme: 'organization', size: 'default', visual_mode: 'panel-right' };
  const editHero = (event?: Event) => {
    const record = (event as CustomEvent<any> | undefined)?.detail?.record ?? editor.heroData;
    const selectedRoute = target.querySelector<HTMLSelectElement>('#heroRoute')!.value;
    const enabled = target.querySelector<HTMLInputElement>('#heroEnabled')!.checked;
    const id = String(record.hero_key || heroId).replace(/[^a-z0-9-]/gi, '-').toLowerCase();
    const variant = record.visual_mode === 'background' ? 'image-background' : record.size === 'compact' ? 'compact' : 'standard';
    const next = editing.draft; next.heroes[id] = { id, enabled, variant, data: record };
    next.layout.routes[selectedRoute] = { ...(next.layout.routes[selectedRoute] ?? {}), ...(enabled ? { heroId: id } : {}) };
    if (!enabled) delete next.layout.routes[selectedRoute].heroId;
    editing.edit(next, 'hero:' + id);
  };
  editor.addEventListener('uib-hero-editor-change', editHero);
  target.querySelector('#heroEnabled')!.addEventListener('change', () => editHero());
  editor.addEventListener('uib-hero-editor-save', async (event: Event) => { editHero(event); await editing.flush(); });
  editing.controls(target, () => {
    const selectedRoute = target.querySelector<HTMLSelectElement>('#heroRoute')!.value;
    const current = editing.draft, selected = current.heroes[current.layout.routes[selectedRoute]?.heroId ?? heroId];
    if (selected && JSON.stringify(editor.heroData) !== JSON.stringify(selected.data)) editor.heroData = selected.data;
    target.querySelector<HTMLInputElement>('#heroEnabled')!.checked = selected?.enabled !== false;
  });
}

async function mountPresentationEditor(target: HTMLElement, key: string): Promise<void> {
  const endpoint = `/api/apps/${encodeURIComponent(key)}/presentation`;
  try {
    const [status, componentCatalog] = await Promise.all([api<any>(endpoint), api<any[]>('/api/components')]);
    if (!status.initialized) {
      target.innerHTML = `<uib-panel class="content-panel" heading="Application Presentation"><p class="note">Presentation is opt-in. Initializing creates an editable draft with UI Base-compatible token defaults; it does not alter the current application until you publish.</p><div class="actions">${actionButton('presentation-initialize', 'Initialize Presentation', { variant: 'primary' })}</div><div id="presentationMessage"></div></uib-panel>`;
      target.querySelector('[data-action="presentation-initialize"]')?.addEventListener('click', async () => {
        try { await api(`${endpoint}/initialize`, { method: 'POST' }); await mountPresentation(target, key); }
        catch (error) { target.querySelector('#presentationMessage')!.innerHTML = `<div class="error">${esc(error instanceof Error ? error.message : error)}</div>`; }
      });
      return;
    }
    const editing = await presentationSession(key, status.manifest.applicationId, status);
    const draft = editing.draft;
    const active = status.manifest.activeVersion === null ? 'Not published' : `v${status.manifest.activeVersion}`;
    const componentFields = componentCatalog.flatMap((component: any) => Object.entries(component.presentation?.settings ?? {}).flatMap(([name, raw]) => {
      const setting = raw as any;
      return setting.inheritable === true ? [{ tagName: component.tagName, componentName: component.name, name, setting }] : [];
    }));
    const componentControls = componentFields.map((field: any, index: number) => {
      const current = draft.componentDefaults[field.tagName]?.[field.name];
      const value = current ?? field.setting.default ?? '';
      const input = field.setting.type === 'select'
        ? `<select name="component-${index}-value">${(field.setting.options ?? []).map((option: string | number) => `<option value="${esc(option)}"${String(option) === String(value) ? ' selected' : ''}>${esc(option)}</option>`).join('')}</select>`
        : field.setting.type === 'boolean'
          ? `<input type="checkbox" name="component-${index}-value"${value === true ? ' checked' : ''}>`
          : `<input type="${field.setting.type === 'number' ? 'number' : 'text'}" name="component-${index}-value" value="${esc(value)}">`;
      return `<fieldset><legend>${esc(field.componentName)} · ${esc(field.name)}</legend><label><input type="checkbox" name="component-${index}-enabled"${current !== undefined ? ' checked' : ''}> Use application default</label><label>Value${input}</label></fieldset>`;
    }).join('');
    target.innerHTML = `<uib-panel class="content-panel" heading="Application Presentation">
      <button type="button" class="back-link" data-presentation-back>‹ Presentation overview</button>
      <p class="note">Active: <strong>${esc(active)}</strong>. Draft ${status.draftDiffersFromActive ? 'differs from active' : 'matches active'}. Published application CSS is served at <code>${esc(endpoint)}/active.css</code>.</p>
      <form id="presentationForm" class="stack">
        <label><span>Presentation name</span><input name="name" value="${esc(draft.name)}"></label>
        <div class="presentation-quick-fields"><label><span>Primary color</span><input name="primaryColor" type="color" value="${esc(draft.tokens['--app-color-primary'] ?? '#1f4f8f')}"></label><label><span>Surface color</span><input name="surfaceColor" type="color" value="${esc(draft.tokens['--app-color-surface'] ?? '#ffffff')}"></label><label><span>Body font</span><input name="bodyFont" value="${esc(draft.typography['--app-font-body'] ?? draft.tokens['--app-font-body'] ?? '')}" placeholder="Inter, sans-serif"></label></div>
        <label><span>Application CSS</span><textarea name="css" rows="12">${esc(draft.css)}</textarea></label>
        <section class="component-defaults"><h3>UI Base component defaults</h3><p class="note">Only component-provided, inheritable visual settings appear here. Content, behaviour, and accessibility semantics stay with pages and routes.</p><div class="component-default-grid">${componentControls || '<p class="note">No inheritable UI Base defaults are available yet.</p>'}</div></section>
        <details class="presentation-advanced"><summary>Advanced design tokens</summary><label><span>Design tokens (JSON)</span><textarea name="tokens" rows="10">${esc(JSON.stringify(draft.tokens, null, 2))}</textarea></label><label><span>Typography tokens (JSON)</span><textarea name="typography" rows="6">${esc(JSON.stringify(draft.typography, null, 2))}</textarea></label></details>
        <input type="hidden" name="assets" value="${esc(JSON.stringify(draft.assets))}">
        <div class="actions">${actionButton('presentation-save', 'Save Draft', { variant: 'primary', type: 'submit' })}${actionButton('presentation-publish', 'Publish', { variant: 'muted' })}</div>
        <div id="presentationMessage"></div>
      </form>
      ${status.manifest.versions.length ? `<div class="presentation-versions"><strong>Published versions</strong><ul>${status.manifest.versions.map((version: any) => `<li>v${esc(version.version)} · ${esc(version.publishedAt)} <button type="button" data-presentation-rollback="${esc(version.version)}">Restore as next version</button></li>`).join('')}</ul></div>` : ''}
    </uib-panel>`;
    const form = target.querySelector<HTMLFormElement>('#presentationForm')!;
    target.querySelector('[data-presentation-back]')?.addEventListener('click', () => void mountPresentation(target, key));
    const read = () => {
      const data = new FormData(form);
      const tokens = JSON.parse(String(data.get('tokens') ?? '{}')); const typography = JSON.parse(String(data.get('typography') ?? '{}'));
      tokens['--app-color-primary'] = String(data.get('primaryColor') ?? ''); tokens['--app-color-surface'] = String(data.get('surfaceColor') ?? ''); typography['--app-font-body'] = String(data.get('bodyFont') ?? '');
      const componentDefaults = structuredClone(editing.draft.componentDefaults) as Record<string, Record<string, string | number | boolean>>;
      componentFields.forEach((field: any, index: number) => {
        const enabled = data.has(`component-${index}-enabled`);
        if (!enabled) { delete componentDefaults[field.tagName]?.[field.name]; if (!Object.keys(componentDefaults[field.tagName] ?? {}).length) delete componentDefaults[field.tagName]; return; }
        const raw = field.setting.type === 'boolean' ? data.has(`component-${index}-value`) : data.get(`component-${index}-value`);
        const value = field.setting.type === 'number' ? Number(raw) : field.setting.type === 'boolean' ? Boolean(raw) : String(raw ?? '');
        componentDefaults[field.tagName] = { ...(componentDefaults[field.tagName] ?? {}), [field.name]: value };
      });
      return { ...editing.draft, name: String(data.get('name') ?? ''), tokens, typography, css: String(data.get('css') ?? ''), componentDefaults, assets: JSON.parse(String(data.get('assets') ?? '[]')) };
    };
    const message = (value: string, failure = false) => { target.querySelector('#presentationMessage')!.innerHTML = failure ? `<div class="error">${esc(value)}</div>` : `<p>${esc(value)}</p>`; };
    editing.bind(form, 'design', read, value => ({ name: value.name, primaryColor: value.tokens['--app-color-primary'] ?? '#1f4f8f', surfaceColor: value.tokens['--app-color-surface'] ?? '#ffffff', bodyFont: value.typography['--app-font-body'] ?? value.tokens['--app-font-body'] ?? '', css: value.css, tokens: JSON.stringify(value.tokens, null, 2), typography: JSON.stringify(value.typography, null, 2), assets: JSON.stringify(value.assets, null, 2), ...Object.fromEntries(componentFields.flatMap((field: any, index: number) => [[`component-${index}-enabled`, value.componentDefaults[field.tagName]?.[field.name] !== undefined], [`component-${index}-value`, value.componentDefaults[field.tagName]?.[field.name] ?? field.setting.default ?? '']])) }));
    const save = async () => { if (!await editing.flush()) throw new Error(editing.lifecycle.failure ?? 'Resolve the retained presentation draft before continuing.'); };
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      try { await save(); message('Draft saved.'); }
      catch (error) { message(error instanceof Error ? error.message : String(error), true); }
    });
    target.querySelector('[data-action="presentation-publish"]')?.addEventListener('click', async () => {
      try { await save(); await api(`${endpoint}/publish`, { method: 'POST' }); await mountPresentation(target, key); }
      catch (error) { message(error instanceof Error ? error.message : String(error), true); }
    });
    target.querySelectorAll<HTMLButtonElement>('[data-presentation-rollback]').forEach((button) => button.addEventListener('click', async () => {
      try { await api(`${endpoint}/rollback`, { method: 'POST', body: JSON.stringify({ version: Number(button.dataset.presentationRollback) }) }); await mountPresentation(target, key); }
      catch (error) { message(error instanceof Error ? error.message : String(error), true); }
    }));
  } catch (error) {
    target.innerHTML = `<div class="error">${esc(error instanceof Error ? error.message : error)}</div>`;
  }
}

async function renderApp(key: string, startPreview = false): Promise<void> {
  traceBuilder('application-selection');
  currentKey = key;
  const app = await api<any>(`/api/apps/${encodeURIComponent(key)}`);
  if (currentKey !== key) return;
  traceBuilder('application-retrieved');
  const access = await applicationAccess(key, app.appId).catch(() => undefined);
  const canEditSettings = access?.editSettings ?? false;
  const canPreview = access?.preview ?? false;
  const prototype = import.meta.env.DEV && app.key === key && ['synthetic-north','synthetic-south'].includes(key)
    && ['56429', '56449', '56459', '56469', '56545', '56479', '56489', '56499','56509'].includes(location.port);
  const ux11 = prototype ? await import('./ux11/prototype.js') : undefined;
  if (currentKey !== key) return;
  currentView = 'application';
  const defs: TemplateSettingDefinition[] = app.templateDefinition?.settings ?? [];
  let group = '';
  const controls = defs.map((def) => {
    const header = def.group && def.group !== group ? (group = def.group, `<div class="group">${esc(group)}</div>`) : '';
    return header + settingControl(def, app.settings, canEditSettings);
  }).join('');
  shell(`
    <div class="breadcrumb"><button type="button" data-action="home">Applications</button><span>/</span><strong>${esc(app.name)}</strong></div>
    <section class="app-hero" data-app-header>
      <div class="app-icon">${esc(appInitial(app))}</div>
      <div class="app-summary">
        <div class="app-title-row"><h1>${esc(app.name)}</h1>${appStatusBadge(app.status)}</div>
        <div id="application-header-details">
          <p><span>/${esc(app.key)}</span><span class="app-id">${icon('info')}${esc(app.appId)}</span></p>
          <p>${esc(app.settings?.description ?? 'A sample application built with the UI Platform.')}</p>
        </div>
      </div>
      <div class="app-header-actions">
        <button type="button" class="app-details-toggle" data-app-details-toggle aria-controls="application-header-details" aria-expanded="true" hidden>Show details</button>
        <details class="app-actions">
          <summary class="icon-button" aria-label="Application actions" title="Application actions">⋯</summary>
          <div class="app-actions-list">
            <button type="button" data-app-action="preview">Current Preview</button>
            <button type="button" data-app-action="export">Export ZIP</button>
            <button type="button" data-app-action="delete">Delete to OS Trash</button>
          </div>
        </details>
      </div>
    </section>
    ${app.valid?'':`<div class="error">${app.issues.map((x:string)=>esc(x)).join('<br>')}</div>`}
    <uib-tabs class="app-tabs" selected="0">
      <uib-tab>${icon('info')}<span>Overview</span></uib-tab>
      <uib-tab>${icon('calendar')}<span>Pages</span></uib-tab>
      <uib-tab>${icon('info')}<span>Packages</span></uib-tab>
      <uib-tab>${icon('calendar')}<span>Presentation</span></uib-tab>
      <uib-tab>${icon('external-link')}<span>Preview</span></uib-tab>
      <uib-tab>${icon('workspace-gear')}<span>Settings</span></uib-tab>
      <uib-tab-panel>
        <form id="settingsForm">
          <uib-panel class="content-panel details-panel" heading="Application Settings">
            <p class="note">${canEditSettings ? 'Editable for this Application.' : 'Read-only for this identity.'} Template-provided values appear as effective Application settings. The URL key is fixed at creation.</p>
            <fieldset class="settings-grid" ${canEditSettings ? '' : 'disabled'}>${controls}</fieldset>
            <div class="actions">
              ${actionButton('save', 'Save Changes', { disabled: true, variant: 'primary', icon: 'check', type: 'submit' })}
              ${actionButton('preview', 'Current Preview', { variant: 'muted', icon: 'external-link' })}
              ${actionButton('export', 'Export ZIP', { variant: 'muted', icon: 'external-link' })}
              ${actionButton('delete', 'Delete to OS Trash', { variant: 'danger', icon: 'x' })}
            </div>
            <p class="note">Folder/URL name is immutable. Pages: ${app.pages.map((r:string)=>`<code>${esc(r)}</code>`).join(', ') || 'none'}</p>
            <div id="appMessage"></div>
          </uib-panel>
        </form>
      </uib-tab-panel>
      <uib-tab-panel><div id="builderTarget"></div></uib-tab-panel>
      <uib-tab-panel><div id="appPackagesTarget"></div></uib-tab-panel>
      <uib-tab-panel><div id="presentationTarget"></div></uib-tab-panel>
      <uib-tab-panel>
        <uib-panel class="content-panel" heading="Current Preview">
          <div id="previewTarget"><p class="note">Click Current Preview to start this app through the platform-managed preview runtime.</p></div>
        </uib-panel>
      </uib-tab-panel>
      <uib-tab-panel>
        <uib-panel class="content-panel" heading="Application Settings">
          <p class="note">Persistent template settings are edited in Overview. Package and page tools live in their own tabs.</p>
        </uib-panel>
      </uib-tab-panel>
    </uib-tabs>`, false);
  const builderTarget = root!.querySelector<HTMLElement>('#builderTarget')!;
  const startBuilder = () => mountBuilder(builderTarget, { key: app.key, name: app.name, appId: app.appId });
  if (!ux11) void startBuilder();
  const packagesTarget=root!.querySelector<HTMLElement>('#appPackagesTarget')!;
  const presentationTarget=root!.querySelector<HTMLElement>('#presentationTarget')!;
  let designLoaded=false;
  const openDesign=()=>{
    if (designLoaded || !packagesTarget.isConnected) return;
    designLoaded=true;
    void mountAppPackages(packagesTarget,app.key);
    void mountPresentation(presentationTarget,app.key);
  };
  if (!ux11 || new URLSearchParams(location.search).has('r2Baseline')) openDesign();

  const form = root!.querySelector<HTMLFormElement>('#settingsForm')!;
  if (!ux11) {
    const settingsPanel = root!.querySelector('uib-tabs.app-tabs > uib-tab-panel:last-child');
    settingsPanel?.replaceChildren(form);
  }
  form.querySelector<HTMLElement>('[data-action="save"]')!.hidden = true;
  const editing = await settingsSession(app, form, () => {
    const next = structuredClone(app.settings);
    form.querySelectorAll<any>('[data-setting]').forEach(el => setPath(next, el.dataset.setting!, el.localName === 'uib-checkbox' ? Boolean(el.checked) : el.localName === 'uib-forms-number' ? Number(el.value) : el.value));
    return next;
  }, value => {
    app.settings = structuredClone(value);
    form.querySelectorAll<any>('[data-setting]').forEach(el => { const next = getPath(value, el.dataset.setting!); if (el.localName === 'uib-checkbox') el.checked = Boolean(next); else if (el.value !== next) el.value = next; });
  }, canEditSettings);
  const saveSettings = () => editing.flush();
  form.addEventListener('submit', event => { event.preventDefault(); void saveSettings(); });

  const tabs = root!.querySelector<any>('uib-tabs.app-tabs')!;
  const header = root!.querySelector<HTMLElement>('[data-app-header]')!;
  const canRemove = access?.remove ?? false;
  for (const [command, permitted] of [['preview', canPreview], ['delete', canRemove]] as const) {
    for (const control of root!.querySelectorAll<HTMLButtonElement>(`[data-action="${command}"],[data-app-action="${command}"]`)) {
      control.disabled = !permitted;
      if (!permitted) control.hidden = true;
    }
  }
  const details = root!.querySelector<HTMLElement>('#application-header-details')!;
  const detailsToggle = root!.querySelector<HTMLButtonElement>('[data-app-details-toggle]')!;
  const showHeaderDetails = (expanded: boolean) => {
    details.hidden = !expanded;
    header.classList.toggle('is-compact', !expanded);
    detailsToggle.setAttribute('aria-expanded', String(expanded));
    detailsToggle.textContent = expanded ? 'Hide details' : 'Show details';
  };
  detailsToggle.addEventListener('click', () => showHeaderDetails(details.hidden !== false));
  root!.querySelectorAll<HTMLButtonElement>('[data-app-action]').forEach(button => button.addEventListener('click', () => {
    const menu = button.closest('details')!; menu.open = false;
    menu.querySelector<HTMLElement>('summary')!.focus();
    root!.querySelector<HTMLElement>(`#settingsForm [data-action="${button.dataset.appAction}"]`)?.click();
  }));
  let previewStarted = false;
  let previewStarting = false;
  const preview = async () => {
    if (previewStarting) return;
    if (!canPreview) {
      root!.querySelector('#previewTarget')!.textContent = 'Preview is unavailable for this identity.';
      return;
    }
    const refreshPreview = editing.lifecycle.dirty || !!editing.lifecycle.inFlight;
    previewStarting = true;
    const target = root!.querySelector('#previewTarget')!;
    try {
      if (!(await saveSettings())) { target.innerHTML = '<div class="error">Preview was not started because changes could not be saved.</div>'; return; }
      if (previewStarted && !refreshPreview) return;
      target.innerHTML = '<p class="note">Starting preview...</p>';
      const previewInfo = await api<{url:string}>(`/api/apps/${encodeURIComponent(key)}/preview`, { method:'POST' });
      const previewUrl = new URL(previewInfo.url);
      previewUrl.searchParams.set('platform-preview', String(Date.now()));
      target.innerHTML = `<iframe class="preview-frame" src="${esc(previewUrl.toString())}" title="${esc(app.name)} preview"></iframe>`;
      previewStarted = true;
    }
    catch(error) { target.innerHTML=`<div class="error">${esc(error instanceof Error ? error.message : error)}</div>`; }
    finally { previewStarting = false; }
  };
  tabs.addEventListener('uib-tabs-change', (event: Event) => {
    if (event.target !== tabs) return;
    const selected = Number((event as CustomEvent<{ newValue?: number }>).detail?.newValue);
    detailsToggle.hidden = selected === 0;
    showHeaderDetails(selected === 0);
    if (selected === 4) void preview();
  });
  root!.querySelector('[data-action="preview"]')?.addEventListener('click', () => {
    tabs.selected = '4';
    void preview();
  });
  root!.querySelector('[data-action="export"]')?.addEventListener('click', async () => {
    try { await exportApplication(key); }
    catch { alert('Export is unavailable. Check your access and try again.'); }
  });
  root!.querySelector('[data-action="delete"]')?.addEventListener('click', async () => {
    try { if (await removeApplication(app)) { currentKey = null; await refresh(); renderHome(); } }
    catch { alert('Removal was refused or unavailable. Check your access and try again.'); }
  });
  root!.querySelector('.breadcrumb button')?.addEventListener('click', () => renderHome());
  if (ux11) {
    const mounted = ux11.mountUx11Prototype({ name: app.name, key, appId: app.appId, header, original: tabs,
      canPreview, canRemove, openDesign, openPreview: () => void preview(), openApplicationNavigation: () => {
        const openMenu = () => {
          const menus=builderTarget.querySelector<HTMLDetailsElement>('details[data-group="Menus"]');
          if (menus) { menus.open=true; menus.querySelector('summary')?.focus(); }
        };
        if (builderTarget.querySelector('details[data-group="Menus"]')) openMenu();
        else void import('./builder-workspace/shell.js').then(({loadWorkspaceNavigation})=>loadWorkspaceNavigation()).then(openMenu).catch(()=>{});

      },
    });
    destroyUx11 = mounted.destroy;
    void startBuilder();
    if (startPreview) mounted.showPreview();
  } else if (startPreview) {
    tabs.selected = '4';
    void preview();
  }
}

if (!artifactEditorMounted) {
await refresh().catch(() => { apps = []; templates = []; });
if (import.meta.env.DEV) window.addEventListener('ui-platform-development-identity-change', () => {
  const generation = ++automationIdentity;
  platformCapabilities = undefined;
  listState.query = '';
  listState.sort = 'name';
  listState.descending = false;
  listState.hidden = new Set(applicationColumns.filter(column => column.initiallyHidden).map(column => column.id));
  void closeAutomation();
  automationPanel.replaceChildren();
  developerTools.open = securityTools.open = false;
  currentKey = null; currentView = 'applications'; shell('<p>Loading authorized Applications.</p>');
  void Promise.all([refreshPlatformCapabilities(), refresh()]).catch(() => { apps = []; templates = []; }).finally(() => {
    if (generation === automationIdentity) renderHome(false);
  });
});
if (window.location.pathname === '/packages') renderPackages(false);
else renderHome(false);
window.addEventListener('popstate', () => {
  if (window.location.pathname === '/packages') renderPackages(false);
  else renderHome(false);
});
const events = new EventSource('/api/events');
events.addEventListener('artifact-change', event => {
  document.dispatchEvent(new CustomEvent('ui-platform-artifact-change', { detail: JSON.parse(event.data) }));
});
events.addEventListener('workspace-change', async () => {
  try { await refresh(); } catch { return; }
  document.dispatchEvent(new CustomEvent('ui-platform-workspace-change'));
  if (!currentKey && currentView === 'applications') renderApplicationRows();
  // If a detail screen is open, leave current unsaved inputs alone; Vite preview itself handles source HMR.
});
}
