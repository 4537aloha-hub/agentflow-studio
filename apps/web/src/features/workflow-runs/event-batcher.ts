export interface FrameBatcher {
  schedule(): void;
  flushNow(): void;
  cancel(): void;
  isPending(): boolean;
}

export function createFrameBatcher(onFlush: () => void): FrameBatcher {
  let scheduled = false;
  let rafId: number | null = null;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  function clearHandle() {
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
    }
    if (timerId !== null) {
      clearTimeout(timerId);
    }
    rafId = null;
    timerId = null;
    scheduled = false;
  }

  function runFlush() {
    rafId = null;
    timerId = null;
    if (!scheduled) return;
    scheduled = false;
    onFlush();
  }

  return {
    schedule() {
      if (scheduled) return;
      scheduled = true;
      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(runFlush);
      } else {
        timerId = setTimeout(runFlush, 16);
      }
    },
    flushNow() {
      if (!scheduled) return;
      clearHandle();
      onFlush();
    },
    cancel() {
      clearHandle();
    },
    isPending() {
      return scheduled;
    },
  };
}
