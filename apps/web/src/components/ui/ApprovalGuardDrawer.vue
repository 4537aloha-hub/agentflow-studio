<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import type { McpToolCallAuditRecord } from '@agentflow/shared-types';
import { approveMcpCall, getMcpOverview, rejectMcpCall } from '@/api/mcp';
import AppIcon from './AppIcon.vue';
import GeometricBadge from './GeometricBadge.vue';
import { useWorkspaceStore } from '@/stores/workspaces';

const props = defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
  updated: [pendingCount: number];
}>();

const workspaces = useWorkspaceStore();
const loading = ref(false);
const busyId = ref('');
const error = ref('');
const notice = ref('');
const calls = shallowRef<McpToolCallAuditRecord[]>([]);

const canWrite = computed(() =>
  ['owner', 'editor'].includes(workspaces.currentWorkspace?.role ?? ''),
);
const pendingCalls = computed(() =>
  calls.value.filter((item) => item.status === 'pending_approval'),
);
const recentAudits = computed(() =>
  calls.value.filter((item) => item.status !== 'pending_approval').slice(0, 12),
);

async function refresh() {
  const id = workspaces.currentWorkspaceId;
  if (!id) {
    calls.value = [];
    emit('updated', 0);
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const overview = await getMcpOverview(id);
    calls.value = overview.recentCalls;
    emit('updated', pendingCalls.value.length);
  } catch {
    error.value = '暂时无法读取审批队列。';
  } finally {
    loading.value = false;
  }
}

watch(
  () => [props.open, workspaces.currentWorkspaceId] as const,
  ([isOpen]) => {
    if (isOpen) {
      notice.value = '';
      void refresh();
    }
  },
);

async function decide(call: McpToolCallAuditRecord, action: 'approve' | 'reject') {
  const id = workspaces.currentWorkspaceId;
  if (!id || !canWrite.value || busyId.value) return;
  busyId.value = call.id;
  error.value = '';
  notice.value = '';
  try {
    if (action === 'approve') {
      const updated = await approveMcpCall(id, call.id);
      notice.value =
        updated.status === 'succeeded'
          ? `已放行并完成执行「${call.toolName}」`
          : `已放行但执行返回异常：${updated.safeErrorMessage ?? updated.errorCode ?? '未知错误'}`;
    } else {
      await rejectMcpCall(id, call.id, '管理员在全局审批抽屉拦截拒绝。');
      notice.value = `已拦截拒绝「${call.toolName}」`;
    }
    await refresh();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '审批操作失败。';
  } finally {
    busyId.value = '';
  }
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}
</script>

<template>
  <Teleport to="body">
    <Transition name="drawer-fade">
      <div
        v-if="open"
        class="guard-drawer-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label="高风险人工审批抽屉"
        @click.self="emit('update:open', false)"
      >
        <aside class="guard-drawer">
          <header class="guard-drawer__head">
            <div class="guard-drawer__title">
              <GeometricBadge
                icon="shield"
                :tone="pendingCalls.length ? 'amber' : 'green'"
                size="sm"
              />
              <div>
                <h2>高风险人工审批</h2>
                <span>{{
                  pendingCalls.length
                    ? `${pendingCalls.length} 项高风险调用等待处置`
                    : '当前无待拦截调用 · 安全守护中'
                }}</span>
              </div>
            </div>
            <button
              type="button"
              class="guard-drawer__close"
              aria-label="关闭审批抽屉"
              @click="emit('update:open', false)"
            >
              <AppIcon name="x" :size="15" />
            </button>
          </header>

          <p v-if="notice" class="guard-banner guard-banner--ok" role="status">{{ notice }}</p>
          <p v-if="error" class="guard-banner guard-banner--err" role="alert">{{ error }}</p>

          <section class="guard-section">
            <div class="guard-section__head">
              <h3>待审批队列</h3>
              <span class="mono">{{ pendingCalls.length }}</span>
            </div>
            <p v-if="loading && !calls.length" class="guard-muted">正在检查待审批队列…</p>
            <div v-else-if="!pendingCalls.length" class="guard-safe-box">
              <AppIcon name="check-circle" :size="18" />
              <span>所有外部与高危工具均处于安全受控状态</span>
            </div>
            <div v-else class="guard-ticket-list">
              <article v-for="call in pendingCalls" :key="call.id" class="guard-ticket">
                <div class="guard-ticket__top">
                  <code class="mono">{{ call.toolName }}</code>
                  <span class="mono">{{ formatTime(call.createdAt) }}</span>
                </div>
                <pre class="guard-json mono">{{ JSON.stringify(call.arguments, null, 2) }}</pre>
                <div v-if="canWrite" class="guard-ticket__actions">
                  <button
                    type="button"
                    class="button button--primary button--sm"
                    :disabled="busyId === call.id"
                    @click="decide(call, 'approve')"
                  >
                    <AppIcon name="check" :size="13" />
                    <span>批准放行</span>
                  </button>
                  <button
                    type="button"
                    class="button button--danger button--sm"
                    :disabled="busyId === call.id"
                    @click="decide(call, 'reject')"
                  >
                    <AppIcon name="x" :size="13" />
                    <span>拦截拒绝</span>
                  </button>
                </div>
              </article>
            </div>
          </section>

          <section class="guard-section">
            <div class="guard-section__head">
              <h3>最近审计记录</h3>
              <span class="mono">{{ recentAudits.length }}</span>
            </div>
            <p v-if="!recentAudits.length" class="guard-muted">暂无近期调用审计记录。</p>
            <ul v-else class="guard-audit-list">
              <li v-for="item in recentAudits" :key="item.id" class="guard-audit-row">
                <div>
                  <code class="mono">{{ item.toolName }}</code>
                  <span class="mono">{{ formatTime(item.createdAt) }}</span>
                </div>
                <span class="guard-audit-status" :data-status="item.status">
                  {{
                    item.status === 'succeeded'
                      ? '已放行'
                      : item.status === 'rejected'
                        ? '已拦截'
                        : item.status === 'failed'
                          ? '失败'
                          : item.status
                  }}
                </span>
              </li>
            </ul>
          </section>
        </aside>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped lang="scss">
