import { createApp } from 'vue';
import { createPinia } from 'pinia';
import { ElTag } from 'element-plus';
import '@xyflow/vue/style.css';
import 'element-plus/es/components/base/style/css';
import 'element-plus/es/components/button/style/css';
import 'element-plus/es/components/dialog/style/css';
import 'element-plus/es/components/input/style/css';
import 'element-plus/es/components/message/style/css';
import 'element-plus/es/components/message-box/style/css';
import 'element-plus/es/components/overlay/style/css';
import 'element-plus/es/components/tag/style/css';
import App from '@/App.vue';
import { ApiError } from '@/api/http';
import { router } from '@/router';
import { showAppError } from '@/utils/notify';
import { initPaperTexture } from '@/composables/usePaperTexture';
import '@/styles/main.scss';

initPaperTexture();

const app = createApp(App);

app.config.errorHandler = (error) => {
  if (import.meta.env.DEV) {
    console.error('[AgentFlow UI] Unhandled Vue error:', error);
  }
  const message =
    error instanceof ApiError
      ? error.message
      : error instanceof Error && error.message
        ? error.message
        : '页面渲染发生异常，请稍后重试。';
  showAppError(message, error instanceof ApiError ? `${error.status}:${error.message}` : undefined);
};

window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason;
  if (import.meta.env.DEV) {
    console.error('[AgentFlow UI] Unhandled promise rejection:', reason);
  }
  if (reason instanceof ApiError) {
    // API errors are already handled by http.ts; rely on dedup key just in case.
    return;
  }
  const message =
    reason instanceof Error && reason.message ? reason.message : '操作失败，请稍后重试。';
  showAppError(message);
});
app.component('ElTag', ElTag);
app.use(createPinia()).use(router).mount('#app');
