import type {
  AnalyticsErrorLogPage,
  AnalyticsOverview,
  AnalyticsRange,
} from '@agentflow/shared-types';
import { apiRequest } from './http';

export interface AnalyticsOverviewParams {
  range?: AnalyticsRange | undefined;
  from?: string | undefined;
  to?: string | undefined;
  workflowId?: string | undefined;
}

export interface AnalyticsErrorLogsParams extends AnalyticsOverviewParams {
  errorCode?: string | undefined;
  traceQuery?: string | undefined;
  page?: number | undefined;
  pageSize?: number | undefined;
}

function toQueryString(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const serialized = search.toString();
  return serialized ? `?${serialized}` : '';
}

export function getAnalyticsOverview(
  workspaceId: string,
  params: AnalyticsOverviewParams = {},
  signal?: AbortSignal,
): Promise<AnalyticsOverview> {
  const qs = toQueryString({
    range: params.range,
    from: params.from,
    to: params.to,
    workflowId: params.workflowId,
  });
  return apiRequest<AnalyticsOverview>(
    `/workspaces/${encodeURIComponent(workspaceId)}/analytics/overview${qs}`,
    signal ? { signal } : {},
  );
}

export function listAnalyticsErrorLogs(
  workspaceId: string,
  params: AnalyticsErrorLogsParams = {},
  signal?: AbortSignal,
): Promise<AnalyticsErrorLogPage> {
  const qs = toQueryString({
    range: params.range,
    from: params.from,
    to: params.to,
    workflowId: params.workflowId,
    errorCode: params.errorCode,
    traceQuery: params.traceQuery,
    page: params.page,
    pageSize: params.pageSize,
  });
  return apiRequest<AnalyticsErrorLogPage>(
    `/workspaces/${encodeURIComponent(workspaceId)}/analytics/error-logs${qs}`,
    signal ? { signal } : {},
  );
}
