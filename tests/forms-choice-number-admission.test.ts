// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { nativeFormsName, nativeUiBaseEntry, assertNativeUiBaseModule } from '../src/server/native-ui-base.js';
import { projectAuthoringPage } from '../src/client/visual-artifacts/authoring-canvas.js';

it.each(['number', 'select', 'checkbox'])('admits and projects the installed %s component', async name => {
  const entry = await nativeUiBaseEntry(process.cwd(), { enabled: true, version: '^0.1.2', resolution: 'platform-only' }, nativeFormsName);
  const tag = `uib-forms-${name}`, definition: any = entry?.components?.find(c => c.tagName === tag);
  expect(definition?.builder.settings.label).toBeTruthy();
  expect(() => assertNativeUiBaseModule(`./src/controls/${tag}.js`, nativeFormsName)).not.toThrow();
  const source = `<${tag} data-uip-node="field" data-uip-component="@ui-base/forms:${tag}" label="Example"></${tag}>`;
  const result = projectAuthoringPage(document, { key: name, source, metadata: JSON.stringify({ kind: 'page', artifactId: 'p' }), artifactId: 'p', partial: false, components: [{ id: definition.identity.componentId, tagName: tag, definition }] });
  expect(new DOMParser().parseFromString(result.html, 'text/html').querySelector(tag)?.getAttribute('label')).toBe('Example');
  expect(result.html).toContain(tag);
  expect(result.html).toContain(name === 'checkbox' ? 'defineUiBaseElement("uib-forms-checkbox"' : `defineFormControl("${tag}"`);
});
