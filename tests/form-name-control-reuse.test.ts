// @vitest-environment happy-dom
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import '@ui-base/forms';
import '@ui-base/ui/layout';
import { renderProperties } from '../src/client/artifact-editor/properties.js';
import { mountEditorShell } from '../src/client/artifact-editor/shell.js';
import { EditorPluginRegistry } from '../src/client/artifact-editor/plugins.js';
import { editorDescriptors } from '../src/server/editor-presentation.js';
import type { EditorRuntimeContext } from '../src/client/artifact-editor/context.js';

type Textbox = HTMLElement & { value: string; disabled: boolean; selectionStart: number | null; selectionEnd: number | null; selectionDirection: string | null; setSelectionRange(start: number, end: number, direction?: string): void };
const cleanups: (() => void)[] = [];
// This DOM environment lacks the browser's Option constructor, used by source tabs.
beforeAll(() => vi.stubGlobal('Option', function Option(text = '', value = text) {
  const option = document.createElement('option'); option.textContent = text; option.value = value; return option;
}));
afterAll(() => vi.unstubAllGlobals());
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); document.body.replaceChildren(); });

function fixture(name: unknown = 'Original name', canEdit = true, artifactType = 'form', readOnly = false) {
  const descriptor = structuredClone(editorDescriptors.resolve(artifactType, 1)!);
  descriptor.sections.find(section => section.id === 'identity')!.fields.find(field => field.id === 'name')!.readOnly = readOnly;
  const manifest = { schemaVersion: 1, definitionVersion: 1, artifactType, artifactId: 'fixture', name, label: 'Other label', files: { definition: 'form.json' }, config: {} };
  const artifact = { locator: 'fixture', manifest, manifestContent: JSON.stringify(manifest), presentation: descriptor, files: [{ path: 'form.json', role: 'definition', content: '{"fields":[]}', language: 'json' }], capabilities: { edit: canEdit }, validation: { valid: true, diagnostics: [] }, checksum: 'fixture-checksum' };
  const snapshot = { artifact, dirty: false, canUndo: false, canRedo: false, saveState: 'idle', localGeneration: 0, lastSavedGeneration: 0 };
  const listeners = new Set<() => void>();
  const context = { snapshot, canEdit, hasCopy: true, suspended: false, pending: false,
    subscribe(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); },
    setManifest: vi.fn((source: string) => { artifact.manifestContent = source; artifact.manifest = JSON.parse(source); snapshot.dirty = true; for (const listener of listeners) listener(); }) };
  const container = document.createElement('div'); document.body.append(container);
  return { context, container, descriptor, emit: () => { for (const listener of listeners) listener(); }, runtime: context as unknown as EditorRuntimeContext };
}
function textbox(container: HTMLElement) { return container.querySelector<Textbox>('[data-editor-focus="identity/name/[]"]')!; }
function edit(control: Textbox, value: string, start = value.length, end = start, direction = 'none') {
  const native = control.shadowRoot!.querySelector('input')!;
  native.value = value; native.setSelectionRange(start, end, direction as 'forward' | 'backward' | 'none');
  native.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
}

it('reuses the labeled textbox only for Form Name and retains other native fields', () => {
  const f = fixture(); renderProperties(f.container, f.runtime, () => {});
  const control = textbox(f.container);
  expect(control.localName).toBe('uib-forms-textbox'); expect(control.value).toBe('Original name');
  expect(control.getAttribute('label')).toBe('Name'); expect(control.getAttribute('aria-label')).toBe('Name');
  expect(f.container.querySelector('[data-editor-focus="identity/label/[]"]')!.localName).toBe('input');
  const native = control.shadowRoot!.querySelector('input')!;
  const label = control.shadowRoot!.querySelector('label')!;
  expect(label.getAttribute('for')).toBe(native.id); expect(label.textContent).toContain('Name');
  expect(control.parentElement!.querySelector<HTMLElement>('[slot="label"]')!.hidden).toBe(true);
});

it('renders an absent ordinary string as empty without mutating source', () => {
  const f = fixture(); delete (f.context.snapshot.artifact.manifest as Partial<typeof f.context.snapshot.artifact.manifest>).name;
  f.context.snapshot.artifact.manifestContent = JSON.stringify(f.context.snapshot.artifact.manifest);
  renderProperties(f.container, f.runtime, () => {});
  expect(textbox(f.container).value).toBe(''); expect(f.context.setManifest).not.toHaveBeenCalled();
});

