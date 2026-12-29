<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue';
import { ApiError } from '@/api/http';
import { changePassword } from '@/api/auth';
import AppIcon from '@/components/ui/AppIcon.vue';

const props = defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  'update:open': [value: boolean];
  toast: [message: string];
}>();

const currentPassword = ref('');
const newPassword = ref('');
const confirmPassword = ref('');
const showCurrent = ref(false);
const showNew = ref(false);
const showConfirm = ref(false);
const submitting = ref(false);

const errors = ref<{
  current?: string;
  next?: string;
  confirm?: string;
  form?: string;
}>({});

function resetState() {
  currentPassword.value = '';
  newPassword.value = '';
  confirmPassword.value = '';
  showCurrent.value = false;
  showNew.value = false;
  showConfirm.value = false;
  submitting.value = false;
  errors.value = {};
}

function close() {
  emit('update:open', false);
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && props.open) {
    close();
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      window.addEventListener('keydown', onKeydown);
    } else {
      window.removeEventListener('keydown', onKeydown);
      resetState();
    }
  },
  { immediate: true },
);

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown);
});

function clearFieldError(field: 'current' | 'next' | 'confirm') {
  if (!errors.value[field] && !errors.value.form) return;
  const next = { ...errors.value };
  delete next[field];
  delete next.form;
  errors.value = next;
}

function validate(): boolean {
  const next: typeof errors.value = {};
  if (!currentPassword.value) {
    next.current = '请输入当前密码。';
  }
  if (!newPassword.value) {
    next.next = '请输入新密码。';
  } else if (newPassword.value.length < 12) {
    next.next = '新密码长度至少需要 12 位。';
  }
  if (!confirmPassword.value) {
    next.confirm = '请再次输入新密码。';
  } else if (newPassword.value !== confirmPassword.value) {
    next.confirm = '两次输入的新密码不一致。';
  }
  errors.value = next;
  return Object.keys(next).length === 0;
}

