import type { EditorRuntimeContext } from './context.js';
import type { EditorPluginScope } from './plugins.js';
import { createEditorSessionBinding } from './session.js';

type Publication = { publicationId: string; versionLabel: string; checksum: string };
type Offer = { sourceEnvironmentId: string; targetEnvironmentId: string; publicationId: string; publication?: Publication; canImport?: boolean };
type Plan = {
  plan: { status: 'already-applied' | 'direct' | 'multi-step' | 'diverged' | 'target-ahead' | 'blocked'; commonAncestorId?: string | null;
    fields?: unknown[]; datasetMetadataConflict?: boolean; code?: string; publicationId?: string; steps?: unknown[] };
  applied?: Publication; requested?: Publication; generation?: number;
};
type Impact = { missingCount?: number; invalidCount?: number; requiredUpdates?: number };
type Preview = Impact & { previewId?: string; status: string; state?: string; expiresAt?: number; blockers?: string[] };
type Approval = Impact & { approved: boolean; approverId?: string; expiresAt: number; source: string; target: string; datasetId: string;
  publicationId: string; mode: string; defaultValue: boolean; from: { publicationId: string; checksum: string; generation: number };
  targetChecksum: string; migrationId: string; state?: string; canApprove?: boolean; canApply?: boolean;
  events?: Array<{ state: string; actorId: string; at: number; detail: string }>;
  recovery?: { outcome: string; operationId: string } };
type Saved = { id: string; sourceEnvironmentId: string; publicationId: string; state: string };
type Recovery = { recovery: string; latest?: { operationId: string; phase: string; requestedPublicationId: string } };
type History = {
  sourceEnvironmentId: string; targetEnvironmentId: string; datasetId: string; publication: Publication; generation: number;
  actorId: string; approverId: string; mode: string; defaultValue: boolean; operationId: string; deploymentId: string;
  activationId: string; activatedAt: string; recordChangeCount: number | null; recovery?: string;
};
type Status = Recovery & { applied?: Publication; readiness: string; generation?: number; history: History[] };
type Mode = 'require-clean' | 'fill-missing';

const short = (id: string) => id.replace(/^sha256:/, '').slice(0, 12);
const describe = (publication: Publication) => publication.versionLabel + ' · ' + short(publication.publicationId);
const booleanLabel = (value: boolean) => value ? 'Yes (true)' : 'No (false)';
const environmentLabel = (id: string) => ({ development: 'Development', qa: 'QA', uat: 'UAT', stage: 'Stage' })[id] ?? id;
const impactText = (impact: Impact) => [
  impact.missingCount === undefined ? undefined : 'Missing values ' + impact.missingCount,
  impact.invalidCount === undefined ? undefined : 'Invalid values ' + impact.invalidCount,
  impact.requiredUpdates === undefined ? undefined : 'Required updates ' + impact.requiredUpdates,
].filter(Boolean).join(' · ');

function element<K extends keyof HTMLElementTagNameMap>(tag: K, content?: string) {
  const node = document.createElement(tag);
  if (content !== undefined) node.textContent = content;
  return node;
}

