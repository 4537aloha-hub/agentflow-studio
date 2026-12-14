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
const displayName = ref('');
const password = ref('');
const confirmPassword = ref('');
const isSubmitting = ref(false);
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
  errorMessage.value = null;
  if (password.value !== confirmPassword.value) {
    errorMessage.value = '两次输入的密码不一致。';
    return;
  }
  if (password.value.length < 12) {
    errorMessage.value = '密码至少需要 12 个字符。';
    return;
  }

  isSubmitting.value = true;
  try {
    await auth.register(email.value, displayName.value, password.value, confirmPassword.value);
    await router.replace(getRedirectTarget());
  } catch (error) {
    errorMessage.value = error instanceof ApiError ? error.message : '注册失败，请检查网络后重试。';
  } finally {
    isSubmitting.value = false;
  }
}
</script>

<template>
  <AuthShell>
    <div class="auth-card">
      <div class="auth-card__heading">
        <p class="auth-card__eyebrow">创建账号</p>
        <h1>开始使用工作台</h1>
        <p>注册后会为你创建一个工作空间，你将成为该空间的所有者。</p>
      </div>

      <form class="auth-form" @submit.prevent="submit">
        <label class="auth-field">
          <span>名称</span>
          <input
            v-model="displayName"
            autocomplete="name"
            name="displayName"
            type="text"
            minlength="1"
            maxlength="160"
            required
            placeholder="你的名称"
          />
        </label>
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
          <span>密码 <small>至少 12 个字符</small></span>
          <input
            v-model="password"
            autocomplete="new-password"
            name="password"
            type="password"
            minlength="12"
            maxlength="128"
            required
            placeholder="创建一个安全的密码"
          />
        </label>
        <label class="auth-field">
          <span>确认密码</span>
          <input
            v-model="confirmPassword"
            autocomplete="new-password"
            name="confirmPassword"
            type="password"
            minlength="12"
            maxlength="128"
            required
            placeholder="再次输入密码"
          />
        </label>
        <p v-if="errorMessage" class="auth-feedback auth-feedback--error" role="alert">
          {{ errorMessage }}
        </p>
        <button class="auth-submit" type="submit" :disabled="isSubmitting">
          {{ isSubmitting ? '正在创建…' : '创建账号' }}
        </button>
      </form>

      <p class="auth-card__switch">已有账号？ <RouterLink to="/login">返回登录</RouterLink></p>
    </div>
  </AuthShell>
</template>
