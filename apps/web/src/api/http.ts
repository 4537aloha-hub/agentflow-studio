import type { AuthSessionResponse } from '@agentflow/shared-types';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '/api';

let accessToken: string | null = null;
let sessionGeneration = 0;
let refreshPromise: Promise<AuthSessionResponse | null> | null = null;
let sessionListener: ((session: AuthSessionResponse) => void) | undefined;
let invalidationListener: (() => void) | undefined;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface ApiErrorResponse {
  statusCode?: number;
  code?: string;
  message?: string;
}

export function setAccessToken(token: string | null): void {
  sessionGeneration += 1;
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function registerAuthListeners(
  onSession: (session: AuthSessionResponse) => void,
  onInvalidated: () => void,
): () => void {
  sessionListener = onSession;
  invalidationListener = onInvalidated;
  return () => {
    if (sessionListener === onSession) sessionListener = undefined;
    if (invalidationListener === onInvalidated) invalidationListener = undefined;
  };
}

function isAuthSession(value: unknown): value is AuthSessionResponse {
  if (typeof value !== 'object' || value === null) return false;
  const response = value as Record<string, unknown>;
  const user = response.user;
  return (
    typeof response.accessToken === 'string' &&
    typeof user === 'object' &&
    user !== null &&
    typeof (user as Record<string, unknown>).id === 'string' &&
    typeof (user as Record<string, unknown>).email === 'string' &&
    ((user as Record<string, unknown>).displayName === null ||
      typeof (user as Record<string, unknown>).displayName === 'string')
  );
}

async function readError(response: Response): Promise<ApiError> {
  let body: ApiErrorResponse = {};
  try {
    body = (await response.json()) as ApiErrorResponse;
  } catch {
    // Keep a stable fallback when the upstream did not return JSON.
  }
  return new ApiError(
    typeof body.message === 'string' ? body.message : '请求失败，请稍后重试。',
    response.status,
    typeof body.code === 'string' ? body.code : `HTTP_${response.status}`,
  );
}

async function refreshSession(): Promise<AuthSessionResponse | null> {
  if (refreshPromise) return refreshPromise;
  const startedGeneration = sessionGeneration;
  refreshPromise = (async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      });
      if (sessionGeneration !== startedGeneration) return null;
      if (!response.ok) {
        accessToken = null;
        return null;
      }
      const body: unknown = await response.json();
      if (sessionGeneration !== startedGeneration) return null;
      if (!isAuthSession(body)) {
        accessToken = null;
        return null;
      }
      accessToken = body.accessToken;
      sessionListener?.(body);
      return body;
    } catch {
      if (sessionGeneration === startedGeneration) accessToken = null;
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

export async function restoreSession(): Promise<AuthSessionResponse | null> {
  return refreshSession();
}

export async function apiFetch(
  path: string,
  options: RequestInit & { authenticated?: boolean } = {},
): Promise<Response> {
  const { authenticated = true, ...requestOptions } = options;
  const method = (requestOptions.method ?? 'GET').toUpperCase();
  const sentToken = authenticated ? accessToken : null;
  const headers = new Headers(requestOptions.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  if (requestOptions.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (sentToken) headers.set('Authorization', `Bearer ${sentToken}`);

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...requestOptions,
    method,
    headers,
    credentials: 'include',
  });

  if (response.status === 401 && authenticated && sentToken && !path.endsWith('/auth/refresh')) {
    let retryToken = accessToken !== sentToken ? accessToken : null;
    if (!retryToken) retryToken = (await refreshSession())?.accessToken ?? null;
    requestOptions.signal?.throwIfAborted();
    if (retryToken) {
      headers.set('Authorization', `Bearer ${retryToken}`);
      const retry = await fetch(`${API_BASE_URL}${path}`, {
        ...requestOptions,
        method,
        headers,
        credentials: 'include',
      });
      if (!retry.ok) {
        if (retry.status === 401) {
          setAccessToken(null);
          invalidationListener?.();
        }
        throw await readError(retry);
      }
      return retry;
    }
    invalidationListener?.();
  }

  if (!response.ok) throw await readError(response);
  return response;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { authenticated?: boolean } = {},
): Promise<T> {
  const response = await apiFetch(path, options);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export interface UploadProgress {
  loaded: number;
  total: number;
  percent: number;
}

export function apiUpload<T>(
  path: string,
  form: FormData,
  idempotencyKey: string,
  onProgress: (progress: UploadProgress) => void,
  retryAfterRefresh = true,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ApiError('上传已中断，请重新选择文件重试。', 0, 'UPLOAD_ABORTED'));
      return;
    }
    const sentToken = accessToken;
    const xhr = new XMLHttpRequest();
    const onAbort = () => xhr.abort();
    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    signal?.addEventListener('abort', onAbort, { once: true });
    xhr.open('POST', `${API_BASE_URL}${path}`);
    xhr.withCredentials = true;
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.setRequestHeader('Idempotency-Key', idempotencyKey);
    if (sentToken) xhr.setRequestHeader('Authorization', `Bearer ${sentToken}`);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress({
          loaded: event.loaded,
          total: event.total,
          percent: Math.min(100, Math.round((event.loaded / event.total) * 100)),
        });
      }
    };
    xhr.onerror = () => {
      cleanup();
      reject(new ApiError('网络连接失败，请检查服务后重试。', 0, 'NETWORK_ERROR'));
    };
    xhr.onabort = () => {
      cleanup();
      reject(new ApiError('上传已中断，请重新选择文件重试。', 0, 'UPLOAD_ABORTED'));
    };
    xhr.onload = () => {
      cleanup();
      if (xhr.status === 401 && retryAfterRefresh && sentToken) {
        const retryWithToken = async () => {
          const freshToken =
            accessToken && accessToken !== sentToken
              ? accessToken
              : ((await refreshSession())?.accessToken ?? null);
          if (freshToken) {
            return apiUpload<T>(path, form, idempotencyKey, onProgress, false, signal);
          }
          invalidationListener?.();
          throw new ApiError('登录已失效，请重新登录。', 401, 'AUTH_REQUIRED');
        };
        void retryWithToken().then(resolve, reject);
        return;
      }
      if (xhr.status === 401 && !retryAfterRefresh && sentToken) {
        setAccessToken(null);
        invalidationListener?.();
      }
      let body: unknown;
      try {
        body = xhr.responseText ? JSON.parse(xhr.responseText) : undefined;
      } catch {
        body = undefined;
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        const details = typeof body === 'object' && body !== null ? (body as ApiErrorResponse) : {};
        reject(
          new ApiError(
            typeof details.message === 'string' ? details.message : '上传失败，请稍后重试。',
            xhr.status,
            typeof details.code === 'string' ? details.code : `HTTP_${xhr.status}`,
          ),
        );
        return;
      }
      resolve(body as T);
    };
    xhr.send(form);
  });
}
