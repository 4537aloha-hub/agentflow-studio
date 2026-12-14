export type HealthCheckStatus = 'loading' | 'available' | 'unavailable' | 'error';

export interface HealthState {
  api: HealthCheckStatus;
  postgres: HealthCheckStatus;
  redis: HealthCheckStatus;
  checkedAt: string | null;
  requestError: string | null;
}

interface ApiHealthResponse {
  status: 'ok';
  service: string;
  workflowSchemaVersion: string;
  eventProtocolVersion: number;
}

interface ReadinessResponse {
  status: 'ok' | 'not_ready';
  dependencies: {
    postgres: boolean;
    redis: boolean;
  };
}

interface EndpointResult {
  status: number;
  body: unknown;
  error: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isApiHealthResponse(value: unknown): value is ApiHealthResponse {
  return (
    isRecord(value) &&
    value.status === 'ok' &&
    typeof value.service === 'string' &&
    typeof value.workflowSchemaVersion === 'string' &&
    typeof value.eventProtocolVersion === 'number'
  );
}

function isReadinessResponse(value: unknown): value is ReadinessResponse {
  return (
    isRecord(value) &&
    (value.status === 'ok' || value.status === 'not_ready') &&
    isRecord(value.dependencies) &&
    typeof value.dependencies.postgres === 'boolean' &&
    typeof value.dependencies.redis === 'boolean'
  );
}

async function requestEndpoint(path: string): Promise<EndpointResult> {
  try {
    const response = await fetch(path, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(5000),
    });
    const body: unknown = await response.json();
    return { status: response.status, body, error: null };
  } catch {
    return { status: 0, body: null, error: '无法连接服务，请确认 API 已启动后重试。' };
  }
}

function dependencyStatus(value: boolean): HealthCheckStatus {
  return value ? 'available' : 'unavailable';
}

export async function fetchHealthState(): Promise<HealthState> {
  const [apiResult, readinessResult] = await Promise.all([
    requestEndpoint('/api/health'),
    requestEndpoint('/api/health/ready'),
  ]);

  const api: HealthCheckStatus = apiResult.error
    ? 'error'
    : apiResult.status === 200 && isApiHealthResponse(apiResult.body)
      ? 'available'
      : apiResult.status >= 500
        ? 'unavailable'
        : 'error';

  let postgres: HealthCheckStatus = 'error';
  let redis: HealthCheckStatus = 'error';
  let requestError: string | null = null;

  if (readinessResult.error) {
    requestError = readinessResult.error;
  } else if (
    (readinessResult.status === 200 || readinessResult.status === 503) &&
    isReadinessResponse(readinessResult.body)
  ) {
    postgres = dependencyStatus(readinessResult.body.dependencies.postgres);
    redis = dependencyStatus(readinessResult.body.dependencies.redis);
  } else {
    requestError = '健康检查响应异常，请检查 API 服务后重试。';
  }

  if (apiResult.error) {
    requestError = apiResult.error;
  } else if (api === 'error' && !requestError) {
    requestError = 'API 健康检查未返回有效响应，请重试。';
  }

  return {
    api,
    postgres,
    redis,
    checkedAt: new Date().toISOString(),
    requestError,
  };
}
