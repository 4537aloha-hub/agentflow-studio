import { describe, expect, it } from 'vitest';
import { acceptEvent, decodeRunEvent, newRunState } from './run-state';

function event(seq: number, type: string, nodeId?: string, runId = 'run-1') {
  return { seq, type, runId, protocolVersion: 1, ...(nodeId !== undefined ? { nodeId } : {}) };
}

describe('workflow run event projection', () => {
  it('deduplicates, applies contiguous events and waits for missing frames', () => {
    const state = newRunState('run-1');
    acceptEvent(state, event(1, 'run.started'));
    acceptEvent(state, event(2, 'node.started', 'start'));
    acceptEvent(state, event(2, 'node.failed', 'start'));
    acceptEvent(state, event(4, 'node.skipped', 'branch'));
    expect(state.seq).toBe(2);
    expect(state.nodes.get('start')).toBe('running');
    expect(state.nodes.has('branch')).toBe(false);
    acceptEvent(state, event(3, 'node.completed', 'start'));
    acceptEvent(state, event(5, 'run.completed'));
    expect(state.seq).toBe(5);
    expect([...state.nodes]).toEqual([
      ['start', 'succeeded'],
      ['branch', 'skipped'],
    ]);
    expect(state.status).toBe('succeeded');
    acceptEvent(state, event(6, 'run.failed'));
    expect(state.status).toBe('succeeded');
  });

  it('ignores foreign runs, advances unknown protocol events and bounds gaps', () => {
    const state = newRunState('run-1');
    acceptEvent(state, event(1, 'run.failed', undefined, 'run-2'));
    expect(state.seq).toBe(0);
    acceptEvent(state, { ...event(1, 'run.failed'), protocolVersion: 2 });
    acceptEvent(state, event(2, 'run.unknown', 'unknown-node'));
    expect(state.seq).toBe(2);
    expect(state.nodes.size).toBe(0);
    expect(state.status).toBe('queued');
    expect(() => acceptEvent(state, event(131, 'run.completed'))).toThrow('buffer limit');
  });

  it('replays a durable approval pause and resume without treating the pause as terminal', () => {
    const state = newRunState('run-1');
    acceptEvent(state, event(1, 'run.started'));
    acceptEvent(state, event(2, 'node.started', 'agent'));
    acceptEvent(state, event(3, 'node.waiting_approval', 'agent'));
    acceptEvent(state, event(4, 'run.waiting_approval', 'agent'));
    expect(state.status).toBe('waiting_approval');
    expect(state.nodes.get('agent')).toBe('waiting_approval');

    acceptEvent(state, event(5, 'approval.approved', 'agent'));
    acceptEvent(state, event(6, 'run.resumed', 'agent'));
    expect(state.status).toBe('queued');
    expect(state.seq).toBe(6);

    acceptEvent(state, event(7, 'run.started'));
    expect(state.status).toBe('running');
    expect(state.nodes.size).toBe(0);
  });

  it('rejects wire ID and event name mismatches', () => {
    const row = { ...event(1, 'node.started'), payload: { nodeId: 'start' } };
    expect(decodeRunEvent({ id: '1', event: row.type, data: JSON.stringify(row) }).nodeId).toBe(
      'start',
    );
    expect(() => decodeRunEvent({ id: '2', event: row.type, data: JSON.stringify(row) })).toThrow();
    expect(() =>
      decodeRunEvent({ id: '1', event: 'run.failed', data: JSON.stringify(row) }),
    ).toThrow();
  });
});
