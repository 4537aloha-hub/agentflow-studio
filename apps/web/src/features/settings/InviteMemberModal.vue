<script setup lang="ts">
import { ref, watch } from 'vue';
import type { WorkspaceInviteSummary, WorkspaceMemberSummary } from '@agentflow/shared-types';
import { ApiError } from '@/api/http';
import { addWorkspaceMember, createWorkspaceInvite } from '@/api/workspaces';
import AppIcon from '@/components/ui/AppIcon.vue';
import TactileSelect from '@/components/ui/TactileSelect.vue';
import type { TactileSelectOption } from '@/components/ui/TactileSelect.vue';

const props = defineProps<{
  open: boolean;
  workspaceId: string;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
  addedMember: [member: WorkspaceMemberSummary];
  createdInvite: [invite: WorkspaceInviteSummary];
  toast: [message: string];
}>();

const mode = ref<'link' | 'email'>('link');
const role = ref<'editor' | 'viewer'>('viewer');
const email = ref('');
const errorText = ref<string | null>(null);
const submitting = ref(false);
const generatedLink = ref<string | null>(null);

const roleOptions: readonly TactileSelectOption[] = [
  { value: 'editor', label: '编辑者' },
  { value: 'viewer', label: '查看者' },
];

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return;
    mode.value = 'link';
    role.value = 'viewer';
    email.value = '';
    errorText.value = null;
    generatedLink.value = null;
  },
);

function close() {
  emit('update:open', false);
}

async function handleGenerateLink() {
  if (submitting.value) return;
  submitting.value = true;
  errorText.value = null;
  try {
    const invite = await createWorkspaceInvite(props.workspaceId, role.value, 7);
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const link = invite.token ? `${origin}/invite/${invite.token}` : '';
    generatedLink.value = link || null;
    emit('createdInvite', invite);
    emit('toast', '邀请链接已生成，有效期 7 天');
  } catch (err) {
    errorText.value = err instanceof ApiError ? err.message : '生成邀请链接失败，请重试。';
  } finally {
    submitting.value = false;
  }
}

async function handleCopyLink() {
  if (!generatedLink.value) return;
  try {
    await navigator.clipboard.writeText(generatedLink.value);
    emit('toast', '已复制邀请链接');
  } catch {
    errorText.value = '浏览器未授权剪贴板复制，请手动选中复制。';
  }
}

