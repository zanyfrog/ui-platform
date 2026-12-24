type Request = (url: string, body?: unknown) => Promise<any>;

/** Controls for the existing WP3 staged administration contract. */
export function mountRoleAdministration(container: HTMLElement, request: Request) {
  const section = document.createElement('details'); const summary = document.createElement('summary'); summary.textContent = 'Role administration'; section.append(summary);
  const field = (name: string) => { const label = document.createElement('label'); label.append(name); const input = document.createElement('input'); input.setAttribute('aria-label', name); label.append(input); section.append(label); return input; };
  const app = field('Administration application key'), reason = field('Administration reason');
  const select = (name: string) => { const label = document.createElement('label'); label.append(name); const value = document.createElement('select'); value.setAttribute('aria-label', name); label.append(value); section.append(label); return value; };
  const option = (label: string, value: string) => { const item = document.createElement('option'); item.textContent = label; item.value = value; return item; };
  const user = select('Role user'), role = select('Application role'), scope = select('Assignment scope'), assignment = select('Current assignment');
  const definitionName = field('Definition name'), permission = select('Permission definition'), permissionSet = select('Permission set'), resource = select('Permission resource');
  const descendantsLabel = document.createElement('label'); descendantsLabel.append('Include descendants'); const descendants = document.createElement('input'); descendants.type = 'checkbox'; descendantsLabel.append(descendants); section.append(descendantsLabel);
  const description = document.createElement('p'); description.textContent = 'Roles carry explicit grants. A role title gives no inherited authority. Provisioning creates the security administrator anchor; functional roles and delegation ceilings remain separate.'; section.append(description);
  const plan = document.createElement('pre'), feedback = document.createElement('p'); feedback.setAttribute('role', 'status'); section.append(plan, feedback);
  let state: any, candidate: any, generation = 0, busy = false;
  const buttons: HTMLButtonElement[] = [];
  const invalidate = () => { generation++; state = candidate = undefined; plan.textContent = ''; for (const s of [user, role, scope, assignment, permission, permissionSet, resource]) s.replaceChildren(); };
  const endpoint = () => `/api/apps/${encodeURIComponent(app.value.trim())}`;
  const mutate = (suffix: string, body: object) => {
    if (!state) throw new Error('Refresh administration state first');
    return request(endpoint() + suffix, { ...body, expectedApplicationId: state.applicationId });
  };
  const run = async (work: () => Promise<void>) => { if (busy) return; busy = true; const stamp = generation; for (const b of buttons) b.disabled = true;
    const fields = [app, reason, user, role, scope, assignment, definitionName, permission, permissionSet, resource, descendants]; fields.forEach(f => f.disabled = true);
    try { if (!app.value.trim()) throw new Error('Choose an Application key.'); await work(); }
    catch (error) { if (stamp === generation) { candidate = undefined; feedback.textContent = `Refused/unavailable: ${error instanceof Error ? error.message : String(error)}. Refresh before trying again.`; } }
    finally { busy = false; for (const b of buttons) b.disabled = false; fields.forEach(f => f.disabled = false); }
  };
  const refresh = async () => { candidate = undefined; plan.textContent = ''; const stamp = generation, key = app.value;
    const next = await request(endpoint() + '/security/roles'); if (stamp !== generation || key !== app.value) throw new Error('Administration context changed'); state = next;
    for (const [element, values] of [[user, next.users.map((u: any) => [u.name, u.id])], [role, next.roles.map((r: any) => [r.name + (r.withinGrantCeiling ? '' : ' (outside grant ceiling)'), r.id])],
      [scope, next.scopes.map((s: any, i: number) => [`${s.resource.kind}: ${s.resource.id}${s.descendants ? ' and descendants' : ''}`, String(i)])],
      [assignment, next.assignments.filter((a: any) => a.status === 'active').map((a: any) => [`${next.users.find((u: any) => u.id === a.userId)?.name ?? a.userId} — ${next.roles.find((r: any) => r.id === a.roleId)?.name ?? a.roleId} — ${a.scope.resource.id}`, a.id])]] as Array<[HTMLSelectElement, string[][]]>) {
      element.replaceChildren(); for (const [label, value] of values) element.add(option(label, value));
    }
    for (const [element, values] of [[permission, next.permissions], [permissionSet, next.permissionSets]] as Array<[HTMLSelectElement, any[]]>) { element.replaceChildren(); for (const item of values) element.add(option(item.name, item.id)); }
    resource.replaceChildren(); for (const [index, item] of (next.resources ?? []).entries()) resource.add(option(`${item.name} (${item.resource.kind})`, String(index)));
    feedback.textContent = `Assignments loaded. Policy revision ${next.revision}.`;
  };
  const stage = async (action: 'assign' | 'revoke') => {
    candidate = undefined; if (!state || !reason.value.trim()) throw new Error('Refresh state and provide a reason');
    const value = await mutate('/security/' + action, { expectedRevision: state.revision, reason: reason.value.trim(),
      ...(action === 'assign' ? { roleId: role.value, userId: user.value, scope: state.scopes[Number(scope.value)] } : { assignmentId: assignment.value }) });
    if (!value.activatable) throw new Error((value.diagnostics ?? []).map((d: any) => d.code).join(', ') || 'Invalid candidate');
    candidate = { ...value, reason: reason.value.trim() }; plan.textContent = JSON.stringify({ applicationId: state.applicationId, operation: action,
      ...(action === 'assign' ? { user: state.users.find((u: any) => u.id === user.value), role: state.roles.find((r: any) => r.id === role.value), scope: state.scopes[Number(scope.value)] }
        : { assignment: state.assignments.find((a: any) => a.id === assignment.value) }),
      reason: candidate.reason, candidateId: value.id, checksum: value.checksum }, null, 2);
    feedback.textContent = 'Candidate staged. Review the selected user, role, scope and operation, then activate. No permissions changed yet.';
  };
  const button = (text: string, work: () => Promise<void>) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.onclick = () => void run(work); buttons.push(b); section.append(b); };
  const stageDefinition = async (kind: 'permission-set' | 'role') => {
    if (!state || !reason.value.trim() || !definitionName.value.trim()) throw new Error('Refresh state and provide a name and reason');
    const id = crypto.randomUUID(), owner = { kind: 'application', applicationId: state.applicationId };
    const base = { id, key: id, name: definitionName.value.trim(), status: 'active', owner };
    let definition: object;
    if (kind === 'permission-set') {
      const chosen = state.resources?.[Number(resource.value)];
      if (!permission.value || !resource.value || !chosen || chosen.resource.applicationId !== state.applicationId) throw new Error('Select a permission and application resource');
      definition = { ...base, kind, includes: [], rules: [{ id: crypto.randomUUID(), permissionId: permission.value, effect: 'allow', scope: { resource: chosen.resource, descendants: descendants.checked } }] };
    } else {
      if (!permissionSet.value) throw new Error('Select a permission set');
      definition = { ...base, kind, permissionSets: [{ id: permissionSet.value }] };
    }
    const changes = [{ document: { format: 'ui-platform.security', formatVersion: 1, definition } }];
    const result = await mutate('/security/stage', { changes, expectedRevision: state.revision, reason: reason.value.trim() });
    if (!result.activatable) throw new Error((result.diagnostics ?? []).map((d: any) => d.code).join(', ') || 'Invalid candidate');
    candidate = { ...result, reason: reason.value.trim() }; plan.textContent = JSON.stringify({ changes, candidateId: result.id, checksum: result.checksum, reason: candidate.reason }, null, 2);
    feedback.textContent = 'Candidate staged. Review the definition, then activate. No permissions changed yet.';
  };
  button('Stage permission set', () => stageDefinition('permission-set'));
  button('Stage role', () => stageDefinition('role'));
  button('Refresh role assignments', refresh);
  button('Provision Application administrator', async () => { if (!reason.value.trim() || !user.value) throw new Error('Choose an initial administrator and provide a reason'); const result = await mutate('/onboarding', { administratorUserId: user.value, reason: reason.value.trim() }); if (result.status !== 'activated') throw new Error('Provisioning refused'); await refresh(); feedback.textContent = 'Initial administrator provisioned. Functional grants are separate.'; });
  button('Stage role assignment', () => stage('assign')); button('Stage role revocation', () => stage('revoke'));
  button('Activate role change', async () => { if (!candidate || candidate.reason !== reason.value.trim()) throw new Error('Stage and review the unchanged operation first'); const chosen = candidate; candidate = undefined;
    const result = await mutate('/security/activate', { candidateId: chosen.id, checksum: chosen.checksum, expectedRevision: chosen.baseRevision, reason: chosen.reason });
    if (result.status !== 'activated') throw new Error((result.diagnostics ?? []).map((d: any) => d.code).join(', ') || 'Activation refused');
    await refresh(); feedback.textContent = 'Role change activated. Assignments refreshed from protected state.';
  });
  app.oninput = () => { invalidate(); feedback.textContent = 'Application changed. Refresh role assignments.'; }; reason.oninput = () => { candidate = undefined; plan.textContent = ''; };
  for (const s of [user, role, scope, assignment, permission, permissionSet, resource, descendants, definitionName]) {
    s.oninput = s.onchange = () => { candidate = undefined; plan.textContent = ''; };
  }
  container.append(section); return () => { invalidate(); feedback.textContent = ''; section.open = false; };
}
