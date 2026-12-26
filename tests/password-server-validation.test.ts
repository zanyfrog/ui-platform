import { expect, it } from 'vitest';
import { assertNoPersistedPasswordValue } from '../src/server/password-source-validation.js';
import { VisualArtifactService } from '../src/server/visual-artifacts.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

it('refuses configured Password values without returning the value', () => {
  const value = 'synthetic-not-a-secret';
  for (const source of [
    `<uib-forms-password value="${value}"></uib-forms-password>`,
    `<UIB-FORMS-PASSWORD VALUE='${value}'></UIB-FORMS-PASSWORD>`,
    `<uib-forms-password data-uip-settings='{&quot;value&quot;:&quot;${value}&quot;}'></uib-forms-password>`,
  ]) {
    try { assertNoPersistedPasswordValue(source); throw new Error('Expected refusal'); }
    catch (error) { expect(String(error)).toContain('Password values cannot'); expect(String(error)).not.toContain(value); }
  }
  expect(() => assertNoPersistedPasswordValue('<uib-forms-password label="Password"></uib-forms-password>')).not.toThrow();
});

it('fails closed when Password settings or source cannot be safely parsed', () => {
  expect(() => assertNoPersistedPasswordValue('<uib-forms-password data-uip-settings="broken"></uib-forms-password>')).toThrow(/Repair Password settings/);
  expect(() => assertNoPersistedPasswordValue('<uib-forms-password value="x"')).toThrow(/Repair Password component source/);
});

it('rejects a visual save without changing the stored Page', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'password-save-'));
  try {
    const service = new VisualArtifactService(root, 'page');
    const page = await service.create('test-page', '/test-page');
    await expect(service.saveCandidate(page.locator, { ...page.files, source: '<uib-forms-password value="synthetic"></uib-forms-password>' }, page.hash, { repair: true })).rejects.toThrow(/Password values cannot/);
    expect((await service.read(page.locator)).hash).toBe(page.hash);
  } finally { await rm(root, { recursive: true, force: true }); }
});
