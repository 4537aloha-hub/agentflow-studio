import { describe, expect, it, vi } from 'vitest';
import { runWorker, type WorkerLogEntry } from '../src/runtime.js';

describe('worker lifecycle', () => {
  it('starts and exits cleanly when the abort signal is received', async () => {
    const controller = new AbortController();
    const entries: WorkerLogEntry[] = [];
    const close = vi.fn(async () => {});
    const running = runWorker(
      controller.signal,
      'test-worker',
      (entry) => entries.push(entry),
      async () => ({
        work: () => new Promise<void>(() => {}),
        close,
      }),
    );
    await Promise.resolve();

    controller.abort('test shutdown');
    await running;

    expect(entries.map((entry) => entry.event)).toEqual(['worker.started', 'worker.stopped']);
    expect(entries[1]?.reason).toBe('test shutdown');
    expect(close).toHaveBeenCalledOnce();
  });
});
