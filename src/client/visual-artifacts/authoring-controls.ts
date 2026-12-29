import { iconAction } from '../components/compact-workspace.js';
import type { Action, ArtifactMetadata, DatasetDefinition, Expression, PublicInterface } from '@ui-platform/visual-artifacts';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; return node; };
export function textControl(parent: HTMLElement, label: string, value = '') {
  const row = el('label', label), input = el('input'); input.value = value; input.setAttribute('aria-label', label); row.append(input); parent.append(row); return input;
}
function choice(parent: HTMLElement, label: string, values: Array<[string, string]>, value?: string) {
  const row = el('label', label), input = el('select'); input.setAttribute('aria-label', label); values.forEach(([key, name]) => input.add(new Option(name, key))); if (value !== undefined && values.some(([key]) => key === value)) input.value = value; row.append(input); parent.append(row); return input;
}
function button(parent: HTMLElement, label: string, run: () => void | Promise<void>, error: (cause: unknown) => void) {
  const node = el('button', label); node.type = 'button'; node.onclick = () => { void Promise.resolve().then(run).catch(error); }; parent.append(node); return node;
}
/** Edits ordinary typed values. Object members are UI controls, never executable expressions. */
export function valueControls(parent: HTMLElement, label: string, value: unknown, change: (value: unknown) => void, depth = 0) {
  const type = Array.isArray(value) ? 'array' : value === null || value === undefined ? 'string' : typeof value;
  if (type === 'object' || type === 'array') {
    if (depth > 8) { parent.append(el('p', `${label}: nested value exceeds the supported authoring depth.`)); return; }
    const group = el('fieldset'); group.append(el('legend', label)); parent.append(group);
    const current = value as Record<string, unknown>;
    for (const [key, item] of Object.entries(current)) valueControls(group, `${label}.${key}`, item, next => { const copy = structuredClone(value) as Record<string, unknown>; copy[key] = next; change(copy); }, depth + 1);
    const name = type === 'object' ? textControl(group, `${label} member name`) : undefined;
    const kind = choice(group, `${label} member type`, ['string', 'number', 'boolean', 'object', 'array'].map(v => [v, v]));
    button(group, `Add ${label} member`, () => {
      const key = name?.value ?? String((value as unknown[]).length);
      if (!/^[A-Za-z][\w]*$/.test(key) && type === 'object' || ['__proto__', 'prototype', 'constructor'].includes(key) || Object.hasOwn(current, key)) throw new Error('Choose a new ordinary member name.');
      const item = kind.value === 'number' ? 0 : kind.value === 'boolean' ? false : kind.value === 'object' ? {} : kind.value === 'array' ? [] : '';
      const copy = structuredClone(value) as Record<string, unknown>; copy[key] = item; change(copy);
    }, cause => group.append(el('p', String(cause)))); return;
  }
  const input = textControl(parent, label, String(value ?? '')); input.type = type === 'boolean' ? 'checkbox' : type === 'number' ? 'number' : 'text'; input.checked = value === true;
  input.onchange = () => change(type === 'boolean' ? input.checked : type === 'number' ? Number(input.value) : input.value);
}
/** Existing path/literal expression forms only; no new evaluator or source syntax. */
function expressionControl(parent: HTMLElement, label: string, initial?: Expression) {
  const group = el('fieldset'); group.append(el('legend', label)); parent.append(group);
  const comparison = initial && typeof initial !== 'string' && 'op' in initial && initial.op === 'eq' && initial.args.every(arg => typeof arg === 'string') ? initial.args as string[] : undefined;
  const mode = choice(group, `${label} source`, [['path', 'Named source path'], ['equals', 'Named paths are equal'], ['string', 'Literal text'], ['number', 'Literal number'], ['boolean', 'Literal boolean'], ['null', 'Empty value']], comparison ? 'equals' : typeof initial === 'string' || !initial ? 'path' : 'literal' in initial ? initial.literal === null ? 'null' : typeof initial.literal : 'path');
  const input = textControl(group, `${label} value`, comparison?.[0] ?? (typeof initial === 'string' ? initial : initial && 'literal' in initial ? String(initial.literal) : 'route.id'));
  const compared = textControl(group, `${label} compare with path`, comparison?.[1] ?? 'local.selectedId');
  const showComparison = () => { compared.parentElement!.hidden = mode.value !== 'equals'; }; mode.onchange = showComparison; showComparison();
  return (): Expression => mode.value === 'equals' ? { op: 'eq', args: [input.value, compared.value] } : mode.value === 'path' ? input.value : { literal: mode.value === 'null' ? null : mode.value === 'number' ? Number(input.value) : mode.value === 'boolean' ? input.value === 'true' : input.value };
}
export interface AuthoringOptions {
  metadata: ArtifactMetadata; node?: string; bindingTargets?: string[]; fieldBindingTargets?: string[]; events?: string[]; slots?: string[]; formTargets?: Array<{ id: string; label: string }>;
  repeatScope?: { item: string; resultState: string; repeaterNode?: string };
  dataGrid?: boolean;
  change: (edit: (metadata: ArtifactMetadata) => void) => void;
  slot?: { value: string; choices: string[]; change(value: string): void };
  datasets(): Promise<Array<{ name?: string; appliedSchema?: DatasetDefinition }>>;
  workflows?(): Promise<Array<{ id: string; displayName: string }>>;
  error(cause: unknown): void;
  draft?: { kind?: string; event?: string; workflows?: Array<{ id: string; displayName: string }>; datasets?: Array<{ name?: string; appliedSchema?: DatasetDefinition }> };
  refresh?(): void;
  organized?: boolean;
  configuration?: { state?: string; query?: number };
}
export function compositionAuthoring(parent: HTMLElement, options: AuthoringOptions) {
  const { metadata, node, change, error } = options;
  if (!node) {
    const name = textControl(parent, 'Artifact display name', metadata.displayName); name.onchange = () => change(m => { m.displayName = name.value; });
    if (metadata.kind === 'page') { const route = textControl(parent, 'Page route', metadata.route); route.onchange = () => change(m => { m.route = route.value; }); }
    if (options.organized && metadata.kind === 'page') {
      pageConfiguration(parent, options);
      return;
    }
    const group = el('fieldset'); group.append(el('legend', 'Local state')); parent.append(group);
    stateControls(group, options);
    const queries = el('fieldset'); queries.append(el('legend', 'Dataset queries on load')); parent.append(queries);
    queryControls(queries, options, action => replaceQuery(options, action));
    for (const action of metadata.onLoad ?? []) if (action.kind === 'service' && action.resultState) button(queries, `Remove initial query ${action.resultState}`, () => change(m => { m.onLoad = m.onLoad?.filter(item => !(item.kind === 'service' && item.resultState === action.resultState)); }), error);
    if (metadata.kind !== 'page') publicControls(parent, metadata.public, change, error);
    return;
  }
  if (options.slot) {
    const slot = choice(parent, 'Instance child slot', [['', 'Unassigned'], ...options.slot.choices.map(v => [v, v] as [string, string])], options.slot.value);
    slot.onchange = () => options.slot!.change(slot.value);
  }
  if (options.slots?.length) parent.append(el('p', `Declared slots: ${options.slots.join(', ')}. Insert a child and assign its slot.`));
  if (options.dataGrid || metadata.repeaters?.some(item => item.node === node)) dataGridControls(parent, options);
  const binding = el('fieldset'); binding.append(el('legend', 'Instance binding')); binding.dataset.inspectorGroup = 'bindings'; parent.append(binding);
  datasetFieldBinding(binding, options);
  repeatedFieldBinding(binding, options);
  const targets = options.bindingTargets ?? ['text'];
  const target = choice(binding, 'Binding target', targets.map(v => [v, v]));
  const expr = expressionControl(binding, 'Binding');
  button(binding, 'Apply binding', () => change(m => { m.bindings = [...(m.bindings ?? []).filter(item => !(item.node === node && item.target === target.value)), { node, target: target.value, value: expr() }]; }), error);
  for (const existing of metadata.bindings?.filter(item => item.node === node) ?? []) {
    const row = el('p', `${existing.target}: ${typeof existing.value === 'string' ? existing.value : 'declarative expression'}`); binding.append(row);
    button(row, `Remove binding ${existing.target}`, () => change(m => { m.bindings = m.bindings?.filter(item => item !== m.bindings?.find(candidate => candidate.node === node && candidate.target === existing.target)); }), error);
  }
  const visibility = el('fieldset'); visibility.append(el('legend', 'Visibility')); visibility.dataset.inspectorGroup = 'bindings'; parent.append(visibility);
  const when = expressionControl(visibility, 'Visible when', metadata.conditions?.find(item => item.node === node)?.when);
  button(visibility, 'Apply visibility', () => change(m => { m.conditions = [...(m.conditions ?? []).filter(item => item.node !== node), { node, when: when() }]; }), error);
  if (metadata.conditions?.some(item => item.node === node)) button(visibility, 'Remove visibility', () => change(m => { m.conditions = m.conditions?.filter(item => item.node !== node); }), error);
  const collection = el('fieldset'); collection.append(el('legend', 'Repeated records')); collection.dataset.inspectorGroup = 'bindings'; parent.append(collection);
  const existingRepeater = metadata.repeaters?.find(item => item.node === node);
  const rows = expressionControl(collection, 'Record collection', existingRepeater?.collection);
  const itemName = textControl(collection, 'Record item name', existingRepeater?.item ?? 'record');
  const recordQueries = (metadata.onLoad ?? []).filter((action): action is QueryAction => action.kind === 'service' && action.reference === 'dataset.read' && !!action.resultState && !!queryInput(action)?.datasetId);
  const recordQuery = choice(collection, 'Repeated records query', recordQueries.map(action => [action.resultState!, action.resultState!]));
  if (!recordQueries.length) collection.append(el('p', 'Create a protected Dataset query in Data before repeating its records.'));
  button(collection, 'Repeat query records', () => {
    if (!recordQueries.some(query => query.resultState === recordQuery.value) || !/^[A-Za-z]\w*$/.test(recordQuery.value) || !/^[A-Za-z]\w*$/.test(itemName.value) || ['constructor', 'prototype', '__proto__', 'public', 'local', 'route', 'context', 'event', ...Object.keys(metadata.sources ?? {})].includes(itemName.value)) throw new Error('Choose a protected query and an ordinary record item name that does not conflict with a source.');
    const declaration = { node, collection: `local.${recordQuery.value}.rows`, item: itemName.value };
    change(m => { m.repeaters = [...(m.repeaters ?? []).filter(item => item.node !== node), declaration]; });
  }, error);
  button(collection, 'Apply repeated records', () => {
    if (!/^[A-Za-z][\w]*$/.test(itemName.value) || ['constructor', 'prototype', '__proto__'].includes(itemName.value)) throw new Error('Choose an ordinary record item name.');
    const declaration = { node, collection: rows(), item: itemName.value };
    change(m => { m.repeaters = [...(m.repeaters ?? []).filter(item => item.node !== node), declaration]; });
  }, error);
  if (existingRepeater) button(collection, 'Remove repeated records', () => change(m => { m.repeaters = m.repeaters?.filter(item => item.node !== node); }), error);
  const events = el('fieldset'); events.append(el('legend', 'Event action')); events.dataset.inspectorGroup = 'events'; parent.append(events);
  if (!options.events?.length) { events.append(el('p', 'No public event metadata is declared for this Component.')); return; }
  const draft = options.draft ?? {};
  const event = choice(events, 'Action event', options.events.map(v => [v, v === 'uib-record-select' || v === 'uib-card-select' ? 'Record selected' : v]), draft.event); event.onchange = () => { draft.event = event.value; };
  const kind = choice(events, 'Action kind', [['form-submit', 'Submit Form'], ['form-reset', 'Reset Form'], ['form-load-record', 'Load selected record into Form'], ['navigate', 'Navigate'], ['set', 'Set local state'], ['emit', 'Emit public event'], ['query', 'Protected Dataset query'], ['service', 'Existing Dataset service'], ['record-delete', 'Protected single-record delete'], ['workflow', 'Run approved Workflow']], draft.kind);
  const details = el('div'); events.append(details);
  const render = () => {
    details.replaceChildren();
    const add = (action: () => Action) => button(details, 'Add event action', () => change(m => { const declaration = m.events?.find(item => item.node === node && item.event === event.value); if (declaration) declaration.actions.push(action()); else (m.events ??= []).push({ node, event: event.value, actions: [action()] }); }), error);
    if (kind.value === 'form-submit' || kind.value === 'form-reset' || kind.value === 'form-load-record') {
      const target = choice(details, 'Target Form', (options.formTargets ?? []).map(form => [form.id, form.label]));
      if (!options.formTargets?.length) details.append(el('p', 'Insert a supported Form on this Page first.'));
      add(() => { if (!target.value) throw new Error('Choose a Form on this Page.'); if (kind.value === 'form-load-record' && !((event.value === 'uib-record-select' && metadata.dataGrids?.some(grid => grid.node === node)) || (event.value === 'uib-card-select' && options.repeatScope?.repeaterNode))) throw new Error('Choose Record selected on a configured Data Grid or a Card inside a Repeater.'); return { kind: kind.value as 'form-submit' | 'form-reset' | 'form-load-record', target: target.value }; }); return;
    }
    if (kind.value === 'workflow') {
      const selected = choice(details, 'Workflow', (draft.workflows ?? []).map(w => [w.id, w.displayName]));
      const record = expressionControl(details, 'Workflow record');
      const result = choice(details, 'Workflow result state', Object.keys(metadata.state ?? {}).map(v => [v, v]));
      details.append(el('p', 'Result retains completedSteps, committedSteps, failedStep, failedActionId and serviceEffects. Bind these paths to visible text. Transport failure has an unknown outcome; never retry automatically.'));
      button(details, 'Load approved Workflows', async () => { if (!options.workflows) throw new Error('An Application-owned protected host is required.'); draft.workflows = await options.workflows(); options.refresh?.(); }, error);
      add(() => { if (!selected.value || !result.value) throw new Error('Choose an approved Workflow and explicitly declared result state.'); return { kind: 'workflow', workflowId: selected.value, primaryRecordId: record(), resultState: result.value }; }); return;
    }
    if (kind.value === 'record-delete') {
      const explanation = el('p', 'Resolve an applied Dataset and its permanent primary field. DOE enforces current permissions and record eligibility.'); details.append(explanation);
      const renderTargets = (datasets: Array<{ name?: string; appliedSchema?: DatasetDefinition }>) => {
        const selected = choice(details, 'Delete Dataset', datasets.map(item => [item.appliedSchema!.dataset.id, item.name ?? item.appliedSchema!.dataset.name]));
        const record = expressionControl(details, 'Delete record');
        const result = choice(details, 'Delete result state', Object.keys(metadata.state ?? {}).map(v => [v, v]));
        add(() => {
          const schema = datasets.find(item => item.appliedSchema!.dataset.id === selected.value)?.appliedSchema;
          const primary = schema?.fields.filter(field => field.type === 'id');
          if (!schema || primary?.length !== 1 || !result.value) throw new Error('An applied Dataset with one declared primary identity and an explicit local result state are required.');
          return { kind: 'record-delete', version: 1, datasetId: schema.dataset.id, primaryFieldId: primary[0].id, recordId: record(), resultState: result.value };
        });
      };
      if (draft.datasets) renderTargets(draft.datasets);
      button(details, 'Load applied delete targets', async () => { draft.datasets = (await options.datasets()).filter(item => item.appliedSchema); options.refresh?.(); }, error); return;
    }
    if (kind.value === 'navigate') { const to = expressionControl(details, 'Destination', { literal: '/' }); add(() => ({ kind: 'navigate', to: to() })); }
    else if (kind.value === 'set') { const state = choice(details, 'Action local state', Object.keys(metadata.state ?? {}).map(v => [v, v])); const value = expressionControl(details, 'Action value'); add(() => { if (!state.value) throw new Error('Declare local state first.'); return { kind: 'set', state: state.value, value: value() }; }); }
    else if (kind.value === 'query') {
      const saved = (metadata.onLoad ?? []).filter((item): item is Extract<Action, { kind: 'service' }> => item.kind === 'service' && item.reference === 'dataset.read' && Boolean(item.resultState));
      if (saved.length) {
        const selected = choice(details, 'Saved query to refresh', saved.map(item => [item.resultState!, item.resultState!]));
        add(() => structuredClone(saved.find(item => item.resultState === selected.value)!));
      }
      queryControls(details, options, action => change(m => { const declaration = m.events?.find(item => item.node === node && item.event === event.value); if (declaration) declaration.actions.push(action); else (m.events ??= []).push({ node, event: event.value, actions: [action] }); }));
    }
    else if (kind.value === 'service') { const reference = choice(details, 'Existing service', [['dataset.read', 'Protected Dataset read'], ['dataset.write', 'Protected Dataset write']]); const input = expressionControl(details, 'Service input'); add(() => ({ kind: 'service', reference: reference.value, input: input() })); }
    else {
      const emitted = choice(details, 'Public event', Object.keys(metadata.public?.events ?? {}).map(v => [v, v]));
      const payload = el('div'); details.append(payload); let values: Record<string, () => Expression> = {};
      const refresh = () => { payload.replaceChildren(); values = Object.fromEntries(Object.keys(metadata.public?.events[emitted.value]?.payload ?? {}).map(key => [key, expressionControl(payload, `Payload ${key}`)])); }; emitted.onchange = refresh; refresh();
      add(() => { if (!emitted.value) throw new Error('Declare a public event first.'); return { kind: 'emit', event: emitted.value, payload: Object.fromEntries(Object.entries(values).map(([key, get]) => [key, get()])) }; });
    }
  }; kind.onchange = () => { draft.kind = kind.value; render(); }; render();
  for (const declaration of metadata.events?.filter(item => item.node === node) ?? []) declaration.actions.forEach((action, index) => {
    const row = el('p', `${declaration.event}: ${action.kind}`); events.append(row);
    button(row, `Remove ${declaration.event} action ${index + 1}`, () => change(m => { const item = m.events!.find(item => item.node === node && item.event === declaration.event)!; item.actions.splice(index, 1); if (!item.actions.length) m.events = m.events!.filter(other => other !== item); }), error);
  });
}

