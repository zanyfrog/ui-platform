import '@ui-base/ui/toggle';
import { ApplicationDataClient, createSessionApplicationDataTransport } from '@uib/platform-core/application-data';
import type { AuthoringDatasetSchema, DatasetDevelopmentStatus, DatasetMigrationPreview } from '../../shared/dataset-authoring.js';
import type { EditorRuntimeContext } from './context.js';
import type { EditorPluginScope } from './plugins.js';
import { createEditorSessionBinding } from './session.js';

type Capabilities = DatasetDevelopmentStatus['capabilities'];
type State = { capabilities?: Capabilities; status?: DatasetDevelopmentStatus; message?: string; assignment?: { ownerDatasetId: string; targetDatasetId: string; targetActiveField: string };
  migrationPreview?: { sourceChecksum: string; result: DatasetMigrationPreview } };
const states = new WeakMap<EditorRuntimeContext, State>();
const stateFor = (context: EditorRuntimeContext) => { let state = states.get(context); if (!state) { state = {}; states.set(context, state); } return state; };
function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; return node; }
function button(label: string, action: () => void, disabled = false) { const node = el('button', label); node.type = 'button'; node.disabled = disabled; node.onclick = action; return node; }
function booleanDefault(labelText: string, emptyLabel: string, value?: boolean) {
  const label = el('label', labelText), select = el('select');
  select.setAttribute('aria-label', labelText);
  for (const [optionValue, text] of [['', emptyLabel], ['true', 'Yes'], ['false', 'No']]) {
    const option = el('option', text); option.value = optionValue; select.append(option);
  }
  select.value = value === undefined ? '' : String(value);
  label.append(select);
  return { label, select };
}
function source(context: EditorRuntimeContext) {
  const file = context.snapshot?.artifact.files.find(f => f.role === 'definition');
  if (!file) throw new Error('Dataset definition unavailable.');
  return { file, schema: JSON.parse(file.content) as AuthoringDatasetSchema };
}
function edit(context: EditorRuntimeContext, group: string, mutate: (schema: AuthoringDatasetSchema) => void) {
  const { file, schema } = source(context); mutate(schema); context.setFile(file.path, JSON.stringify(schema, null, 2), file.role, file.language, group);
}
export async function datasetRequest<T>(context: EditorRuntimeContext, action: string, input?: Record<string, unknown>): Promise<T> {
  const binding = createEditorSessionBinding(), headers = await binding.headers(), snapshot = context.snapshot;
  if (!snapshot) throw new Error('Dataset access suspended.');
  const response = await fetch(`/api/apps/${encodeURIComponent(context.applicationKey)}/datasets/${action}${input ? '' : `?locator=${encodeURIComponent(snapshot.artifact.locator)}`}`, {
    method: input ? 'POST' : 'GET', headers: { ...headers, 'content-type': 'application/json' }, cache: 'no-store',
    ...(input ? { body: JSON.stringify({ locator: snapshot.artifact.locator, expectedChecksum: snapshot.artifact.checksum, ...input }) } : {}) });
  const value = await response.json(); binding.assert();
  if (context.suspended || !response.ok) throw new Error(value.error ?? 'Dataset operation denied.');
  return value;
}
export function renderDatasetFields(container: HTMLElement, context: EditorRuntimeContext, scope: EditorPluginScope) {
  const state = stateFor(context);
  const render = () => {
    container.replaceChildren();
    let schema: AuthoringDatasetSchema;
    try { schema = source(context).schema; if (!Array.isArray(schema.fields)) throw new Error(); }
    catch { container.append(el('p', 'The definition needs source repair before structured editing is available.'), button('Advanced Source', scope.openSource)); return; }
    container.append(el('p', `Permanent Dataset ID: ${schema.dataset.id}`), el('p', `Storage key: ${schema.dataset.key}`));
    const textControl = (label: string, value: string, key: string, change: (value: string) => void, disabled = false, onBlur = false) => {
      const row = el('label', label), input = el('input'); input.value = value; input.setAttribute('aria-label', label);
      input.dataset.editorFocus = `dataset/${key}`; input.disabled = disabled || !context.canEdit;
      const commit = () => { try { input.setCustomValidity(''); change(input.value); } catch (error) { input.setCustomValidity((error as Error).message); input.reportValidity(); } };
      if (onBlur) input.onchange = commit; else input.oninput = commit;
      row.append(input); return row;
    };
    container.append(textControl('Dataset name', schema.dataset.name, 'name', value => edit(context, 'dataset-name', s => { s.dataset.name = value; })),
      textControl('Plural name', schema.dataset.pluralName, 'pluralName', value => edit(context, 'dataset-plural', s => { s.dataset.pluralName = value; })));
    if (!state.capabilities) { container.append(el('p', 'Reading registered schema capabilities…')); return; }
    for (const field of schema.fields) {
      const row = el('article'); row.className = 'proof-collection-row'; row.append(el('p', `Permanent field ID: ${field.id}`));
      const change = (group: string, fn: (f: AuthoringDatasetSchema['fields'][number]) => void) => edit(context, `${field.id}/${group}`, s => { const f = s.fields.find(f => f.id === field.id); if (f) fn(f); });
      row.append(textControl('Field name', field.key, `${field.id}/key`, value => change('key', f => { f.key = value; }), field.key === 'id'));
      const typeLabel = el('label', 'Data type'), type = el('select'); type.setAttribute('aria-label', 'Data type'); type.dataset.editorFocus = `dataset/${field.id}/type`;
      for (const value of state.capabilities.fieldTypes.filter(t => t !== 'id' || field.key === 'id')) { const option = el('option', value); option.value = value; type.append(option); }
      type.value = field.type; type.disabled = !context.canEdit || field.key === 'id'; type.onchange = () => change('type', f => { f.type = type.value; }); typeLabel.append(type); row.append(typeLabel);
      const requiredLabel = el('label', 'Required'), required = el('input'); required.type = 'checkbox'; required.checked = !!field.required; required.setAttribute('aria-label', 'Required');
      required.disabled = !context.canEdit || field.key === 'id'; required.onchange = () => change('required', f => { f.required = required.checked; }); requiredLabel.append(required); row.append(requiredLabel);
      if (field.type === 'boolean') {
        const { label, select } = booleanDefault('Default value', 'No default', typeof field.default === 'boolean' ? field.default : undefined);
        select.disabled = !context.canEdit;
        select.dataset.editorFocus = `dataset/${field.id}/default`;
        select.onchange = () => change('default', f => { if (!select.value) delete f.default; else f.default = select.value === 'true'; });
        row.append(label);
      } else {
        const hasDefaultLabel = el('label', 'Use default value'), hasDefault = el('input'); hasDefault.type = 'checkbox'; hasDefault.checked = Object.hasOwn(field, 'default'); hasDefault.setAttribute('aria-label', 'Use default value'); hasDefault.disabled = !context.canEdit || field.key === 'id';
        hasDefault.onchange = () => change('default', f => { if (!hasDefault.checked) delete f.default; else f.default = f.type === 'number' ? 0 : f.type === 'json' ? {} : f.type === 'date' ? new Date().toISOString() : ''; }); hasDefaultLabel.append(hasDefault); row.append(hasDefaultLabel);
        if (hasDefault.checked) {
          row.append(textControl('Default value', field.type === 'json' ? JSON.stringify(field.default) : String(field.default ?? ''), `${field.id}/default`, value => change('default', f => { f.default = field.type === 'number' ? (value === '' ? '' : Number(value)) : field.type === 'json' ? JSON.parse(value) : value; }), false, field.type === 'json'));
          if (field.type === 'date') row.append(el('p', 'Use a UTC ISO date, for example 2026-01-01T00:00:00.000Z.'));
          if (field.type === 'json') row.append(el('p', 'Enter a complete JSON value and leave the field to apply it. Invalid JSON is not committed.'));
        }
      }
      row.append(button('Remove field', () => edit(context, `remove/${field.id}`, s => { s.fields = s.fields.filter(f => f.id !== field.id); }), !context.canEdit || field.key === 'id'));
      container.append(row);
    }
    container.append(button('Add field', () => edit(context, `add/${crypto.randomUUID()}`, s => { s.fields.push({ id: crypto.randomUUID(), key: `field${s.fields.length}`, type: 'string' }); }), !context.canEdit));
    container.append(el('p', 'Field labels and relationships are unsupported by the registered V1 schema. Field names can change without replacing their IDs. Use the migration preview to apply an existing optional Boolean field as required.'));
  };
  let live = true; scope.onCleanup(() => { live = false; });
  if (!state.capabilities) void datasetRequest<Capabilities>(context, 'capabilities').then(value => { state.capabilities = value; if (live) render(); }).catch(error => { if (live) container.append(el('p', error.message)); });
  render();
}
export function renderDatasetDevelopment(container: HTMLElement, context: EditorRuntimeContext, _scope: EditorPluginScope) {
  const state = stateFor(context), snapshot = context.snapshot;
  const render = () => {
    container.replaceChildren();
    container.append(el('p', 'Saving source does not publish, activate or migrate the Dataset. Apply requires Dataset administration authority; runtime permissions are assigned separately through trusted security administration.'));
    const schema = source(context).schema;
    if (schema.fields.length === 3 && schema.fields.some(f => f.key === 'revision') && schema.fields.some(f => f.key === 'patrolId')) {
      const group = el('fieldset'); group.append(el('legend', 'Protected Assignment references'));
      const refs = state.assignment ??= { ownerDatasetId: '', targetDatasetId: '', targetActiveField: 'active' };
      for (const [key, label] of [['ownerDatasetId', 'Owner Dataset ID'], ['targetDatasetId', 'Target Dataset ID'], ['targetActiveField', 'Target active field']] as const) {
        const row = el('label', label), input = el('input'); input.setAttribute('aria-label', label); input.value = refs[key]; input.oninput = () => { refs[key] = input.value; }; row.append(input); group.append(row);
      }
      group.append(button('Configure protected Assignment references', () => {
        void context.perform(async () => { try { state.status = await datasetRequest<DatasetDevelopmentStatus>(context, 'assignment', { ...refs }); state.message = 'Protected Assignment references configured. Apply remains a separate explicit action.'; }
          catch (error) { state.message = (error as Error).message; } }).catch(error => { state.message = error.message; render(); });
      }, context.pending || !!snapshot?.dirty)); container.append(group);
    }
    if (state.message) container.append(el('p', state.message));
    if (state.status && state.status.sourceChecksum === snapshot?.artifact.checksum && !snapshot.dirty) {
      const status = state.status;
      container.append(el('p', `Source: ${status.sourceValid ? 'valid' : 'invalid'} · Validated revision: ${status.validated ? 'current' : 'not current'} · Published: ${status.publication ? `version ${status.publication.version}` : 'no'} · Applied: ${status.applied ? 'verified' : 'unverified'} · Runtime: ${status.connection}`));
      if (status.connectedDatasetId) container.append(el('p', `Connected Dataset: ${status.connectedDatasetId}`));
      if (status.diagnostic) container.append(el('p', status.diagnostic));
    }
    else if (state.status) container.append(el('p', 'Source changed. Refresh development status to compare the saved revision with the applied Dataset.'));
    if (snapshot && !snapshot.dirty && state.status?.sourceChecksum === snapshot.artifact.checksum && state.status.validated &&
        state.status.diagnostic === 'DATASET_SOURCE_DIFFERS_FROM_APPLIED') {
      const group = el('fieldset'); group.append(el('legend', 'Preview required Boolean field change'));
      const savedPreview = state.migrationPreview?.sourceChecksum === snapshot.artifact.checksum ? state.migrationPreview.result : undefined;
      const { label, select } = booleanDefault('Confirm saved default', 'Select Yes or No', savedPreview?.defaultValue);
      const preview = button('Preview migration', () => {
        if (!select.value) return;
        const selectedDefault = select.value === 'true';
        void context.perform(async () => {
          state.migrationPreview = undefined;
          state.message = undefined;
          try {
            const result = await datasetRequest<DatasetMigrationPreview>(context, 'migration/preview', { selectedDefault });
            state.migrationPreview = { sourceChecksum: snapshot.artifact.checksum, result };
          } catch (error) {
            state.message = (error as Error).message;
          }
        }).catch(error => { state.message = error.message; render(); });
      }, context.pending || !select.value);
      const controls = el('div');
      select.disabled = context.pending;
      select.onchange = () => {
        state.migrationPreview = undefined;
        controls.replaceChildren();
        preview.disabled = context.pending || !select.value;
      };
      group.append(label, preview, controls);
      if (savedPreview) {
        const result = savedPreview;
        controls.append(el('p', `${result.fieldKey} · Version ${result.fromVersion} to ${result.toVersion} · Default ${result.defaultValue ? 'Yes' : 'No'}`),
          el('p', `${result.missingCount} missing · ${result.invalidCount} invalid`));
        if (result.invalidCount) controls.append(el('p', 'Correct invalid values in Records, then run preview again.'));
        else {
          const apply = (mode: 'require-clean' | 'fill-missing', fillApproved = false) => {
            if (!confirm('Apply this required Boolean field in Development? Reconnect the Dataset when Apply finishes.')) return;
            void context.perform(async () => {
              state.migrationPreview = undefined;
              try {
                state.status = await datasetRequest<DatasetDevelopmentStatus>(context, 'migration/apply', {
                  mode, fillApproved, confirmed: true, selectedDefault: result.defaultValue, previewToken: result.previewToken,
                });
                state.message = 'Version 2 applied. Connect Runtime to verify the applied Dataset.';
              } catch (error) { state.message = (error as Error).message; }
            }).catch(error => { state.message = error.message; render(); });
          };
          controls.append(button('Apply with clean records', () => apply('require-clean'), context.pending || result.missingCount > 0));
          if (result.missingCount) {
            controls.append(el('p', 'Correct missing values in Records and preview again, or approve filling them with the saved default.'));
            const approve = el('input'); approve.type = 'checkbox'; approve.disabled = context.pending;
            const label = el('label', ''); label.append(approve, ' Fill missing values with ' + (result.defaultValue ? 'Yes' : 'No'));
            const fill = button('Apply and fill missing values', () => apply('fill-missing', approve.checked), true);
            approve.onchange = () => { fill.disabled = context.pending || !approve.checked; };
            controls.append(label, fill);
          }
        }
      }
      container.append(group);
    }
    const action = (name: string, confirmed = false) => {
      if (name === 'connect' && state.status) state.status = { ...state.status, connection: 'connecting' };
      void context.perform(async () => { try { state.status = await datasetRequest<DatasetDevelopmentStatus>(context, name, name === 'status' ? undefined : { confirmed }); state.message = `${name} completed.`; }
        catch (error) { state.message = (error as Error).message; if (name === 'connect' && state.status) state.status = { ...state.status, connection: 'failed', diagnostic: state.message }; } }).catch(error => { state.message = error.message; render(); });
    };
    container.append(button('Refresh development status', () => action('status'), context.pending),
      button('Validate saved definition', () => action('validate'), context.pending || !!snapshot?.dirty),
      button('Apply to Development…', () => { if (confirm('Publish and activate this saved Dataset in Development? This creates real development storage and does not grant runtime permissions.')) action('apply', true); }, context.pending || !!snapshot?.dirty || state.status?.diagnostic === 'DATASET_SOURCE_DIFFERS_FROM_APPLIED'),
      button('Connect Runtime…', () => { if (confirm('Connect this applied Dataset to this Application’s protected development host? Other connected Datasets remain available through their own protected hosts.')) action('connect', true); }, context.pending || !!snapshot?.dirty));
    container.append(el('p', 'Required values and defaults use the existing protected engine. Permission rules reference permanent Dataset and field IDs through I-AM. The creator receives no automatic runtime or security grant.'));
  };
  render();
}
export function renderDatasetRelationships(container: HTMLElement) {
  container.append(el('p', 'Relationships are unsupported by the registered V1 schema and protected host. No relationship definition will be approximated.'));
}
export function renderDatasetValidation(container: HTMLElement) {
  container.append(el('p', 'Required fields and supported defaults use the existing SchemaManager and protected engine. Configure Required and Default in Fields, save, then validate the saved definition in Development Apply/Connect. Additional validation operators are unsupported.'));
}
export function renderDatasetPermissions(container: HTMLElement, context: EditorRuntimeContext) {
  try {
    const { schema } = source(context);
    container.append(el('p', `Dataset permission reference: ${schema.dataset.id}`));
    for (const field of schema.fields) container.append(el('p', `${field.key}: ${field.id}`));
    container.append(el('p', 'Definition editing: ui.artifact.edit. Schema application and host connection: ui.artifact.admin. Runtime operation permissions: dataset.read, dataset.create, dataset.update, dataset.delete; field writes: dataset.write. These are separate grants through the existing trusted I-AM administration paths.'));
    container.append(el('p', 'Schema-embedded visibility, editability, labels and permission references are unsupported. I-AM rules use the permanent IDs above. This editor does not automatically grant the creator runtime or security authority.'));
  } catch { container.append(el('p', 'Repair the source to inspect permission references.')); }
}
type EligibilityField = { fieldId: string; write: 'eligible' | 'denied' | 'conditional'; state?: 'value' | 'unset'; value?: unknown };
type RecordId = string | number;
type RecordPublication = NonNullable<DatasetDevelopmentStatus['publication']>;
type RecordEligibility = { recordId?: RecordId; fields: EligibilityField[]; expiresAt: number };
type RecordsView = { schema: AuthoringDatasetSchema; publication: RecordPublication; createId: string; entries: RecordEligibility[] };
type RecordsDraft = { entry: RecordEligibility; values: Map<string, unknown> };
type RecordsState = {
  locator: string; session: ReturnType<typeof createEditorSessionBinding>;
  view?: RecordsView; draft?: RecordsDraft; busy?: boolean; message?: string;
};
const recordsStates = new WeakMap<EditorRuntimeContext, RecordsState>();
const validRecordId = (value: unknown): value is RecordId =>
  typeof value === 'string' ? value.length > 0 && value.length <= 512 : typeof value === 'number' && Number.isFinite(value);
