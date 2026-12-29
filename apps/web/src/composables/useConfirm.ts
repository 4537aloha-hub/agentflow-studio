import { reactive } from 'vue';

export type ConfirmDialogType = 'default' | 'info' | 'warning' | 'danger';

export interface ConfirmOptions {
  title: string;
  message: string;
  type?: ConfirmDialogType | undefined;
  confirmText?: string | undefined;
  cancelText?: string | undefined;
  onConfirm?: (() => Promise<boolean | void> | boolean | void) | undefined;
}

export interface ConfirmState {
  open: boolean;
  title: string;
  message: string;
  type: ConfirmDialogType;
  confirmText: string;
  cancelText: string;
  confirming: boolean;
}

const state = reactive<ConfirmState>({
  open: false,
  title: '',
  message: '',
  type: 'default',
  confirmText: '确认',
  cancelText: '取消',
  confirming: false,
});

let activeResolver: ((result: boolean) => void) | null = null;
let activeConfirmAction: ConfirmOptions['onConfirm'];

export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  if (activeResolver) {
    activeResolver(false);
    activeResolver = null;
  }
  state.title = options.title;
  state.message = options.message;
  state.type = options.type ?? 'default';
  state.confirmText = options.confirmText ?? '确认';
  state.cancelText = options.cancelText ?? '取消';
  state.confirming = false;
  activeConfirmAction = options.onConfirm;
  state.open = true;

  return new Promise<boolean>((resolve) => {
    activeResolver = resolve;
  });
}

export async function executeConfirm(): Promise<void> {
  if (state.confirming || !state.open) return;
  if (!activeConfirmAction) {
    resolveConfirm(true);
    return;
  }
  state.confirming = true;
  try {
    const result = await activeConfirmAction();
    if (result === false) {
      state.confirming = false;
      return;
    }
    resolveConfirm(true);
  } catch {
    state.confirming = false;
  }
}

export function resolveConfirm(result: boolean): void {
  if (state.confirming && !result) return;
  state.open = false;
  state.confirming = false;
  activeConfirmAction = undefined;
  if (activeResolver) {
    const resolve = activeResolver;
    activeResolver = null;
    resolve(result);
  }
}

export function useConfirm() {
  return {
    state,
    confirm: confirmDialog,
    resolveConfirm,
  };
}
