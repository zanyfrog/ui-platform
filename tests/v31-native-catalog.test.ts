import { expect, it } from 'vitest';
import path from 'node:path';
import { assertNativeUiBaseModule, nativeFormsName, nativeUiBaseEntry } from '../src/server/native-ui-base.js';

it('discovers installed UI and Forms as available without enabling either package', async () => {
  const ui = await nativeUiBaseEntry(path.resolve('.'));
  const forms = await nativeUiBaseEntry(path.resolve('.'), undefined, nativeFormsName);
  expect(ui?.status).toBe('available');
  expect(forms?.status).toBe('available');
  expect(ui?.appEnabled).toBe(false);
  expect(forms?.appEnabled).toBe(false);
  expect(ui?.components.map(component => component.tagName)).toContain('uib-heading');
  expect(ui?.components.map(component => component.tagName)).toContain('uib-data-grid');
  expect(ui?.components.map(component => component.tagName)).toContain('uib-action-button');
  expect(forms?.components.map(component => component.tagName)).toContain('uib-forms-textbox');
  expect(() => assertNativeUiBaseModule('./src/content/uib-heading.js')).not.toThrow();
  expect(() => assertNativeUiBaseModule('./src/data/uib-data-grid.js')).not.toThrow();
  expect(() => assertNativeUiBaseModule('./src/index.js')).toThrow();
});