function dataGridControls(parent: HTMLElement, options: AuthoringOptions) {
  const key = options.dataGrid ? 'dataGrids' : 'collectionQueries';
  const group = el('fieldset'); group.dataset.inspectorGroup = 'bindings'; group.append(el('legend', options.dataGrid ? 'Data Grid columns' : 'Repeated collection query controls')); parent.append(group);
  const current = options.metadata[key]?.find(grid => grid.node === options.node);
  const repeated = !options.dataGrid && options.metadata.repeaters?.find(item => item.node === options.node);
  const queries = (options.metadata.onLoad ?? []).filter((action): action is QueryAction => action.kind === 'service' && action.reference === 'dataset.read' && !!action.resultState && !!queryInput(action)?.datasetId && (!repeated || repeated.collection === `local.${action.resultState}.rows`));
  const query = choice(group, options.dataGrid ? 'Grid query' : 'Collection query', queries.map(item => [item.resultState!, item.resultState!]), current?.resultState);
  const fieldArea = el('div'); group.append(fieldArea);
  let field: HTMLSelectElement;
  const selectedQuery = () => queries.find(item => item.resultState === query.value);
  const available = () => { const action = selectedQuery(); return action ? options.draft?.datasets?.find(item => item.appliedSchema?.dataset.id === queryInput(action)?.datasetId)?.appliedSchema?.fields ?? [] : []; };
  const draw = () => { fieldArea.replaceChildren(); field = choice(fieldArea, options.dataGrid ? 'Grid field' : 'Collection field', available().map(item => [item.id, item.key])); if (!field.options.length) fieldArea.append(el('p', 'Load authorized Dataset fields for an existing query.')); };
  query.onchange = draw; draw();
  button(group, options.dataGrid ? 'Load grid Dataset fields' : 'Load collection Dataset fields', async () => { (options.draft ??= {}).datasets = (await options.datasets()).filter(item => item.appliedSchema); draw(); }, options.error);
  button(group, options.dataGrid ? 'Add grid column' : 'Add query field', () => {
    const action = selectedQuery(), datasetId = action && queryInput(action)?.datasetId, chosen = available().find(item => item.id === field.value);
    if (typeof datasetId !== 'string' || !chosen || !action?.resultState) throw new Error('Select an authorized Dataset query and field.');
    options.change(metadata => { const old = metadata[key]?.find(grid => grid.node === options.node); if (old && (old.datasetId !== datasetId || old.resultState !== action.resultState)) throw new Error('Remove existing columns before switching the query.'); const grid = old ?? { node: options.node!, datasetId, resultState: action.resultState!, columns: [] }; if (grid.columns.some(column => column.fieldId === chosen.id)) throw new Error('This field is already a column.'); grid.columns.push({ fieldId: chosen.id, label: chosen.key }); if (!old) (metadata[key] ??= []).push(grid); });
  }, options.error);
  for (const [index, column] of (current?.columns ?? []).entries()) {
    const row = el('div'); group.append(row);
    const name = textControl(row, `Column ${index + 1} heading`, column.label);
    name.onchange = () => options.change(metadata => { const item = metadata[key]?.find(grid => grid.node === options.node)?.columns[index]; if (item) item.label = name.value; });
    const sortable = textControl(row, `Column ${index + 1} sortable`); sortable.type = 'checkbox'; sortable.checked = column.sortable === true;
    sortable.onchange = () => options.change(metadata => { const grid = metadata[key]?.find(item => item.node === options.node); const item = grid?.columns[index]; if (item) { item.sortable = sortable.checked; if (!sortable.checked && grid?.defaultSort?.fieldId === item.fieldId) delete grid.defaultSort; } });
    if (index > 0) button(row, `Move column ${index + 1} up`, () => options.change(metadata => { const columns = metadata[key]?.find(grid => grid.node === options.node)?.columns; if (columns) [columns[index - 1], columns[index]] = [columns[index], columns[index - 1]]; }), options.error);
    button(row, `Remove column ${index + 1}`, () => options.change(metadata => { const grid = metadata[key]?.find(item => item.node === options.node); if (!grid) return; const [removed] = grid.columns.splice(index, 1); if (grid.defaultSort?.fieldId === removed?.fieldId) delete grid.defaultSort; if (grid.filters) grid.filters = grid.filters.filter(filter => filter.fieldId !== removed?.fieldId); if (grid.search) { grid.search.fieldIds = grid.search.fieldIds.filter(id => id !== removed?.fieldId); if (!grid.search.fieldIds.length) grid.search.enabled = false; } if (!grid.columns.length) metadata[key] = metadata[key]?.filter(item => item !== grid); }), options.error);
  }
  if (current?.columns.some(column => column.sortable)) {
    const initial = choice(group, 'Default sort column', [['', 'None'], ...current.columns.filter(column => column.sortable).map(column => [column.fieldId, column.label] as [string, string])], current.defaultSort?.fieldId ?? '');
    const direction = choice(group, 'Default sort direction', [['asc', 'Ascending'], ['desc', 'Descending']], current.defaultSort?.direction ?? 'asc');
    button(group, 'Set default sort', () => options.change(metadata => { const grid = metadata[key]?.find(item => item.node === options.node); if (!grid) return; if (!initial.value) delete grid.defaultSort; else if (grid.columns.some(column => column.fieldId === initial.value && column.sortable)) grid.defaultSort = { fieldId: initial.value, direction: direction.value as 'asc' | 'desc' }; }), options.error);
  }
  if (current) {
    const searchArea = el('fieldset'); searchArea.append(el('legend', 'Text search'), el('p', 'Match part of a value, ignoring case. Load Dataset fields to choose text columns.')); group.append(searchArea);
    const searchEnabled = textControl(searchArea, 'Enable search'); searchEnabled.type = 'checkbox'; searchEnabled.checked = current.search?.enabled === true;
    const placeholder = textControl(searchArea, 'Search placeholder', current.search?.placeholder ?? 'Search');
    const searchChecks = current.columns.map(column => { const input = textControl(searchArea, `Search ${column.label}`); input.type = 'checkbox'; input.checked = current.search?.fieldIds.includes(column.fieldId) ?? false; return { column, input }; });
    button(searchArea, 'Apply search settings', () => {
      const ids = searchChecks.filter(item => item.input.checked).map(item => item.column.fieldId);
      if (searchEnabled.checked && (!ids.length || ids.some(id => !available().some(field => field.id === id && ['string', 'text'].includes(field.type))))) throw new Error('Load Dataset fields and select at least one text column.');
      options.change(metadata => { const grid = metadata[key]!.find(item => item.node === options.node)!; grid.search = { enabled: searchEnabled.checked, fieldIds: ids, placeholder: placeholder.value }; });
    }, options.error);
    const filterArea = el('fieldset'); filterArea.append(el('legend', 'Equality filters')); group.append(filterArea);
    button(filterArea, options.dataGrid ? 'Add filter for Grid field' : 'Add filter for collection field', () => {
      const selected = available().find(item => item.id === field.value);
      if (!selected || !current.columns.some(column => column.fieldId === selected.id) || !['boolean', 'string', 'text'].includes(selected.type)) throw new Error('Load Dataset fields and select a configured Boolean or text field.');
      options.change(metadata => { const grid = metadata[key]!.find(item => item.node === options.node)!; if ((grid.filters ?? []).some(item => item.fieldId === selected.id)) throw new Error('This field already has a filter.'); (grid.filters ??= []).push({ fieldId: selected.id, label: grid.columns.find(column => column.fieldId === selected.id)!.label, type: selected.type === 'boolean' ? 'boolean' : 'text', enabled: true }); });
    }, options.error);
    for (const [index, filter] of (current.filters ?? []).entries()) {
      const row = el('div'); filterArea.append(row);
      const label = textControl(row, `Filter ${index + 1} label`, filter.label);
      label.onchange = () => options.change(metadata => { metadata[key]!.find(item => item.node === options.node)!.filters![index]!.label = label.value; });
      const enabled = textControl(row, `Filter ${index + 1} enabled`); enabled.type = 'checkbox'; enabled.checked = filter.enabled;
      enabled.onchange = () => options.change(metadata => { metadata[key]!.find(item => item.node === options.node)!.filters![index]!.enabled = enabled.checked; });
      row.append(el('p', `${filter.type === 'boolean' ? 'Boolean' : 'Text'} — equals`));
      const initial = filter.type === 'boolean' ? choice(row, `Filter ${index + 1} default`, [['', 'All'], ['true', 'True'], ['false', 'False']], filter.defaultValue === undefined ? '' : String(filter.defaultValue)) : textControl(row, `Filter ${index + 1} default`, String(filter.defaultValue ?? ''));
      button(row, `Set filter ${index + 1} default`, () => options.change(metadata => { const target = metadata[key]!.find(item => item.node === options.node)!.filters![index]!; if (!initial.value) delete target.defaultValue; else target.defaultValue = target.type === 'boolean' ? initial.value === 'true' : initial.value; }), options.error);
      button(row, `Remove filter ${index + 1}`, () => options.change(metadata => { metadata[key]!.find(item => item.node === options.node)!.filters!.splice(index, 1); }), options.error);
    }
  }
}

