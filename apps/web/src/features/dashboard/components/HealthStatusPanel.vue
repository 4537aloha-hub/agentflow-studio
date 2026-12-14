<script setup lang="ts">
import { computed } from 'vue';
import ErrorState from '@/components/feedback/ErrorState.vue';
import LoadingState from '@/components/feedback/LoadingState.vue';
import SectionCard from '@/components/common/SectionCard.vue';
import StatusIndicator from '@/components/common/StatusIndicator.vue';
import { useSystemHealthStore } from '@/stores/system-health';

const health = useSystemHealthStore();

const services = computed(() => [
  { label: 'API 服务', status: health.api },
  { label: 'PostgreSQL', status: health.postgres },
  { label: 'Redis', status: health.redis },
]);

const checkedTime = computed(() => {
  if (!health.checkedAt) return '';
  return new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(health.checkedAt));
});

function statusText(status: string): string {
  const labels: Record<string, string> = {
    loading: '检查中',
    available: '正常',
    unavailable: '不可用',
    error: '请求失败',
  };
  return labels[status] ?? '未知';
}
</script>

<template>
  <SectionCard title="系统运行状态" description="来自当前 API 的实时健康检查">
    <template #actions>
      <button
        class="text-button"
        type="button"
        :disabled="health.isRefreshing"
        @click="health.refresh()"
      >
        {{ health.isRefreshing ? '检查中…' : '重新检查' }}
      </button>
    </template>

    <LoadingState
      v-if="health.overallStatus === 'loading' && !health.checkedAt"
      message="正在检查 API、PostgreSQL 和 Redis…"
    />
    <ErrorState
      v-else-if="health.overallStatus === 'error'"
      title="健康检查失败"
      :description="health.requestError ?? '请求未能完成，请确认 API 服务正在运行。'"
      retry-label="重新检查"
      @retry="health.refresh()"
    />
    <div v-else class="health-panel">
      <p v-if="health.overallStatus === 'unavailable'" class="health-panel__notice" role="status">
        API 或基础依赖暂不可用，启动服务后可以重新检查。
      </p>
      <ul class="health-list">
        <li v-for="service in services" :key="service.label" class="health-list__item">
          <span class="health-list__name">{{ service.label }}</span>
          <span class="health-list__value">
            <StatusIndicator :status="service.status" :label="statusText(service.status)" />
          </span>
        </li>
      </ul>
      <p v-if="checkedTime" class="health-panel__checked">最近检查 {{ checkedTime }}</p>
    </div>
  </SectionCard>
</template>
