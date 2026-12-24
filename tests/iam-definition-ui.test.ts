// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { mountRoleAdministration } from '../src/client/artifact-editor/role-administration.js';

it('stages only a listed application resource and invalidates review after editing', async () => {
  const scope = { resource: { authorityId: 'authority', applicationId: 'app', kind: 'artifact', id: 'datasets', parentId: 'app' }, descendants: false };
  const request = vi.fn(async (url: string, body?: any) => url.endsWith('/roles')
    ? { applicationId: 'app', revision: 1, users: [], roles: [], assignments: [], scopes: [], resources: [{ name: 'Dataset administration', resource: scope.resource }], permissions: [{ id: 'view', name: 'View' }], permissionSets: [] }
    : url.endsWith('/stage') ? { activatable: true, id: 'candidate', checksum: 'sum', baseRevision: 1 } : { status: 'activated' });
  const host = document.createElement('div'); document.body.append(host); mountRoleAdministration(host, request);
  const field = (label: string) => host.querySelector<HTMLInputElement | HTMLSelectElement>(`[aria-label="${label}"]`)!;
  const click = (label: string) => [...host.querySelectorAll('button')].find(b => b.textContent === label)!.click();
  field('Administration application key').value = 'demo'; click('Refresh role assignments');
  await vi.waitFor(() => expect(host.textContent).toContain('Policy revision 1'));
  expect(host.textContent).toContain('Dataset administration (artifact)');
  field('Administration reason').value = 'Review'; field('Definition name').value = 'Dataset view';
  field('Permission definition').value = 'view'; field('Permission resource').value = '0';
  click('Stage permission set');
  await vi.waitFor(() => expect(host.textContent).toContain('Candidate staged'));
  const staged = request.mock.calls.find(([url]) => url.endsWith('/stage'))![1] as any;
  expect(staged.changes[0].document.definition.rules[0].scope).toEqual(scope);
  field('Definition name').dispatchEvent(new Event('input'));
  click('Activate role change');
  await vi.waitFor(() => expect(host.textContent).toContain('Stage and review'));
  expect(request.mock.calls.some(([url]) => url.endsWith('/activate'))).toBe(false);
  host.remove();
});