export function renderDatasetPromotion(container: HTMLElement, context: EditorRuntimeContext, scope: EditorPluginScope) {
  const locator = context.snapshot?.artifact.locator;
  if (!locator) return;
  let active = true, busy = false, failure = '', outcome = '', datasetId = '', offers: Offer[] = [];
  let source = '', target = '', publicationId = '', mode: Mode = 'require-clean', selectedDefault = '';
  let plan: Plan | undefined, preview: Preview | undefined, approval: Approval | undefined, approvalId = '', fill = false;
  let status: Status | undefined, recovery: Recovery | undefined;
  let managed = false, managedTargets: string[] = [], saved: Saved[] = [], draftKey = '';
  const abort = new AbortController(), binding = createEditorSessionBinding();
  scope.onCleanup(() => { active = false; binding.revoke(); abort.abort(); });

  async function request<T>(action: string, input: Record<string, unknown> = {}): Promise<T> {
    const headers = await binding.headers();
    const response = await fetch('/api/apps/' + encodeURIComponent(context.applicationKey) + '/datasets/promotion/' + action, {
      method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, cache: 'no-store', signal: abort.signal,
      body: JSON.stringify({ locator, ...(target ? { targetEnvironmentId: target } : {}), ...input }),
    });
    binding.assert();
    if (context.suspended || context.snapshot?.artifact.locator !== locator) throw new Error('Dataset access changed.');
    if (response.status === 404) throw new Error('Promotion controls are unavailable in this Builder.');
    const value = await response.json();
    if (!response.ok) throw new Error(value.code ?? 'Promotion request failed.');
    return value;
  }

  function clearApproval() { approval = undefined; approvalId = ''; fill = false; }
  function clearPreview() { preview = undefined; clearApproval(); draftKey = ''; outcome = ''; failure = ''; }
  function clearPlan() { plan = undefined; status = undefined; recovery = undefined; saved = []; selectedDefault = ''; clearPreview(); }
  const selection = () => ({ sourceEnvironmentId: source, publicationId });
  const loadStatus = async () => { status = undefined; recovery = undefined; status = await request<Status>('status'); };

  async function inspectRequest() {
    fill = false;
    const inspected = await request<Approval>('approval', { previewId: approvalId });
    if (inspected.target !== target || inspected.datasetId !== datasetId ||
        (!managed && (inspected.publicationId !== publicationId || inspected.source !== source))) {
      throw new Error('Approval belongs to another publication or target.');
    }
    approval = inspected;
    if (managed) {
      source = inspected.source; publicationId = inspected.publicationId;
      plan = undefined; preview = undefined; status = undefined;
      if (inspected.canApply && inspected.approved) {
        plan = await request<Plan>('plan', selection());
        await loadStatus();
      }
    }
  }

  function perform(action: () => Promise<void>) {
    if (busy) return;
    busy = true; failure = ''; render();
    void action().catch((error: Error) => {
      failure = error.message;
      if (/STALE|CHANGED|EXPIRED|PREVIEW_REQUIRED/.test(failure)) {
        clearPreview();
        failure = error.message + '. Run a new preview and obtain approval.';
      }
    }).finally(() => { busy = false; if (active) render(); });
  }

  function button(parent: HTMLElement, label: string, action: () => Promise<void>, enabled = true) {
    const control = element('button', label);
    control.type = 'button'; control.disabled = busy || !enabled;
    control.addEventListener('click', () => perform(action));
    parent.append(control);
    return control;
  }

  function select(parent: HTMLElement, label: string, value: string, options: Array<[string, string]>, change: (value: string) => void) {
    const wrapper = element('label', label + ' ');
    const control = element('select');
    for (const [id, name] of options) {
      const option = element('option', name); option.value = id; control.append(option);
    }
    control.value = value; control.disabled = busy;
    control.addEventListener('change', () => { change(control.value); render(); });
    wrapper.append(control); parent.append(wrapper);
  }

  function render() {
    container.replaceChildren(element('h3', 'Schema promotion'));
    if (datasetId) container.append(element('p', 'Dataset ' + datasetId));
    if (failure) {
      const error = element('p', failure); error.setAttribute('role', 'alert'); container.append(error);
    }
    if (outcome) {
      const result = element('p', outcome); result.setAttribute('role', 'status'); container.append(result);
    }
    button(container, 'Load available publications', async () => {
      const catalog = await request<{ datasetId: string; offers: Offer[]; managed?: boolean; targets?: string[] }>('plan', { targetEnvironmentId: undefined });
      clearPlan(); source = ''; target = ''; publicationId = ''; offers = catalog.offers; datasetId = catalog.datasetId;
      managed = catalog.managed === true; managedTargets = catalog.targets ?? [];
    });
    if (!offers.length && !managedTargets.length) {
      if (datasetId) container.append(element('p', 'No authorized promotion offers.'));
      return;
    }

    const sources = [...new Set(offers.map(offer => offer.sourceEnvironmentId))];
    select(container, 'Source environment', source, [['', 'Select source'], ...sources.map(id => [id, environmentLabel(id)] as [string, string])],
      id => { source = id; publicationId = ''; target = ''; clearPlan(); });
    const publications = new Map(offers.filter(offer => offer.sourceEnvironmentId === source).map(offer => [offer.publicationId, offer]));
    select(container, 'Published schema', publicationId, [['', 'Select publication'], ...[...publications.values()].map(offer =>
      [offer.publicationId, offer.publication ? describe(offer.publication) : short(offer.publicationId)] as [string, string])],
    id => { publicationId = id; target = ''; clearPlan(); });
    const targets = managed && !publicationId ? managedTargets :
      [...new Set(offers.filter(offer => offer.sourceEnvironmentId === source && offer.publicationId === publicationId).map(offer => offer.targetEnvironmentId))];
    if (managed && target && !targets.includes(target)) targets.push(target);
    select(container, 'Target environment', target, [['', 'Select target'], ...targets.map(id => [id, environmentLabel(id)] as [string, string])],
      id => { target = id; clearPlan(); });
    if (!target) return;
    const offer = offers.find(item => item.sourceEnvironmentId === source && item.targetEnvironmentId === target && item.publicationId === publicationId);
    button(container, 'Plan promotion', async () => { clearPlan(); plan = await request<Plan>('plan', selection()); }, !!offer);
    if (offer?.canImport) button(container, 'Import publication into target', async () => {
      await request('import', selection()); clearPlan();
      plan = await request<Plan>('plan', selection()); outcome = 'Publication imported.';
    });
    if (managed) {
      button(container, 'Load my saved requests', async () => { saved = (await request<{ requests: Saved[] }>('requests')).requests; });
      if (!approval && !preview) container.append(element('p', 'Request status draft'));
      if (approval || preview) button(container, 'New request', async () => { clearPreview(); });
      for (const row of saved) button(container, row.state + ' · ' + short(row.publicationId) + ' · ' + row.id, async () => {
        approvalId = row.id; await inspectRequest();
      });
    }
    button(container, 'Check target readiness and history', loadStatus);
    button(container, 'Inspect recovery status', async () => { recovery = undefined; recovery = await request<Recovery>('recovery-status'); });
    if (plan) {
      container.append(element('h4', 'Promotion plan ' + plan.plan.status));
      if (plan.applied) container.append(element('p', 'Applied ' + describe(plan.applied) + ' · ' + plan.applied.checksum + ' · Generation ' + plan.generation));
      if (plan.requested) container.append(element('p', 'Requested ' + describe(plan.requested) + ' · ' + plan.requested.checksum));
      for (const item of [plan.plan.code, plan.plan.publicationId, ...(plan.plan.steps ?? [])]) {
        if (item) container.append(element('p', typeof item === 'string' ? item : JSON.stringify(item)));
      }
      if (plan.plan.status === 'diverged') {
        container.append(element('p', 'Common ancestor ' + (plan.plan.commonAncestorId ?? 'unavailable')));
        for (const field of plan.plan.fields ?? []) container.append(element('p', JSON.stringify(field)));
        if (plan.plan.datasetMetadataConflict) container.append(element('p', 'Dataset metadata differs.'));
      }
      if (plan.plan.status === 'direct') {
        select(container, 'Resolution', mode, [['require-clean', 'Require clean records'], ['fill-missing', 'Fill missing values']],
          id => { mode = id as Mode; clearPreview(); });
        select(container, 'Published Boolean default', selectedDefault, [['', 'Select the published default'], ['true', 'Yes'], ['false', 'No']],
          id => { selectedDefault = id; clearPreview(); });
        button(container, 'Preview target records', async () => {
          const idempotencyKey = managed ? draftKey || crypto.randomUUID() : undefined;
          clearPreview(); draftKey = idempotencyKey ?? '';
          preview = await request<Preview>('preview', { ...selection(), mode, defaultValue: selectedDefault === 'true', idempotencyKey });
          approvalId = preview.previewId ?? '';
        }, !!selectedDefault);
      }
    }
    if (preview) {
      if (preview.state && !approval) container.append(element('p', 'Request status ' + preview.state));
      container.append(element('p', 'Preview ' + preview.status + ' · ' + impactText(preview)));
      for (const blocker of preview.blockers ?? []) container.append(element('p', blocker));
      if (preview.previewId) container.append(element('p', 'Share the approval request ID with an authorized ' + environmentLabel(target) + ' approver.'));
    }

    if (managed || plan?.plan.status === 'direct' || !plan) {
      const wrapper = element('label', 'Approval request ID ');
      const input = element('input'); input.value = approvalId; input.disabled = busy;
      wrapper.append(input); container.append(wrapper);
      const inspect = button(container, 'Inspect approval request', inspectRequest, !!approvalId);
      const approvalControls = element('div');
      container.append(approvalControls);
      input.addEventListener('input', () => {
        approvalId = input.value.trim(); approval = undefined; fill = false;
        inspect.disabled = !approvalId;
        approvalControls.replaceChildren();
      });
      if (approval) {
        const pending = managed ? approval.state === 'pending-approval' && approval.canApprove : !approval.approved;
        if (approval.state) approvalControls.append(element('p', 'Request status ' + approval.state));
        if (approval.recovery) approvalControls.append(element('p', approval.recovery.outcome + ' · Execution ' + approval.recovery.operationId));
        if (approval.events?.length) {
          const events = element('ul');
          for (const event of approval.events) events.append(element('li', new Date(event.at).toLocaleString() +
            ' · ' + event.actorId + ' · ' + event.detail));
          approvalControls.append(events);
        }
        approvalControls.append(element('p', (approval.approved ? 'Approved by ' + approval.approverId : 'Awaiting approval') +
          ' · ' + approval.mode + ' · ' + booleanLabel(approval.defaultValue) + ' · ' + impactText(approval) +
          ' · Expires ' + new Date(approval.expiresAt).toLocaleString()),
        element('p', 'Applied ' + short(approval.from.publicationId) + ' · ' + approval.from.checksum + ' · Generation ' + approval.from.generation),
        element('p', 'Requested ' + short(approval.publicationId) + ' · ' + approval.targetChecksum + ' · Migration ' + approval.migrationId));
        if (pending && approval.mode === 'fill-missing') {
          const confirmation = element('label', 'I authorize filling ' + approval.requiredUpdates + ' missing values with ' + booleanLabel(approval.defaultValue) + ' ');
          const checkbox = element('input'); checkbox.type = 'checkbox'; checkbox.checked = fill; checkbox.disabled = busy;
          checkbox.addEventListener('change', () => { fill = checkbox.checked; render(); });
          confirmation.append(checkbox); approvalControls.append(confirmation);
        }
        if (pending) button(approvalControls, 'Approve target migration', async () => {
          approval = await request<Approval>('approval', { previewId: approvalId, approve: true, fillConfirmed: fill });
        }, approval.mode !== 'fill-missing' || fill);
        if (managed && pending) button(approvalControls, 'Reject request', async () => {
          approval = await request<Approval>('approval', { previewId: approvalId, reject: true });
        });
        if (managed && approval.canApprove && approval.approved) button(approvalControls, 'Revoke approval', async () => {
          approval = await request<Approval>('approval', { previewId: approvalId, revoke: true });
        });
      }
      if (approval?.approved && plan?.plan.status === 'direct' &&
          (managed ? approval.canApply && status?.readiness === 'verified' : preview?.previewId === approvalId)) {
        button(approvalControls, 'Apply approved promotion', async () => {
          const result = await request<{ status: string; operationId?: string }>('apply', { previewId: approvalId });
          outcome = result.status + (result.operationId ? ' · Execution ' + result.operationId : '');
          if (managed) approval = await request<Approval>('approval', { previewId: approvalId });
          await loadStatus();
        });
      }
    }

    if (status) {
      container.append(element('h4', 'Protected Dataset readiness'),
        element('p', status.readiness + (status.applied ?
          ' · ' + describe(status.applied) + ' · ' + status.applied.checksum + ' · Generation ' + status.generation : '')));
      container.append(element('h4', 'Promotion history'));
      for (const entry of status.history) {
        const row = element('article');
        row.append(element('p', environmentLabel(entry.sourceEnvironmentId) + ' → ' + environmentLabel(entry.targetEnvironmentId) +
          ' · ' + entry.datasetId + ' · ' + describe(entry.publication) + ' · ' + entry.publication.checksum),
        element('p', 'Actor ' + entry.actorId + ' · Approver ' + entry.approverId + ' · ' + entry.mode + ' · ' +
          booleanLabel(entry.defaultValue) + ' · Records changed ' + (entry.recordChangeCount ?? 'unavailable') + ' · Generation ' + entry.generation),
        element('p', 'Execution ' + entry.operationId + ' · Deployment ' + entry.deploymentId + ' · Activation ' + entry.activationId +
          ' · ' + entry.activatedAt + (entry.recovery ? ' · Recovery ' + entry.recovery : '')));
        container.append(row);
      }
    }
    const inspected = recovery ?? status;
    if (inspected) container.append(element('p', 'Recovery ' + inspected.recovery + (inspected.latest ?
      ' · ' + inspected.latest.phase + ' · Execution ' + inspected.latest.operationId + ' · Requested ' + short(inspected.latest.requestedPublicationId) : '')));
  }

  render();
}