async function handleSubmit() {
  if (submitting.value || !validate()) return;
  submitting.value = true;
  errors.value = {};
  try {
    await changePassword({
      currentPassword: currentPassword.value,
      newPassword: newPassword.value,
      confirmPassword: confirmPassword.value,
    });
    emit('toast', '密码已更新');
    close();
  } catch (err) {
    errors.value = {
      form: err instanceof ApiError ? err.message : '修改密码失败，请稍后重试。',
    };
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="pwd-fade">
      <div
        v-if="open"
        class="pwd-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label="修改密码"
        @click.self="close"
      >
        <section class="pwd-panel">
          <header class="pwd-head">
            <h2>修改密码</h2>
            <button type="button" class="pwd-close" aria-label="关闭弹窗" @click="close">
              <AppIcon name="x" :size="16" />
            </button>
          </header>

          <form novalidate class="pwd-form" @submit.prevent="handleSubmit">
            <div class="pwd-field">
              <label class="pwd-label" for="modal-cur-pwd">当前密码</label>
              <div class="pwd-input-wrap" :class="{ 'pwd-input-wrap--err': errors.current }">
                <input
                  id="modal-cur-pwd"
                  v-model="currentPassword"
                  :type="showCurrent ? 'text' : 'password'"
                  autocomplete="current-password"
                  placeholder="输入当前登录密码"
                  @input="clearFieldError('current')"
                />
                <button
                  type="button"
                  class="pwd-eye"
                  :aria-label="showCurrent ? '隐藏当前密码' : '显示当前密码'"
                  @click="showCurrent = !showCurrent"
                >
                  <AppIcon :name="showCurrent ? 'eye-off' : 'eye'" :size="15" />
                </button>
              </div>
              <p v-if="errors.current" class="pwd-err" role="alert">{{ errors.current }}</p>
            </div>

            <div class="pwd-field">
              <label class="pwd-label" for="modal-new-pwd">新密码（至少 12 位）</label>
              <div class="pwd-input-wrap" :class="{ 'pwd-input-wrap--err': errors.next }">
                <input
                  id="modal-new-pwd"
                  v-model="newPassword"
                  :type="showNew ? 'text' : 'password'"
                  autocomplete="new-password"
                  placeholder="输入新密码"
                  @input="clearFieldError('next')"
                />
                <button
                  type="button"
                  class="pwd-eye"
                  :aria-label="showNew ? '隐藏新密码' : '显示新密码'"
                  @click="showNew = !showNew"
                >
                  <AppIcon :name="showNew ? 'eye-off' : 'eye'" :size="15" />
                </button>
              </div>
              <p v-if="errors.next" class="pwd-err" role="alert">{{ errors.next }}</p>
            </div>

            <div class="pwd-field">
              <label class="pwd-label" for="modal-confirm-pwd">确认新密码</label>
              <div class="pwd-input-wrap" :class="{ 'pwd-input-wrap--err': errors.confirm }">
                <input
                  id="modal-confirm-pwd"
                  v-model="confirmPassword"
                  :type="showConfirm ? 'text' : 'password'"
                  autocomplete="new-password"
                  placeholder="再次输入新密码"
                  @input="clearFieldError('confirm')"
                />
                <button
                  type="button"
                  class="pwd-eye"
                  :aria-label="showConfirm ? '隐藏确认密码' : '显示确认密码'"
                  @click="showConfirm = !showConfirm"
                >
                  <AppIcon :name="showConfirm ? 'eye-off' : 'eye'" :size="15" />
                </button>
              </div>
              <p v-if="errors.confirm" class="pwd-err" role="alert">{{ errors.confirm }}</p>
            </div>

            <p v-if="errors.form" class="pwd-err" role="alert">{{ errors.form }}</p>

            <div class="pwd-actions">
              <button type="button" class="pwd-btn-ghost" @click="close">取消</button>
              <button type="submit" class="pwd-btn-primary" :disabled="submitting">
                {{ submitting ? '修改中…' : '确认修改' }}
              </button>
            </div>
          </form>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.pwd-backdrop {
  position: fixed;
  inset: 0;
  z-index: 88;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(24, 24, 27, 0.16);
  backdrop-filter: blur(3px);
}

.pwd-panel {
  position: relative;
  isolation: isolate;
  width: 100%;
  max-width: 416px;
  padding: 26px 28px;
  border-radius: 0;
  clip-path: var(--clip-torn-panel);
  background: var(--paper-sheet-bg, #faf8f3);
  border: 0;
  filter: var(--paper-drop-lg);
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.pwd-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.pwd-head h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: #18181b;
}

.pwd-close {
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

.pwd-close:hover {
  background: #f4f4f5;
  color: #18181b;
}

.pwd-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.pwd-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.pwd-label {
  font-size: 12.5px;
  font-weight: 500;
  color: #71717a;
}

.pwd-input-wrap {
  display: flex;
  align-items: center;
  height: 40px;
  padding: 0 6px 0 12px;
  border: 0;
  border-bottom: 1px dashed rgba(35, 33, 30, 0.16);
  border-radius: 0;
  background: var(--paper-sheet-muted, #f0ece3);
  transition:
    border-color 140ms ease,
    background-color 140ms ease;
}

.pwd-input-wrap:focus-within {
  background: #ffffff;
  border-color: #18181b;
}

.pwd-input-wrap--err {
  border-color: #e11d48;
}

.pwd-input-wrap input {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: 0;
  background: transparent;
  color: #18181b;
  font-size: 13.5px;
  outline: none;
}

.pwd-eye {
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #71717a;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
}

.pwd-eye:hover {
  color: #18181b;
  background: rgba(24, 24, 27, 0.05);
}

.pwd-err {
  margin: 0;
  font-size: 12px;
  color: #e11d48;
}

.pwd-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
}

.pwd-btn-ghost,
.pwd-btn-primary {
  height: 36px;
  padding: 0 16px;
  border-radius: 11px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.pwd-btn-ghost {
  border: 0;
  background: transparent;
  color: #71717a;
}

.pwd-btn-ghost:hover {
  background: #f4f4f5;
  color: #18181b;
}

.pwd-btn-primary {
  border: 0;
  background: #18181b;
  color: #ffffff;
}

.pwd-btn-primary:hover:not(:disabled) {
  background: #27272a;
}

.pwd-btn-primary:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.pwd-fade-enter-active,
.pwd-fade-leave-active {
  transition: opacity 150ms ease;
}

.pwd-fade-enter-from,
.pwd-fade-leave-to {
  opacity: 0;
}
</style>
