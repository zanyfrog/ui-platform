// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { nativeFormsName, nativeUiBaseEntry, assertNativeUiBaseModule } from '../src/server/native-ui-base.js';
import { projectAuthoringPage } from '../src/client/visual-artifacts/authoring-canvas.js';

it.each(['email', 'phone'])('admits and projects the trusted existing %s component', async name => {
  const entry = await nativeUiBaseEntry(process.cwd(), { enabled: true, version: '^0.1.2', resolution: 'platform-only' }, nativeFormsName);
  const tag = `uib-forms-${name}`, definition: any = entry?.components?.find(c => c.tagName === tag);
  expect(definition).toBeTruthy();
  expect(() => assertNativeUiBaseModule(`./src/controls/${tag}.js`, nativeFormsName)).not.toThrow();
  expect(() => assertNativeUiBaseModule('./src/controls/arbitrary.js', nativeFormsName)).toThrow();
  const source = `<${tag} data-uip-node="contact" data-uip-component="@ui-base/forms:${tag}" label="Contact"></${tag}>`;
  const result = projectAuthoringPage(document, { key: name, source, metadata: JSON.stringify({ kind: 'page', artifactId: 'p' }), artifactId: 'p', partial: false, components: [{ id: definition.identity.componentId, tagName: tag, definition }] });
  expect(new DOMParser().parseFromString(result.html, 'text/html').querySelector(tag)?.getAttribute('label')).toBe('Contact');
  expect(result.html).toContain(`defineFormControl("${tag}"`);
  const installed = JSON.parse(readFileSync('node_modules/@ui-base/forms/package.json', 'utf8'));
  expect(installed.name).toBe(nativeFormsName);
  expect(installed.version).toBe(entry?.version);
});
