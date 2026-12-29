export type DraftSaveStatus = 'saved' | 'waiting' | 'saving' | 'error' | 'conflict' | 'forbidden';

export interface DraftSaveRequest<TSnapshot> {
  contextId: string;
  sequence: number;
  snapshot: TSnapshot;
}

export interface DraftSaveQueueOptions<TSnapshot, TResult> {
  debounceMs: number;
  mode?: 'debounce' | 'throttle';
  getRevision(contextId: string): number;
  save(request: DraftSaveRequest<TSnapshot>, expectedRevision: number): Promise<TResult>;
  onSaved(request: DraftSaveRequest<TSnapshot>, result: TResult): void;
  onFailure(error: unknown, request: DraftSaveRequest<TSnapshot>, expectedRevision: number): void;
  onStatus(status: DraftSaveStatus, error?: unknown): void;
  onNextScheduleChange?: (nextFlushAt: number | null) => void;
}

function httpStatus(error: unknown): number | null {
  if (typeof error !== 'object' || error === null || !('status' in error)) return null;
  const status = (error as { status?: unknown }).status;
  return typeof status === 'number' ? status : null;
}

function statusForError(error: unknown): DraftSaveStatus {
  const status = httpStatus(error);
  if (status === 409) return 'conflict';
  if (status === 401 || status === 403) return 'forbidden';
  return 'error';
}

/** One serialized writer per workflow editor context. */
export class DraftSaveQueue<TSnapshot, TResult> {
  private contextId: string | null = null;
  private generation = 0;
  private pending: DraftSaveRequest<TSnapshot> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inFlight = false;
  private status: DraftSaveStatus = 'saved';
  private lastRequest: DraftSaveRequest<TSnapshot> | null = null;
  private intervalMs: number;
  private readonly mode: 'debounce' | 'throttle';

  constructor(private readonly options: DraftSaveQueueOptions<TSnapshot, TResult>) {
    this.intervalMs = options.debounceMs;
    this.mode = options.mode ?? 'debounce';
  }

  setContext(contextId: string | null): void {
    this.generation += 1;
    this.clearTimer();
    this.contextId = contextId;
    this.pending = null;
    this.lastRequest = null;
    this.status = 'saved';
    this.options.onStatus('saved');
  }

  schedule(request: DraftSaveRequest<TSnapshot>): void {
    if (!this.contextId || request.contextId !== this.contextId) return;
    this.pending = { ...request, snapshot: structuredClone(request.snapshot) };
    if (this.status === 'conflict' || this.status === 'forbidden' || this.status === 'error')
      return;
    this.status = 'waiting';
    this.options.onStatus('waiting');
    if (this.inFlight) return;
    if (this.intervalMs <= 0) {
      this.clearTimer();
      return;
    }
    if (this.mode === 'throttle' && this.timer !== null) return;
    this.startTimer();
  }

  setIntervalMs(ms: number): void {
    this.intervalMs = Math.max(0, ms);
    this.clearTimer();
    if (
      this.intervalMs > 0 &&
      this.contextId &&
      this.pending &&
      !this.inFlight &&
      this.status === 'waiting'
    ) {
      this.startTimer();
    }
  }

  cancelPending(): boolean {
    if (this.inFlight) return false;
    this.clearTimer();
    this.pending = null;
    this.status = 'saved';
    this.options.onStatus('saved');
    return true;
  }

  holdForConflict(request: DraftSaveRequest<TSnapshot>): void {
    this.hold(request, 'conflict');
  }

  holdForPermission(request: DraftSaveRequest<TSnapshot>): void {
    this.hold(request, 'forbidden');
  }

  async flush(): Promise<void> {
    this.clearTimer();
    if (
      this.inFlight ||
      !this.contextId ||
      !this.pending ||
      this.status === 'conflict' ||
      this.status === 'forbidden'
    )
      return;

    const request = this.pending;
    this.pending = null;
    this.lastRequest = request;
    const requestGeneration = this.generation;
    const expectedRevision = this.options.getRevision(request.contextId);
    this.inFlight = true;
    this.status = 'saving';
    this.options.onStatus('saving');

    let continueWithLatest = false;
    try {
      const result = await this.options.save(request, expectedRevision);
      if (requestGeneration !== this.generation || request.contextId !== this.contextId) return;
      this.options.onSaved(request, result);
      this.lastRequest = null;
      if (this.pending) {
        this.status = 'waiting';
        this.options.onStatus('waiting');
        continueWithLatest = true;
      } else {
        this.status = 'saved';
        this.options.onStatus('saved');
      }
    } catch (error) {
      if (requestGeneration !== this.generation || request.contextId !== this.contextId) return;
      if (!this.pending) this.pending = request;
      this.status = statusForError(error);
      this.options.onFailure(error, request, expectedRevision);
      this.options.onStatus(this.status, error);
    } finally {
      this.inFlight = false;
      if (this.pending && this.contextId && (continueWithLatest || this.status === 'waiting'))
        void this.flush();
    }
  }

  retry(): boolean {
    if (
      (!this.pending && !this.lastRequest) ||
      this.status === 'conflict' ||
      this.status === 'forbidden'
    )
      return false;
    if (!this.pending && this.lastRequest) this.pending = this.lastRequest;
    this.clearTimer();
    this.status = 'waiting';
    this.options.onStatus('waiting');
    void this.flush();
    return true;
  }

  get currentStatus(): DraftSaveStatus {
    return this.status;
  }

  get hasInFlightRequest(): boolean {
    return this.inFlight;
  }

  dispose(): void {
    this.setContext(null);
  }

  private startTimer(): void {
    this.clearTimer();
    if (this.intervalMs <= 0) return;
    this.options.onNextScheduleChange?.(Date.now() + this.intervalMs);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.options.onNextScheduleChange?.(null);
      void this.flush();
    }, this.intervalMs);
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.options.onNextScheduleChange?.(null);
  }

  private hold(request: DraftSaveRequest<TSnapshot>, status: 'conflict' | 'forbidden'): void {
    if (!this.contextId || request.contextId !== this.contextId) return;
    this.clearTimer();
    this.pending = { ...request, snapshot: structuredClone(request.snapshot) };
    this.status = status;
    this.options.onStatus(status);
  }
}