it('commits once per input through the existing property path and grouping; change does not recommit', () => {
  const f = fixture(); renderProperties(f.container, f.runtime, () => {});
  const control = textbox(f.container); control.focus(); edit(control, 'Changed name');
  expect(f.context.setManifest).toHaveBeenCalledExactlyOnceWith(expect.any(String), 'property:identity:name:["name"]');
  expect(JSON.parse(f.context.snapshot.artifact.manifestContent)).toMatchObject({ name: 'Changed name', label: 'Other label' });
  control.shadowRoot!.querySelector('input')!.dispatchEvent(new Event('change', { bubbles: true }));
  expect(f.context.setManifest).toHaveBeenCalledOnce();
});

it.each([false, true])('preserves disabled behavior for editing authority/read-only property (%s)', readOnly => {
  const f = fixture('Original name', readOnly, 'form', readOnly);
  renderProperties(f.container, f.runtime, () => {});
  const control = textbox(f.container);
  expect(control.disabled).toBe(true); expect(control.shadowRoot!.querySelector('input')!.disabled).toBe(true);
  control.dispatchEvent(new CustomEvent('input', { detail: { newValue: 'Attempt' } }));
  expect(f.context.setManifest).not.toHaveBeenCalled();
});

it.each([null, { expression: 'unsupported' }, 12])('preserves unsupported string source %j', name => {
  const f = fixture(name), original = f.context.snapshot.artifact.manifestContent;
  renderProperties(f.container, f.runtime, () => {});
  expect(textbox(f.container)).toBeNull(); expect(f.container.textContent).toContain('Source is preserved');
  expect(f.context.snapshot.artifact.manifestContent).toBe(original); expect(f.context.setManifest).not.toHaveBeenCalled();
});

it('keeps malformed source protected and available for source preview', () => {
  const f = fixture(); f.context.snapshot.artifact.manifestContent = '{bad source';
  const preview = vi.fn(); renderProperties(f.container, f.runtime, preview);
  expect(textbox(f.container)).toBeNull(); expect(f.container.textContent).toContain('Invalid JSON source');
  f.container.querySelector('button')!.click(); expect(preview).toHaveBeenCalledOnce();
  expect(f.context.setManifest).not.toHaveBeenCalled();
});

it('retains the native Name inspector for other artifact types', () => {
  const f = fixture('Route name', true, 'route'); renderProperties(f.container, f.runtime, () => {});
  expect(textbox(f.container).localName).toBe('input');
});

it('restores the focused textbox and backward selection through the real shell rerender', () => {
  const f = fixture();
  const shell = mountEditorShell(f.container, f.runtime, {}, new EditorPluginRegistry()); cleanups.push(() => shell.destroy());
  shell.navigate('properties');
  const before = textbox(f.container); before.focus({ preventScroll: true });
  edit(before, 'Edited name', 2, 7, 'backward');
  const after = textbox(f.container);
  expect(after).not.toBe(before); expect(document.activeElement).toBe(after);
  expect([after.selectionStart, after.selectionEnd, after.selectionDirection]).toEqual([2, 7, 'backward']);
  expect(after.value).toBe('Edited name'); expect(f.context.setManifest).toHaveBeenCalledOnce();
  after.setSelectionRange(4, 4); f.emit();
  const restored = textbox(f.container);
  expect(document.activeElement).toBe(restored); expect([restored.selectionStart, restored.selectionEnd]).toEqual([4, 4]);
});

it('leaves keyboard event forwarding and accessible control labeling with UI-Base', () => {
  const f = fixture(); renderProperties(f.container, f.runtime, () => {});
  const control = textbox(f.container), keyboard = vi.fn(); control.addEventListener('keydown', keyboard);
  control.focus(); control.shadowRoot!.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', code: 'ArrowLeft' }));
  expect(keyboard).toHaveBeenCalled(); expect(keyboard.mock.calls[0][0].key).toBe('ArrowLeft');
  expect(f.context.setManifest).not.toHaveBeenCalled();
});
