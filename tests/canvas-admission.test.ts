
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCanvasAdmission, canvasPageMatches } from '../src/client/visual-artifacts/canvas-admission.js';

afterEach(() => vi.useRealTimers());

describe('Canvas display admission', () => {
  it('admits an approved read and withdraws on the next refusal',async()=>{
    vi.useFakeTimers();
    const check=vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const update=vi.fn();
    const admission=createCanvasAdmission(check,update);
    admission.start();
    expect(admission.valid()).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(admission.valid()).toBe(true);
    await vi.advanceTimersByTimeAsync(650);
    expect(admission.valid()).toBe(false);
    expect(update).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2000);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('expires while the next read is pending and ignores its late success',async()=>{
    vi.useFakeTimers();
    let finish!: (allowed: boolean) => void;
    const pending=new Promise<boolean>(resolve=>{finish=resolve;});
    const check=vi.fn().mockResolvedValueOnce(true).mockReturnValueOnce(pending);
    const admission=createCanvasAdmission(check,vi.fn());
    admission.start();
    await vi.advanceTimersByTimeAsync(1799);
    expect(admission.valid()).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(admission.valid()).toBe(false);
    await vi.advanceTimersByTimeAsync(350);
    expect(check.mock.calls[1][0].aborted).toBe(true);
    finish(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(admission.valid()).toBe(false);
  });

  it('invalidates outstanding reads on departure without a late admission',async()=>{
    vi.useFakeTimers();
    let finish!: (allowed: boolean) => void;
    const check=vi.fn().mockImplementation(()=>new Promise<boolean>(resolve=>{finish=resolve;}));
    const admission=createCanvasAdmission(check,vi.fn());
    admission.start();
    admission.stop();
    expect(check.mock.calls[0][0].aborted).toBe(true);
    finish(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(admission.valid()).toBe(false);
  });
});


it('binds each Page canvas to its original authorized context and Page identity', () => {
  expect(canvasPageMatches('session-a', 'session-a', 'page-1', 'page-1')).toBe(true);
  expect(canvasPageMatches('session-b', 'session-b', 'page-2', 'page-2')).toBe(true);
  expect(canvasPageMatches('session-a', 'session-b', 'page-1', 'page-1')).toBe(false);
  expect(canvasPageMatches('session-a', 'session-a', 'page-1', 'page-2')).toBe(false);
  expect(canvasPageMatches(undefined, undefined, 'page-1', 'page-1')).toBe(false);
  expect(canvasPageMatches('session-a', 'session-a', undefined, undefined)).toBe(false);
});
