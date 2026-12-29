import { parseSource, isWrapper, validateManagedUrlAttribute } from './source.js';
import { packageSettingErrors, readPackageSettings, readLegacyPackageSettings, legacyPackageSettingContracts } from './model.js';
import { calculationOrder, expressionType } from './expression.js';
import { formCalculations, formExpressionFields } from './form.js';
import type { ArtifactMetadata, Diagnostic, Expression, PackageComponent, PropertyContract, RuntimeArtifact } from './model.js';

export function parseMetadata(text: string): { metadata?: ArtifactMetadata; diagnostics: Diagnostic[] } {
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Metadata must be an object.');
    return { metadata: value as ArtifactMetadata, diagnostics: [] };
  } catch (error) { return { diagnostics: [{ severity: 'error', message: `Metadata: ${String(error)}` }] }; }
}
export function validateArtifact(artifact: RuntimeArtifact, components: RuntimeArtifact[] = [], packages: PackageComponent[] = [], services: string[] = []): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const error = (message: string, node?: string) => diagnostics.push({ severity: 'error', message, node });
  const warning = (message: string, node?: string) => diagnostics.push({ severity: 'warning', message, node });
  const m = artifact.metadata;
  try {
    if (m.schemaVersion !== 1 || !['page', 'component', 'shell'].includes(m.kind)) error('Expected Visual Artifact schemaVersion 1 and page/component/shell kind.');
    if (!/^art_[\w-]+$/.test(m.artifactId ?? '')) error('A permanent art_ artifact identity is required.');
    if (!/^[a-z][a-z0-9-]*$/.test(m.name ?? '') || !m.displayName) error('Name and display name are required.');
    if (m.kind === 'component') {
      if (!/^cmp_platform_[\w-]+$/.test(m.componentId ?? '')) error('A permanent cmp_platform_ Component identity is required.');
      if (m.route !== undefined) error('Only Pages may declare routes.');
      if (!m.public) error('A Component must declare its public interface.');
      if (packages.some(pkg => pkg.id === m.componentId) || components.filter(c => c.metadata.componentId === m.componentId).length > 1) error(`Duplicate Component identity: ${m.componentId}.`);
    } else if (m.kind === 'shell') {
      if (m.route !== undefined || m.componentId !== undefined) error('Shells cannot declare routes or Component identities.');
    } else if (!m.route?.startsWith('/') || m.componentId !== undefined || m.public !== undefined) error('A Page needs a route and cannot declare a Component identity/public interface.');
    const checkContract = (contract: PropertyContract, name: string) => {
      if (!contract || !['string', 'number', 'boolean', 'object', 'array'].includes(contract.type)) { error(`Invalid property type: ${name}.`); return; }
      if (contract.default !== undefined) {
        // Defaults use exactly the same constraints as runtime inputs.
        for (const message of valueErrors(contract.default, contract, name)) error(message);
      }
    };
    for (const [name, contract] of Object.entries(m.public?.properties ?? {})) { if (!/^[A-Za-z][\w]*$/.test(name)) error(`Invalid public property name: ${name}.`); checkContract(contract, name); }
    for (const [name, event] of Object.entries(m.public?.events ?? {})) for (const [key, contract] of Object.entries(event.payload)) checkContract(contract, `${name}.${key}`);
    if (new Set(m.public?.slots).size !== (m.public?.slots.length ?? 0)) error('Duplicate public slot names.');
    const parsed = parseSource(artifact.source); diagnostics.push(...parsed.diagnostics);
    // Never construct identity/dependency maps from refused source markup.
    if (parsed.diagnostics.some(diagnostic => diagnostic.severity === 'error')) return diagnostics;
    const nodes = new Map(parsed.nodes.filter(n => n.id).map(n => [n.id!, n]));
    const gridNodes = new Set<string>();
    for (const grid of [...(m.dataGrids ?? []), ...(m.collectionQueries ?? [])]) {
      const node = nodes.get(grid.node);
      const isGrid = (m.dataGrids ?? []).includes(grid);
      const repeats = (m.repeaters ?? []).filter(repeater => repeater.node === grid.node && repeater.collection === `local.${grid.resultState}.rows`);
      if (!node || (isGrid ? node.attributes['data-uip-component'] !== '@ui-base/ui:uib-data-grid' : repeats.length !== 1) || gridNodes.has(grid.node)) error('A collection query requires one unique matching Grid or Repeater node.', grid.node);
      gridNodes.add(grid.node);
      const matching = (m.onLoad ?? []).filter(action => action.kind === 'service' && action.reference === 'dataset.read' && action.resultState === grid.resultState && action.input && typeof action.input === 'object' && 'literal' in action.input && (action.input.literal as any)?.datasetId === grid.datasetId);
      if (matching.length !== 1 || !Array.isArray(grid.columns) || grid.columns.some(column => typeof column.fieldId !== 'string' || !column.fieldId || typeof column.label !== 'string' || column.label.length > 200)) error('A Data Grid needs one protected Dataset query and valid field identities.', grid.node);
      if (grid.columns?.some(column => column.sortable !== undefined && typeof column.sortable !== 'boolean') || grid.defaultSort && (!['asc', 'desc'].includes(grid.defaultSort.direction) || !grid.columns.some(column => column.fieldId === grid.defaultSort!.fieldId && column.sortable))) error('A Data Grid default sort must reference a sortable column and direction.', grid.node);
      if (grid.filters && (!Array.isArray(grid.filters) || grid.filters.length > 16 || new Set(grid.filters.map(f => f?.fieldId)).size !== grid.filters.length || grid.filters.some(f => !f || typeof f !== 'object' || !grid.columns.some(c => c.fieldId === f.fieldId) || !['boolean', 'text'].includes(f.type) || typeof f.enabled !== 'boolean' || typeof f.label !== 'string' || f.label.length > 200 || f.defaultValue !== undefined && (typeof f.defaultValue !== (f.type === 'boolean' ? 'boolean' : 'string') || typeof f.defaultValue === 'string' && f.defaultValue.length > 512)))) error('Data Grid filters must use unique configured fields and compatible equality values.', grid.node);
      if (grid.search && (typeof grid.search.enabled !== 'boolean' || typeof grid.search.placeholder !== 'string' || grid.search.placeholder.length > 200 || !Array.isArray(grid.search.fieldIds) || grid.search.fieldIds.length > 8 || new Set(grid.search.fieldIds).size !== grid.search.fieldIds.length || grid.search.fieldIds.some(id => !grid.columns.some(column => column.fieldId === id)) || grid.search.enabled && !grid.search.fieldIds.length)) error('Data Grid search must use configured fields and a valid placeholder.', grid.node);
    }
    if (m.modes) {
      if (!Object.hasOwn(m.modes.overrides, m.modes.default)) error('Default mode must exist.');
      for (const overrides of Object.values(m.modes.overrides)) for (const [node, override] of Object.entries(overrides)) {
        if (!nodes.has(node)) error(`Unknown mode node: ${node}.`);
        if (Object.keys(override).some(key => !['visible', 'editable', 'required', 'label', 'help', 'default'].includes(key))) error('Unsupported mode override.');
        for (const key of ['visible', 'editable', 'required'] as const) if (override[key] !== undefined && typeof override[key] !== 'boolean') error(`Mode ${key} must be boolean.`);
      }
    }
    if (Boolean(m.capabilities?.includes('form')) !== Boolean(m.form)) error('Form capability and Form definition must be declared together.');
    if (m.form) {
      if (m.kind !== 'component') error('A Form must be a Platform Component.');
      if (!m.form.datasetId) warning('Configure a Dataset target before submission.');
      if (!nodes.has(m.form.node)) error('Unknown Form root node.');
      if (!/^[A-Za-z][\w]*$/.test(m.form.primaryKey)) error('Invalid Form primary key.');
      if (!m.modes) error('A Form must declare a restrictive default mode.');
      if (!m.form.submit.service || !m.form.submit.readService) error('Form write/read adapters must be explicit.');
      const keys = new Set<string>(), identities = new Set<string>(), fieldNodes = new Set<string>();
      for (const field of m.form.fields) {
        if (!/^[A-Za-z][\w-]*$/.test(field.id) || identities.has(field.id) || fieldNodes.has(field.node) || keys.has(field.key)) error('Form field identity, node and mapping must be unique.');
        identities.add(field.id); fieldNodes.add(field.node); keys.add(field.key);
        if (!nodes.has(field.node) || !/^[A-Za-z][\w]*$/.test(field.key) || !field.datasetFieldId) error('Form fields require an explicit node and stable Dataset mapping.');
        if (!['string', 'number', 'boolean', 'object', 'array'].includes(field.type)) error('Invalid Form field value type.');
        if (field.lookup && (field.type !== 'string' || !field.lookup.datasetId || !/^[A-Za-z][\w]*$/.test(field.lookup.labelField) || field.lookup.activeField && !/^[A-Za-z][\w]*$/.test(field.lookup.activeField) || nodes.get(field.node)?.tag !== 'uib-forms-select')) error('Lookup requires a Select control, Dataset identity and valid field keys.');
        let parent = nodes.get(field.node)?.parent;
        while (parent && parent.id !== m.form.node) parent = parent.parent;
        if (!parent) error('Mapped Form controls must belong to the Form root.');
        if (field.datasetRequired && field.required === false) error('Dataset-required validation cannot be weakened.');
        for (const overrides of Object.values(m.modes?.overrides ?? {})) if (field.datasetRequired && overrides[field.node]?.required === false) error('A mode cannot weaken Dataset-required validation.');
      }
      calculationOrder(formCalculations(m), formExpressionFields(m));
    }
    const sourceNames = new Set(['public', 'local', 'route', 'context', 'event', ...Object.keys(m.sources ?? {}), ...(m.repeaters ?? []).flatMap(r => [r.item, ...(r.index ? [r.index] : [])])]);
    const expression = (expr: Expression) => {
      if (typeof expr === 'string') {
        if (!/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*|\.[0-9]+)*$/.test(expr) || expr.split('.').some(p => ['constructor', 'prototype', '__proto__'].includes(p))) error(`Invalid named-source path: ${expr}.`);
        else if (!sourceNames.has(expr.split('.')[0])) error(`Unknown named source: ${expr}.`);
        else if (expr.startsWith('public.') && !Object.hasOwn(m.public?.properties ?? {}, expr.split('.')[1])) error(`Undeclared public input: ${expr}.`);
      } else if (expr && 'version' in expr) { expressionType(expr, new Map(formExpressionFields(m).map(f => [f.fieldId, f.type]))); }
      else if (expr && 'literal' in expr) return;
      else if (expr && ['not', 'eq', 'and', 'or'].includes(expr.op) && Array.isArray(expr.args)) expr.args.forEach(expression);
      else error('Invalid declarative expression.');
    };
    const requireNode = (id: string) => { if (!nodes.has(id)) error(`Unknown managed node: ${id}.`, id); return nodes.get(id); };
    for (const node of parsed.nodes) {
      if (node.id && !node.manual) for (const [name, value] of Object.entries(node.attributes)) {
        try { validateManagedUrlAttribute(node.tag, name.toLowerCase(), value); }
        catch (cause) { error(cause instanceof Error ? cause.message : String(cause), node.id); }
      }
      const id = node.attributes['data-uip-component'];
      if (node.tag === 'uip-page' || node.attributes['data-uip-page']) error('Pages cannot be nested.', node.id);
      if (node.tag === 'uip-slot' && !m.public?.slots.includes(node.attributes.name ?? '')) error(`Undeclared public slot: ${node.attributes.name}.`, node.id);
      if (!id) { if (node.tag.startsWith('uib-')) warning(`Manual package element ${node.tag} has no permanent Component reference.`, node.id); continue; }
      const nested = components.filter(c => c.metadata.componentId === id);
      const pkg = packages.filter(p => p.id === id);
      if (nested.length + pkg.length !== 1) { error(`Unknown or ambiguous Component dependency: ${id}.`, node.id); continue; }
      if (nested[0] && node.tag !== 'uip-component') error('Platform Component instances use uip-component.', node.id);
      if (node.children.length && node.children.some(child => !child.attributes.slot)) warning('Component children should use declared named slots.', node.id);
      let settings: Record<string, unknown> = {};
      try { settings = JSON.parse(node.attributes['data-uip-settings'] ?? '{}'); if (!settings || Array.isArray(settings) || typeof settings !== 'object') throw new Error(); }
      catch { error('Component settings must be a JSON object.', node.id); continue; }
      if (nested[0]) {
        const api = nested[0].metadata.public!;
        for (const key of Object.keys(settings)) if (!Object.hasOwn(api.properties, key)) error(`Unknown public property: ${key}.`, node.id);
        for (const [key, contract] of Object.entries(api.properties)) {
          if (!(m.bindings ?? []).some(b => b.node === node.id && b.target === `property:${key}`)) for (const message of valueErrors(settings[key] ?? contract.default, contract, key)) error(message, node.id);
        }
        for (const child of node.children) if (!api.slots.includes(child.attributes.slot ?? '')) error(`Unknown public slot: ${child.attributes.slot}.`, node.id);
      } else {
        if (pkg[0].tagName !== node.tag) error('Component tag does not match its installed identity.', node.id);
        pkg[0].activationIssues?.forEach(issue => error(issue, node.id));
        const definitions = pkg[0].definition?.builder.settings;
        if (pkg[0].definition) for (const child of node.children) if (!pkg[0].definition.runtime.slots.some(slot => slot.name === (child.attributes.slot || 'default'))) error(`Unknown installed Package slot: ${child.attributes.slot}.`, node.id);
        if (pkg[0].definition) settings = readPackageSettings(pkg[0].definition, node.attributes, settings);
        else settings = readLegacyPackageSettings(pkg[0], node.attributes, settings);
        if (pkg[0].definition && !(m.bindings ?? []).some(binding => binding.node === node.id && binding.target.startsWith('setting:'))) packageSettingErrors(pkg[0].definition, settings).forEach(message => error(message, node.id));
        for (const [key, value] of Object.entries(settings)) {
          const contract = definitions?.[key];
          if (definitions && !contract) error(`Unknown installed Package setting: ${key}.`, node.id);
          else if (contract) valueErrors(value, contract, key).forEach(message => error(message, node.id));
          else if (legacyPackageSettingContracts(pkg[0])[key]) valueErrors(value, legacyPackageSettingContracts(pkg[0])[key], key).forEach(message => error(message, node.id));
          else if (![...(pkg[0].properties ?? []), ...(pkg[0].attributes ?? [])].includes(key)) error(`Package setting is not declared: ${key}.`, node.id);
        }
      }
    }
    for (const binding of m.bindings ?? []) {
      const node = requireNode(binding.node); expression(binding.value);
      if (binding.recordField) {
        const f = binding.recordField;
        const repeats = (m.repeaters ?? []).filter(repeater => repeater.node === f.repeaterNode && repeater.collection === `local.${f.resultState}.rows`);
        const queries = (m.onLoad ?? []).filter(action => action.kind === 'service' && action.reference === 'dataset.read' && action.resultState === f.resultState && action.input && typeof action.input === 'object' && 'literal' in action.input && (action.input.literal as any)?.datasetId === f.datasetId);
        let parent = node?.parent; while (parent && parent.id !== f.repeaterNode) parent = parent.parent;
        if (!f.datasetId || !f.fieldId || !parent || repeats.length !== 1 || queries.length !== 1 || typeof binding.value !== 'string' || !binding.value.startsWith(`${repeats[0]!.item}.`) || Object.keys(f).some(key => !['datasetId','fieldId','repeaterNode','resultState'].includes(key))) error('Repeated record field requires its authorized query and enclosing Repeater.', binding.node);
      }
      if (!/^(text|attribute:[\w:-]+|property:[\w]+|setting:[\w]+|style:--[\w-]+)$/.test(binding.target)) error(`Unsupported binding target: ${binding.target}.`, binding.node);
      const nested = components.find(c => c.metadata.componentId === node?.attributes['data-uip-component']);
      if (nested && (!binding.target.startsWith('property:') || !Object.hasOwn(nested.metadata.public?.properties ?? {}, binding.target.slice(9)))) error('Nested Components expose only declared public properties.', binding.node);
      const pkg = packages.find(p => p.id === node?.attributes['data-uip-component']);
      if (pkg && binding.target.startsWith('setting:') && !pkg.definition?.builder.settings[binding.target.slice(8)]) error('Unknown installed Package setting binding.', binding.node);
    }
    for (const condition of m.conditions ?? []) { requireNode(condition.node); expression(condition.when); if (typeof condition.when !== 'string' && 'version' in condition.when && expressionType(condition.when, new Map(formExpressionFields(m).map(f => [f.fieldId, f.type]))) !== 'boolean') error('Versioned conditions must return Boolean values.', condition.node); }
    for (const repeater of m.repeaters ?? []) { requireNode(repeater.node); expression(repeater.collection); if (!/^[A-Za-z]\w*$/.test(repeater.item) || ['public', 'local', 'route', 'context', 'event', ...Object.keys(m.sources ?? {})].includes(repeater.item)) error('Repeater alias conflicts with a named source.'); }
    const action = (item: import('./model.js').Action) => {
      if (item.kind === 'form-submit' || item.kind === 'form-reset' || item.kind === 'form-load-record') {
        const target = typeof item.target === 'string' ? requireNode(item.target) : undefined;
        const form = components.find(c => c.metadata.componentId === target?.attributes['data-uip-component']);
        if (!form?.metadata.form || Object.keys(item).some(key => !['kind','target'].includes(key))) error('Form action requires a managed Form target.');
      }
      else if (item.kind === 'set') { if (!Object.hasOwn(m.state ?? {}, item.state)) error(`Unknown local state: ${item.state}.`); expression(item.value); }
      else if (item.kind === 'emit') {
        const contract = m.public?.events[item.event];
        if (!contract) error(`Undeclared public event: ${item.event}.`);
        else {
          for (const [key, field] of Object.entries(contract.payload)) if (field.required && !Object.hasOwn(item.payload ?? {}, key)) error(`Public event ${item.event} requires payload field ${key}.`);
          for (const key of Object.keys(item.payload ?? {})) if (!Object.hasOwn(contract.payload, key)) error(`Unknown public event payload field: ${key}.`);
        }
        Object.values(item.payload ?? {}).forEach(expression);
      }
      else if (item.kind === 'navigate') expression(item.to);
      else if (item.kind === 'service') {
        if (!services.includes(item.reference)) warning(`Service reference is supported but has no executable adapter: ${item.reference}.`);
        if (item.input) expression(item.input);
        if (item.resultState && (!Object.hasOwn(m.state ?? {}, item.resultState) || item.reference !== 'dataset.read')) error('Query result capture requires declared local state and the protected Dataset read adapter.');
        if (item.filter) { if (item.reference !== 'dataset.read' || !item.filter.field) error('Query filters require a protected read and a field.'); expression(item.filter.value); }
        if (item.selection && (item.reference !== 'dataset.read' || !item.resultState || !Object.hasOwn(m.state ?? {}, item.selection.state) || !item.selection.primaryKey)) error('Selection reconciliation requires a query result, declared selection state and primary key.');
      }
      else if (item.kind === 'workflow') { if (!item.workflowId || typeof item.workflowId !== 'string') error('Permanent Workflow identity is required.'); expression(item.primaryRecordId); if (item.resultState && !Object.hasOwn(m.state ?? {}, item.resultState)) error('Workflow result state must be declared.'); }
      else if (item.kind === 'record-delete') {
        if (item.version !== 1 || !item.datasetId || typeof item.datasetId !== 'string' || !item.primaryFieldId || typeof item.primaryFieldId !== 'string' ||
            Object.keys(item).some(key => !['kind', 'version', 'datasetId', 'primaryFieldId', 'recordId', 'resultState'].includes(key))) error('Invalid versioned single-record delete declaration.');
        expression(item.recordId);
        if (typeof item.resultState !== 'string' || !item.resultState || !m.state || typeof m.state !== 'object' || Array.isArray(m.state) || !Object.hasOwn(m.state, item.resultState)) error('Record delete result state must be explicitly declared.');
      }
      else if (item.kind !== 'function') error('Unknown action kind.');
    };
    for (const event of m.events ?? []) {
      if (typeof event.event !== 'string' || !/^[A-Za-z][\w:-]*$/.test(event.event)) error('A valid event name is required.', event.node);
      const node = requireNode(event.node);
      if (event.actions.some(item => item.kind === 'form-load-record')) {
        const grid = event.event === 'uib-record-select' && node?.attributes['data-uip-component'] === '@ui-base/ui:uib-data-grid' && (m.dataGrids ?? []).some(item => item.node === event.node);
        const repeats = (m.repeaters ?? []).filter(repeat => { let parent = node?.parent; while (parent && parent.id !== repeat.node) parent = parent.parent; return Boolean(parent); });
        const repeat = repeats.length === 1 ? repeats[0] : undefined;
        const resultState = repeat && typeof repeat.collection === 'string' ? /^local\.([A-Za-z]\w*)\.rows$/.exec(repeat.collection)?.[1] : undefined;
        const validCard = event.event === 'uib-card-select' && node?.tag === 'uib-card' && repeat && resultState && event.actions.filter(item => item.kind === 'form-load-record').every(item => {
          if (item.kind !== 'form-load-record') return false;
          const target = nodes.get(item.target);
          const form = components.find(component => component.metadata.componentId === target?.attributes['data-uip-component'])?.metadata.form;
          return Boolean(form && (m.onLoad ?? []).filter(action => action.kind === 'service' && action.reference === 'dataset.read' && action.resultState === resultState && action.input && typeof action.input === 'object' && 'literal' in action.input && (action.input.literal as any)?.datasetId === form.datasetId).length === 1);
        });
        if (!grid && !validCard) error('Load record requires a configured Data Grid or a Card in a Repeater using the Form Dataset.', event.node);
      }
      const nested = components.find(c => c.metadata.componentId === node?.attributes['data-uip-component']);
      if (nested && !nested.metadata.public?.events[event.event]) error(`Undeclared nested public event: ${event.event}.`, event.node);
      event.actions.forEach(action);
    }
    m.onLoad?.forEach(item => { if (item.kind === 'form-submit' || item.kind === 'form-reset' || item.kind === 'form-load-record') error('Form actions require an explicit event.'); else action(item); });
    for (const [name, source] of Object.entries(m.sources ?? {})) if (source.kind === 'service' && !services.includes(source.reference ?? '')) warning(`Named source ${name} is supported but has no executable adapter: ${source.reference}.`);
    for (const id of Object.keys(m.layout ?? {})) if (!isWrapper(requireNode(id))) error('Declarative layout requires a Builder wrapper.', id);
    const workflowIds = [...(m.onLoad ?? []), ...(m.events ?? []).flatMap(event => event.actions)].flatMap(action => action.kind === 'workflow' ? [action.workflowId] : []);
    for (const id of m.dependencies ?? []) if (!components.some(c => c.metadata.componentId === id) && !packages.some(p => p.id === id) && !services.includes(id) && !workflowIds.includes(id)) error(`Unknown dependency: ${id}.`);
    const visit = (current: RuntimeArtifact, path: string[]) => {
      const id = current.metadata.componentId ?? current.metadata.artifactId;
      if (path.includes(id)) { error(`Component dependency cycle: ${[...path, id].join(' → ')}.`); return; }
      for (const ref of new Set([...componentReferences(current.source), ...(current.metadata.dependencies ?? [])])) { const next = components.find(c => c.metadata.componentId === ref); if (next) visit(next, [...path, id]); }
    };
    visit(artifact, []);
  } catch (cause) { error(`Invalid artifact structure: ${cause instanceof Error ? cause.message : String(cause)}`); }
  return diagnostics;
}
import { valueErrors } from './model.js';
export function componentReferences(source: string): string[] { return [...new Set(parseSource(source).nodes.map(n => n.attributes['data-uip-component']).filter(Boolean))]; }
