<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { PublicInvitePreview } from '@agentflow/shared-types';
import { ApiError } from '@/api/http';
import { acceptInvite, previewInvite } from '@/api/workspaces';
import { useAuthStore } from '@/stores/auth';
import { useWorkspaceStore } from '@/stores/workspaces';
import AuthLayout from '@/features/auth/components/AuthLayout.vue';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const workspaces = useWorkspaceStore();

const token = computed(() => String(route.params.token ?? ''));
const loading = ref(true);
const accepting = ref(false);
const preview = ref<PublicInvitePreview | null>(null);
const errorMessage = ref<string | null>(null);

const roleLabels: Record<string, string> = {
  owner: '所有者',
  editor: '编辑者',
  viewer: '查看者',
};

const statusMessage = computed(() => {
  if (!preview.value) return '';
  if (preview.value.status === 'expired') return '该邀请链接已过期，请联系空间所有者重新生成。';
  if (preview.value.status === 'revoked') return '该邀请链接已被撤销。';
  if (preview.value.status === 'accepted') return '该邀请链接已被使用。';
  return '';
});

async function loadPreview() {
  loading.value = true;
  errorMessage.value = null;
  try {
    preview.value = await previewInvite(token.value);
  } catch (err) {
    errorMessage.value = err instanceof ApiError ? err.message : '无法加载邀请信息。';
  } finally {
    loading.value = false;
  }
}

function goLogin() {
  void router.push({
    name: 'login',
    query: { redirect: route.fullPath },
  });
}

async function handleAccept() {
  if (!auth.isAuthenticated) {
    goLogin();
    return;
  }
  accepting.value = true;
  errorMessage.value = null;
  try {
    const joined = await acceptInvite(token.value);
    await workspaces.load(auth.user?.id);
    workspaces.select(joined.id);
    await router.replace('/');
  } catch (err) {
    errorMessage.value = err instanceof ApiError ? err.message : '加入工作空间失败。';
  } finally {
    accepting.value = false;
  }
}

onMounted(async () => {
  await auth.initialize();
  await loadPreview();
});
</script>

<template>
  <AuthLayout>
    <section class="invite-panel">
      <p v-if="loading" class="invite-desc">正在校验邀请链接…</p>

      <template v-else-if="errorMessage && !preview">
        <h1 class="invite-title">邀请链接无效</h1>
        <p class="invite-desc">{{ errorMessage }}</p>
        <div class="invite-footer">
          <RouterLink to="/" class="invite-action">返回工作室</RouterLink>
        </div>
      </template>

      <template v-else-if="preview">
        <h1 class="invite-title">加入「{{ preview.workspaceName }}」</h1>
        <p class="invite-desc">
          邀请角色：<strong>{{ roleLabels[preview.role] ?? '成员' }}</strong>
        </p>

        <p v-if="preview.status !== 'active'" class="invite-warn">{{ statusMessage }}</p>
        <p v-if="errorMessage" class="invite-warn">{{ errorMessage }}</p>

        <div class="invite-footer">
          <template v-if="preview.status === 'active'">
            <button
              v-if="auth.isAuthenticated"
              type="button"
              class="invite-action"
              :disabled="accepting"
              @click="handleAccept"
            >
              {{ accepting ? '加入中…' : '加入工作空间' }}
            </button>
            <button v-else type="button" class="invite-action" @click="goLogin">
              登录后加入工作空间
            </button>
          </template>
          <RouterLink v-else to="/" class="invite-action">返回工作室</RouterLink>
        </div>
      </template>
    </section>
  </AuthLayout>
</template>

<style scoped>
.invite-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  text-align: center;
}

.invite-title {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
  letter-spacing: -0.025em;
  line-height: 1.3;
  color: #18181b;
}

.invite-desc {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.6;
  color: #52525b;
}

.invite-desc strong {
  color: #18181b;
  font-weight: 600;
}

.invite-warn {
  margin: 4px 0 0;
  font-size: 12.5px;
  color: #b91c1c;
}

.invite-footer {
  margin-top: 12px;
}

.invite-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 40px;
  padding: 0 20px;
  border: 0;
  border-radius: 8px;
  background: #18181b;
  color: #ffffff;
  font-size: 14px;
  font-weight: 500;
  text-decoration: none;
  cursor: pointer;
  box-sizing: border-box;
  transition: background-color 140ms ease;
}

.invite-action:hover:not(:disabled) {
  background: #27272a;
}

.invite-action:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