/** Bind a child of an existing protected-query repeater using its authorized schema. */
function repeatedFieldBinding(parent: HTMLElement, options: AuthoringOptions) {
  const scope = options.repeatScope, targets = options.fieldBindingTargets ?? [];
  if (!scope || !options.node || !targets.length) return;
  const query = (options.metadata.onLoad ?? []).find((action): action is QueryAction => action.kind === 'service' && action.reference === 'dataset.read' && action.resultState === scope.resultState && !!queryInput(action)?.datasetId);
  if (!query || !/^[A-Za-z]\w*$/.test(scope.item) || ['constructor', 'prototype', '__proto__', 'local', 'public', 'route', 'context', 'event'].includes(scope.item)) return;
  const group = el('fieldset'); group.append(el('legend', 'Current repeated record')); parent.append(group);
  group.append(el('p', `Choose a field from the authorized ${scope.resultState} query for each repeated record.`));
  const current = options.metadata.bindings?.find(binding => binding.node === options.node && targets.includes(binding.target) && typeof binding.value === 'string' && binding.value.startsWith(`${scope.item}.`));
  const currentKey = current && typeof current.value === 'string' ? current.value.slice(scope.item.length + 1) : undefined;
  const friendly = (value: string) => value.replace(/^(?:setting|property|attribute):/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, char => char.toUpperCase());
  const currentDescription = el('p'); if (currentKey && current) group.append(currentDescription);
  const target = choice(group, 'Repeated record property', targets.map(value => [value, friendly(value)]), current?.target);
  const area = el('div'); group.append(area);
  let field: HTMLSelectElement;
  const fields = () => options.draft?.datasets?.find(item => item.appliedSchema?.dataset.id === queryInput(query)?.datasetId)?.appliedSchema?.fields.filter(item => ['string', 'text', 'id', ...(target.value === 'text' ? ['number', 'boolean'] : [])].includes(item.type) && /^[A-Za-z_][A-Za-z0-9_]*$/.test(item.key) && !['constructor', 'prototype', '__proto__'].includes(item.key)) ?? [];
  const draw = () => { const previous = field?.value; area.replaceChildren(); const available = fields(); field = choice(area, 'Repeated record field', available.map(item => [item.id, friendly(item.key)]), (target.value === current?.target ? current?.recordField?.fieldId ?? available.find(item => item.key === currentKey)?.id : undefined) ?? previous); if (current && currentKey) { const bound = current.recordField ? available.find(item => item.id === current.recordField!.fieldId)?.key : currentKey; currentDescription.textContent = bound ? `Currently bound: ${friendly(current.target)} to ${friendly(bound)} for each record.` : 'The saved field is unavailable. Check Dataset access and refresh.'; } if (!field.options.length) area.append(el('p', 'No compatible authorized fields are available. Refresh fields or check Dataset access.')); };
  target.onchange = draw; draw();
  const feedback = el('p'); feedback.setAttribute('role', 'status'); group.append(feedback);
  const load = async () => { feedback.textContent = 'Loading authorized fields…'; try { (options.draft ??= {}).datasets = (await options.datasets()).filter(item => item.appliedSchema); if (!group.isConnected) return; draw(); feedback.textContent = fields().length ? '' : 'No compatible fields were found for this query.'; } catch (cause) { if (group.isConnected) feedback.textContent = 'Could not load fields. Check Dataset access and refresh.'; options.error(cause); } };
  button(group, 'Refresh Dataset fields', load, options.error);
  if (!options.draft?.datasets) void load();
  button(group, 'Bind repeated record field', () => {
    const selected = fields().find(item => item.id === field.value);
    if (!selected || !targets.includes(target.value)) throw new Error('Choose an authorized, compatible Dataset field.');
    const datasetId = queryInput(query)?.datasetId;
    if (!scope.repeaterNode || typeof datasetId !== 'string') throw new Error('Select a configured Repeater with an authorized Dataset query.');
    options.change(metadata => { metadata.bindings = [...(metadata.bindings ?? []).filter(item => !(item.node === options.node && item.target === target.value)), { node: options.node!, target: target.value, value: `${scope.item}.${selected.key}`, recordField: { datasetId, fieldId: selected.id, repeaterNode: scope.repeaterNode!, resultState: scope.resultState } }]; });
  }, options.error);
}

