<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError } from '@/api/http';
import AppIcon from '@/components/ui/AppIcon.vue';
import AuthLayout from '@/features/auth/components/AuthLayout.vue';
import { useAuthStore } from '@/stores/auth';
import { showAppError } from '@/utils/notify';

const TEMPLATE_LABELS: Record<string, string> = {
  'product-qa': '产品问答流',
  'web-digest': '网页摘要助手',
  'internal-api': '内部接口查询',
};

const auth = useAuthStore();
const route = useRoute();
const router = useRouter();
const displayName = ref('');
const email = ref('');
const password = ref('');
const confirmPassword = ref('');
const showPassword = ref(false);
const showConfirmPassword = ref(false);
const isSubmitting = ref(false);

const templateId = computed(() => {
  const raw = route.query.template;
  return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : null;
});

const templateLabel = computed(() => {
  if (!templateId.value) return null;
  return TEMPLATE_LABELS[templateId.value] ?? null;
});

const loginLink = computed(() => {
  const query: Record<string, string> = {};
  if (typeof route.query.redirect === 'string' && route.query.redirect) {
    query.redirect = route.query.redirect;
  }
  if (templateId.value) {
    query.template = templateId.value;
  }
  return Object.keys(query).length > 0 ? { path: '/login', query } : '/login';
});

function getRedirectTarget(): string {
  const target = route.query.redirect;
  let base = '/';
  if (
    typeof target === 'string' &&
    target.startsWith('/') &&
    !target.startsWith('//') &&
    !target.startsWith('/\\')
  ) {
    base = target;
  }
  if (templateId.value && !base.includes('template=')) {
    const sep = base.includes('?') ? '&' : '?';
    return `${base}${sep}template=${encodeURIComponent(templateId.value)}`;
  }
  return base;
}

async function submit(): Promise<void> {
  if (isSubmitting.value) return;

  const trimmedName = displayName.value.trim();
  const trimmedEmail = email.value.trim();

  if (!trimmedName) {
    showAppError('请输入你的名称。', 'register-validation-name');
    return;
  }
  if (!trimmedEmail) {
    showAppError('请输入邮箱地址。', 'register-validation-email');
    return;
  }
  if (password.value.length < 12) {
    showAppError('密码至少需要 12 个字符。', 'register-validation-password');
    return;
  }
  if (password.value !== confirmPassword.value) {
    showAppError('两次输入的密码不一致。', 'register-validation-confirm');
    return;
  }

  isSubmitting.value = true;
  try {
    await auth.register(trimmedEmail, trimmedName, password.value, confirmPassword.value);
    await router.replace(getRedirectTarget());
  } catch (error) {
    if (!(error instanceof ApiError)) {
      showAppError('注册失败，请检查网络后重试。', 'register-network-error');
    }
  } finally {
    isSubmitting.value = false;
  }
}
</script>

<template>
  <AuthLayout>
    <div class="auth-panel">
      <header class="auth-header">
        <h1 class="auth-title">创建账号</h1>
        <p v-if="templateLabel" class="auth-template-note">
          注册后将载入模板：<span>{{ templateLabel }}</span>
        </p>
      </header>

      <form class="auth-form" novalidate @submit.prevent="submit">
        <div class="auth-field">
          <label class="auth-label" for="register-name">名称</label>
          <input
            id="register-name"
            v-model="displayName"
            class="auth-input"
            autocomplete="name"
            name="displayName"
            type="text"
            minlength="1"
            maxlength="160"
            required
            placeholder="你的名称"
          />
        </div>

        <div class="auth-field">
          <label class="auth-label" for="register-email">邮箱</label>
          <input
            id="register-email"
            v-model="email"
            class="auth-input"
            autocomplete="email"
            name="email"
            type="email"
            inputmode="email"
            maxlength="320"
            required
            placeholder="name@company.com"
          />
        </div>

        <div class="auth-field">
          <div class="auth-label-row">
            <label class="auth-label" for="register-password">密码</label>
            <span class="auth-hint">至少 12 位</span>
          </div>
          <div class="auth-input-wrap">
            <input
              id="register-password"
              v-model="password"
              class="auth-input auth-input--password"
              autocomplete="new-password"
              name="password"
              :type="showPassword ? 'text' : 'password'"
              minlength="12"
              maxlength="128"
              required
              placeholder="设置登录密码"
            />
            <button
              type="button"
              class="auth-eye-btn"
              :aria-label="showPassword ? '隐藏密码' : '显示密码'"
              @click="showPassword = !showPassword"
            >
              <AppIcon :name="showPassword ? 'eye-off' : 'eye'" :size="16" />
            </button>
          </div>
        </div>

        <div class="auth-field">
          <label class="auth-label" for="register-confirm-password">确认密码</label>
          <div class="auth-input-wrap">
            <input
              id="register-confirm-password"
              v-model="confirmPassword"
              class="auth-input auth-input--password"
              autocomplete="new-password"
              name="confirmPassword"
              :type="showConfirmPassword ? 'text' : 'password'"
              minlength="12"
              maxlength="128"
              required
              placeholder="再次输入密码"
            />
            <button
              type="button"
              class="auth-eye-btn"
              :aria-label="showConfirmPassword ? '隐藏确认密码' : '显示确认密码'"
              @click="showConfirmPassword = !showConfirmPassword"
            >
              <AppIcon :name="showConfirmPassword ? 'eye-off' : 'eye'" :size="16" />
            </button>
          </div>
        </div>

        <span class="torn-btn-wrap auth-submit-wrap">
          <button class="auth-submit torn-btn" type="submit" :disabled="isSubmitting">
            <AppIcon v-if="isSubmitting" name="loader" :size="15" class="auth-spinner" />
            <span>{{ isSubmitting ? '正在创建…' : '创建账号' }}</span>
          </button>
        </span>
      </form>

      <p class="auth-switch">
        已有账号？
        <RouterLink :to="loginLink" class="auth-switch__link">返回登录</RouterLink>
      </p>
    </div>
  </AuthLayout>