async function handleAddByEmail() {
  const trimmed = email.value.trim().toLowerCase();
  if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    errorText.value = '请输入有效的已注册邮箱地址。';
    return;
  }
  if (submitting.value) return;
  submitting.value = true;
  errorText.value = null;
  try {
    const member = await addWorkspaceMember(props.workspaceId, trimmed, role.value);
    emit('addedMember', member);
    emit('toast', '成员已加入工作空间');
    close();
  } catch (err) {
    errorText.value = err instanceof ApiError ? err.message : '添加成员失败，请确认邮箱已注册。';
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="invite-fade">
      <div
        v-if="open"
        class="invite-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label="邀请成员"
        @click.self="close"
      >
        <section class="invite-panel">
          <header class="invite-head">
            <h2>邀请成员</h2>
            <button type="button" class="invite-close" aria-label="关闭弹窗" @click="close">
              <AppIcon name="x" :size="16" />
            </button>
          </header>

          <div class="invite-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              class="invite-tab"
              :class="{ 'invite-tab--active': mode === 'link' }"
              :aria-selected="mode === 'link'"
              @click="
                mode = 'link';
                errorText = null;
              "
            >
              邀请链接
            </button>
            <button
              type="button"
              role="tab"
              class="invite-tab"
              :class="{ 'invite-tab--active': mode === 'email' }"
              :aria-selected="mode === 'email'"
              @click="
                mode = 'email';
                errorText = null;
              "
            >
              按已注册邮箱添加
            </button>
          </div>

          <div class="invite-body">
            <div class="invite-field">
              <span class="invite-label">成员角色</span>
              <TactileSelect
                :model-value="role"
                :options="roleOptions"
                size="md"
                variant="surface"
                aria-label="选择成员角色"
                @update:model-value="role = $event as 'editor' | 'viewer'"
              />
            </div>

            <template v-if="mode === 'link'">
              <p class="invite-note">
                当前未配置邮件服务，生成链接后请直接发给协作者。链接 7 天内单次有效。
              </p>

              <div v-if="generatedLink" class="invite-link-box">
                <input
                  :value="generatedLink"
                  type="text"
                  readonly
                  class="invite-control invite-control--grow mono"
                  aria-label="生成的邀请链接"
                />
                <button type="button" class="invite-btn-secondary" @click="handleCopyLink">
                  复制链接
                </button>
              </div>

              <p v-if="errorText" class="invite-error" role="alert">{{ errorText }}</p>

              <div class="invite-actions">
                <button type="button" class="invite-btn-ghost" @click="close">关闭</button>
                <button
                  type="button"
                  class="invite-btn-primary"
                  :disabled="submitting"
                  @click="handleGenerateLink"
                >
                  {{ submitting ? '生成中…' : generatedLink ? '重新生成链接' : '生成邀请链接' }}
                </button>
              </div>
            </template>

            <form v-else novalidate class="invite-form" @submit.prevent="handleAddByEmail">
              <div class="invite-field">
                <label class="invite-label" for="invite-email-input">已注册邮箱</label>
                <input
                  id="invite-email-input"
                  v-model="email"
                  type="email"
                  class="invite-control"
                  :class="{ 'is-error': Boolean(errorText) }"
                  placeholder="name@company.com"
                  autocomplete="off"
                  @input="errorText = null"
                />
              </div>

              <p v-if="errorText" class="invite-error" role="alert">{{ errorText }}</p>

              <div class="invite-actions">
                <button type="button" class="invite-btn-ghost" @click="close">取消</button>
                <button type="submit" class="invite-btn-primary" :disabled="submitting">
                  {{ submitting ? '添加中…' : '添加成员' }}
                </button>
              </div>
            </form>
          </div>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.invite-backdrop {
  position: fixed;
  inset: 0;
  z-index: 85;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(24, 24, 27, 0.16);
  backdrop-filter: blur(3px);
}

.invite-panel {
  position: relative;
  isolation: isolate;
  width: min(452px, 100%);
  padding: 24px 28px;
  border-radius: 0;
  clip-path: var(--clip-torn-panel);
  background: var(--paper-sheet-bg, #faf8f3);
  border: 0;
  filter: var(--paper-drop-lg);
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.invite-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.invite-head h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
  color: #18181b;
  letter-spacing: -0.02em;
}

.invite-close {
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #71717a;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.invite-close:hover {
  background: #f4f4f5;
  color: #18181b;
}

.invite-tabs {
  display: inline-flex;
  gap: 4px;
  padding: 4px;
  border-radius: 0;
  clip-path: var(--clip-torn-note);
  background: var(--paper-sheet-muted, #f0ece3);
  border: 0;
  width: fit-content;
}

.invite-tab {
  height: 30px;
  padding: 0 13px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: transparent;
  color: var(--paper-ink-muted, #6c665d);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
}

.invite-tab--active {
  background: var(--paper-ink, #23211e);
  color: #faf8f3;
  font-weight: 600;
  box-shadow: none;
}

.invite-body,
.invite-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.invite-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.invite-label {
  font-size: 12.5px;
  font-weight: 500;
  color: #71717a;
}

.invite-note {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: #71717a;
}

.invite-link-box {
  display: flex;
  gap: 8px;
  align-items: center;
}

.invite-control {
  display: block;
  width: 100%;
  height: 42px;
  padding: 0 14px;
  box-sizing: border-box;
  border-radius: 0;
  border: 0;
  border-bottom: 1px dashed rgba(35, 33, 30, 0.16);
  background: var(--paper-sheet-muted, #f0ece3);
  background: #ffffff;
  color: #18181b;
  font-family: inherit;
  font-size: 14px;
  line-height: 40px;
  outline: none;
  transition:
    border-color 160ms ease,
    box-shadow 160ms ease;
}

.invite-control--grow {
  flex: 1;
  min-width: 0;
}

.invite-control::placeholder {
  color: #a1a1aa;
}

.invite-control:hover:not(:focus):not(:disabled) {
  border-color: rgba(24, 24, 27, 0.24);
}

.invite-control:focus {
  border-color: #18181b;
  box-shadow: 0 0 0 3px rgba(24, 24, 27, 0.06);
}

.invite-control.is-error {
  border-color: #e11d48;
  box-shadow: 0 0 0 3px rgba(244, 63, 94, 0.08);
}

.invite-error {
  margin: 0;
  font-size: 12.5px;
  color: #e11d48;
}

.invite-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
}

.invite-btn-primary,
.invite-btn-secondary,
.invite-btn-ghost {
  height: 36px;
  padding: 0 14px;
  border-radius: 11px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.invite-btn-primary {
  border: 0;
  background: #18181b;
  color: #ffffff;
}

.invite-btn-primary:hover:not(:disabled) {
  background: #27272a;
}

.invite-btn-primary:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.invite-btn-secondary {
  border: 1px solid #e4e4e7;
  background: #ffffff;
  color: #18181b;
  flex-shrink: 0;
}

.invite-btn-secondary:hover {
  background: #f4f4f5;
}

.invite-btn-ghost {
  border: 0;
  background: transparent;
  color: #71717a;
}

.invite-btn-ghost:hover {
  background: #f4f4f5;
  color: #18181b;
}

.invite-fade-enter-active,
.invite-fade-leave-active {
  transition: opacity 150ms ease;
}

.invite-fade-enter-from,
.invite-fade-leave-to {
  opacity: 0;
}
</style>