const samePublication = (a: RecordPublication, b?: RecordPublication) => a.version === b?.version && a.checksum === b?.checksum;

async function loadRecordEligibility(client: ApplicationDataClient, view: RecordsView, recordId?: RecordId): Promise<RecordEligibility> {
  const { schema, publication } = view;
  const fieldIds = schema.fields.map(field => field.id);
  if (!fieldIds.length || fieldIds.length > 32) throw new Error('Record eligibility unavailable.');
  const intent = { datasetId: schema.dataset.id, fieldIds };
  const result = await client.recordEligibility(recordId === undefined ? { ...intent, operation: 'create' }
    : { ...intent, operation: 'update', recordId }) as {
      version: number; datasetId: string; operation: string; recordId?: RecordId;
      publication?: RecordPublication; fields: EligibilityField[]; expiresAt: string;
    } | null;
  const expiresAt = Date.parse(result?.expiresAt ?? '');
  if (!result || result.version !== 1 || result.datasetId !== intent.datasetId ||
      result.operation !== (recordId === undefined ? 'create' : 'update') || !Object.is(result.recordId, recordId) ||
      !samePublication(publication, result.publication) || !Number.isFinite(expiresAt) || expiresAt <= Date.now() ||
      !Array.isArray(result.fields) || new Set(result.fields.map(field => field?.fieldId)).size !== result.fields.length ||
      result.fields.some(field => !field || !fieldIds.includes(field.fieldId) ||
        !['eligible', 'denied', 'conditional'].includes(field.write) ||
        (recordId === undefined ? Object.hasOwn(field, 'state') || Object.hasOwn(field, 'value')
          : field.state === 'unset' ? Object.hasOwn(field, 'value')
            : field.state !== 'value' || !Object.hasOwn(field, 'value') || field.value == null ||
              !fieldValueIsValid(schema.fields.find(item => item.id === field.fieldId)!, field.value)))) {
    throw new Error('Record eligibility unavailable.');
  }
  return { recordId, fields: result.fields, expiresAt };
}