</template>

<style scoped>
.auth-panel {
  display: flex;
  flex-direction: column;
}

.auth-header {
  text-align: center;
  margin-bottom: 24px;
}

.auth-title {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
  letter-spacing: -0.025em;
  line-height: 1.3;
  color: #18181b;
}

.auth-template-note {
  margin: 8px 0 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: #71717a;
}

.auth-template-note span {
  color: #18181b;
  font-weight: 500;
}

.auth-form {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.auth-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.auth-label-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.auth-label {
  font-size: 13px;
  font-weight: 500;
  color: #27272a;
}

.auth-hint {
  font-size: 12px;
  color: #a1a1aa;
}

.auth-input-wrap {
  position: relative;
  display: flex;
  align-items: center;
}

.auth-input {
  width: 100%;
  height: 40px;
  padding: 0 12px;
  border-radius: 0;
  border: 0;
  background: #f2efe8;
  font-size: 14px;
  color: var(--paper-ink, #23211e);
  box-sizing: border-box;
  box-shadow: inset 0 0 0 1px transparent;
  outline: none;
  transition:
    background-color 0.2s ease,
    box-shadow 0.2s ease;
}

.auth-input--password {
  padding-right: 40px;
}

.auth-input::placeholder {
  color: var(--paper-ink-subtle, #8d867b);
}

.auth-input:hover {
  background: #ede9df;
  box-shadow: inset 0 0 0 1px rgba(28, 28, 28, 0.08);
}

.auth-input:focus,
.auth-input:focus-visible {
  background: var(--paper-sheet-bright, #fcfaf6);
  border: 0;
  box-shadow: inset 0 0 0 1px rgba(28, 28, 28, 0.15);
  outline: none;
}

.auth-input:-webkit-autofill,
.auth-input:-webkit-autofill:hover {
  -webkit-box-shadow: 0 0 0 1000px #f2efe8 inset;
  -webkit-text-fill-color: #23211e;
  transition: background-color 9999s ease-out 0s;
}

.auth-input:-webkit-autofill:focus {
  -webkit-box-shadow:
    0 0 0 1000px #fcfaf6 inset,
    inset 0 0 0 1px rgba(28, 28, 28, 0.15);
  -webkit-text-fill-color: #23211e;
  transition: background-color 9999s ease-out 0s;
}

.auth-eye-btn {
  position: absolute;
  right: 4px;
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: transparent;
  color: var(--paper-ink-muted, #6c665d);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  outline: none;
  transition:
    color 0.2s ease,
    background-color 0.2s ease;
}

.auth-eye-btn:hover,
.auth-eye-btn:focus-visible {
  color: var(--paper-ink, #23211e);
  background: rgba(28, 28, 28, 0.06);
  outline: none;
}

.auth-submit-wrap {
  width: 100%;
  margin-top: 6px;
}

.auth-submit {
  appearance: none;
  width: 100%;
  height: 42px;
  background: var(--paper-ink, #23211e);
  color: #faf8f3;
  font-size: 14px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    opacity 140ms ease;
}

.auth-submit:hover:not(:disabled) {
  background: #35322d;
}

.auth-submit:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.auth-spinner {
  animation: authSpin 800ms linear infinite;
}

@keyframes authSpin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

.auth-switch {
  margin: 22px 0 0;
  padding-top: 18px;
  border-top: 1px dashed rgba(35, 33, 30, 0.14);
  text-align: center;
  font-size: 13px;
  color: var(--paper-ink-muted, #6c665d);
}

.auth-switch__link {
  margin-left: 4px;
  color: #18181b;
  font-weight: 500;
  text-decoration: none;
}

.auth-switch__link:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}
</style>
