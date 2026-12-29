import { createPinia, disposePinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ElMessage } from 'element-plus';
import LoginPage from './LoginPage.vue';
import RegisterPage from './RegisterPage.vue';
import { setAccessToken } from '@/api/http';
import { __resetNotifyDedupForTests } from '@/utils/notify';

vi.mock('element-plus', () => ({
  ElMessage: vi.fn(),
}));

const fetchMock = vi.fn<typeof fetch>();
let pinia = createPinia();

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/login', component: LoginPage },
      { path: '/register', component: RegisterPage },
      { path: '/', component: { template: '<div>dashboard</div>' } },
    ],
  });
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function mountAuthPage(component: typeof LoginPage | typeof RegisterPage, path: string) {
  const router = makeRouter();
  setActivePinia(pinia);
  await router.push(path);
  await router.isReady();
  const wrapper = mount(component, { global: { plugins: [pinia, router] } });
  return { wrapper, router };
}

describe('authentication pages', () => {
  beforeEach(() => {
    pinia = createPinia();
    setAccessToken(null);
    __resetNotifyDedupForTests();
    vi.mocked(ElMessage).mockClear();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    disposePinia(pinia);
    vi.unstubAllGlobals();
  });

  it('shows a backend login failure and keeps the form available for retry', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(401, {
        statusCode: 401,
        code: 'INVALID_CREDENTIALS',
        message: '邮箱或密码错误。',
      }),
    );
    const { wrapper } = await mountAuthPage(LoginPage, '/login');

    await wrapper.get('input[name="email"]').setValue('user@example.test');
    await wrapper.get('input[name="password"]').setValue('incorrect-password');
    await wrapper.get('form').trigger('submit');
    await flushPromises();

    expect(wrapper.find('.auth-error').exists()).toBe(false);
    expect(ElMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
        message: '邮箱或密码错误。',
        customClass: 'af-message af-message--error',
      }),
    );
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('validates password confirmation before sending registration data', async () => {
    const { wrapper } = await mountAuthPage(RegisterPage, '/register');

    await wrapper.get('input[name="displayName"]').setValue('测试用户');
    await wrapper.get('input[name="email"]').setValue('new@example.test');
    await wrapper.get('input[name="password"]').setValue('correct-horse-battery-9');
    await wrapper.get('input[name="confirmPassword"]').setValue('different-password-123');
    await wrapper.get('form').trigger('submit');

    expect(wrapper.find('.auth-error').exists()).toBe(false);
    expect(ElMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
        message: '两次输入的密码不一致。',
        customClass: 'af-message af-message--error',
      }),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    wrapper.unmount();
  });
});