/** Author a normal binding against an existing protected on-load query. */
function datasetFieldBinding(parent: HTMLElement, options: AuthoringOptions) {
  const targets = options.fieldBindingTargets ?? [];
  if (!targets.length || !options.node) return;
  const group = el('fieldset'); group.append(el('legend', 'Dataset field (read only)')); parent.append(group);
  group.append(el('p', 'Uses the first record from an existing protected Page query. Configure a query in Data first.'));
  const queries = (options.metadata.onLoad ?? []).filter((action): action is QueryAction => action.kind === 'service' && action.reference === 'dataset.read' && !!action.resultState && !!queryInput(action)?.datasetId);
  const query = choice(group, 'Dataset query', queries.map(action => [action.resultState!, action.resultState!]));
  const target = choice(group, 'Component property', targets.map(value => [value, value]));
  const existing = (options.metadata.bindings ?? []).find(item => item.node === options.node && targets.includes(item.target) && typeof item.value === 'string' && /^local\.[A-Za-z_][A-Za-z0-9_]*\.rows\.0\.[A-Za-z_][A-Za-z0-9_]*$/.test(item.value));
  const existingPath = typeof existing?.value === 'string' ? existing.value.split('.') : undefined;
  if (existing && existingPath && queries.some(item => item.resultState === existingPath[1])) {
    query.value = existingPath[1]!;
    target.value = existing.target;
    group.append(el('p', `Currently bound: ${existing.target} to ${existingPath[1]}.${existingPath[4]}. Remove it below or choose another field.`));
  }
  const fieldArea = el('div'); group.append(fieldArea);
  let field: HTMLSelectElement;
  const drawFields = () => {
    fieldArea.replaceChildren();
    const action = queries.find(item => item.resultState === query.value);
    const schema = options.draft?.datasets?.find(item => item.appliedSchema?.dataset.id === (action && queryInput(action)?.datasetId))?.appliedSchema;
    const fields = schema?.fields.filter(item => ['string', 'text', 'id'].includes(item.type) && /^[A-Za-z_][A-Za-z0-9_]*$/.test(item.key) && !['constructor', 'prototype', '__proto__'].includes(item.key)) ?? [];
    field = choice(fieldArea, 'Dataset field', fields.map(item => [item.key, item.key]));
    if (existingPath && query.value === existingPath[1] && fields.some(item => item.key === existingPath[4])) field.value = existingPath[4]!;
    if (!schema) fieldArea.append(el('p', 'Load authorized Datasets to choose a field.'));
    else if (!fields.length) fieldArea.append(el('p', 'No supported text fields are available.'));
  };
  query.onchange = drawFields; drawFields();
  button(group, 'Load authorized Datasets', async () => { (options.draft ??= {}).datasets = (await options.datasets()).filter(item => item.appliedSchema); drawFields(); }, options.error);
  button(group, 'Bind Dataset field', () => {
    if (!queries.some(item => item.resultState === query.value) || !targets.includes(target.value) || !field.value || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(query.value)) throw new Error('Choose an existing protected query, supported property and Dataset field.');
    const selected = field.value, node = options.node!;
    options.change(metadata => { metadata.bindings = [...(metadata.bindings ?? []).filter(item => !(item.node === node && item.target === target.value)), { node, target: target.value, value: `local.${query.value}.rows.0.${selected}` }]; });
  }, options.error);
}
function stateControls(group: HTMLElement, options: AuthoringOptions, selected?: string) {
  const {metadata,change,error}=options;
  for (const [key, value] of Object.entries(metadata.state ?? {})) if (selected === undefined || selected === key)
    valueControls(group, `State ${key}`, value, next => change(m => { m.state![key] = next; }));
  if (selected) return;
  const state = textControl(group, 'New local state');
  const stateType = choice(group, 'New local state type', ['result', 'string', 'number', 'boolean', 'object', 'array'].map(value => [value, value]));
  button(group, 'Declare local state', () => {
    if (!/^[A-Za-z][\w]*$/.test(state.value) || ['constructor', 'prototype', '__proto__'].includes(state.value) || Object.hasOwn(metadata.state ?? {}, state.value)) throw new Error('Choose a new local state name.');
    change(m => { (m.state ??= {})[state.value] = stateType.value === 'object' ? {} : stateType.value === 'array' ? [] : stateType.value === 'number' ? 0 : stateType.value === 'boolean' ? false : stateType.value === 'string' ? '' : null; });
  }, error);
}
type QueryAction = Extract<Action,{kind:'service'}>;
function replaceQuery(options: AuthoringOptions, action: QueryAction, index?: number) {
  options.change(metadata => {
    const actions = [...(metadata.onLoad ?? [])];
    if (index !== undefined) {
      if (actions.some((other,i) => i !== index && other.kind === 'service' && other.resultState === action.resultState))
        throw new Error('This result state already has a query.');
      actions[index] = action;
    } else if (options.organized && actions.some(other => other.kind === 'service' && other.resultState === action.resultState)) {
      throw new Error('Select the existing query to edit this result state.');
    } else {
      metadata.onLoad = [...actions.filter(item => !(item.kind === 'service' && item.resultState === action.resultState)),action];
      return;
    }
    metadata.onLoad = actions;
  });
}
function pageConfiguration(parent: HTMLElement, options: AuthoringOptions) {
  const {metadata,change,error}=options;
  const selection = options.configuration ?? {};
  const listPane = (label: string, area: string, create: () => void) => {
    const pane = el('section'), head = el('header'), list = el('div'), details = el('div');
    pane.className = 'page-configuration';
    pane.dataset.authoringArea = area;
    head.append(el('h3',label));
    const command = button(head,'Create '+(area === 'data' ? 'query' : 'local state'),create,error);
    head.append(iconAction(command,'plus',command.textContent!));
    list.className = 'page-configuration-list';
    pane.append(head,list,details);
    parent.append(pane);
    return {list,details};
  };
  const state = listPane('Local state','state',() => { selection.state=''; drawState(); });
  const drawState = () => {
    state.details.replaceChildren();
    if (selection.state !== undefined) stateControls(state.details,options,selection.state);
    else state.details.append(el('p','Select a declaration to edit or create a new one.'));
    for (const item of state.list.querySelectorAll('button')) item.setAttribute('aria-pressed',String(item.textContent===selection.state));
  };
  for (const key of Object.keys(metadata.state ?? {})) button(state.list,key,() => {selection.state=key;drawState();},error);
  drawState();
  const queries = listPane('Dataset queries','data',() => { selection.query=-1;drawQuery(); });
  const drawQuery = () => {
    queries.details.replaceChildren();
    if (selection.query === undefined) {
      queries.details.append(el('p','Select a query to inspect or create a new one.'));
      return;
    }
    const index = selection.query;
    const current = metadata.onLoad?.[index];
    if (current && current.kind !== 'service') return;
    if (current && !editableQuery(current)) {
      queries.details.append(el('p','This query uses advanced options. Edit its definition in Source.'));
    } else queryControls(queries.details,options,action => {
      replaceQuery(options,action,index < 0 ? undefined : index);
      if (index<0) selection.query = (metadata.onLoad ?? []).length;
    },current);
    if (current) {
      const remove = button(queries.details,'Remove query',() => {
        selection.query=undefined;
        change(m => {m.onLoad = m.onLoad?.filter((_,i) => i !== index);});
      },error);
      queries.details.prepend(iconAction(remove,'close','Remove selected query'));
    }
    for (const item of queries.list.querySelectorAll('button')) item.setAttribute('aria-pressed',String(item.dataset.queryIndex===String(index)));
  };
  (metadata.onLoad ?? []).forEach((action,i) => {
    if (action.kind === 'service' && action.resultState) {
      const item=button(queries.list,action.resultState,() => {selection.query=i;drawQuery();},error);
      item.dataset.queryIndex=String(i);
    }
  });
  drawQuery();
}
function queryInput(action?: QueryAction) {
  return action?.input && typeof action.input === 'object' && 'literal' in action.input &&
    action.input.literal && typeof action.input.literal === 'object' && !Array.isArray(action.input.literal)
    ? action.input.literal as {datasetId?: string; limit?: number; offset?: number; orderBy?: Array<{field:string;direction:string}>} : undefined;
}
function editableQuery(action: QueryAction) {
  const input = queryInput(action);
  return action.reference === 'dataset.read' && input && Object.keys(input).every(key => ['datasetId','limit','offset','orderBy'].includes(key))
    && (!input.orderBy || Array.isArray(input.orderBy) && input.orderBy.length <= 1 && input.orderBy.every(sort => sort.direction==='asc' && Object.keys(sort).length===2))
    && Object.keys(action).every(key => ['kind','reference','input','resultState','filter','selection'].includes(key))
    && (!action.filter || Object.keys(action.filter).length === 2)
    && (!action.selection || Object.keys(action.selection).length === 2);
}
function queryControls(parent: HTMLElement, options: AuthoringOptions, save: (action: QueryAction) => void, existing?: QueryAction) {
  const draft = options.draft ??= {};
  const preset = queryInput(existing);
  let datasets = (draft.datasets ?? []).filter(item => item.appliedSchema);
  const dataset = choice(parent, 'Query Dataset', datasets.map(item => [item.appliedSchema!.dataset.id, item.name ?? item.appliedSchema!.dataset.name]),preset?.datasetId);
  const datasetStatus = el('p'); datasetStatus.setAttribute('role', 'status'); parent.append(datasetStatus);
  const refreshDatasets = async () => {
    datasetStatus.textContent = 'Loading authorized Datasets…';
    try {
      const available = (await options.datasets()).filter(item => item.appliedSchema);
      draft.datasets = available;
      if (!dataset.isConnected) return;
      datasets = available;
      const previous = dataset.value || preset?.datasetId;
      dataset.replaceChildren(...available.map(item => new Option(item.name ?? item.appliedSchema!.dataset.name, item.appliedSchema!.dataset.id)));
      if (previous && !available.some(item => item.appliedSchema!.dataset.id === previous)) dataset.add(new Option('Previous Dataset is unavailable', previous));
      dataset.value = previous || available[0]?.appliedSchema?.dataset.id || '';
      render(true);
      datasetStatus.textContent = available.length ? '' : 'No applied Datasets are available. Apply a Dataset or check your access, then refresh.';
    } catch (cause) {
      if (dataset.isConnected) datasetStatus.textContent = 'Could not load Datasets. Check your session and Dataset access, then refresh.';
      options.error(cause);
    }
  };
  button(parent, 'Refresh Datasets', refreshDatasets, options.error);
  if (!draft.datasets) void refreshDatasets();
  if (preset?.datasetId && !datasets.some(item => item.appliedSchema!.dataset.id === preset.datasetId)) {
    dataset.add(new Option('Previous Dataset is unavailable',preset.datasetId));
    dataset.value = preset.datasetId;
  }
  const result = choice(parent, 'Query result state', Object.keys(options.metadata.state ?? {}).map(value => [value, value]),existing?.resultState);
  if (existing?.resultState && !Object.hasOwn(options.metadata.state ?? {},existing.resultState)) {
    result.add(new Option('Previous result state is unavailable',existing.resultState));
    result.value = existing.resultState;
  }
  const limit = textControl(parent, 'Query maximum records', String(preset?.limit ?? 100)); limit.type = 'number'; limit.min = '1'; limit.max = '1000';
  const offset = textControl(parent, 'Query offset', String(preset?.offset ?? 0)); offset.type = 'number'; offset.min = '0';
  const parameters = el('div'); parent.append(parameters);
  let filter: HTMLSelectElement, order: HTMLSelectElement, selected: HTMLSelectElement, filterValue: () => Expression;
  const render = (restore: boolean) => {
    parameters.replaceChildren();
    const fields = datasets.find(item => item.appliedSchema!.dataset.id === dataset.value)?.appliedSchema?.fields ?? [];
    filter = choice(parameters, 'Equality filter field', [['', 'No filter'], ...fields.map(field => [field.key, field.key] as [string, string])],restore ? existing?.filter?.field : undefined);
    filterValue = expressionControl(parameters, 'Filter value', restore ? existing?.filter?.value ?? 'local.selectedId' : 'local.selectedId');
    order = choice(parameters, 'Order by field', [['', 'Default order'], ...fields.map(field => [field.key, field.key] as [string, string])],restore ? preset?.orderBy?.[0]?.field : undefined);
    selected = choice(parameters, 'Reconcile selected record state', [['', 'No selection reconciliation'], ...Object.keys(options.metadata.state ?? {}).map(value => [value, value] as [string, string])],restore ? existing?.selection?.state : undefined);
  }; dataset.onchange = () => render(false); render(true);
  button(parent, 'Save protected query', () => {
    const count = Number(limit.value), start = Number(offset.value);
    const schema = datasets.find(item => item.appliedSchema!.dataset.id === dataset.value)?.appliedSchema;
    if (existing && dataset.value === preset?.datasetId && (!schema || existing.filter && !schema.fields.some(f => f.key === existing.filter!.field) ||
        preset?.orderBy?.some(sort => !schema.fields.some(f => f.key === sort.field)) ||
        existing.selection && !Object.hasOwn(options.metadata.state ?? {},existing.selection.state)))
      throw new Error('Load the existing Dataset and resolve missing fields or state before saving this query.');
    if (existing && !draft.datasets) throw new Error('Load the existing Dataset before editing this query.');
    if (!schema || !Object.hasOwn(options.metadata.state ?? {},result.value) || !Number.isInteger(count) || count < 1 || count > 1000 || !Number.isInteger(start) || start < 0) throw new Error('Choose an applied Dataset, declared result state, limit 1–1000 and nonnegative offset.');
    const primary = schema.fields.filter(field => field.type === 'id');
    if (selected.value && (primary.length !== 1 || selected.value === result.value || filter.value)) throw new Error('Selection reconciliation requires an unfiltered list, a distinct selection state and one primary identity.');
    save({ kind: 'service', reference: 'dataset.read', resultState: result.value,
      input: { literal: { datasetId: schema.dataset.id, limit: count, offset: start, ...(order.value ? { orderBy: [{ field: order.value, direction: 'asc' }] } : {}) } },
      ...(filter.value ? { filter: { field: filter.value, value: filterValue() } } : {}),
      ...(selected.value ? { selection: { state: selected.value, primaryKey: primary[0].key } } : {}) });
  }, options.error);
}
function publicControls(parent: HTMLElement, api: PublicInterface | undefined, change: AuthoringOptions['change'], error: AuthoringOptions['error']) {
  const group = el('fieldset'); group.append(el('legend', 'Shared public contract')); parent.append(group);
  const name = textControl(group, 'Public member name');
  const kind = choice(group, 'Public member kind', [['property', 'Property'], ['event', 'Event'], ['slot', 'Slot']]);
  const type = choice(group, 'Public property type', ['string', 'number', 'boolean', 'object', 'array'].map(v => [v, v]));
  const required = textControl(group, 'Required public property'); required.type = 'checkbox';
  button(group, 'Declare public member', () => {
    if (!/^[A-Za-z][\w]*$/.test(name.value) || ['constructor', 'prototype', '__proto__'].includes(name.value)) throw new Error('Choose an ordinary public member name.');
    change(m => { const target = m.public ??= { properties: {}, events: {}, slots: [] };
      if (kind.value === 'slot') { if (target.slots.includes(name.value)) throw new Error('Slot already declared.'); target.slots.push(name.value); }
      else if (kind.value === 'event') { if (target.events[name.value]) throw new Error('Event already declared.'); target.events[name.value] = { payload: {} }; }
      else { if (target.properties[name.value]) throw new Error('Property already declared.'); target.properties[name.value] = { type: type.value as 'string', required: required.checked, default: type.value === 'object' ? {} : type.value === 'array' ? [] : type.value === 'boolean' ? false : type.value === 'number' ? 0 : '' }; }
    });
  }, error);
  for (const [key, contract] of Object.entries(api?.properties ?? {})) valueControls(group, `Public default ${key}`, contract.default, value => change(m => { m.public!.properties[key].default = value; }));
  for (const event of Object.keys(api?.events ?? {})) {
    const field = textControl(group, `${event} payload field`); const fieldType = choice(group, `${event} payload type`, ['string', 'number', 'boolean', 'object', 'array'].map(v => [v, v]));
    button(group, `Add ${event} payload field`, () => { if (!/^[A-Za-z][\w]*$/.test(field.value) || ['constructor', 'prototype', '__proto__'].includes(field.value)) throw new Error('Choose an ordinary payload field.'); change(m => { if (m.public!.events[event].payload[field.value]) throw new Error('Payload field already declared.'); m.public!.events[event].payload[field.value] = { type: fieldType.value as 'string', required: true }; }); }, error);
  }
  group.append(el('p', `Slots: ${api?.slots.join(', ') || 'none'}`));
}
