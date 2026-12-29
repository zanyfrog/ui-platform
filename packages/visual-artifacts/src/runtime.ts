import { renderComponentInstance, ComponentRegistry } from '@ui-base/ui/component-reference';
import { mountComposedPage } from './composition-runtime.js';
export { mountComposedPage };
import { assertManagedVisualRevision, managedVisualComposition } from './revision-guard.js';
import type { CompositionDefinition } from './composition.js';
import '@ui-base/forms';
import { evaluate } from './expression.js';
import { resolveMode } from './form.js';
import { pageAdmissionKind } from './page-admission.js';
import { attachFormRuntime } from './form-runtime.js';
import type { FormRuntimeOptions } from './form-runtime.js';
import { readPackageSettings, valueErrors } from './model.js';
import { validateArtifact } from './validation.js';
import { resolveDatasetGridColumns } from './dataset-grid.js';
import { gridQuery } from './dataset-grid-query.js';
import { reconcileAroundAnchors } from './stable-dom.js';
import type { Action, ArtifactMetadata, FunctionContext, LayoutRule, PackageComponent, RuntimeArtifact } from './model.js';

export interface RuntimeOptions extends FormRuntimeOptions {
  /** Host adapter selects services per released artifact, including nested Forms. No authority is stored here. */
  servicesForArtifact?: (metadata: ArtifactMetadata) => NonNullable<RuntimeOptions['services']>;
  components: RuntimeArtifact[]; packages: PackageComponent[];
  inputs?: Record<string, unknown>; sources?: Record<string, unknown>; context?: Record<string, unknown>; route?: Record<string, unknown>;
  slots?: Node[]; navigate?: (to: string) => void;
  presentationCss?: string;
  regions?: Record<string, RuntimeArtifact>;
  /** Internal composition scope: all Regions of one Page share state and sources. */
  sharedScope?: { state: Record<string, unknown>; data: Record<string, unknown>; subscribers: Set<() => void>; initialized: boolean; requestGenerations?: Map<string, number> };
  regionScope?: RuntimeOptions['sharedScope'];
  regionInputs?: Record<string, unknown>;
  assetUrl?: (relative: string) => string;
  services?: Record<string, (input: unknown) => unknown | Promise<unknown>>;
  onError?: (error: unknown) => void;
  /** Explicit URL ownership for plain pathname hosts or the Preview iframe. */
  pageFragmentNavigation?: boolean;
  /** Explicit saved Page paths admitted by the owning pathname host. */
  pageRoutes?: string[];
}
export interface ArtifactInstance { host: HTMLElement; root: ShadowRoot; state: Record<string, unknown>; update: (inputs: Record<string, unknown>) => void; destroy: () => void; formAction?: (kind: 'form-submit' | 'form-reset') => void; selectFormRecord?: (datasetId: string, recordId: string) => Promise<boolean>; onFormSelection?: (listener: (datasetId: string, recordId: string) => void) => void }

export async function loadRuntimePackages(packages: PackageComponent[]): Promise<void> {
  for (const pkg of packages) if (pkg.moduleUrl) await import(/* @vite-ignore */ pkg.moduleUrl);
}
const styles = new Set(['width', 'height', 'margin', 'padding', 'display', 'gridTemplateColumns', 'gridColumn', 'gap', 'alignItems', 'justifyContent', 'flexDirection', 'flex']);
export function layoutCss(layout: RuntimeArtifact['metadata']['layout']): string {
  const rule = (id: string, values?: LayoutRule) => `[data-uip-node="${id}"]{${Object.entries(values ?? {}).map(([key, value]) => {
    if (!styles.has(key) || /[{};<>]/.test(String(value))) throw new Error('Unsupported declarative layout value. Use local CSS for advanced rules.');
    return `${key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}:${value}`;
  }).join(';')}}`;
  return Object.entries(layout ?? {}).map(([id, item]) => rule(id, item.base) + `@media(max-width:1023px){${rule(id, item.tablet)}}@media(max-width:639px){${rule(id, item.mobile)}}`).join('\n');
}

