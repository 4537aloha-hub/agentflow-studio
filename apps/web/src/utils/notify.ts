import { ElMessage } from 'element-plus';

export type AppMessageType = 'error' | 'success' | 'warning' | 'info';

const DEDUP_WINDOW_MS = 1500;
const recentMessages = new Map<string, number>();

const STATUS_FALLBACK_MESSAGES: Record<number, string> = {
  0: '网络连接失败，请检查网络后重试。',
  400: '请求参数有误，请检查后重试。',
  401: '登录状态已失效，请重新登录。',
  403: '没有权限执行此操作。',
  404: '请求的资源不存在。',
  408: '请求超时，请稍后重试。',
  409: '操作存在冲突，请刷新后重试。',
  422: '提交的数据无法处理，请检查后重试。',
  429: '请求过于频繁，请稍后再试。',
  500: '服务异常，请稍后重试。',
  502: '网关异常，请稍后重试。',
  503: '服务暂时不可用，请稍后重试。',
  504: '网关超时，请稍后重试。',
};

function pruneExpired(now: number): void {
  for (const [key, timestamp] of recentMessages.entries()) {
    if (now - timestamp >= DEDUP_WINDOW_MS) {
      recentMessages.delete(key);
    }
  }
}

function shouldSkipDuplicate(key: string): boolean {
  const now = Date.now();
  pruneExpired(now);
  const lastShownAt = recentMessages.get(key);
  if (lastShownAt !== undefined && now - lastShownAt < DEDUP_WINDOW_MS) {
    return true;
  }
  recentMessages.set(key, now);
  return false;
}

export function resolveHttpErrorMessage(status: number, rawMessage?: unknown): string {
  if (typeof rawMessage === 'string' && rawMessage.trim().length > 0) {
    return rawMessage.trim();
  }
  if (Array.isArray(rawMessage)) {
    const joined = rawMessage
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .join('；');
    if (joined) return joined;
  }
  return STATUS_FALLBACK_MESSAGES[status] ?? '请求失败，请稍后重试。';
}

export function showAppMessage(
  type: AppMessageType,
  message: string,
  dedupKey?: string,
  duration = 3200,
): void {
  const text = message.trim();
  if (!text) return;
  const key = dedupKey ?? `${type}:${text}`;
  if (shouldSkipDuplicate(key)) return;

  ElMessage({
    type,
    message: text,
    duration,
    customClass: `af-message af-message--${type}`,
    grouping: false,
    showClose: false,
  });
}

export function showAppError(message: string, dedupKey?: string): void {
  showAppMessage('error', message, dedupKey ? `error:${dedupKey}` : undefined, 3600);
}

export function showAppSuccess(message: string, dedupKey?: string): void {
  showAppMessage('success', message, dedupKey ? `success:${dedupKey}` : undefined, 2600);
}

export function showAppWarning(message: string, dedupKey?: string): void {
  showAppMessage('warning', message, dedupKey ? `warning:${dedupKey}` : undefined, 3200);
}

export function showAppInfo(message: string, dedupKey?: string): void {
  showAppMessage('info', message, dedupKey ? `info:${dedupKey}` : undefined, 2800);
}

export function __resetNotifyDedupForTests(): void {
  recentMessages.clear();
}
