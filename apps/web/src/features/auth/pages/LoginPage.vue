<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError } from '@/api/http';
import AuthShell from '@/features/auth/components/AuthShell.vue';
import { useAuthStore } from '@/stores/auth';

const auth = useAuthStore();
const route = useRoute();
const router = useRouter();
const email = ref('');
const password = ref('');
const isSubmitting = ref(false);
const isRetryingLogout = ref(false);
const errorMessage = ref<string | null>(null);

function getRedirectTarget(): string {
  const target = route.query.redirect;
  if (
    typeof target === 'string' &&
    target.startsWith('/') &&
    !target.startsWith('//') &&
    !target.startsWith('/\\')
  ) {
    return target;
  }
  return '/';
}

async function submit(): Promise<void> {
  if (isSubmitting.value) return;
  isSubmitting.value = true;
  errorMessage.value = null;
  try {
    await auth.login(email.value, password.value);
    await router.replace(getRedirectTarget());
  } catch (error) {
    errorMessage.value = error instanceof ApiError ? error.message : '登录失败，请检查网络后重试。';
  } finally {
    isSubmitting.value = false;
  }
}

async function retryLogout(): Promise<void> {
  isRetryingLogout.value = true;
  try {
    await auth.logout();
    await router.replace({ name: 'login' });
  } catch {
    // Keep the server confirmation error visible and allow another attempt.
  } finally {
    isRetryingLogout.value = false;
  }
}
</script>

<template>
  <AuthShell>
    <div class="auth-card">
      <div class="auth-card__heading">
        <p class="auth-card__eyebrow">欢迎回来</p>
        <h1>登录工作台</h1>
        <p>使用你的 AgentFlow Studio 账号继续工作。</p>
      </div>

      <form class="auth-form" @submit.prevent="submit">
        <label class="auth-field">
          <span>邮箱</span>
          <input
            v-model="email"
            autocomplete="email"
            name="email"
            type="email"
            inputmode="email"
            maxlength="320"
            required
            placeholder="name@company.com"
          />
        </label>
        <label class="auth-field">
          <span>密码</span>
          <input
            v-model="password"
            autocomplete="current-password"
            name="password"
            type="password"
            minlength="12"
            maxlength="128"
            required
            placeholder="请输入密码"
          />
        </label>
        <p v-if="errorMessage" class="auth-feedback auth-feedback--error" role="alert">
          {{ errorMessage }}
        </p>
        <button class="auth-submit" type="submit" :disabled="isSubmitting">
          {{ isSubmitting ? '正在登录…' : '登录' }}
        </button>
      </form>

      <div
        v-if="route.query.notice === 'logout-error' && auth.sessionError"
        class="auth-logout-notice"
      >
        <p role="alert">{{ auth.sessionError }}</p>
        <button type="button" :disabled="isRetryingLogout" @click="retryLogout">
          {{ isRetryingLogout ? '正在重试…' : '重试退出' }}
        </button>
      </div>

      <p class="auth-card__switch">还没有账号？ <RouterLink to="/register">创建账号</RouterLink></p>
    </div>
  </AuthShell>
</template>
