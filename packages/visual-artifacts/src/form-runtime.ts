import type { ArtifactMetadata, FormField } from './model.js';
import { effectiveField, formPayload, formValueErrors, resolveMode, formCalculations, formExpressionFields } from './form.js';
import { formLookupOptions, type LookupOption } from './form-lookup.js';
import { calculateFields } from './expression.js';

export interface FormRuntimeOptions {
  services?: Record<string, (input: unknown) => unknown | Promise<unknown>>;
  fieldAuthorization?: Record<string, Record<string, { read?: boolean; write?: boolean }>>;
}
type TextControl = HTMLInputElement | HTMLTextAreaElement;

function textControl(element: Element | null | undefined): TextControl | undefined {
  return element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ? element : undefined;
}

function selectionControl(host: HTMLElement, editor: TextControl) {
  const api = host as TextControl;
  return typeof api.setSelectionRange === 'function' && typeof api.selectionStart === 'number' &&
    typeof api.selectionEnd === 'number' ? api : editor;
}

export function attachFormRuntime(metadata: ArtifactMetadata, root: ShadowRoot, state: Record<string, unknown>, options: FormRuntimeOptions, inputs: () => Record<string, unknown>, render: () => void, emit: (name: string, payload: Record<string, unknown>) => void) {
  const form = metadata.form!;
  const lookups = new Map<string, { key: string; items?: LookupOption[]; error?: string }>();
  let original: Record<string, unknown> = {}, identity = '', generation = 0, disposed = false, loading = false;
  let assignmentOperation: 'create' | 'edit' | undefined;
  const operation = () => form.assignment && assignmentOperation ? assignmentOperation : String(inputs().operation ?? 'create');
  const fields = (): FormField[] => form.fields.map(field => { const effective = effectiveField(field, resolveMode(metadata, inputs().mode), operation(), Boolean(inputs().readOnly || inputs().disabled || state.submitting || loading), options.fieldAuthorization?.[form.datasetId]?.[field.key]); if (field.calculation) effective.editable = false; return effective; });
  const values = () => state.values as Record<string, unknown>;
  const notify = (name: string, result: Record<string, unknown>) => { if (metadata.public?.events[name]) emit(name, { result }); };
  const service = (name: string, input: unknown) => {
    const adapter = options.services?.[name];
    if (!adapter) throw new Error(`Missing Dataset adapter: ${name}.`);
    return adapter(input);
  };
  function initialize() {
    const next = JSON.stringify([inputs().operation ?? 'create', inputs().recordId, inputs().initialRecord]);
    if (next === identity) return;
    identity = next; assignmentOperation = undefined; const current = ++generation;
    original = structuredClone((inputs().initialRecord ?? {}) as Record<string, unknown>);
    state.values = Object.fromEntries(fields().filter(f => f.default !== undefined).map(f => [f.key, structuredClone(f.default)]));
    for (const field of form.fields) if (field.type === 'boolean' && !Object.hasOwn(values(), field.key)) values()[field.key] = false;
    Object.assign(values(), original); state.dirty = false; state.submitting = false; state.submitted = false; state.submitError = null; state.validation = {}; state.savedRecord = null;
    state.conversionErrors = {}; state.rawJsonValues = {};
    loading = false;
    if (operation() === 'edit' && inputs().initialRecord === undefined && inputs().recordId !== undefined) {
      loading = true;
      void Promise.resolve().then(() => service(form.submit.readService, { datasetId: form.datasetId, where: { field: form.primaryKey, op: 'eq', value: inputs().recordId } })).then(result => {
        if (disposed || current !== generation) return;
        if (form.assignment && Array.isArray(result) && !result.length) { assignmentOperation = 'create'; loading = false; render(); return; }
        if (!Array.isArray(result) || !result[0]) throw new Error('Record was not found or read was denied.');
        original = structuredClone(result[0]); state.values = structuredClone(original); loading = false; render();
      }).catch(error => { if (!disposed && current === generation) { loading = false; state.submitError = String(error); render(); } });
    }
  }
  function paint() {
    initialize();
    for (const field of fields()) {
      const control = root.querySelector<HTMLElement>(`[data-uip-node="${field.node}"]`);
      if (!control) continue;
      control.hidden = field.visible === false;
      control.toggleAttribute('readonly', !field.editable); control.toggleAttribute('disabled', !field.editable);
      // A Dataset Boolean is required to be present, and false is a valid value.
      // Checkbox required means "must be checked". Form validation below owns
      // presence/type checks; retain native required for the other field types.
      control.toggleAttribute('required', Boolean(field.required) && field.type !== 'boolean');
      if (field.label !== undefined) control.setAttribute('label', field.label);
      if (field.help !== undefined) control.setAttribute('help', field.help);
      const value = values()[field.key];
      if (field.lookup) {
        const key = JSON.stringify([generation, field.lookup, value]);
        if (lookups.get(field.id)?.key !== key) {
          const entry: { key: string; items?: LookupOption[]; error?: string } = { key }; lookups.set(field.id, entry);
          void formLookupOptions(field.lookup, value, async query => await service(form.submit.readService, query)).then(items => { entry.items = items; }).catch(error => { entry.error = String(error); }).finally(() => { if (!disposed && lookups.get(field.id) === entry) render(); });
        }
        const lookup = lookups.get(field.id)!;
        control.setAttribute('option-items', JSON.stringify(lookup.items ?? []));
        if (!lookup.items || lookup.error) control.setAttribute('disabled', '');
        if (lookup.error) state.submitError = lookup.error;
      }
      const raw = (state.rawJsonValues as Record<string, string>)[field.id];
      if (raw !== undefined || value !== undefined) {
        const text = raw ?? (field.codec === 'json' ? JSON.stringify(value) : String(value));
        if (control instanceof HTMLTextAreaElement) control.value = text;
        else control.setAttribute('value', text);
        if (field.type === 'boolean') control.toggleAttribute('checked', Boolean(value));
      }
      const error = root.querySelector(`[data-uip-field-error="${field.id}"]`);
      if (error) error.textContent = String((state.validation as Record<string, unknown>)?.[field.id] ?? '');
    }
    const error = root.querySelector('[data-uip-node="submit-error"]'); if (error) error.textContent = String(state.submitError ?? '');
    const saved = root.querySelector('[data-uip-node="saved-result"]'); if (saved) saved.textContent = state.savedRecord ? JSON.stringify(state.savedRecord, null, 2) : '';
  }
  function captureFocus() {
    const control = root.activeElement;
    const field = form.fields.find(candidate => candidate.node === control?.getAttribute('data-uip-node'));
    if (!(control instanceof HTMLElement) || !field) return;
    // UI Base can emit input from the wrapper while its native editor holds focus.
    const active = control.shadowRoot?.activeElement ?? control;
    const editor = textControl(active);
    const selection = editor && selectionControl(control, editor);
    const start = selection?.selectionStart;
    const end = selection?.selectionEnd;
    const direction = selection?.selectionDirection;
    const part = active.getAttribute('part');
    const record = generation;
    return () => {
      const eligible = fields().find(candidate => candidate.id === field.id);
      if (disposed || generation !== record || !eligible?.editable || eligible.visible === false) return;
      const replacement = root.querySelector<HTMLElement>(`[data-uip-node="${field.node}"]`);
      const formRoot = root.querySelector(`[data-uip-node="${form.node}"]`);
      if (!replacement?.isConnected || replacement.localName !== control.localName ||
          !formRoot?.contains(replacement) || replacement.closest('[hidden], [inert], [aria-hidden="true"], [disabled], [readonly]')) return;

      const native = replacement.shadowRoot
        ? [...replacement.shadowRoot.querySelectorAll<HTMLElement>(part ? '[part]' : 'input,textarea,select')]
          .find(node => node.localName === active.localName && (!part || node.getAttribute('part') === part))
        : replacement;
      const target = textControl(native);
      if (editor && (!target || target.type !== editor.type)) return;
      if (!native?.getClientRects().length || getComputedStyle(native).visibility !== 'visible' ||
          native.matches(':disabled, [readonly]') || native.closest('[hidden], [inert], [aria-hidden="true"]')) return;

      const destination = target && selectionControl(replacement, target);
      (destination ?? native).focus({ preventScroll: true });
      if (destination && target && typeof start === 'number' && typeof end === 'number' && destination.selectionStart !== null) {
        destination.setSelectionRange(Math.min(start, target.value.length), Math.min(end, target.value.length), direction ?? undefined);
      }
    };
  }
  const capture = (event: Event) => {
    const path = event.composedPath();
    const control = path.find(node => node instanceof HTMLElement && node.hasAttribute('data-uip-node')) as HTMLElement | undefined;
    const field = fields().find(f => f.node === control?.dataset.uipNode);
    if (disposed || !control?.isConnected || control.getRootNode() !== root || !field || !field.editable || field.visible === false) return;
    // The nested native checkbox input precedes UI Base's reflected checked state.
    if (field.type === 'boolean' && event.type !== 'uib-forms-checkbox-change') return;
    const input = control as unknown as { value: unknown; checked: boolean };
    let changed = false;
    try {
      const next = field.codec === 'json' ? JSON.parse(String(input.value)) : field.type === 'boolean' ? input.checked :
        field.type === 'number' && input.value !== '' ? Number(input.value) : input.value;
      changed = JSON.stringify(next) !== JSON.stringify(values()[field.key]) || Object.hasOwn(state.conversionErrors as object, field.id);
      if (changed) values()[field.key] = next;
      delete (state.validation as Record<string, unknown>)[field.id];
    }
    catch { const message = 'Enter valid JSON. The incomplete value has not been converted.'; (state.validation as Record<string, unknown>)[field.id] = message; (state.conversionErrors as Record<string, string>)[field.id] = message; (state.rawJsonValues as Record<string, string>)[field.id] = String(input.value); return; }
    delete (state.conversionErrors as Record<string, string>)[field.id]; delete (state.rawJsonValues as Record<string, string>)[field.id];
    if (!changed) return;
    state.dirty = true;
    if (field.type === 'boolean') { setTimeout(() => { if (!disposed) render(); }, 0); return; }
    render();
  };
  const submit = async (event: Event) => {
    if (!(event.target instanceof HTMLElement) || event.target.dataset.uipNode !== form.node) return;
    event.stopPropagation();
    if (state.submitting || loading || inputs().disabled || inputs().readOnly) return;
    const current = generation;
    try {
      if (!form.datasetId) throw new Error('Map a connected Dataset before submitting.');
      if (state.calculationError || Object.keys(state.conversionErrors as object).length) throw new Error(String(state.calculationError ?? 'Correct invalid JSON before submitting.'));
      state.commitOutcome = undefined;
      // Conditions may remove a control or ancestor from the DOM. Retained values
      // still submit; only existing operation/read-only/host restrictions narrow writes.
      const active = fields();
      if (active.some(f => f.lookup && (!lookups.get(f.id)?.items || lookups.get(f.id)?.error))) throw new Error('Lookup choices are unavailable. Reload before submitting.');
      state.validation = formValueErrors(values(), active);
      if ((event as CustomEvent).detail?.valid === false || Object.keys(state.validation as object).length) throw new Error('Correct the validation errors before submitting.');
      const record = formPayload(metadata, values(), original, active, operation());
      if (form.assignment && operation() === 'create') {
        if (typeof inputs().recordId !== 'string' || !inputs().recordId) throw new Error('Select an owner record before assigning.');
        record[form.primaryKey] = inputs().recordId;
      }
      if (form.assignment && operation() === 'edit' && typeof original.revision !== 'string') throw new Error('Reload the Assignment before changing it: revision is unavailable.');
      if (operation() === 'create' && record[form.primaryKey] === undefined) record[form.primaryKey] = crypto.randomUUID();
      state.submitting = true; if (form.assignment) state.commitOutcome = undefined; state.submitError = null; notify('submitStarted', {}); render();
      const result = await service(form.submit.service, { datasetId: form.datasetId, ...(form.assignment && operation() === 'edit' ? { expectedRevision: original.revision } : {}), ...(form.contractVersion === 1 || formCalculations(metadata).some(c => c.persist) ? { formId: metadata.componentId } : {}), operation: operation() === 'edit' ? 'update' : 'insert', records: [record] }) as Record<string, unknown>;
      if (disposed || current !== generation) return;
      state.commitOutcome = result?.commitOutcome ?? (result?.committed ? 'committed' : 'not-committed');
      if (result?.success !== true || result.committed !== true) throw new Error(JSON.stringify(result));
      // Read after commit, rather than presenting a client-side echo as persisted data.
      const saved = await service(form.submit.readService, { datasetId: form.datasetId, where: { field: form.primaryKey, op: 'eq', value: record[form.primaryKey] } });
      if (disposed || current !== generation) return;
      if (!Array.isArray(saved) || !saved[0]) throw new Error('Write committed, but the saved record could not be read. Do not automatically repeat the submission.');
      original = structuredClone(saved[0]); state.values = structuredClone(original); state.savedRecord = structuredClone(original);
      if (form.assignment) assignmentOperation = 'edit';
      state.dirty = false; state.submitted = true;
      notify('submitSucceeded', result);
      notify(operation() === 'edit' ? 'recordUpdated' : 'recordCreated', original);
    } catch (error) {
      if (!disposed && current === generation && state.submitting && state.commitOutcome === undefined) state.commitOutcome = error && typeof error === 'object' && 'commitOutcome' in error && error.commitOutcome === 'not-committed' ? 'not-committed' : 'unknown';
      if (!disposed && current === generation) { state.submitError = `${state.commitOutcome === 'committed' ? 'Write committed. Read-back or post-commit processing failed. ' : state.commitOutcome === 'unknown' ? 'Save outcome is unknown. Check saved records before submitting again. ' : ''}${String(error)}`; notify('submitFailed', { message: String(error), commitOutcome: state.commitOutcome }); }
    } finally { if (!disposed && current === generation) { state.submitting = false; render(); } }
  };
  root.addEventListener('input', capture); root.addEventListener('change', capture);
  root.addEventListener('uib-forms-checkbox-change', capture);
  root.addEventListener('uib-forms-form-submit', submit);
  return { paint, captureFocus, prepare() {
    initialize();
    const calculations = formCalculations(metadata);
    for (const c of calculations) { const f = form.fields.find(f => f.datasetFieldId === c.fieldId)!; delete values()[f.key]; }
    try {
      if (calculations.some(c => options.fieldAuthorization?.[form.datasetId]?.[form.fields.find(f => f.datasetFieldId === c.fieldId)!.key]?.read === false)) throw new Error('Calculated field is unavailable.');
      const readable = Object.fromEntries(Object.entries(values()).filter(([key]) => options.fieldAuthorization?.[form.datasetId]?.[key]?.read !== false));
      Object.assign(values(), calculateFields(calculations, formExpressionFields(metadata), readable)); state.calculationError = undefined;
    } catch { state.calculationError = 'Calculated fields require valid, readable dependency values.'; }
  }, destroy() { disposed = true; generation++; root.removeEventListener('input', capture); root.removeEventListener('change', capture); root.removeEventListener('uib-forms-checkbox-change', capture); root.removeEventListener('uib-forms-form-submit', submit); } };
}
