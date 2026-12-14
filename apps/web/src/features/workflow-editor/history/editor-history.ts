import type { WorkflowDefinition, WorkflowDraftLayout } from '@agentflow/workflow-schema';

export interface EditorHistorySnapshot {
  definition: WorkflowDefinition;
  layout: Pick<WorkflowDraftLayout, 'layoutVersion' | 'positions'>;
}

function encode(snapshot: EditorHistorySnapshot): string {
  return JSON.stringify(snapshot);
}

function decode(value: string): EditorHistorySnapshot {
  return JSON.parse(value) as EditorHistorySnapshot;
}

/** Bounded, immutable snapshot history for persisted editor data only. */
export class EditorHistory {
  private past: string[] = [];
  private present: string | null = null;
  private future: string[] = [];
  private groupBase: string | null = null;

  constructor(private readonly capacity = 100) {
    if (!Number.isSafeInteger(capacity) || capacity < 1) {
      throw new RangeError('Editor history capacity must be a positive integer.');
    }
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  get size(): number {
    return this.past.length;
  }

  reset(snapshot: EditorHistorySnapshot): void {
    this.past = [];
    this.future = [];
    this.present = encode(snapshot);
    this.groupBase = null;
  }

  record(snapshot: EditorHistorySnapshot): void {
    const next = encode(snapshot);
    if (this.present === null) {
      this.present = next;
      return;
    }
    if (next === this.present) return;

    if (this.groupBase !== null) {
      this.present = next;
      return;
    }

    this.pushPast(this.present);
    this.present = next;
    this.future = [];
  }

  beginGroup(): void {
    if (this.groupBase === null) this.groupBase = this.present;
  }

  commitGroup(): void {
    const base = this.groupBase;
    this.groupBase = null;
    if (base === null || this.present === null || base === this.present) return;
    this.pushPast(base);
    this.future = [];
  }

  undo(): EditorHistorySnapshot | null {
    this.commitGroup();
    if (!this.canUndo || this.present === null) return null;
    this.future.unshift(this.present);
    this.present = this.past.pop() ?? null;
    return this.present === null ? null : decode(this.present);
  }

  redo(): EditorHistorySnapshot | null {
    this.commitGroup();
    const next = this.future.shift();
    if (next === undefined || this.present === null) return null;
    this.pushPast(this.present);
    this.present = next;
    return decode(next);
  }

  private pushPast(value: string): void {
    this.past.push(value);
    if (this.past.length > this.capacity) this.past.splice(0, this.past.length - this.capacity);
  }
}
