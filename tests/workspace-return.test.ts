import { describe, expect, it, vi } from 'vitest';
import { observeWorkspaceReturn } from '../src/client/builder-workspace/workspace-return.js';

function fixture() {
  let visibility = 'visible', focused = true;
  const browser = new EventTarget(), page = new EventTarget();
  Object.defineProperty(page, 'visibilityState', { get: () => visibility });
  Object.defineProperty(page, 'hasFocus', { value: () => focused });
  const revalidate = vi.fn();
  observeWorkspaceReturn(browser as unknown as Window, page as unknown as Document, revalidate);
  function emit(target: EventTarget, name: string, native = true) {
    const event = new Event(name);
    Object.defineProperty(event, 'isTrusted', { value: native });
    target.dispatchEvent(event);
  }
  return { browser, page, revalidate, emit,
    visible(value: boolean) { visibility = value ? 'visible' : 'hidden'; },
    focus(value: boolean) { focused = value; },
  };
}

describe('Builder revalidation on window return', () => {
  it('ignores focus without departure and synthetic foreground transitions', () => {
    const f = fixture();
    f.emit(f.browser, 'focus');
    f.emit(f.browser, 'blur', false);
    f.emit(f.browser, 'focus', false);
    expect(f.revalidate).not.toHaveBeenCalled();
  });

  it('revalidates a genuine window return once', () => {
    const f = fixture();
    f.focus(false);
    f.emit(f.browser, 'blur');
    f.focus(true);
    f.emit(f.browser, 'focus');
    f.emit(f.browser, 'focus');
    expect(f.revalidate).toHaveBeenCalledTimes(1);
  });

  it('waits for visibility and focus when restoring a background tab', () => {
    const f = fixture();
    f.focus(false);
    f.visible(false);
    f.emit(f.page, 'visibilitychange');
    f.emit(f.browser, 'focus');
    expect(f.revalidate).not.toHaveBeenCalled();
    f.visible(true);
    f.emit(f.page, 'visibilitychange');
    expect(f.revalidate).not.toHaveBeenCalled();
    f.focus(true);
    f.emit(f.browser, 'focus');
    expect(f.revalidate).toHaveBeenCalledTimes(1);
  });
});
