// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import '@ui-base/ui/instruction';
import { renderEditorProblems } from '../src/client/visual-artifacts/editor-problems.js';

afterEach(() => document.body.replaceChildren());
const message = ' This target is no longer a current managed element. The Page was not changed.';
function fixture(selected = false) {
  const host = document.createElement('div'); document.body.append(host);
  const select = vi.fn(() => selected);
  const diagnostic = { severity: 'error' as const, message: 'Missing target', node: 'node-stale' };
  const input = { saved: [], local: [diagnostic], targets: new Map([['node-stale', 'Example section']]), select };
  renderEditorProblems(host, input);
  return { host, select, input, button: host.querySelector('button')! };
}

it('shows the existing message in one compact shared warning only when selection fails', () => {
  const f = fixture(); expect(f.host.querySelector('uib-instruction')).toBeNull();
  f.button.click();
  const status = f.host.querySelector('uib-instruction')!;
  expect(f.select).toHaveBeenCalledExactlyOnceWith('node-stale');
  expect(status.textContent).toBe(message);
  expect(status.getAttribute('variant')).toBe('warning');
  expect(status.getAttribute('density')).toBe('compact');
  expect(status.getAttribute('heading')).toBe('Selection unavailable');
  expect(status.shadowRoot!.querySelector('[part="base"]')!.getAttribute('role')).toBe('note');
  expect(status.shadowRoot!.querySelector('slot:not([name])')).not.toBeNull();
});

it('retains polite status announcements and introduces no interactive callout controls', () => {
  const f = fixture(); f.button.focus(); f.button.click();
  const status = f.host.querySelector('uib-instruction')!;
  expect(status.getAttribute('role')).toBe('status'); expect(status.getAttribute('aria-live')).toBe('polite');
  expect(status.hasAttribute('collapsible')).toBe(false);
  expect(status.shadowRoot!.querySelector('button,summary,input,[tabindex]')).toBeNull();
  expect(document.activeElement).toBe(f.button);
  expect(f.button.type).toBe('button'); expect(f.button.textContent).toBe('Select Example section');
});

it('reuses the same feedback on repeated failed selections without changing diagnostics', () => {
  const f = fixture(), original = JSON.stringify(f.input.local), summary = f.host.querySelector('summary')!.textContent;
  f.button.click(); const status = f.host.querySelector('uib-instruction'); f.button.click();
  expect(f.host.querySelectorAll('uib-instruction')).toHaveLength(1);
  expect(f.host.querySelector('uib-instruction')).toBe(status);
  expect(status!.textContent).toBe(message); expect(f.select).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(f.input.local)).toBe(original); expect(f.host.querySelector('summary')!.textContent).toBe(summary);
});

it('leaves successful target selection free of warning feedback', () => {
  const f = fixture(true); f.button.click();
  expect(f.select).toHaveBeenCalledExactlyOnceWith('node-stale');
  expect(f.host.querySelector('[role="status"]')).toBeNull();
});

it('does not add feedback or selection actions for diagnostics without a current target', () => {
  const f = fixture(); f.input.targets.clear(); renderEditorProblems(f.host, f.input);
  expect(f.host.querySelector('button')).toBeNull(); expect(f.host.querySelector('uib-instruction')).toBeNull();
  expect(f.host.textContent).toContain('No current managed target'); expect(f.select).not.toHaveBeenCalled();
});
