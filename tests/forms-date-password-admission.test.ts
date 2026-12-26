// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { assertNoConfiguredPasswordValue } from '../src/client/visual-artifacts/password-source-validation.js';
import { assertNativeUiBaseModule, nativeFormsName } from '../src/server/native-ui-base.js';
import { projectAuthoringPage } from '../src/client/visual-artifacts/authoring-canvas.js';
import '@ui-base/forms/password';

it('admits only the intended native Date and Password modules', () => {
  for (const name of ['date', 'password']) expect(() => assertNativeUiBaseModule(`./src/controls/uib-forms-${name}.js`, nativeFormsName)).not.toThrow();
  expect(() => assertNativeUiBaseModule('./src/controls/arbitrary.js', nativeFormsName)).toThrow();
});

it('refuses a configured password in Source without exposing its value in the error', () => {
  const sample = 'synthetic-not-a-credential';
  expect(() => assertNoConfiguredPasswordValue(`<uib-forms-password value="${sample}"></uib-forms-password>`)).toThrow(/Remove the Password value/);
  expect(() => assertNoConfiguredPasswordValue(`<uib-forms-password data-uip-settings='{"value":"${sample}"}'></uib-forms-password>`)).toThrow(/Remove the Password value/);
  expect(() => assertNoConfiguredPasswordValue('<uib-forms-password label="Password"></uib-forms-password>')).not.toThrow();
});

it('omits a password value from Canvas even if a contract includes it', () => {
  const tag = 'uib-forms-password', id = '@ui-base/forms:uib-forms-password';
  const definition: any = { builder: { settings: { value: { type: 'string', binding: { kind: 'attribute', name: 'value' } } } }, runtime: { slots: [] } };
  const source = `<${tag} data-uip-node="secret" data-uip-component="${id}" value="synthetic-not-a-credential"></${tag}>`;
  const result = projectAuthoringPage(document, { key: 'password', source, metadata: JSON.stringify({ kind: 'page', artifactId: 'p' }), artifactId: 'p', partial: false, components: [{ id, tagName: tag, definition }] });
  expect(new DOMParser().parseFromString(result.html, 'text/html').querySelector(tag)?.hasAttribute('value')).toBe(false);
  expect(result.html).not.toContain('synthetic-not-a-credential');
});

it('allows interactive Password input at runtime', () => {
  const control = document.createElement('uib-forms-password') as HTMLElement & { value: string };
  document.body.append(control);
  const input = control.shadowRoot!.querySelector('input')!;
  input.value = 'synthetic'; input.dispatchEvent(new Event('input', { bubbles: true }));
  expect(control.value).toBe('synthetic');
  control.remove();
});