.guard-drawer-backdrop {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  justify-content: flex-end;
  background: rgba(24, 24, 27, 0.2);
  backdrop-filter: blur(3px);
  filter: drop-shadow(-8px 0 20px rgba(35, 33, 30, 0.14));
}

.guard-drawer {
  position: relative;
  isolation: isolate;
  width: min(432px, 100vw);
  height: 100vh;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 22px 22px 24px 26px;
  background-color: var(--paper-sheet-bg, #faf8f3);
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-drawer-left);
  box-shadow: none;
  overflow-y: auto;
}

.guard-drawer::before {
  content: '';
  position: absolute;
  inset: 0;
  background-image: var(--paper-texture-url);
  background-size: 360px 360px;
  mix-blend-mode: multiply;
  opacity: 0.4;
  pointer-events: none;
  z-index: 0;
}

.guard-drawer > * {
  position: relative;
  z-index: 1;
}

.guard-drawer__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding-bottom: 12px;
  border-bottom: 1px dashed rgba(35, 33, 30, 0.14);
}

.guard-drawer__title {
  display: flex;
  align-items: center;
  gap: 10px;

  h2 {
    margin: 0;
    font-size: 15.5px;
    font-weight: 700;
    color: var(--paper-ink, #23211e);
  }

  span {
    font-size: 12px;
    color: var(--paper-ink-muted, #6c665d);
  }
}

.guard-drawer__close {
  width: 30px;
  height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: transparent;
  color: var(--paper-ink-muted, #6c665d);
  cursor: pointer;

  &:hover {
    background: rgba(35, 33, 30, 0.07);
    color: var(--paper-ink, #23211e);
  }
}

.guard-banner {
  margin: 0;
  padding: 10px 12px;
  border-radius: 0;
  clip-path: var(--clip-torn-note);
  font-size: 12.5px;
}

.guard-banner--ok {
  background: #e4ece9;
  color: #2f5d50;
}

.guard-banner--err {
  background: #f6e7e5;
  color: #9e3a33;
}

.guard-section {
  display: grid;
  gap: 10px;
}

.guard-section__head {
  display: flex;
  align-items: center;
  justify-content: space-between;

  h3 {
    margin: 0;
    font-size: 13px;
    font-weight: 700;
    color: var(--paper-ink, #23211e);
  }

  span {
    font-size: 11px;
    color: var(--paper-ink-subtle, #8d867b);
  }
}

.guard-safe-box {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 13px 14px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-note);
  background: #f2efe8;
  color: #2f5d50;
  font-size: 12.5px;
  font-weight: 600;
}

.guard-muted {
  margin: 0;
  color: var(--paper-ink-subtle, #8d867b);
  font-size: 12.5px;
}

.guard-ticket-list {
  display: grid;
  gap: 10px;
}

.guard-ticket {
  display: grid;
  gap: 8px;
  padding: 14px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-note);
  background: #f4e9e6;
}

.guard-ticket__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;

  code {
    font-weight: 700;
    color: var(--paper-ink, #23211e);
  }

  span {
    color: var(--paper-ink-subtle, #8d867b);
    font-size: 11px;
  }
}

.guard-json {
  margin: 0;
  padding: 8px 10px;
  border-radius: 0;
  background: var(--paper-sheet-bg, #faf8f3);
  color: var(--paper-ink, #23211e);
  font-size: 11.5px;
  max-height: 130px;
  overflow: auto;
}

.guard-ticket__actions {
  display: flex;
  gap: 8px;
}

.guard-audit-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  gap: 6px;
}

.guard-audit-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-note);
  background: #f2efe8;

  div {
    display: grid;
    gap: 2px;
  }

  code {
    font-size: 12px;
    font-weight: 600;
    color: var(--paper-ink, #23211e);
  }

  span {
    font-size: 11px;
    color: var(--paper-ink-subtle, #8d867b);
  }
}

.guard-audit-status {
  padding: 2px 8px;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: #e5e0d6;
  color: #4a4640 !important;
  font-weight: 600;
}

.guard-audit-status[data-status='succeeded'] {
  background: #e4ece9;
  color: #2f5d50 !important;
}

.guard-audit-status[data-status='rejected'],
.guard-audit-status[data-status='failed'] {
  background: #f4e5e2;
  color: #9e3a33 !important;
}

.drawer-fade-enter-active,
.drawer-fade-leave-active {
  transition: opacity 180ms ease;
}

.drawer-fade-enter-from,
.drawer-fade-leave-to {
  opacity: 0;
}
</style>