function fieldValueIsValid(field: AuthoringDatasetSchema['fields'][number], value: unknown) {
  if (value === undefined || value === null) return !field.required;
  if (field.type === 'boolean') return typeof value === 'boolean';
  if (field.type === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (field.type === 'json') return true;
  return typeof value === 'string' && (!field.required || value.length > 0);
}

export function renderDatasetRecords(container: HTMLElement, context: EditorRuntimeContext, _scope: EditorPluginScope) {
  const state = stateFor(context);
  const locator = JSON.stringify([context.applicationKey, context.snapshot?.artifact.locator]);
  let existing = recordsStates.get(context);
  try { existing?.session.assert(); } catch { existing = undefined; }
  const records: RecordsState = existing?.locator === locator ? existing : { locator, session: createEditorSessionBinding() };
  recordsStates.set(context, records);
  const isCurrent = () => recordsStates.get(context) === records && !context.suspended &&
    locator === JSON.stringify([context.applicationKey, context.snapshot?.artifact.locator]);
  const assertCurrent = () => {
    records.session.assert();
    if (!isCurrent()) throw new Error('Records access changed.');
  };
  const verifyStatus = async () => {
    const status = await datasetRequest<DatasetDevelopmentStatus>(context, 'status');
    assertCurrent();
    if (!status.appliedSchema || !status.publication?.checksum || !Number.isSafeInteger(status.publication.version))
      throw new Error('Applied Dataset unavailable.');
    state.status = status;
    return { schema: status.appliedSchema, publication: status.publication };
  };

  const endpoint = '/api/apps/' + encodeURIComponent(context.applicationKey) + '/application-data';
  const transport = createSessionApplicationDataTransport({ endpoint });
  const client = new ApplicationDataClient({ async send(path, intent) {
    assertCurrent();
    const result = await transport.send(path, intent);
    assertCurrent();
    return result;
  } });
  const reload = async () => {
    const { schema, publication } = await verifyStatus();
    const next: RecordsView = { schema, publication, createId: crypto.randomUUID(), entries: [] };
    // Ordinary protected projection discovers readable record identities. Values come from the eligibility response.
    const listing = await client.read(schema.dataset.id, { select: ['id'] }) as { id: RecordId }[];
    if (!Array.isArray(listing) || listing.some(row => !validRecordId(row?.id)) ||
        new Set(listing.map(row => row.id)).size !== listing.length) throw new Error('Record list unavailable.');
    for (const { id } of listing) next.entries.push(await loadRecordEligibility(client, next, id));
    next.entries.unshift(await loadRecordEligibility(client, next));
    assertCurrent();
    if (next.entries.some(entry => entry.expiresAt <= Date.now())) throw new Error('Record eligibility expired.');
    records.view = next;
  };
  const perform = (action?: () => Promise<void>) => {
    if (records.busy || context.pending || !isCurrent()) return;
    records.busy = true;
    records.view = undefined;
    records.message = undefined;
    let submitted = false;
    void context.perform(async () => {
      try {
        await records.session.headers();
        if (action) {
          await action();
          submitted = true;
          records.draft = undefined;
        }
        await reload();
        records.message = 'Records reloaded from the protected service.';
      } catch {
        records.message = submitted ? 'The save completed. Records could not be reloaded.'
          : action ? 'The record could not be verified or saved. Check protected records before attempting another save.'
            : 'Records are unavailable. Reload to check current access.';
      } finally { records.busy = false; }
    }).catch(() => {
      records.busy = false;
      if (isCurrent()) container.append(el('p', 'Records are unavailable.'));
    });
  };
  const notice = el('p', records.message); notice.setAttribute('aria-live', 'polite');
  const discard = button('Discard changes and reload', () => {
    records.draft = undefined;
    perform();
  }, context.pending || records.busy);
  discard.hidden = !records.draft;
  const view = records.view;
  const reloadButton = button(state.status?.appliedSchema ? 'Reload records' : 'Load applied Dataset status', () => {
    if (!records.draft) perform();
    else {
      notice.textContent = 'Save or discard your changes before reloading.';
      discard.hidden = false;
    }
  }, context.pending || records.busy);
  container.append(notice, reloadButton, discard);
  if (!view || !isCurrent() || records.busy) return;
  container.prepend(el('p', 'Records use applied schema version ' + view.publication.version + '.'));
  const { schema } = view;

  const submit = (entry: RecordEligibility, values: Map<string, unknown>, deleting = false) => {
    if (records.draft && records.draft.entry !== entry) return;
    perform(async () => {
      const applied = await verifyStatus();
      if (applied.schema.dataset.id !== schema.dataset.id || !samePublication(view.publication, applied.publication))
        throw new Error('Applied Dataset changed.');
      // Always recheck before a write so an unexpired advisory result cannot preserve revoked access.
      const fresh = await loadRecordEligibility(client, view, entry.recordId);
      if (JSON.stringify(fresh.fields) !== JSON.stringify(entry.fields)) throw new Error('Record or eligibility changed.');
      if ([...values.keys()].some(fieldId => !fresh.fields.some(field => field.fieldId === fieldId && field.write === 'eligible')))
        throw new Error('Record eligibility changed.');
      const payload = Object.fromEntries([...values].map(([fieldId, value]) => [schema.fields.find(field => field.id === fieldId)!.key, value]));
      if (entry.recordId !== undefined) payload.id = entry.recordId;
      else if (!Object.hasOwn(payload, 'id') && schema.fields.some(field => field.key === 'id' &&
        fresh.fields.some(item => item.fieldId === field.id && item.write === 'eligible'))) payload.id = view.createId;
      const result = (deleting ? await client.delete(schema.dataset.id, [{ id: entry.recordId }])
        : entry.recordId === undefined ? await client.create(schema.dataset.id, [payload])
          : await client.update(schema.dataset.id, [payload])) as { success?: boolean };
      if (result?.success !== true) throw new Error('Protected save failed.');
    });
  };

  const refreshControls: (() => void)[] = [];
  for (const entry of view.entries) {
    const creating = entry.recordId === undefined, form = el('form');
    const values = records.draft?.entry === entry ? records.draft.values : new Map<string, unknown>();
    const editable: HTMLElement[] = [];
    const baseValue = (field: AuthoringDatasetSchema['fields'][number], eligibility?: EligibilityField) => creating
      ? field.key === 'id' && eligibility?.write === 'eligible' ? view.createId : field.default
      : eligibility?.value ?? null;
    const change = (field: AuthoringDatasetSchema['fields'][number], value: unknown) => {
      if (!isCurrent() || entry.expiresAt <= Date.now() || records.busy || (records.draft && records.draft.entry !== entry)) return;
      if (Object.is(value, baseValue(field, entry.fields.find(item => item.fieldId === field.id)))) values.delete(field.id);
      else values.set(field.id, value);
      records.draft = values.size ? { entry, values } : undefined;
      discard.hidden = !records.draft;
      for (const refresh of refreshControls) refresh();
    };
    const valueFor = (field: AuthoringDatasetSchema['fields'][number], eligibility?: EligibilityField) =>
      values.has(field.id) ? values.get(field.id) : baseValue(field, eligibility);
    for (const field of schema.fields) {
      const eligibility = entry.fields.find(item => item.fieldId === field.id);
      if (!eligibility) continue;
      const selected = valueFor(field, eligibility);
      if (eligibility.write !== 'eligible' || (!creating && field.key === 'id')) {
        form.append(el('p', field.key + ' — ' + (creating ? 'Read only' :
          selected == null ? 'Not set' : field.type === 'boolean' ? selected ? 'Yes' : 'No' : String(selected)) + (creating ? '' : ' (read only)')));
        continue;
      }
      if (field.type === 'boolean') {
        if (field.required && typeof selected !== 'boolean') {
          // Required UI-Base toggles normalize a null value to false. Native radios preserve the initial unanswered state.
          const group = el('fieldset'); group.append(el('legend', field.key + ' (required)'));
          const name = crypto.randomUUID();
          for (const [label, value] of [['Yes', true], ['No', false]] as const) {
            const option = el('label'), radio = el('input');
            radio.type = 'radio'; radio.name = name; radio.required = true;
            radio.onchange = () => { if (radio.checked) change(field, value); };
            option.append(radio, label); group.append(option);
          }
          editable.push(group); form.append(group);
        } else {
          const toggle = document.createElement('uib-toggle');
          toggle.setAttribute('labels', 'Not set,Yes,No');
          toggle.setAttribute('label', field.key);
          toggle.toggleAttribute('required', !!field.required);
          if (typeof selected === 'boolean') toggle.setAttribute('value', String(selected));
          toggle.addEventListener('uib-toggle-change', event => change(field,
            (event as CustomEvent<{ newValue: boolean | null }>).detail.newValue));
          editable.push(toggle); form.append(toggle);
        }
        continue;
      }
      const label = el('label', field.key), input = el('input');
      input.setAttribute('aria-label', (creating ? 'New ' : 'Edit ') + field.key);
      input.value = selected == null ? '' : field.type === 'json' ? JSON.stringify(selected) : String(selected);
      input.oninput = () => {
        let value: unknown = input.value;
        try {
          if (field.type === 'json') value = JSON.parse(input.value);
          if (field.type === 'number') value = input.value.trim() === '' ? NaN : Number(input.value);
          input.setCustomValidity(fieldValueIsValid(field, value) ? '' : 'Enter a valid value.');
        } catch { value = undefined; input.setCustomValidity('Enter a valid value.'); }
        change(field, value);
      };
      editable.push(input); label.append(input); form.append(label);
    }
    const unavailableRequired = creating && schema.fields.some(field => field.required &&
      !entry.fields.some(item => item.fieldId === field.id && item.write === 'eligible') &&
      !fieldValueIsValid(field, field.default));
    if (unavailableRequired) form.append(el('p', 'This record cannot currently be created because a required value is unavailable.'));
    const save = button(creating ? 'Create record' : 'Update record', () => {
      if (!save.disabled && form.reportValidity()) submit(entry, values);
    });
    form.append(save);
    const remove = creating ? undefined : button('Delete record', () => {
      if (!records.draft && confirm('Delete this development record?')) submit(entry, new Map(), true);
    });
    if (remove) form.append(remove);
    const refresh = () => {
      const blocked = context.pending || records.busy || !!(records.draft && records.draft.entry !== entry);
      const expired = entry.expiresAt <= Date.now();
      for (const node of editable) {
        if (node.hasAttribute('disabled') !== (blocked || expired)) node.toggleAttribute('disabled', blocked || expired);
      }
      save.disabled = blocked || (expired && !values.size) || unavailableRequired || (!creating && !values.size) ||
        schema.fields.some(field => values.has(field.id)
          ? values.get(field.id) === undefined || !fieldValueIsValid(field, values.get(field.id))
          : creating && field.required && !fieldValueIsValid(field,
            baseValue(field, entry.fields.find(item => item.fieldId === field.id))));
      if (remove) remove.disabled = blocked || expired || !!records.draft;
    };
    refreshControls.push(refresh); refresh();
    if (entry.expiresAt > Date.now()) setTimeout(() => {
      if (!form.isConnected) return;
      refresh();
      notice.textContent = 'Field eligibility expired. Reload records or save pending changes to recheck access.';
    }, entry.expiresAt - Date.now());
    container.append(form);
  }
}
