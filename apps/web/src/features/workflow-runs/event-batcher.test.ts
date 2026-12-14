import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFrameBatcher } from './event-batcher';

describe('createFrameBatcher', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('coalesces burst schedules into a single animation-frame flush', () => {
    let frameCallback: ((time: number) => void) | null = null;
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((cb: (time: number) => void) => {
        frameCallback = cb;
        return 42;
      }),
    );
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    const flush = vi.fn();
    const batcher = createFrameBatcher(flush);

    for (let i = 0; i < 1000; i += 1) {
      batcher.schedule();
    }

    expect(batcher.isPending()).toBe(true);
    expect(flush).not.toHaveBeenCalled();
    expect(frameCallback).not.toBeNull();

    frameCallback!(16);
    expect(flush).toHaveBeenCalledTimes(1);
    expect(batcher.isPending()).toBe(false);
  });

  it('flushes immediately on flushNow and cancels pending frame safely', () => {
    const cancelRaf = vi.fn();
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn(() => 99),
    );
    vi.stubGlobal('cancelAnimationFrame', cancelRaf);

    const flush = vi.fn();
    const batcher = createFrameBatcher(flush);

    batcher.schedule();
    batcher.flushNow();
    expect(flush).toHaveBeenCalledTimes(1);
    expect(cancelRaf).toHaveBeenCalledWith(99);
    expect(batcher.isPending()).toBe(false);

    batcher.schedule();
    batcher.cancel();
    expect(flush).toHaveBeenCalledTimes(1);
    expect(batcher.isPending()).toBe(false);
  });
});
