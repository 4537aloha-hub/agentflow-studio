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
import { router } from '@/router';
import '@/styles/main.scss';

const app = createApp(App);

app.config.errorHandler = (error) => {
  const name = error instanceof Error ? error.name : 'UnknownError';
  console.error(`[AgentFlow UI] Unhandled Vue error: ${name}`);
};
app.component('ElTag', ElTag);
app.use(createPinia()).use(router).mount('#app');
