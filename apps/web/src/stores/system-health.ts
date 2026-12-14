import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { fetchHealthState, type HealthCheckStatus } from '@/api/health';

export const useSystemHealthStore = defineStore('system-health', () => {
  const api = ref<HealthCheckStatus>('loading');
  const postgres = ref<HealthCheckStatus>('loading');
  const redis = ref<HealthCheckStatus>('loading');
  const checkedAt = ref<string | null>(null);
  const requestError = ref<string | null>(null);
  const isRefreshing = ref(false);

  const overallStatus = computed<HealthCheckStatus>(() => {
    if (isRefreshing.value || api.value === 'loading') return 'loading';
    if (api.value === 'error' || postgres.value === 'error' || redis.value === 'error') {
      return 'error';
    }
    if (api.value === 'unavailable') return 'unavailable';
    if (postgres.value === 'unavailable' || redis.value === 'unavailable') return 'unavailable';
    return 'available';
  });

  async function refresh(): Promise<void> {
    if (isRefreshing.value) return;

    isRefreshing.value = true;
    api.value = 'loading';
    postgres.value = 'loading';
    redis.value = 'loading';
    requestError.value = null;

    try {
      const state = await fetchHealthState();
      api.value = state.api;
      postgres.value = state.postgres;
      redis.value = state.redis;
      checkedAt.value = state.checkedAt;
      requestError.value = state.requestError;
    } catch {
      api.value = 'error';
      postgres.value = 'error';
      redis.value = 'error';
      requestError.value = '健康检查请求失败，请重试。';
      checkedAt.value = new Date().toISOString();
    } finally {
      isRefreshing.value = false;
    }
  }

  return {
    api,
    postgres,
    redis,
    checkedAt,
    requestError,
    isRefreshing,
    overallStatus,
    refresh,
  };
});
