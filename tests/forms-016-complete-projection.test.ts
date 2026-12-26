// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { nativeUiBaseEntry, nativeFormsName } from '../src/server/native-ui-base.js';
import { projectAuthoringPage } from '../src/client/visual-artifacts/authoring-canvas.js';

const tags = ['form', 'textbox', 'number', 'checkbox', 'display-field', 'select', 'textarea', 'email', 'phone', 'date', 'password', 'rich-text', 'field', 'input-group'];
it.each(tags)('discovers and projects installed Forms %s metadata', async name => {
  const entry = await nativeUiBaseEntry(process.cwd(), { enabled: true, version: '^0.1.6', resolution: 'platform-only' }, nativeFormsName);
  const tag = `uib-forms-${name}`, definition: any = entry!.components!.find(c => c.tagName === tag);
  expect(definition).toBeDefined();
  for (const [key, setting] of Object.entries(definition.builder.settings) as [string, any][]) {
    expect(setting.type, key).toBeTruthy(); expect(setting.binding, key).toBeTruthy();
  }
  const source = `<${tag} data-uip-node="control" data-uip-component="${definition.identity.componentId}" label="Example"></${tag}>`;
  const result = projectAuthoringPage(document, { key: name, source, metadata: JSON.stringify({ kind: 'page', artifactId: 'p' }), artifactId: 'p', partial: false, components: [{ id: definition.identity.componentId, tagName: tag, definition }] });
  expect(new DOMParser().parseFromString(result.html, 'text/html').querySelector(tag)).toBeTruthy();
  expect(readFileSync('node_modules/@ui-base/forms/package.json', 'utf8')).toContain('0.1.6');
});

it('preserves declared named slots in a projected Form', async () => {
  const entry = await nativeUiBaseEntry(process.cwd(), { enabled: true, version: '^0.1.6', resolution: 'platform-only' }, nativeFormsName);
  const definition: any = entry!.components!.find(c => c.tagName === 'uib-forms-form');
  const source = `<uib-forms-form data-uip-node="form" data-uip-component="${definition.identity.componentId}"><span data-uip-node="action" slot="actions">Send</span><span slot="undeclared">Other</span></uib-forms-form>`;
  const result = projectAuthoringPage(document, { key: 'form', source, metadata: JSON.stringify({ kind: 'page', artifactId: 'p' }), artifactId: 'p', partial: false, components: [{ id: definition.identity.componentId, tagName: 'uib-forms-form', definition }] });
  const form = new DOMParser().parseFromString(result.html, 'text/html').querySelector('uib-forms-form')!;
  expect(form.querySelector('[slot="actions"]')?.textContent).toBe('Send');
  expect(form.querySelector('[slot="undeclared"]')).toBeNull();
});
