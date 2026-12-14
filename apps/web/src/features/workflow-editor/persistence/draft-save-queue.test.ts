import { afterEach, describe, expect, it, vi } from 'vitest';
import { DraftSaveQueue } from './draft-save-queue';
import type { DraftSaveRequest, DraftSaveStatus } from './draft-save-queue';

interface Snapshot {
  text: string;
}

type SaveFunction = (
  request: DraftSaveRequest<Snapshot>,
  expectedRevision: number,
) => Promise<{ revision: number }>;
type SaveMock = ReturnType<typeof vi.fn<SaveFunction>>;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createQueue(save: SaveMock) {
  let revision = 5;
  const statuses: DraftSaveStatus[] = [];
  const saved: Array<{ request: DraftSaveRequest<Snapshot>; revision: number }> = [];
  const failures: unknown[] = [];
  const queue = new DraftSaveQueue<Snapshot, { revision: number }>({
    debounceMs: 1000,
    getRevision: () => revision,
    save: (request, expectedRevision) => save(request, expectedRevision),
    onSaved: (request, result) => {
      revision = result.revision;
      saved.push({ request, revision });
    },
    onFailure: (error) => failures.push(error),
    onStatus: (status) => statuses.push(status),
  });
  queue.setContext('account/workspace/workflow');
  return { queue, statuses, saved, failures, getRevision: () => revision };
}

describe('DraftSaveQueue', () => {
  afterEach(() => vi.useRealTimers());

  it('debounces rapid edits into one API write', async () => {
    vi.useFakeTimers();
    const save = vi.fn<SaveFunction>().mockResolvedValue({ revision: 6 });
    const { queue, saved } = createQueue(save);
    queue.schedule({
      contextId: 'account/workspace/workflow',
      sequence: 1,
      snapshot: { text: 'a' },
    });
    queue.schedule({
      contextId: 'account/workspace/workflow',
      sequence: 2,
      snapshot: { text: 'b' },
    });
    await vi.advanceTimersByTimeAsync(999);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(saved[0]?.request.snapshot.text).toBe('b');
  });

  it('does not retry a successfully saved snapshot when there is no pending work', async () => {
    vi.useFakeTimers();
    const save = vi.fn<SaveFunction>().mockResolvedValue({ revision: 6 });
    const { queue } = createQueue(save);
    queue.schedule({
      contextId: 'account/workspace/workflow',
      sequence: 1,
      snapshot: { text: 'saved' },
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(1);
    expect(queue.currentStatus).toBe('saved');
    expect(queue.retry()).toBe(false);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('serializes writes and submits edits made while a save is in flight with the new revision', async () => {
    vi.useFakeTimers();
    const first = deferred<{ revision: number }>();
    const save = vi
      .fn<SaveFunction>()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ revision: 7 });
    const { queue, saved } = createQueue(save);
    queue.schedule({
      contextId: 'account/workspace/workflow',
      sequence: 10,
      snapshot: { text: 'v10' },
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(1);
    queue.schedule({
      contextId: 'account/workspace/workflow',
      sequence: 11,
      snapshot: { text: 'v11' },
    });
    queue.schedule({
      contextId: 'account/workspace/workflow',
      sequence: 12,
      snapshot: { text: 'v12' },
    });
    expect(save).toHaveBeenCalledTimes(1);
    first.resolve({ revision: 6 });
    await vi.runAllTimersAsync();
    await Promise.resolve();
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[0]?.[1]).toBe(5);
    expect(save.mock.calls[1]?.[0].sequence).toBe(12);
    expect(save.mock.calls[1]?.[1]).toBe(6);
    expect(saved.map((item) => item.revision)).toEqual([6, 7]);
  });

  it('keeps the failed snapshot for manual retry and does not retry 500 automatically', async () => {
    vi.useFakeTimers();
    const save = vi
      .fn<SaveFunction>()
      .mockRejectedValueOnce({ status: 500 })
      .mockResolvedValueOnce({ revision: 6 });
    const { queue, failures } = createQueue(save);
    queue.schedule({
      contextId: 'account/workspace/workflow',
      sequence: 1,
      snapshot: { text: 'keep' },
    });
    await vi.advanceTimersByTimeAsync(1000);
    await Promise.resolve();
    expect(queue.currentStatus).toBe('error');
    expect(failures).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).toHaveBeenCalledTimes(1);
    expect(queue.retry()).toBe(true);
    await Promise.resolve();
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('stops automatic retry after revision conflicts and permission failures', async () => {
    vi.useFakeTimers();
    for (const status of [409, 401, 403]) {
      const save = vi.fn<SaveFunction>().mockRejectedValue({ status });
      const { queue } = createQueue(save);
      queue.schedule({
        contextId: 'account/workspace/workflow',
        sequence: 1,
        snapshot: { text: 'local' },
      });
      await vi.advanceTimersByTimeAsync(1000);
      await Promise.resolve();
      expect(queue.currentStatus).toBe(status === 409 ? 'conflict' : 'forbidden');
      queue.schedule({
        contextId: 'account/workspace/workflow',
        sequence: 2,
        snapshot: { text: 'newer' },
      });
      await vi.advanceTimersByTimeAsync(5000);
      expect(save).toHaveBeenCalledTimes(1);
      expect(queue.retry()).toBe(false);
    }
  });

  it('ignores stale save responses after switching workflow context', async () => {
    vi.useFakeTimers();
    const saving = deferred<{ revision: number }>();
    const save = vi.fn<SaveFunction>().mockReturnValue(saving.promise);
    const { queue, saved } = createQueue(save);
    queue.schedule({
      contextId: 'account/workspace/workflow',
      sequence: 1,
      snapshot: { text: 'old' },
    });
    await vi.advanceTimersByTimeAsync(1000);
    queue.setContext('account/workspace/other-workflow');
    saving.resolve({ revision: 6 });
    await Promise.resolve();
    expect(saved).toHaveLength(0);
    expect(queue.currentStatus).toBe('saved');
  });

  it('ignores requests scoped to another workspace/account context', () => {
    vi.useFakeTimers();
    const save = vi.fn<SaveFunction>();
    const { queue } = createQueue(save);
    queue.schedule({
      contextId: 'other-user/other-space/workflow',
      sequence: 1,
      snapshot: { text: 'x' },
    });
    expect(queue.currentStatus).toBe('saved');
    expect(save).not.toHaveBeenCalled();
  });
});