/** Both preview and application pages call this renderer. Shadow roots are artifact/instance CSS boundaries. */
export function mountVisualArtifact(artifact: RuntimeArtifact, options: RuntimeOptions): ArtifactInstance {
  if (options.servicesForArtifact) options = { ...options, services: options.servicesForArtifact(artifact.metadata) };
  assertManagedVisualRevision(artifact, options.components);
  const errors = validateArtifact(artifact, options.components, options.packages, Object.keys(options.services ?? {})).filter(d => d.severity === 'error');
  if (errors.length) throw new Error(errors.map(d => d.message).join('\n'));
  const m = artifact.metadata;
  const presentations = [...(m.dataGrids ?? []), ...(m.collectionQueries ?? [])];
  const host = document.createElement('div'); host.dataset.uipArtifact = m.artifactId;
  const root = host.attachShadow({ mode: 'open' });
  const state = options.sharedScope?.state ?? structuredClone(m.state ?? {});
  let inputs: Record<string, unknown> = {}, disposed = false;
  const data: Record<string, unknown> = options.sharedScope?.data ?? {};
  const gridColumns = new Map<string, Array<{ key: string; label: string }> | null>();
  const recordFields = new Map<string, Map<string, string> | null>();
  const selectedGridRecords = new Map<string, string>();
  const selectedRepeatedRecords = new Map<string, string>();
  const gridSorts = new Map<string, { fieldId: string; direction: 'asc' | 'desc' }>();
  const gridFilters = new Map<string, Array<{ fieldId: string; value: string | boolean }>>();
  const gridSearches = new Map<string, string>();
  const gridSearchTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const gridFilterBars = new Map<string, HTMLElement>();
  const gridSchemaTypes = new Map<string, Map<string, string>>();
  const nested = new Map<string, ArtifactInstance>();
  const nestedInputs = new Map<string, string>();
  const boundEvents = new Map<HTMLElement, Array<{ name: string; listener: EventListener }>>();
  let actionError: string | undefined;
  const paintActionError = () => {
    root.querySelector('[data-uip-action-error]')?.remove();
    if (!actionError) return;
    const feedback = document.createElement('p'); feedback.dataset.uipActionError = ''; feedback.setAttribute('role', 'alert');
    feedback.textContent = actionError; root.append(feedback);
  };
  const report = (error: unknown) => {
    actionError = `Action could not complete: ${error instanceof Error ? error.message : String(error)}`;
    paintActionError(); (options.onError ?? console.error)(error);
  };
  const view = document.defaultView!;
  let fragmentFrame = 0;
  let releaseFragmentFocus: (() => void) | undefined;
  const fragmentFeedback = (message: string) => {
    report(new Error(message));
    let feedback = root.querySelector<HTMLElement>('[data-uip-anchor-feedback]');
    if (!feedback) { feedback = document.createElement('p'); feedback.dataset.uipAnchorFeedback = ''; feedback.setAttribute('role', 'status'); root.append(feedback); }
    feedback.textContent = message;
  };
  const followFragment = (requested = view.location.hash, scroll = true) => {
    if (disposed || !host.isConnected || !requested) return false;
    const hash = requested;
    if (!/^#[a-z][a-z0-9-]*$/.test(hash)) { fragmentFeedback('This Page supports only literal lowercase section fragments.'); return false; }
    const targets = [...root.querySelectorAll<HTMLElement>('[id]')].filter(n => n.id === hash.slice(1));
    const target = targets[0];
    const wrapper = target?.parentElement;
    const atPageRoot = target?.parentNode === root || wrapper?.parentNode === root && wrapper.classList.contains('uip-layout-item') && !!wrapper.dataset.uipNode && !wrapper.hasAttribute('data-uip-component') && wrapper.children.length === 1;
    if (targets.length !== 1 || target.tagName !== 'SECTION' || !atPageRoot || !target.dataset.uipNode || target.hasAttribute('data-uip-component') || !target.getClientRects().length || view.getComputedStyle(target).visibility === 'hidden' || target.closest('[hidden],[inert]')) { fragmentFeedback(`Cannot navigate to ${hash}: the section is missing, ambiguous, unsupported or hidden.`); return false; }
    if (!scroll) return true;
    root.querySelector('[data-uip-anchor-feedback]')?.remove();
    releaseFragmentFocus?.();
    if (!target.hasAttribute('tabindex')) {
      target.setAttribute('tabindex', '-1');
      const release = () => { target.removeEventListener('blur', release); if (target.getAttribute('tabindex') === '-1') target.removeAttribute('tabindex'); if (releaseFragmentFocus === release) releaseFragmentFocus = undefined; };
      releaseFragmentFocus = release; target.addEventListener('blur', release, { once: true });
    }
    target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'start' });
    return true;
  };
  const scheduleFragment = () => { view.cancelAnimationFrame(fragmentFrame); fragmentFrame = view.requestAnimationFrame(() => followFragment()); };
  const fragmentClick = (event: Event) => {
    const mouse = event as MouseEvent;
    if (event.defaultPrevented || mouse.button !== 0 || mouse.ctrlKey || mouse.metaKey || mouse.shiftKey || mouse.altKey) return;
    const link = event.composedPath().find(n => n instanceof HTMLAnchorElement) as HTMLAnchorElement | undefined;
    if (!link || link.getRootNode() !== root || link.target && link.target !== '_self' || link.hasAttribute('download')) return;
    const href = link.getAttribute('href');
    if (href?.startsWith('/') && !href.startsWith('//') && options.pageRoutes && options.navigate) {
      event.preventDefault();
      if (options.pageRoutes.filter(route => route === href).length !== 1) { fragmentFeedback(`Cannot navigate to missing or ambiguous Page ${href}.`); return; }
      options.navigate(href); return;
    }
    if (!fragmentsEnabled || !href?.startsWith('#')) return;
    event.preventDefault();
    if (!/^#[a-z][a-z0-9-]*$/.test(href)) { fragmentFeedback('Unsupported section fragment. Use a literal lowercase Anchor ID.'); return; }
    if (!followFragment(href, false)) return;
    if (view.location.hash !== href) view.history.pushState(view.history.state, '', href);
    followFragment(href);
  };
  const fragmentsEnabled = m.kind === 'page' && !m.shellId && options.pageFragmentNavigation === true;
  const pageLinksEnabled = (m.kind === 'page' || m.kind === 'shell') && options.pageFragmentNavigation === true;
  if (pageLinksEnabled) root.addEventListener('click', fragmentClick);
  if (fragmentsEnabled) { view.addEventListener('hashchange', scheduleFragment); view.addEventListener('popstate', scheduleFragment); }
  const registry = new ComponentRegistry();
  for (const pkg of options.packages) if (pkg.definition) registry.registerManifest({ components: [pkg.definition] }, { packageId: (pkg.definition as unknown as { ownership: { package: { packageId: string } } }).ownership.package.packageId });
  const validateInputs = (next: Record<string, unknown>) => {
    const effective: Record<string, unknown> = {};
    for (const key of Object.keys(next)) if (m.kind !== 'page' && !Object.hasOwn(m.public?.properties ?? {}, key)) throw new Error(`Unknown public property: ${key}.`);
    for (const [key, contract] of Object.entries(m.public?.properties ?? {})) {
      effective[key] = next[key] === undefined ? structuredClone(contract.default) : next[key];
      const issues = valueErrors(effective[key], contract, key); if (issues.length) throw new Error(issues.join('\n'));
    }
    return m.kind !== 'component' ? { ...effective, ...next } : effective;
  };
  inputs = validateInputs(options.inputs ?? {});
  for (const [name, source] of Object.entries(m.sources ?? {})) if (!Object.hasOwn(data, name)) data[name] = structuredClone(source.kind === 'fixture' ? source.value : undefined);
  Object.assign(data, structuredClone(options.sources ?? {}));
  const scope = () => ({ ...data, public: inputs, local: state, fields: Object.fromEntries((m.form?.fields ?? []).filter(f => options.fieldAuthorization?.[m.form!.datasetId]?.[f.key]?.read !== false).map(f => [f.datasetFieldId, (state.values as Record<string, unknown>)?.[f.key]])), context: options.context ?? {}, route: options.route ?? {} });
  const emit = (name: string, payload: Record<string, unknown>) => {
    const contract = m.public?.events[name]; if (!contract) throw new Error(`Undeclared event: ${name}.`);
    const issues = Object.entries(contract.payload).flatMap(([key, field]) => valueErrors(payload[key], field, key));
    if (Object.keys(payload).some(key => !Object.hasOwn(contract.payload, key))) issues.push('Event payload has undeclared fields.');
    if (issues.length) throw new Error(issues.join('\n'));
    host.dispatchEvent(new CustomEvent(name, { detail: structuredClone(payload), bubbles: true, composed: true }));
  };
  const repaint = () => { if (options.sharedScope) for (const render of options.sharedScope.subscribers) render(); else render(); };
  const requestGenerations = options.sharedScope ? options.sharedScope.requestGenerations ??= new Map<string, number>() : new Map<string, number>();
  const sortedGridInput = (grid: NonNullable<ArtifactMetadata['dataGrids']>[number], sort?: { fieldId: string; direction: 'asc' | 'desc' }, filters = gridFilters.get(grid.node) ?? [], search = gridSearches.get(grid.node) ?? '') => {
    if (sort && (!grid.columns.some(column => column.fieldId === sort.fieldId && column.sortable) || !['asc', 'desc'].includes(sort.direction))) throw new Error('This column cannot be sorted.');
    for (const filter of filters) { const definition = grid.filters?.find(item => item.enabled && item.fieldId === filter.fieldId); const actual = gridSchemaTypes.get(grid.node)?.get(filter.fieldId); if (!definition || typeof filter.value !== (definition.type === 'boolean' ? 'boolean' : 'string') || (definition.type === 'boolean' ? actual !== 'boolean' : !['string', 'text'].includes(actual ?? ''))) throw new Error('The configured filter field is unavailable.'); }
    const resolved = gridColumns.get(grid.node);
    const loads = (m.onLoad ?? []).filter(action => action.kind === 'service' && action.reference === 'dataset.read' && !action.filter && action.resultState === grid.resultState && action.input && typeof action.input === 'object' && 'literal' in action.input && (action.input.literal as any)?.datasetId === grid.datasetId);
    if (!resolved || loads.length !== 1) throw new Error('The saved Grid query is unavailable.');
    const action = loads[0] as Extract<Action, { kind: 'service' }>;
    const base = (action.input as { literal: Record<string, unknown> }).literal;
    const fields = grid.columns.map((column, index) => ({ fieldId: column.fieldId, key: resolved[index]!.key }));
    if (search && (!grid.search?.enabled || grid.search.fieldIds.some(id => !['string', 'text'].includes(gridSchemaTypes.get(grid.node)?.get(id) ?? '')))) throw new Error('The configured search field is unavailable.');
    return { node: grid.node, datasetId: grid.datasetId, ...(sort ? { fieldId: sort.fieldId, direction: sort.direction } : {}), filters, ...(search ? { search } : {}), query: gridQuery(base, fields, { sort, filters, ...(search ? { search: { fieldIds: grid.search!.fieldIds, value: search } } : {}) }) };
  };
  const applyGridSort = async (grid: NonNullable<ArtifactMetadata['dataGrids']>[number], sort?: { fieldId: string; direction: 'asc' | 'desc' }, filters = gridFilters.get(grid.node) ?? [], search = gridSearches.get(grid.node) ?? '') => {
    let generation: number | undefined;
    const status = gridFilterBars.get(grid.node)?.querySelector<HTMLElement>('[data-uip-query-status]');
    try {
      const service = options.services?.['dataset.gridQuery'];
      if (!service) throw new Error('Protected Grid sorting is unavailable.');
      const input = sortedGridInput(grid, sort, filters, search);
      generation = (requestGenerations.get(grid.resultState) ?? 0) + 1;
      requestGenerations.set(grid.resultState, generation);
      if (status) status.textContent = 'Loading records.';
      const result = await service(input);
      if (disposed || requestGenerations.get(grid.resultState) !== generation) return false;
      if (!Array.isArray(result)) throw new Error('The protected query returned an invalid result.');
      state[grid.resultState] = { loading: false, empty: !result.length, error: false, denied: false, rows: result, result };
      if (sort) gridSorts.set(grid.node, sort); else gridSorts.delete(grid.node);
      gridFilters.set(grid.node, filters); gridSearches.set(grid.node, search); actionError = undefined; repaint(); return true;
    } catch (error) { if (!disposed && (generation === undefined || requestGenerations.get(grid.resultState) === generation)) report(error); return false; }
    finally { if (status && (generation === undefined || requestGenerations.get(grid.resultState) === generation)) status.textContent = ''; }
  };
  const collectionToolbar = (grid: NonNullable<ArtifactMetadata['dataGrids']>[number], collection = false): HTMLElement | undefined => {
    const id = grid.node;
    let gridToolbar: HTMLElement | undefined;
    const configured = (grid.filters ?? []).filter(filter => filter.enabled);
            if (configured.length || grid.search?.enabled || collection && grid.columns.some(column => column.sortable)) {
              gridToolbar = gridFilterBars.get(id);
              if (!gridToolbar) {
                gridToolbar = document.createElement('div'); gridToolbar.setAttribute('aria-label', 'Grid filters');
                if (collection) { gridToolbar.setAttribute('aria-label', 'Collection query controls'); gridToolbar.style.gridColumn = '1 / -1'; }
                const status = document.createElement('span'); status.dataset.uipQueryStatus = ''; status.setAttribute('role', 'status'); gridToolbar.append(status);
                if (collection && grid.columns.some(column => column.sortable)) {
                  const sort = document.createElement('uib-forms-select') as HTMLElement & { value: string };
                  sort.setAttribute('label', 'Sort records');
                  sort.setAttribute('option-items', JSON.stringify([{ value: '', label: 'Default order' }, ...grid.columns.filter(column => column.sortable).flatMap(column => [{ value: `${column.fieldId}:asc`, label: `${column.label} ascending` }, { value: `${column.fieldId}:desc`, label: `${column.label} descending` }])]));
                  const active = gridSorts.get(id); if (active) sort.setAttribute('value', `${active.fieldId}:${active.direction}`);
                  sort.addEventListener('uib-forms-select-change', () => {
                    const [fieldId, direction] = sort.value.split(':');
                    if (fieldId && direction !== 'asc' && direction !== 'desc') return;
                    const requested = fieldId ? { fieldId, direction: direction as 'asc' | 'desc' } : undefined;
                    void applyGridSort(grid, requested).finally(() => {
                      const applied = gridSorts.get(id);
                      sort.setAttribute('value', applied ? `${applied.fieldId}:${applied.direction}` : '');
                    });
                  });
                  gridToolbar.append(sort);
                }
                if (grid.search?.enabled) {
                  const search = document.createElement('uib-forms-textbox') as HTMLElement & { value: string };
                  search.setAttribute('label', 'Search'); search.setAttribute('placeholder', grid.search.placeholder || 'Search'); search.setAttribute('maxlength', '128');
                  search.setAttribute('value', gridSearches.get(id) ?? '');
                  search.addEventListener('input', () => { const value = search.value; clearTimeout(gridSearchTimers.get(id)); gridSearchTimers.set(id, setTimeout(() => { if (!disposed) void applyGridSort(grid, gridSorts.get(id), gridFilters.get(id) ?? [], value); }, 300)); });
                  gridToolbar.append(search);
                  const clearSearch = document.createElement('uib-action-button'); clearSearch.textContent = 'Clear search'; clearSearch.addEventListener('click', () => { clearTimeout(gridSearchTimers.get(id)); search.value = ''; void applyGridSort(grid, gridSorts.get(id), gridFilters.get(id) ?? [], ''); }); gridToolbar.append(clearSearch);
                }
                for (const filter of configured) {
                  const control = document.createElement(filter.type === 'boolean' ? 'uib-forms-select' : 'uib-forms-textbox') as HTMLElement & { value: string };
                  control.dataset.uipCollectionFilter = filter.fieldId;
                  control.setAttribute('label', filter.label);
                  if (filter.type === 'boolean') control.setAttribute('option-items', JSON.stringify([{ value: '', label: 'All' }, { value: 'true', label: 'True' }, { value: 'false', label: 'False' }]));
                  const active = gridFilters.has(id) ? gridFilters.get(id)!.find(item => item.fieldId === filter.fieldId)?.value : filter.defaultValue;
                  if (active !== undefined) control.setAttribute('value', String(active));
                  control.addEventListener(`${control.localName}-change`, () => {
                    const value = control.value, next = (gridFilters.get(id) ?? []).filter(item => item.fieldId !== filter.fieldId);
                    if (value !== '') next.push({ fieldId: filter.fieldId, value: filter.type === 'boolean' ? value === 'true' : value });
                    void applyGridSort(grid, gridSorts.get(id), next);
                  });
                  gridToolbar.append(control);
                  const clear = document.createElement('uib-action-button'); clear.textContent = `Clear ${filter.label}`; clear.addEventListener('click', () => { void applyGridSort(grid, gridSorts.get(id), (gridFilters.get(id) ?? []).filter(item => item.fieldId !== filter.fieldId)).then(applied => { if (applied) control.setAttribute('value', ''); }); }); gridToolbar.append(clear);
                }
                const clearAll = document.createElement('uib-action-button'); clearAll.textContent = 'Clear filters'; clearAll.addEventListener('click', () => { void applyGridSort(grid, gridSorts.get(id), []).then(applied => { if (applied) for (const control of gridToolbar!.querySelectorAll('[data-uip-collection-filter]')) control.setAttribute('value', ''); }); }); gridToolbar.append(clearAll); gridFilterBars.set(id, gridToolbar);
              }
            }
    return gridToolbar;
  };
  const setState = (name: string, value: unknown) => { if (!Object.hasOwn(state, name)) throw new Error(`Unknown local state: ${name}.`); requestGenerations.set(name, (requestGenerations.get(name) ?? 0) + 1); state[name] = value; repaint(); };
  const actions = async (items: Action[], current: Record<string, unknown>, event?: Event) => {
    actionError = undefined; paintActionError();
    try {
      for (const item of items) {
        if (disposed) return;
        if (item.kind === 'form-load-record') {
          const origin = event?.currentTarget;
          if (!(origin instanceof HTMLElement)) throw new Error('Select a record from a configured collection.');
          if (origin.localName === 'uib-card' && event?.type === 'uib-card-select') {
            const sourceNodes = [...template.content.querySelectorAll<HTMLElement>('[data-uip-node]')];
            const source = sourceNodes.filter(node => node.dataset.uipNode === origin.dataset.uipNode);
            const targetNodes = sourceNodes.filter(node => node.dataset.uipNode === item.target);
            const form = targetNodes.length === 1 ? options.components.find(component => component.metadata.componentId === targetNodes[0].dataset.uipComponent)?.metadata.form : undefined;
            const repeaters = (m.repeaters ?? []).filter(repeater => {
              let parent = source[0]?.parentElement;
              while (parent && parent.dataset.uipNode !== repeater.node) parent = parent.parentElement;
              return Boolean(parent);
            });
            const repeat = repeaters.length === 1 ? repeaters[0] : undefined;
            const resultState = repeat && typeof repeat.collection === 'string' ? /^local\.([A-Za-z]\w*)\.rows$/.exec(repeat.collection)?.[1] : undefined;
            const reads = (m.onLoad ?? []).filter(action => action.kind === 'service' && action.reference === 'dataset.read' && action.resultState === resultState && action.input && typeof action.input === 'object' && 'literal' in action.input && (action.input.literal as any)?.datasetId === form?.datasetId);
            const record = repeat && current[repeat.item];
            const rows = resultState && (state[resultState] as { rows?: unknown[] } | undefined)?.rows;
            const identity = form && record && typeof record === 'object' && Object.hasOwn(record, form.primaryKey) ? (record as Record<string, unknown>)[form.primaryKey] : undefined;
            const confirmed = repeat && selectedRepeatedRecords.get(repeat.node);
            origin.toggleAttribute('selected', typeof identity === 'string' && identity === confirmed);
            if (source.length !== 1 || !form || !repeat || reads.length !== 1 || !Array.isArray(rows) || !rows.includes(record) || typeof identity !== 'string' || !identity) throw new Error('The selected record is no longer available to this Form.');
            const candidates = [...nested.values()].filter(instance => instance.host.dataset.uipNode === item.target && instance.selectFormRecord);
            if (candidates.length !== 1) throw new Error('The target Form is unavailable or ambiguous.');
            if (await candidates[0].selectFormRecord!(form.datasetId, identity)) selectedRepeatedRecords.set(repeat.node, identity);
            continue;
          }
          if (origin.localName !== 'uib-data-grid' || event?.type !== 'uib-record-select') throw new Error('Select a record from a configured Data Grid.');
          const grid = m.dataGrids?.find(entry => entry.node === origin.dataset.uipNode);
          const identity = (event as CustomEvent).detail?.identity;
          const key = origin.getAttribute('selection-key');
          const query = grid && state[grid.resultState] as { rows?: unknown[] } | undefined;
          if (!grid || !key || ['__proto__', 'prototype', 'constructor'].includes(key) || typeof identity !== 'string' || !identity || !Array.isArray(query?.rows) || !query.rows.some(row => row && typeof row === 'object' && Object.hasOwn(row, key) && (row as Record<string, unknown>)[key] === identity)) throw new Error('The selected record is no longer available.');
          const candidates = [...nested.values()].filter(instance => instance.host.dataset.uipNode === item.target && instance.selectFormRecord);
          if (candidates.length !== 1) throw new Error('The target Form is unavailable or ambiguous.');
          if (await candidates[0].selectFormRecord!(grid.datasetId, identity)) selectedGridRecords.set(grid.node, identity);
        }
        else if (item.kind === 'form-submit' || item.kind === 'form-reset') {
          const candidates = [...nested.values()].filter(instance => instance.host.dataset.uipNode === item.target && instance.formAction);
          if (candidates.length !== 1) throw new Error('The target Form is unavailable or ambiguous.');
          candidates[0].formAction!(item.kind);
        }
        else if (item.kind === 'set') { if (!Object.hasOwn(state, item.state)) throw new Error(`Unknown local state: ${item.state}.`); requestGenerations.set(item.state, (requestGenerations.get(item.state) ?? 0) + 1); state[item.state] = evaluate(item.value, current); }
        else if (item.kind === 'emit') emit(item.event, Object.fromEntries(Object.entries(item.payload ?? {}).map(([key, value]) => [key, evaluate(value, current)])));
        else if (item.kind === 'navigate') { if (!options.navigate) throw new Error('No navigation adapter.'); options.navigate(String(evaluate(item.to, current))); }
        else if (item.kind === 'service') {
          const service = options.services?.[item.reference];
          if (!service) throw new Error(`Service reference has no executable adapter: ${item.reference}.`);
          const target = item.resultState;
          if (target && !Object.hasOwn(state, target)) throw new Error('Unknown service result state.');
          let input = item.input ? evaluate(item.input, current) : undefined;
          if (item.filter) input = { ...(input as Record<string, unknown>), where: { field: item.filter.field, op: 'eq', value: evaluate(item.filter.value, current) } };
          const generation = target ? (requestGenerations.get(target) ?? 0) + 1 : 0;
          const selectedAtRequest = item.selection ? state[item.selection.state] : undefined;
          if (target) {
            requestGenerations.set(target, generation);
            const previous = state[target] as { rows?: unknown[] } | null | undefined;
            // Keep already-authorized results visible while a refresh is in flight.
            // A failed read below still clears them rather than presenting stale data.
            state[target] = { loading: true, empty: false, error: false, denied: false, rows: Array.isArray(previous?.rows) ? previous.rows : [] };
            repaint();
          }
          const active = () => !disposed && (!target || requestGenerations.get(target) === generation);
          try {
            const sorted = item.reference === 'dataset.read' && target ? presentations.filter(grid => grid.resultState === target && (gridSorts.has(grid.node) || (gridFilters.get(grid.node)?.length ?? 0) > 0 || !!gridSearches.get(grid.node))) : [];
            const gridService = options.services?.['dataset.gridQuery'];
            const result = sorted.length === 1 && gridService ? await gridService(sortedGridInput(sorted[0]!, gridSorts.get(sorted[0]!.node))) : await service(input);
            if (!active()) return;
            if (target) {
              if (!Array.isArray(result)) throw new Error('The protected query returned an invalid result.');
              state[target] = { loading: false, empty: result.length === 0, error: false, denied: false, rows: result, result };
              if (item.selection && selectedAtRequest !== null && selectedAtRequest !== undefined && selectedAtRequest !== '' && state[item.selection.state] === selectedAtRequest && !result.some(row => row && row[item.selection!.primaryKey] === selectedAtRequest)) state[item.selection.state] = null;
            }
          } catch (cause) {
            if (!active()) return;
            if (!target) throw cause;
            const code = cause && typeof cause === 'object' && 'code' in cause ? String(cause.code) : '';
            const denied = ['APPLICATION_DATA_REQUEST_DENIED', 'APPLICATION_DATA_UNAUTHENTICATED'].includes(code);
            state[target] = { loading: false, empty: false, error: !denied, denied, rows: [], message: cause instanceof Error ? cause.message : String(cause) };
            actionError = denied ? 'Dataset access was denied. Check your sign-in and Dataset permissions.' : 'The Dataset could not be loaded. Check its connection and try again.';
            repaint(); return;
          }
        }
        else if (item.kind === 'record-delete') {
          const service = options.services?.['dataset.deleteRecord'];
          if (!service) { state[item.resultState] = { success: false, committed: false, commitOutcome: 'not-committed', code: 'RECORD_DELETE_UNAVAILABLE' }; repaint(); return; }
          let recordId: unknown;
          try { recordId = evaluate(item.recordId, current); }
          catch { state[item.resultState] = { success: false, committed: false, commitOutcome: 'not-committed', code: 'RECORD_TARGET_EVALUATION_FAILED' }; repaint(); return; }
          try {
            const result = await service({ kind: item.kind, version: item.version, datasetId: item.datasetId, primaryFieldId: item.primaryFieldId, recordId });
            if (disposed) return;
            state[item.resultState] = result;
            if (!(result && typeof result === 'object' && 'success' in result && result.success === true && 'committed' in result && result.committed === true)) { repaint(); return; }
          } catch (cause) {
            // Transport failure cannot establish whether a write committed.
            const rejected = cause && typeof cause === 'object' && 'commitOutcome' in cause && cause.commitOutcome === 'not-committed';
            if (!disposed) { state[item.resultState] = { success: false, committed: false, commitOutcome: rejected ? 'not-committed' : 'unknown', message: cause instanceof Error ? cause.message : String(cause) }; repaint(); } return;
          }
        }
        else if (item.kind === 'workflow') {
          if (item.resultState && !Object.hasOwn(state, item.resultState)) throw new Error('Unknown Workflow result state.');
          const service = options.services?.['workflow.run'];
          if (!service) { if (item.resultState) state[item.resultState] = { success: false, error: 'WORKFLOW_UNAVAILABLE', commitOutcome: 'not-committed' }; else throw new Error('Workflow adapter is unavailable.'); }
          else {
            let primaryRecordId: unknown;
            try { primaryRecordId = evaluate(item.primaryRecordId, current); } catch { if (item.resultState) state[item.resultState] = { success: false, error: 'WORKFLOW_TARGET_INVALID', commitOutcome: 'not-committed' }; repaint(); return; }
            try { const result = await service({ workflowId: item.workflowId, primaryRecordId }); if (!disposed && item.resultState) state[item.resultState] = result; }
            catch (cause) { if (!item.resultState) throw cause; if (!disposed) state[item.resultState] = { success: false, error: cause instanceof Error ? cause.message : 'WORKFLOW_OUTCOME_UNKNOWN', commitOutcome: cause instanceof Error && (cause.message === 'WORKFLOW_REQUEST_DENIED' || (cause as Error & { commitOutcome?: string }).commitOutcome === 'not-committed') ? 'not-committed' : 'unknown' }; }
          }
        }
        else if (item.kind === 'function') {
          const fn = artifact.functions?.[item.name]; if (!fn) throw new Error(`Unknown custom function: ${item.name}.`);
          const context: FunctionContext = { public: inputs, local: state, root, event, setState, emit }; fn(context);
        }
      }
      repaint();
    } catch (error) { report(error); }
  };
  const template = document.createElement('template'); template.innerHTML = artifact.source;
  const formSelectionListeners = new Set<(datasetId: string, recordId: string) => void>();
  const formRuntime = m.form ? attachFormRuntime(m, root, state, options, () => inputs, () => render(), emit, (datasetId, recordId) => { for (const listener of formSelectionListeners) listener(datasetId, recordId); }) : undefined;
  for (const child of options.slots ?? []) host.append(child);
  const listeners = new Set(['click', 'dblclick', 'input', 'change', 'submit', 'reset', 'keydown', 'keyup', 'keypress', 'focusin', 'focusout', 'pointerdown', 'pointerup', 'pointermove', 'mousedown', 'mouseup', 'mousemove', 'touchstart', 'touchend', 'contextmenu', ...(m.events ?? []).map(e => e.event), ...options.packages.flatMap(p => [...Object.keys(p.definition?.runtime.events ?? {}), ...(p.events ?? [])])]);
  // Public emissions originate on the host; internal events end at this artifact boundary.
  for (const name of listeners) root.addEventListener(name, event => event.stopPropagation());
  function render(): void {
    if (disposed) return;
    const restoreFormFocus = formRuntime?.captureFocus();
    const focused = root.activeElement as HTMLElement | null;
    const focusedNode = focused?.getAttribute('data-uip-node');
    const focusedPart = focused?.shadowRoot?.activeElement?.getAttribute('part');
    releaseFragmentFocus?.();
    formRuntime?.prepare();
    // Nested hosts survive parent renders; their parent-owned listeners must not accumulate.
    for (const [element, bindings] of boundEvents) for (const binding of bindings) element.removeEventListener(binding.name, binding.listener);
    boundEvents.clear();
    const used = new Set<string>();
    const anchors = new Map<Node, Node>();
    const preserve = (node: HTMLElement): Node => {
      if (!root.contains(node)) return node;
      const marker = document.createComment('stable component'); anchors.set(marker, node); return marker;
    };
    const transfer = (from: Element, to: Element) => {
      const listeners = boundEvents.get(from as HTMLElement); if (!listeners) return;
      for (const binding of listeners) { from.removeEventListener(binding.name, binding.listener); to.addEventListener(binding.name, binding.listener); }
      boundEvents.delete(from as HTMLElement); boundEvents.set(to as HTMLElement, listeners);
    };
    const process = (element: Element, current: Record<string, unknown>, prefix: string, repeating = false): Node[] => {
      const id = element.getAttribute('data-uip-node') ?? '';
      let gridToolbar: HTMLElement | undefined;
      const override = resolveMode(m, inputs.mode)[id];
      if (override && !m.form?.fields.some(f => f.node === id)) {
        if (override.visible !== undefined) (element as HTMLElement).hidden = !override.visible;
        if (override.editable !== undefined) element.toggleAttribute('readonly', !override.editable);
        if (override.label !== undefined) element.setAttribute('label', override.label);
      }
      const repeat = !repeating && m.repeaters?.find(r => r.node === id);
      if (repeat) {
        const config = (m.collectionQueries ?? []).find(item => item.node === id);
        if (config && !gridColumns.get(id)) {
          const message = document.createElement('p');
          const denied = gridColumns.get(id) === null;
          message.setAttribute('role', denied ? 'alert' : 'status');
          message.textContent = denied ? 'Collection fields are unavailable or access was denied.' : 'Loading collection fields.';
          return [message];
        }
        const controls = config && gridColumns.get(id) ? collectionToolbar(config, true) : undefined;
        const collection = evaluate(repeat.collection, current) ?? [];
        if (!Array.isArray(collection)) throw new Error(`Repeater ${id} requires an array.`);
        if (!collection.length) {
          const queryName = typeof repeat.collection === 'string' ? /^local\.([A-Za-z]\w*)\.rows$/.exec(repeat.collection)?.[1] : undefined;
          const result = queryName ? state[queryName] as { loading?: boolean; denied?: boolean; error?: boolean } | null | undefined : undefined;
          const message = document.createElement('p');
          const failed = result?.denied || result?.error;
          message.setAttribute('role', failed ? 'alert' : 'status');
          message.textContent = result?.denied ? 'Records are unavailable. Check your sign-in and Dataset access.'
            : result?.error ? 'Records could not be loaded. Check the Dataset connection and try again.'
            : queryName && (!result || result.loading) ? 'Loading records…' : 'No records to display.';
          return controls ? [preserve(controls), message] : [message];
        }
        const items = collection.flatMap((value, index) => process(element.cloneNode(true) as Element, { ...current, [repeat.item]: value, ...(repeat.index ? { [repeat.index]: index } : {}) }, `${prefix}/${id}:${index}`, true));
        return controls ? [preserve(controls), ...items] : items;
      }
      if (m.conditions?.some(condition => {
        if (condition.node !== id) return false;
        try { return !evaluate(condition.when, current); }
        catch { state.presentationError = 'A conditional field is unavailable until its dependencies are valid and readable.'; return true; }
      })) return [];
      const settings = JSON.parse(element.getAttribute('data-uip-settings') ?? '{}') as Record<string, unknown>;
      const packageDefinition = options.packages.find(pkg => pkg.id === element.getAttribute('data-uip-component'))?.definition;
      if (packageDefinition) Object.assign(settings, readPackageSettings(packageDefinition, Object.fromEntries([...element.attributes].map(attr => [attr.name, attr.value])), settings));
      const bindings = m.bindings?.filter(binding => binding.node === id) ?? [];
      if (bindings.some(binding => binding.recordField) && recordFields.get(id) === null) {
        const unavailable = document.createElement('span'); unavailable.setAttribute('role','alert');
        unavailable.textContent = 'Record field is unavailable or access was denied.'; return [unavailable];
      }
      if (bindings.some(binding => binding.recordField) && !recordFields.has(id)) {
        const pending = document.createElement('span'); pending.setAttribute('role', 'status');
        pending.textContent = 'Loading record field…'; return [pending];
      }
      const publicInputs = { ...settings };
      for (const binding of bindings) {
        const field = binding.recordField;
        const repeat = field && m.repeaters?.find(item => item.node === field.repeaterNode);
        const resolvedKey = field && recordFields.get(binding.node)?.get(field.fieldId);
        const value = field ? repeat && resolvedKey ? evaluate(`${repeat.item}.${resolvedKey}`, current) : undefined : evaluate(binding.value, current), [kind, name] = binding.target.split(':');
        // An empty or unavailable record has no setting value. Omitting it lets
        // the component's declared default apply and keeps undefined out of
        // the JSON-only component rendering contract.
        if (kind === 'setting') { if (value == null) delete settings[name]; else settings[name] = value; }
        else if (kind === 'property') { publicInputs[name] = value; (element as unknown as Record<string, unknown>)[name] = value; }
        else if (kind === 'text') element.textContent = String(value ?? '');
        else if (kind === 'attribute') { if (typeof value === 'boolean') element.toggleAttribute(name, value); else if (value == null) element.removeAttribute(name); else element.setAttribute(name, String(value)); }
        else if (kind === 'style') (element as HTMLElement).style.setProperty(name, String(value ?? ''));
      }
      if (options.assetUrl) for (const name of ['src', 'href', 'poster']) {
        const value = element.getAttribute(name)?.replace(/^(?:\.\.\/)+|^\.\//, '');
        if (value?.startsWith('assets/')) element.setAttribute(name, options.assetUrl(value));
      }
      if (element.localName === 'img' && options.assetUrl) element.addEventListener('error', () => {
        if (!disposed) report(new Error(`Image could not load or decode: ${element.getAttribute('src') ?? '(missing source)'}`));
      }, { once: true });
      const regionId = element.getAttribute('data-uip-region');
      if (regionId && Object.hasOwn(options.regions ?? {}, regionId)) {
        const key = `region/${regionId}`; used.add(key);
        let instance = nested.get(key);
        if (!instance) { instance = mountVisualArtifact(options.regions![regionId], { ...options, inputs: options.regionInputs, regionInputs: undefined, regions: undefined, sharedScope: options.regionScope, regionScope: undefined }); nested.set(key, instance); }
        element.replaceChildren(preserve(instance.host));
      } else for (const child of [...element.children]) { const projected = process(child, current, prefix); if (projected.length !== 1 || projected[0] !== child) child.replaceWith(...projected); }
      if (element.localName === 'uip-slot') { const slot = document.createElement('slot'); slot.name = element.getAttribute('name') ?? ''; if (element.hasAttribute('slot')) slot.slot = element.getAttribute('slot')!; slot.append(...element.childNodes); return [slot]; }
      const componentId = element.getAttribute('data-uip-component');
      let output = element as HTMLElement;
      if (componentId) {
        const component = options.components.find(c => c.metadata.componentId === componentId);
        if (component) {
          const key = `${prefix}/${id}`; used.add(key);
          let instance = nested.get(key);
          const inputSnapshot = JSON.stringify(publicInputs);
          if (!instance) { instance = mountVisualArtifact(component, { ...options, inputs: publicInputs, slots: [...element.childNodes], sources: undefined, presentationCss: undefined, regions: undefined, sharedScope: undefined, regionScope: undefined }); nested.set(key, instance); nestedInputs.set(key, inputSnapshot);
            instance.onFormSelection?.((datasetId, recordId) => {
              let changed = false;
              for (const grid of m.dataGrids ?? []) if (grid.datasetId === datasetId && m.events?.some(event => event.node === grid.node && event.event === 'uib-record-select' && event.actions.some(action => action.kind === 'form-load-record' && action.target === id))) {
                if (selectedGridRecords.get(grid.node) !== recordId) { selectedGridRecords.set(grid.node, recordId); changed = true; }
              }
              for (const event of m.events ?? []) if (event.event === 'uib-card-select' && event.actions.some(action => action.kind === 'form-load-record' && action.target === id)) {
                const source = [...template.content.querySelectorAll<HTMLElement>('[data-uip-node]')].filter(node => node.dataset.uipNode === event.node && node.localName === 'uib-card');
                const repeats = (m.repeaters ?? []).filter(repeat => { let parent = source[0]?.parentElement; while (parent && parent.dataset.uipNode !== repeat.node) parent = parent.parentElement; return Boolean(parent); });
                const repeat = source.length === 1 && repeats.length === 1 ? repeats[0] : undefined;
                const resultState = repeat && typeof repeat.collection === 'string' ? /^local\.([A-Za-z]\w*)\.rows$/.exec(repeat.collection)?.[1] : undefined;
                const read = (m.onLoad ?? []).filter(action => action.kind === 'service' && action.reference === 'dataset.read' && action.resultState === resultState && action.input && typeof action.input === 'object' && 'literal' in action.input && (action.input.literal as any)?.datasetId === datasetId);
                if (repeat && read.length === 1 && selectedRepeatedRecords.get(repeat.node) !== recordId) { selectedRepeatedRecords.set(repeat.node, recordId); changed = true; }
              }
              if (changed && !disposed) repaint();
            });
          }
          else { if (nestedInputs.get(key) !== inputSnapshot) { instance.update(publicInputs); nestedInputs.set(key, inputSnapshot); } if (instance.host.childNodes.length || element.childNodes.length) instance.host.replaceChildren(...element.childNodes); }
          output = instance.host;
          if (element.hasAttribute('slot')) output.slot = element.getAttribute('slot')!;
          output.dataset.uipNode = id;
        } else {
          const pkg = options.packages.find(p => p.id === componentId);
          if (!pkg) throw new Error(`Unresolved component: ${componentId}.`);
          if (!customElements.get(pkg.tagName)) throw new Error(`Package runtime is not registered: ${pkg.tagName}.`);
          if (pkg.definition) {
            // Authored HTML slot children own their content. Suppress only the
            // generated default, preserving explicitly stored legacy values.
            const stored = JSON.parse(element.getAttribute('data-uip-settings') ?? '{}');
            for (const [key, contract] of Object.entries(pkg.definition.builder.settings)) if (contract.binding?.kind === 'slot' && !Object.hasOwn(stored, key)) {
              const slot = contract.binding.name || 'default';
              const authored = [...element.childNodes].some(child => child.nodeType === Node.TEXT_NODE ? slot === 'default' && Boolean(child.textContent?.trim()) : child instanceof Element && (child.getAttribute('slot') || 'default') === slot);
              if (authored) settings[key] = '';
            }
            const presentedSettings = { ...settings };
            if (options.assetUrl) for (const [key, contract] of Object.entries(pkg.definition.builder.settings)) {
              const value = presentedSettings[key];
              if (contract.format === 'image-url' && typeof value === 'string' && value.startsWith('assets/')) presentedSettings[key] = options.assetUrl(value);
            }
            output = renderComponentInstance(pkg.definition, { componentId, settings: presentedSettings }, { registry, document, preview: false });
            const ownedAttributes = new Set(Object.values(pkg.definition.builder.settings).filter(s => s.binding?.kind === 'attribute').map(s => s.binding!.name));
            for (const mode of Object.values(pkg.definition.builder.interactionModes ?? {})) for (const name of Object.keys(mode.attributes)) ownedAttributes.add(name);
            for (const attr of element.attributes) if (!ownedAttributes.has(attr.name) && !['data-uip-settings', 'data-uip-component'].includes(attr.name)) output.setAttribute(attr.name, attr.value);
            output.append(...element.childNodes);
          } else {
            for (const [key, value] of Object.entries(settings)) {
              if (typeof value === 'boolean') output.toggleAttribute(key, value); else if (typeof value === 'object') (output as unknown as Record<string, unknown>)[key] = value; else output.setAttribute(key, String(value));
            }
          }
          for (const binding of bindings.filter(b => b.target.startsWith('property:'))) {
            const field = binding.recordField;
            const repeat = field && m.repeaters?.find(item => item.node === field.repeaterNode);
            const key = field && recordFields.get(binding.node)?.get(field.fieldId);
            (output as unknown as Record<string, unknown>)[binding.target.slice(9)] = field ? repeat && key ? evaluate(`${repeat.item}.${key}`, current) : undefined : evaluate(binding.value, current);
          }
          if (output.localName === 'uib-card') {
            const load = m.events?.find(entry => entry.node === id && entry.event === 'uib-card-select')?.actions.find(action => action.kind === 'form-load-record');
            if (load?.kind === 'form-load-record') {
              const target = [...template.content.querySelectorAll<HTMLElement>('[data-uip-node]')].filter(node => node.dataset.uipNode === load.target);
              const form = target.length === 1 ? options.components.find(component => component.metadata.componentId === target[0].dataset.uipComponent)?.metadata.form : undefined;
              const repeats = (m.repeaters ?? []).filter(repeat => Object.hasOwn(current, repeat.item));
              const repeat = repeats.length === 1 ? repeats[0] : undefined;
              const record = repeat && current[repeat.item];
              const identity = form && record && typeof record === 'object' && Object.hasOwn(record, form.primaryKey) ? (record as Record<string, unknown>)[form.primaryKey] : undefined;
              output.toggleAttribute('selected', typeof identity === 'string' && identity === selectedRepeatedRecords.get(repeat?.node ?? ''));
            }
          }
          const grid = m.dataGrids?.find(item => item.node === id);
          if (componentId === '@ui-base/ui:uib-data-grid' && grid) {
            const previous = [...root.querySelectorAll<HTMLElement>('uib-data-grid[data-uip-node]')].filter(node => node.dataset.uipNode === id);
            if (previous.length === 1) {
              const existing = previous[0];
              for (const attr of [...output.attributes]) if (!['loading', 'sort-field', 'sort-direction', 'selected-identity', 'empty-label'].includes(attr.name) && existing.getAttribute(attr.name) !== attr.value) existing.setAttribute(attr.name, attr.value);
              output = existing;
            }
            const table = output as HTMLElement & { rows: unknown[]; columns: Array<{ key: string; label: string }> };
            const resolved = gridColumns.get(id), queryState = state[grid.resultState] as { rows?: unknown[]; loading?: boolean } | undefined;
            const columns = resolved?.map((column, index) => ({ ...column, fieldId: grid.columns[index]!.fieldId, sortable: grid.columns[index]!.sortable === true })) ?? [];
            const rows = resolved && Array.isArray(queryState?.rows) ? queryState.rows : [];
            if (JSON.stringify(table.columns) !== JSON.stringify(columns)) table.columns = columns;
            if (JSON.stringify(table.rows) !== JSON.stringify(rows)) table.rows = rows;
            const applied = gridSorts.get(id);
            if (applied) { if (table.getAttribute('sort-field') !== applied.fieldId) table.setAttribute('sort-field', applied.fieldId); if (table.getAttribute('sort-direction') !== applied.direction) table.setAttribute('sort-direction', applied.direction); }
            const sortListener: EventListener = event => { const detail = (event as CustomEvent).detail; void applyGridSort(grid, { fieldId: detail?.fieldId, direction: detail?.direction }); };
            table.addEventListener('uib-sort-request', sortListener); boundEvents.set(table, [...(boundEvents.get(table) ?? []), { name: 'uib-sort-request', listener: sortListener }]);
            const selected = selectedGridRecords.get(id);
            if (selected && table.getAttribute('selected-identity') !== selected) table.setAttribute('selected-identity', selected); else if (!selected && table.hasAttribute('selected-identity')) table.removeAttribute('selected-identity');
            table.toggleAttribute('loading', resolved === undefined || queryState?.loading === true);
            if (resolved === null) table.setAttribute('empty-label', 'Dataset fields are unavailable or access was denied.');
            gridToolbar = collectionToolbar(grid);
          }
        }
      }
      for (const binding of m.events?.filter(e => e.node === id) ?? []) {
        const listener: EventListener = event => {
            if (event.defaultPrevented) return;
          if (event.target !== event.currentTarget && componentId) return;
            const execute = () => { if (!event.defaultPrevented) void actions(binding.actions, { ...current, event: { detail: (event as CustomEvent).detail } }, event); };
            // Cancelable component events finish dispatch (including legacy
            // cancellation forwarding) before declarative actions may execute.
            if (event.cancelable && event instanceof CustomEvent) queueMicrotask(execute); else execute();
        };
        output.addEventListener(binding.event, listener);
        boundEvents.set(output, [...(boundEvents.get(output) ?? []), { name: binding.event, listener }]);
      }
      // Preserve an unaffected Form field even when a declarative condition or
      // binding requires a structural render. paint() applies mutable Form
      // state after reconciliation. Changes to static markup still replace it.
      if (!componentId && m.form?.fields.some(field => field.node === id) && !output.childNodes.length) {
        const previous = [...root.querySelectorAll<HTMLElement>('[data-uip-node]')].filter(node => node.dataset.uipNode === id);
        const old = previous.length === 1 ? previous[0] : undefined;
        const mutable = new Set(['value', 'required', 'readonly', 'disabled', 'label', 'help', 'checked', 'hidden']);
        const staticAttrs = (node: Element) => [...node.attributes].filter(attr => !mutable.has(attr.name)).map(attr => [attr.name, attr.value]).sort(([a], [b]) => a!.localeCompare(b!));
        if (old && old.localName === output.localName && !old.childNodes.length && JSON.stringify(staticAttrs(old)) === JSON.stringify(staticAttrs(output))) {
          transfer(output, old);
          return [preserve(old)];
        }
      }
      const projected = componentId && (nested.has(`${prefix}/${id}`) || componentId === '@ui-base/ui:uib-data-grid' && m.dataGrids?.some(grid => grid.node === id)) ? preserve(output) : output;
      return gridToolbar ? [preserve(gridToolbar), projected] : [projected];
    };
    const fragment = template.content.cloneNode(true) as DocumentFragment;
    for (const child of [...fragment.children]) { const projected = process(child, scope(), 'root'); if (projected.length !== 1 || projected[0] !== child) child.replaceWith(...projected); }
    const style = document.createElement('style');
    const css = `:host{display:block}.uip-layout-item{box-sizing:border-box;min-width:0}img{max-width:100%;height:auto}\n${options.presentationCss ?? ''}\n${artifact.css}\n${layoutCss(m.layout)}`;
    style.textContent = options.assetUrl ? css.replace(/url\(\s*(['"]?)((?:\.\.\/|\.\/)*assets\/[^)'"\s]+)\1\s*\)/g, (_, _quote, relative: string) => `url("${options.assetUrl!(relative.replace(/^(?:\.\.\/)+|^\.\//, ''))}")`) : css;
    const next = document.createDocumentFragment(); next.append(style, fragment);
    if (m.form) {
      const formNode = [...next.querySelectorAll<HTMLElement>('[data-uip-node]')].find(node => node.dataset.uipNode === m.form!.node);
      const selector = root.querySelector<HTMLElement>('[data-uip-record-selector]');
      const reset = root.querySelector<HTMLElement>('[data-uip-form-reset]');
      if (formNode && selector) formNode.before(preserve(selector));
      if (formNode && reset) formNode.after(preserve(reset));
    }
    if (!anchors.size || !reconcileAroundAnchors(root, next, anchors, transfer)) {
      for (const [marker, existing] of anchors) marker.parentNode?.replaceChild(existing, marker);
      root.replaceChildren(next);
    }
    paintActionError();
    if (!restoreFormFocus && focusedNode && focusedPart) {
      const replacement = [...root.querySelectorAll<HTMLElement>('[data-uip-node]')].find(node => node.dataset.uipNode === focusedNode);
      const control = [...replacement?.shadowRoot?.querySelectorAll<HTMLElement>('[part]') ?? []].find(node => node.getAttribute('part') === focusedPart);
      control?.focus({ preventScroll: true });
    }
    if (fragmentsEnabled) scheduleFragment();
    formRuntime?.paint();
    restoreFormFocus?.();
    for (const [key, instance] of nested) if (!used.has(key)) { instance.destroy(); nested.delete(key); nestedInputs.delete(key); }
  }
  render();
  for (const node of new Set((m.bindings ?? []).filter(binding => binding.recordField).map(binding => binding.node))) {
    const bindings = (m.bindings ?? []).filter(binding => binding.node === node && binding.recordField);
    const datasetId = bindings[0]!.recordField!.datasetId;
    const ids = [...new Set(bindings.map(binding => binding.recordField!.fieldId))];
    const schema = options.services?.['dataset.schema'];
    if (!schema || bindings.some(binding => binding.recordField!.datasetId !== datasetId)) { recordFields.set(node, null); continue; }
    void Promise.resolve().then(() => schema({ kind:'binding', datasetId, node, fieldIds:ids })).then(value => {
      if (disposed) return;
      const fields = resolveDatasetGridColumns(datasetId, ids.map(fieldId => ({fieldId,label:''})), value as import('./dataset-grid.js').DatasetGridSchema, options.fieldAuthorization?.[datasetId]);
      recordFields.set(node, new Map(ids.map((id, index) => [id, fields[index]!.key])));
    }).catch(() => { if (!disposed) recordFields.set(node, null); }).finally(() => { if (!disposed) repaint(); });
  }
  for (const grid of presentations) {
    const schema = options.services?.['dataset.schema'];
    if (!schema) { gridColumns.set(grid.node, null); continue; }
    void Promise.resolve().then(() => schema({ datasetId: grid.datasetId, node: grid.node, fieldIds: grid.columns.map(column => column.fieldId), ...((grid.filters ?? []).some(filter => filter.enabled) || grid.search?.enabled ? { includeTypes: true } : {}) })).then(value => {
      if (!disposed) { const schema = value as import('./dataset-grid.js').DatasetGridSchema; gridColumns.set(grid.node, resolveDatasetGridColumns(grid.datasetId, grid.columns, schema, options.fieldAuthorization?.[grid.datasetId])); gridSchemaTypes.set(grid.node, new Map(schema.fields.map(field => [field.id, field.type ?? '']))); const defaults = (grid.filters ?? []).filter(filter => filter.enabled && filter.defaultValue !== undefined).map(filter => ({ fieldId: filter.fieldId, value: filter.defaultValue! })); if (grid.defaultSort || defaults.length) void applyGridSort(grid, grid.defaultSort, defaults); }
    }).catch(() => { if (!disposed) gridColumns.set(grid.node, null); }).finally(() => { if (!disposed) repaint(); });
  }
  if (presentations.some(grid => gridColumns.get(grid.node) === null)) render();
  options.sharedScope?.subscribers.add(render);
  const initialize = !options.sharedScope?.initialized;
  if (options.sharedScope) options.sharedScope.initialized = true;
  for (const [name, source] of Object.entries(m.sources ?? {})) if (initialize && source.kind === 'service' && !Object.hasOwn(options.sources ?? {}, name)) {
    const service = options.services?.[source.reference ?? ''];
    if (service) void Promise.resolve(service(undefined)).then(value => { if (!disposed) { data[name] = value; repaint(); } }).catch(report);
  }
  if (initialize && m.onLoad?.length) void actions(m.onLoad, scope());
  return { host, root, state, ...(m.form ? { onFormSelection(listener: (datasetId: string, recordId: string) => void) { formSelectionListeners.add(listener); }, selectFormRecord(datasetId: string, recordId: string) { return formRuntime!.selectRecord(datasetId, recordId); }, formAction(kind: 'form-submit' | 'form-reset') {
    if (kind === 'form-submit') { const target = root.querySelector<HTMLElement>(`[data-uip-node="${m.form!.node}"]`); const submit = target?.shadowRoot?.querySelector<HTMLElement>('[part="submit"]'); if (!submit || target?.hasAttribute('disabled')) throw new Error('The Form cannot be submitted now.'); submit.click(); }
    else { const reset = root.querySelector<HTMLElement>('[data-uip-form-reset]'); if (!reset || reset.hasAttribute('disabled')) throw new Error('The Form cannot be reset now.'); reset.click(); }
  }} : {}), update(next) { inputs = validateInputs(next); render(); }, destroy() { disposed = true; releaseFragmentFocus?.(); view.cancelAnimationFrame(fragmentFrame); root.removeEventListener('click', fragmentClick); view.removeEventListener('hashchange', scheduleFragment); view.removeEventListener('popstate', scheduleFragment); options.sharedScope?.subscribers.delete(render); formRuntime?.destroy(); nested.forEach(instance => instance.destroy()); nested.clear(); for (const [element, bindings] of boundEvents) for (const binding of bindings) element.removeEventListener(binding.name, binding.listener); boundEvents.clear(); host.remove(); } };
}

const pageDefinitions = new Map<string, { artifact: RuntimeArtifact; options: RuntimeOptions }>();
/** Fits existing application routers that render Page modules as HTML strings. */
export function createVisualPage(artifact: RuntimeArtifact, options: RuntimeOptions): { render: (context?: { navigate?: (to: string) => void; route?: string; params?: Record<string, unknown>; settings?: Record<string, unknown>; pageFragmentNavigation?: boolean; pageRoutes?: string[] }) => string } {
  if (artifact.metadata.kind !== 'page') throw new Error('Only Pages register routes.');
  const tag = `uip-page-${artifact.metadata.artifactId.toLowerCase().replaceAll('_', '-')}`;
  pageDefinitions.set(tag, { artifact, options });
  if (!customElements.get(tag)) customElements.define(tag, class extends HTMLElement {
    instance?: ArtifactInstance;
    connectedCallback() { const current = pageDefinitions.get(tag)!, graph = managedVisualComposition(current.artifact); this.instance = graph && pageAdmissionKind(current.artifact.metadata) === 'composed' ? mountComposedPage(graph.definition as CompositionDefinition, current.artifact, { ...current.options, routeId: current.artifact.metadata.routeId, assetUrl: graph.assetUrl }) : mountVisualArtifact(current.artifact, current.options); this.replaceChildren(this.instance.host); }
    disconnectedCallback() { this.instance?.destroy(); }
  });
  return { render(context = {}) { pageDefinitions.set(tag, { artifact, options: { ...options, pageRoutes: context.pageRoutes, pageFragmentNavigation: context.pageFragmentNavigation === true, navigate: context.navigate ?? options.navigate, context: context.settings ?? options.context, route: { path: context.route, ...options.route, ...context.params } } }); return `<${tag}></${tag}>`; } };
}
