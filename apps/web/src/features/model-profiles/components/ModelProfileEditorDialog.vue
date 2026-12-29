<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { ModelProfileRecord, ModelProviderType } from '@agentflow/shared-types';
import AppIcon from '@/components/ui/AppIcon.vue';
import TactileSelect from '@/components/ui/TactileSelect.vue';
import TactileSwitch from '@/components/ui/TactileSwitch.vue';
import { ApiError } from '@/api/http';
import {
  createModelProfile,
  testModelConnectionDraft,
  updateModelProfile,
} from '@/api/model-profiles';
import ModelProviderIcon from './ModelProviderIcon.vue';
import {
  MODEL_VENDOR_PRESETS,
  TOKEN_PARAMETER_OPTIONS,
  detectVendorPreset,
  findVendorPreset,
  slugifyProfileKey,
} from '../model-presets';
import type {
  ModelTokenParameter,
  ModelVendorPresetId,
  TokenParameterChoice,
} from '../model-presets';

const props = defineProps<{
  open: boolean;
  workspaceId: string;
  record: ModelProfileRecord | null;
  defaultIsDefault: boolean;
  focusApiKey?: boolean;
  initialVendor?: ModelVendorPresetId;
}>();

const emit = defineEmits<{
  close: [];
  saved: [record: ModelProfileRecord, message: string, keepOpen: boolean];
}>();

const panelRef = ref<HTMLElement | null>(null);
const apiKeyInputRef = ref<HTMLInputElement | null>(null);
const vendorRootRef = ref<HTMLElement | null>(null);

const editingId = ref<string | null>(null);
const vendorId = ref<ModelVendorPresetId>('openai');
const vendorMenuOpen = ref(false);
const profileKey = ref('');
const profileKeyTouched = ref(false);
const name = ref('');
const model = ref('');
const baseUrl = ref('');
const apiKey = ref('');
const apiKeyVisible = ref(false);
const hasSavedApiKey = ref(false);
const clearApiKey = ref(false);
const temperatureMode = ref<'send' | 'omit'>('send');
const tokenChoice = ref<TokenParameterChoice>('auto');
const timeoutMs = ref(15_000);
const toolCallingSupported = ref(true);
const inputPriceText = ref('');
const outputPriceText = ref('');
const isDefault = ref(false);
const enabled = ref(true);
const advancedOpen = ref(false);

const saving = ref(false);
const testing = ref(false);
const formError = ref('');
const testResult = ref<{ ok: boolean; text: string } | null>(null);

const vendor = computed(() => findVendorPreset(vendorId.value));
const provider = computed<ModelProviderType>(() => vendor.value.provider);
const isMock = computed(() => provider.value === 'mock');
const commonVendors = computed(() => MODEL_VENDOR_PRESETS.filter((p) => p.group === 'common'));
const customVendors = computed(() => MODEL_VENDOR_PRESETS.filter((p) => p.group === 'custom'));

const resolvedTokenParameter = computed<ModelTokenParameter>(() =>
  tokenChoice.value === 'auto' ? vendor.value.tokenParameter : tokenChoice.value,
);

const advancedSummary = computed(() => {
  const seconds = Math.round((Number(timeoutMs.value) || 15_000) / 100) / 10;
  return `${seconds}s · ${resolvedTokenParameter.value}`;
});

const apiKeyPlaceholder = computed(() =>
  hasSavedApiKey.value && !clearApiKey.value ? '已加密保存，留空保持不变' : 'sk-…',
);

function resetFromRecord(record: ModelProfileRecord | null) {
  formError.value = '';
  testResult.value = null;
  apiKey.value = '';
  apiKeyVisible.value = false;
  clearApiKey.value = false;
  vendorMenuOpen.value = false;
  advancedOpen.value = false;
  if (record) {
    editingId.value = record.id;
    vendorId.value = detectVendorPreset(record.provider, record.baseUrl);
    profileKey.value = record.profileKey;
    profileKeyTouched.value = true;
    name.value = record.name;
    model.value = record.model;
    baseUrl.value = record.baseUrl ?? '';
    hasSavedApiKey.value = record.hasApiKey;
    temperatureMode.value = record.temperatureMode;
    tokenChoice.value = record.tokenParameter;
    timeoutMs.value = record.timeoutMs;
    toolCallingSupported.value = record.toolCallingSupported;
    inputPriceText.value =
      record.inputPricePerMillionUsd !== null ? String(record.inputPricePerMillionUsd) : '';
    outputPriceText.value =
      record.outputPricePerMillionUsd !== null ? String(record.outputPricePerMillionUsd) : '';
    isDefault.value = record.isDefault;
    enabled.value = record.enabled;
  } else {
    const preset = findVendorPreset(props.initialVendor ?? 'openai');
    editingId.value = null;
    vendorId.value = preset.id;
    profileKey.value = '';
    profileKeyTouched.value = false;
    name.value = '';
    model.value = preset.model;
    baseUrl.value = preset.baseUrl;
    hasSavedApiKey.value = false;
    temperatureMode.value = 'send';
    tokenChoice.value = 'auto';
    timeoutMs.value = 15_000;
    toolCallingSupported.value = true;
    inputPriceText.value = '';
    outputPriceText.value = '';
    isDefault.value = props.defaultIsDefault;
    enabled.value = true;
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return;
    resetFromRecord(props.record);
    if (props.focusApiKey) {
      void nextTick(() => apiKeyInputRef.value?.focus());
    }
  },
  { immediate: true },
);

watch([name, model], () => {
  if (editingId.value || profileKeyTouched.value) return;
  profileKey.value = slugifyProfileKey(name.value, model.value);
});

function selectVendor(id: ModelVendorPresetId) {
  vendorMenuOpen.value = false;
  if (id === vendorId.value) return;
  const preset = findVendorPreset(id);
  vendorId.value = id;
  baseUrl.value = preset.baseUrl;
  model.value = preset.model;
  if (!editingId.value) tokenChoice.value = 'auto';
  else tokenChoice.value = preset.tokenParameter;
  testResult.value = null;
}

function onProfileKeyInput() {
  profileKeyTouched.value = true;
}

function parseOptionalPrice(raw: string, label: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0 || num > 10_000) {
    throw new Error(`${label}需为 0–10000 之间的数字`);
  }
  return num;
}

function formatError(cause: unknown, fallback: string): string {
  if (cause instanceof ApiError) return cause.message || fallback;
  return cause instanceof Error ? cause.message : fallback;
}

function validate(): string {
  if (!name.value.trim()) return '请填写展示名称';
  if (!editingId.value && !profileKey.value.trim()) return '请填写配置标识';
  if (!model.value.trim()) return '请填写模型 ID';
  if (!isMock.value) {
    const url = baseUrl.value.trim();
    if (!url) return '请填写接口地址';
    if (!/^https:\/\//i.test(url)) return '接口地址需以 https:// 开头';
  }
  const timeout = Number(timeoutMs.value);
  if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 45_000) {
    return '请求超时需在 1000–45000 ms 之间';
  }
  return '';
}

async function persist(keepOpen: boolean): Promise<ModelProfileRecord | null> {
  formError.value = '';
  const problem = validate();
  if (problem) {
    formError.value = problem;
    return null;
  }
  let inputPrice: number | null;
  let outputPrice: number | null;
  try {
    inputPrice = parseOptionalPrice(inputPriceText.value, '输入单价');
    outputPrice = parseOptionalPrice(outputPriceText.value, '输出单价');
  } catch (cause) {
    formError.value = cause instanceof Error ? cause.message : '单价格式无效';
    return null;
  }

  const common = {
    name: name.value.trim(),
    provider: provider.value,
    model: model.value.trim(),
    baseUrl: isMock.value ? null : baseUrl.value.trim(),
    ...(!isMock.value && apiKey.value.trim() ? { apiKey: apiKey.value.trim() } : {}),
    temperatureMode: temperatureMode.value,
    tokenParameter: resolvedTokenParameter.value,
    timeoutMs: Number(timeoutMs.value) || 15_000,
    toolCallingSupported: toolCallingSupported.value,
    inputPricePerMillionUsd: inputPrice,
    outputPricePerMillionUsd: outputPrice,
    isDefault: isDefault.value,
    enabled: enabled.value,
  };

  saving.value = true;
  try {
    const record = editingId.value
      ? await updateModelProfile(props.workspaceId, editingId.value, {
          ...common,
          ...(clearApiKey.value ? { clearApiKey: true } : {}),
        })
      : await createModelProfile(props.workspaceId, {
          ...common,
          profileKey: profileKey.value.trim(),
        });
    const message = editingId.value
      ? `模型配置「${record.name}」已更新`
      : `模型配置「${record.name}」已创建`;
    editingId.value = record.id;
    hasSavedApiKey.value = record.hasApiKey;
    apiKey.value = '';
    clearApiKey.value = false;
    profileKey.value = record.profileKey;
    emit('saved', record, message, keepOpen);
    return record;
  } catch (cause) {
    formError.value = formatError(cause, '保存模型配置失败');
    return null;
  } finally {
    saving.value = false;
  }
}

async function submitForm() {
  if (saving.value || testing.value) return;
  await persist(false);
}

async function testConnection() {
  if (saving.value || testing.value) return;
  testResult.value = null;
  formError.value = '';
  const problem = validate();
  if (problem) {
    formError.value = problem;
    return;
  }
  testing.value = true;
  try {
    const res = await testModelConnectionDraft(props.workspaceId, {
      ...(editingId.value ? { profileId: editingId.value } : {}),
      provider: provider.value,
      model: model.value.trim(),
      baseUrl: isMock.value ? null : baseUrl.value.trim(),
      ...(!isMock.value && apiKey.value.trim() ? { apiKey: apiKey.value.trim() } : {}),
      timeoutMs: Number(timeoutMs.value) || 15_000,
    });
    testResult.value = {
      ok: res.ok,
      text: res.ok ? `${res.message} · ${res.latencyMs} ms` : res.message || '连接失败',
    };
  } catch (cause) {
    testResult.value = { ok: false, text: formatError(cause, '连接测试失败') };
  } finally {
    testing.value = false;
  }
}

function requestClose() {
  if (saving.value) return;
  emit('close');
}

function handleDocumentClick(event: MouseEvent) {
  if (!vendorMenuOpen.value || !vendorRootRef.value) return;
  if (event.target instanceof Node && !vendorRootRef.value.contains(event.target)) {
    vendorMenuOpen.value = false;
  }
}

function handleKeydown(event: KeyboardEvent) {
  if (!props.open || event.key !== 'Escape') return;
  if (vendorMenuOpen.value) {
    event.preventDefault();
    vendorMenuOpen.value = false;
    return;
  }
  if (panelRef.value?.querySelector('.tactile-select--open')) return;
  event.preventDefault();
  requestClose();
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown);
  document.addEventListener('click', handleDocumentClick);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown);
  document.removeEventListener('click', handleDocumentClick);
});
</script>

<template>
  <Teleport to="body">
    <Transition name="mp-modal-fade">
      <div v-if="open" class="mp-backdrop" @click.self="requestClose">
        <form
          ref="panelRef"
          class="mp-panel"
          role="dialog"
          aria-modal="true"
          aria-labelledby="model-dialog-title"
          novalidate
          @submit.prevent="submitForm"
        >
          <!-- 头部 -->
          <header class="mp-head">
            <ModelProviderIcon
              :provider="vendorId"
              :model="model"
              :name="name"
              :base-url="baseUrl"
              size="md"
            />
            <div class="mp-head__text">
              <h2 id="model-dialog-title">{{ editingId ? '编辑模型配置' : '新建模型配置' }}</h2>
              <p>API Key 仅在服务端加密存储</p>
            </div>
            <button type="button" class="mp-close" aria-label="关闭弹窗" @click="requestClose">
              <AppIcon name="x" :size="16" />
            </button>
          </header>

          <!-- 表单主体 -->
          <div class="mp-body">
            <!-- 厂商预设 -->
            <div class="mp-field">
              <span class="mp-label">供应商</span>
              <div ref="vendorRootRef" class="mp-vendor">
                <button
                  type="button"
                  class="mp-input mp-vendor__trigger"
                  :class="{ 'is-open': vendorMenuOpen }"
                  aria-haspopup="listbox"
                  :aria-expanded="vendorMenuOpen"
                  aria-label="供应商"
                  :disabled="saving"
                  @click="vendorMenuOpen = !vendorMenuOpen"
                >
                  <ModelProviderIcon :provider="vendorId" size="xs" />
                  <span class="mp-vendor__label">{{ vendor.label }}</span>
                  <AppIcon
                    name="chevron-down"
                    :size="14"
                    class="mp-caret"
                    :class="{ 'is-open': vendorMenuOpen }"
                  />
                </button>
                <Transition name="mp-pop">
                  <div v-if="vendorMenuOpen" class="mp-vendor__menu" role="listbox">
                    <p class="mp-vendor__group">常用厂商</p>
                    <button
                      v-for="item in commonVendors"
                      :key="item.id"
                      type="button"
                      class="mp-vendor__option"
                      :class="{ 'is-selected': item.id === vendorId }"
                      role="option"
                      :aria-selected="item.id === vendorId"
                      @click="selectVendor(item.id)"
                    >
                      <ModelProviderIcon :provider="item.id" size="xs" />
                      <span>{{ item.label }}</span>
                      <AppIcon
                        v-if="item.id === vendorId"
                        name="check"
                        :size="14"
                        class="mp-check"
                      />
                    </button>
                    <p class="mp-vendor__group">自定义与调试</p>
                    <button
                      v-for="item in customVendors"
                      :key="item.id"
                      type="button"
                      class="mp-vendor__option"
                      :class="{ 'is-selected': item.id === vendorId }"
                      role="option"
                      :aria-selected="item.id === vendorId"
                      @click="selectVendor(item.id)"
                    >
                      <ModelProviderIcon :provider="item.id" size="xs" />
                      <span>{{ item.label }}</span>
                      <AppIcon
                        v-if="item.id === vendorId"
                        name="check"
                        :size="14"
                        class="mp-check"
                      />
                    </button>
                  </div>
                </Transition>
              </div>
              <span v-if="vendor.hint" class="mp-hint">{{ vendor.hint }}</span>
            </div>

            <div class="mp-grid">
              <label class="mp-field">
                <span class="mp-label">展示名称</span>
                <input
                  v-model="name"
                  class="mp-input"
                  type="text"
                  maxlength="160"
                  placeholder="如 OpenAI 旗舰模型"
                  :disabled="saving"
                />
              </label>

              <label class="mp-field">
                <span class="mp-label">模型 ID</span>
                <input
                  v-model="model"
                  class="mp-input mono"
                  type="text"
                  maxlength="160"
                  :placeholder="vendor.modelPlaceholder"
                  :disabled="saving"
                />
              </label>
            </div>

            <label class="mp-field">
              <span class="mp-label">配置标识</span>
              <input
                v-model="profileKey"
                class="mp-input mono"
                type="text"
                maxlength="80"
                placeholder="自动生成"
                :title="editingId ? '创建后不可修改' : '用于节点引用，默认根据名称自动生成'"
                :disabled="Boolean(editingId) || saving"
                @input="onProfileKeyInput"
              />
            </label>

            <template v-if="!isMock">
              <label class="mp-field">
                <span class="mp-label">接口地址</span>
                <span class="mp-affix">
                  <input
                    v-model="baseUrl"
                    class="mp-input mono mp-input--suffixed"
                    type="url"
                    maxlength="500"
                    placeholder="https://…"
                    :disabled="saving"
                  />
                  <span class="mp-affix__badge">HTTPS</span>
                </span>
              </label>

              <div class="mp-field">
                <label class="mp-label" for="mp-api-key">API Key</label>
                <span class="mp-affix">
                  <input
                    id="mp-api-key"
                    ref="apiKeyInputRef"
                    v-model="apiKey"
                    class="mp-input mono mp-input--suffixed"
                    :type="apiKeyVisible ? 'text' : 'password'"
                    autocomplete="new-password"
                    maxlength="500"
                    :placeholder="apiKeyPlaceholder"
                    :disabled="saving || clearApiKey"
                  />
                  <button
                    type="button"
                    class="mp-affix__btn"
                    :aria-label="apiKeyVisible ? '隐藏 API Key' : '显示 API Key'"
                    :title="apiKeyVisible ? '隐藏' : '显示'"
                    @click="apiKeyVisible = !apiKeyVisible"
                  >
                    <AppIcon :name="apiKeyVisible ? 'eye-off' : 'eye'" :size="15" />
                  </button>
                </span>
                <button
                  v-if="editingId && hasSavedApiKey"
                  type="button"
                  class="mp-text-btn"
                  :class="{ 'is-danger': clearApiKey }"
                  @click="clearApiKey = !clearApiKey"
                >
                  {{ clearApiKey ? '撤销清除' : '清除已保存的 Key' }}
                </button>
              </div>
            </template>

            <!-- 高级参数 -->
            <div class="mp-advanced">
              <button
                type="button"
                class="mp-advanced__toggle"
                :aria-expanded="advancedOpen"
                @click="advancedOpen = !advancedOpen"
              >
                <AppIcon name="sliders" :size="14" />
                <span class="mp-advanced__title">高级参数</span>
                <span class="mp-advanced__summary mono">{{ advancedSummary }}</span>
                <AppIcon
                  name="chevron-down"
                  :size="14"
                  class="mp-caret"
                  :class="{ 'is-open': advancedOpen }"
                />
              </button>

              <div v-if="advancedOpen" class="mp-advanced__body">
                <div class="mp-grid">
                  <div class="mp-field">
                    <span class="mp-label">Token 上限参数名</span>
                    <div class="mp-token-select">
                      <TactileSelect
                        :model-value="tokenChoice"
                        :options="TOKEN_PARAMETER_OPTIONS"
                        :disabled="saving"
                        aria-label="Token 上限参数名"
                        @update:model-value="tokenChoice = $event as TokenParameterChoice"
                      />
                    </div>
                  </div>

                  <label class="mp-field">
                    <span class="mp-label">请求超时</span>
                    <span class="mp-affix">
                      <input
                        v-model.number="timeoutMs"
                        class="mp-input mono mp-input--suffixed"
                        type="number"
                        min="1000"
                        max="45000"
                        step="500"
                        :disabled="saving"
                      />
                      <span class="mp-affix__unit">ms</span>
                    </span>
                    <span class="mp-hint">范围 1000–45000</span>
                  </label>
                </div>

                <div class="mp-field">
                  <span class="mp-label">默认最大输出 Token</span>
                  <div class="mp-token-presets" role="group" aria-label="默认最大输出 Token">
                    <button
                      v-for="limit in [
                        '不限制',
                        '1024',
                        '2048',
                        '4096',
                        '8192',
                        '16384',
                        '32768',
                        '自定义',
                      ]"
                      :key="limit"
                      type="button"
                      disabled
                      :title="`当前服务端不持久化此设置，运行时限制为 4096 Token`"
                    >
                      {{ limit }}
                    </button>
                  </div>
                  <span class="mp-hint">
                    目前配置结构未保存此值；运行时仍受 4096 Token 上限保护，暂不可设置。
                  </span>
                </div>

                <div class="mp-grid">
                  <label class="mp-field">
                    <span class="mp-label">输入单价</span>
                    <span class="mp-affix">
                      <input
                        v-model="inputPriceText"
                        class="mp-input mono mp-input--suffixed-wide"
                        type="text"
                        inputmode="decimal"
                        placeholder="留空不计费"
                        :disabled="saving"
                      />
                      <span class="mp-affix__unit">$/1M</span>
                    </span>
                  </label>

                  <label class="mp-field">
                    <span class="mp-label">输出单价</span>
                    <span class="mp-affix">
                      <input
                        v-model="outputPriceText"
                        class="mp-input mono mp-input--suffixed-wide"
                        type="text"
                        inputmode="decimal"
                        placeholder="留空不计费"
                        :disabled="saving"
                      />
                      <span class="mp-affix__unit">$/1M</span>
                    </span>
                  </label>
                </div>

                <div class="mp-inline-switch">
                  <span class="mp-label mp-label--inline">发送 temperature 参数</span>
                  <TactileSwitch
                    :model-value="temperatureMode === 'send'"
                    :disabled="saving"
                    aria-label="发送 temperature 参数"
                    @update:model-value="temperatureMode = $event ? 'send' : 'omit'"
                  />
                </div>
              </div>
            </div>

            <!-- 开关行 -->
            <div class="mp-switches">
              <TactileSwitch
                v-model="toolCallingSupported"
                :disabled="saving"
                label="支持工具调用"
              />
              <TactileSwitch v-model="isDefault" :disabled="saving" label="设为默认" />
              <TactileSwitch v-model="enabled" :disabled="saving" label="启用配置" />
            </div>

            <p v-if="formError" class="mp-error" role="alert">{{ formError }}</p>
          </div>

          <!-- 页脚 -->
          <footer class="mp-foot">
            <div class="mp-foot__left">
              <button
                type="button"
                class="mp-btn mp-btn--outline"
                :disabled="saving || testing"
                title="使用当前表单临时测试，不会保存配置"
                @click="testConnection"
              >
                <AppIcon v-if="testing" name="loader" :size="13" class="mp-spin" />
                <AppIcon v-else name="activity" :size="13" />
                <span>{{ testing ? '测试中' : '测试连接' }}</span>
              </button>
              <span
                v-if="testResult"
                class="mp-test-result"
                :class="testResult.ok ? 'is-ok' : 'is-fail'"
                :title="testResult.text"
              >
                {{ testResult.text }}
              </span>
            </div>
            <div class="mp-foot__right">
              <button
                type="button"
                class="mp-btn mp-btn--ghost"
                :disabled="saving"
                @click="requestClose"
              >
                取消
              </button>
              <button type="submit" class="mp-btn mp-btn--primary" :disabled="saving || testing">
                {{ saving ? '保存中…' : '保存配置' }}
              </button>
            </div>
          </footer>
        </form>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped lang="scss">
.mp-backdrop {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(35, 33, 30, 0.24);
  backdrop-filter: blur(3px);
  -webkit-backdrop-filter: blur(3px);
  filter: var(--paper-drop-lg);
}

.mp-panel {
  position: relative;
  isolation: isolate;
  width: 100%;
  max-width: 548px;
  max-height: 86vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 0;
  border-radius: 0;
  background-color: var(--paper-sheet-bg, #faf8f3);
  clip-path: var(--clip-torn-panel);
  box-shadow: none;

  &::before {
    content: '';
    position: absolute;
    inset: 0;
    background-image: var(--paper-texture-url);
    background-size: 360px 360px;
    mix-blend-mode: multiply;
    opacity: 0.41;
    pointer-events: none;
    z-index: 0;
  }

  > * {
    position: relative;
    z-index: 1;
  }
}

.mp-modal-fade-enter-active,
.mp-modal-fade-leave-active {
  transition: opacity 150ms ease;
}

.mp-modal-fade-enter-from,
.mp-modal-fade-leave-to {
  opacity: 0;
}

.mp-modal-fade-enter-active .mp-panel,
.mp-modal-fade-leave-active .mp-panel {
  transition:
    opacity 180ms ease-out,
    transform 180ms ease-out;
}

.mp-modal-fade-enter-from .mp-panel,
.mp-modal-fade-leave-to .mp-panel {
  opacity: 0;
  transform: scale(0.97) translateY(4px);
}

/* 头部 */
.mp-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 20px 24px 16px;
  flex-shrink: 0;
}

.mp-head__text {
  flex: 1;
  min-width: 0;

  h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
    color: #18181b;
    line-height: 1.3;
  }

  p {
    margin: 2px 0 0;
    font-size: 12px;
    color: #a1a1aa;
  }
}

.mp-close {
  width: 32px;
  height: 32px;
  margin-right: -8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  align-self: flex-start;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: #a1a1aa;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;

  &:hover {
    background: #f4f4f5;
    color: #3f3f46;
  }
}

/* 主体 */
.mp-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 4px 24px 20px;

  &::-webkit-scrollbar {
    width: 4px;
  }

  &::-webkit-scrollbar-track {
    background: transparent;
  }

  &::-webkit-scrollbar-thumb {
    background: rgba(212, 212, 216, 0.8);
    border-radius: 999px;
  }
}

.mp-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 12px;
}

@media (max-width: 560px) {
  .mp-grid {
    grid-template-columns: 1fr;
  }
}

.mp-field {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.mp-label {
  margin-bottom: 6px;
  font-size: 12px;
  font-weight: 500;
  color: #52525b;
  line-height: 1.3;
}

.mp-label--inline {
  margin-bottom: 0;
}

.mp-hint {
  margin-top: 5px;
  font-size: 11px;
  color: #a1a1aa;
}

.mp-input {
  width: 100%;
  height: 40px;
  box-sizing: border-box;
  padding: 0 12px;
  border: 0;
  border-bottom: 1px dashed rgba(35, 33, 30, 0.16);
  border-radius: 0;
  background: var(--paper-sheet-muted, #f0ece3);
  color: var(--paper-ink, #23211e);
  font-family: inherit;
  font-size: 13px;
  font-weight: 400;
  outline: none;
  transition:
    background-color 140ms ease,
    border-color 140ms ease;

  &.mono {
    font-family: var(--af-font-mono, 'JetBrains Mono', ui-monospace, monospace);
    font-size: 12.5px;
  }

  &::placeholder {
    font-family: inherit;
    font-size: 12px;
    font-weight: 400;
    color: var(--paper-ink-subtle, #8d867b);
  }

  &:hover:not(:disabled) {
    border-bottom-color: rgba(35, 33, 30, 0.3);
  }

  &:focus,
  &.is-open {
    background: var(--paper-sheet-bright, #fcfaf6);
    border-bottom-style: solid;
    border-bottom-color: rgba(35, 33, 30, 0.42);
    box-shadow: none;
  }

  &:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
}

.mp-token-select {
  :deep(.tactile-select__trigger) {
    height: 40px;
    padding: 0 12px;
    border: 0;
    border-bottom: 1px dashed rgba(35, 33, 30, 0.16);
    border-radius: 0;
    background: var(--paper-sheet-muted, #f0ece3);
    font-size: 13px;
    font-weight: 400;
  }

  :deep(.tactile-select__trigger:hover:not(:disabled)) {
    border-bottom-color: rgba(35, 33, 30, 0.3);
  }

  :deep(.tactile-select__trigger:focus-visible),
  :deep(.tactile-select--open .tactile-select__trigger) {
    background: var(--paper-sheet-bright, #fcfaf6);
    border-bottom-style: solid;
    border-bottom-color: rgba(35, 33, 30, 0.42);
    box-shadow: none;
  }
}

.mp-token-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;

  button {
    min-height: 28px;
    padding: 0 10px;
    border: 1px solid #e4e4e7;
    border-radius: 999px;
    background: #ffffff;
    color: #a1a1aa;
    font: inherit;
    font-size: 11px;
    cursor: not-allowed;
    opacity: 0.72;
  }
}

.mp-input--suffixed {
  padding-right: 64px;
}

.mp-input--suffixed-wide {
  padding-right: 52px;
}

.mp-affix {
  position: relative;
  display: block;
}

.mp-affix__badge,
.mp-affix__unit {
  position: absolute;
  top: 50%;
  right: 12px;
  transform: translateY(-50%);
  pointer-events: none;
  font-size: 11px;
  font-weight: 500;
  color: #a1a1aa;
}

.mp-affix__badge {
  padding: 2px 6px;
  border-radius: 6px;
  background: #ecfdf5;
  color: #059669;
  font-size: 10.5px;
  letter-spacing: 0.02em;
}

.mp-affix__btn {
  position: absolute;
  top: 50%;
  right: 6px;
  transform: translateY(-50%);
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #a1a1aa;
  cursor: pointer;

  &:hover {
    background: #f4f4f5;
    color: #3f3f46;
  }
}

.mp-text-btn {
  align-self: flex-start;
  margin-top: 6px;
  padding: 0;
  border: 0;
  background: transparent;
  color: #a1a1aa;
  font-size: 11.5px;
  cursor: pointer;

  &:hover {
    color: #52525b;
  }

  &.is-danger {
    color: #e11d48;
  }
}

/* 厂商下拉 */
.mp-vendor {
  position: relative;
}

.mp-vendor__trigger {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 12px 0 8px;
  text-align: left;
  cursor: pointer;
}

.mp-vendor__label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mp-vendor__menu {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  right: 0;
  z-index: 30;
  max-height: 240px;
  overflow-y: auto;
  padding: 10px 8px;
  border: 0;
  border-radius: 0;
  clip-path: var(--clip-torn-card);
  background: var(--paper-sheet-bg, #faf8f3);
  filter: var(--paper-drop-lg);

  &::-webkit-scrollbar {
    width: 4px;
  }

  &::-webkit-scrollbar-thumb {
    background: rgba(141, 134, 123, 0.45);
    border-radius: 999px;
  }
}

.mp-vendor__group {
  margin: 6px 8px 4px;
  font-size: 11px;
  font-weight: 500;
  color: #a1a1aa;

  &:first-child {
    margin-top: 2px;
  }
}

.mp-vendor__option {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: #27272a;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  transition: background-color 120ms ease;

  span {
    flex: 1;
    min-width: 0;
  }

  &:hover {
    background: #f4f4f5;
  }

  &.is-selected {
    background: #eef2ff;
    color: #4338ca;
    font-weight: 500;
  }
}

.mp-check {
  color: #4f46e5;
  flex-shrink: 0;
}

.mp-caret {
  color: #a1a1aa;
  flex-shrink: 0;
  transition: transform 180ms var(--af-ease-spring, ease);

  &.is-open {
    transform: rotate(180deg);
  }
}

.mp-pop-enter-active,
.mp-pop-leave-active {
  transition:
    opacity 140ms ease,
    transform 160ms ease;
}

.mp-pop-enter-from,
.mp-pop-leave-to {
  opacity: 0;
  transform: translateY(-4px) scale(0.98);
}

/* 高级参数 */
.mp-advanced {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.mp-advanced__toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 2px;
  border: 0;
  background: transparent;
  color: #52525b;
  cursor: pointer;
  text-align: left;

  &:hover .mp-advanced__title {
    color: #18181b;
  }
}

.mp-advanced__title {
  font-size: 12.5px;
  font-weight: 500;
  transition: color 140ms ease;
}

.mp-advanced__summary {
  flex: 1;
  min-width: 0;
  text-align: right;
  font-size: 11px;
  color: #a1a1aa;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mp-advanced__body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px;
  border-radius: 0;
  clip-path: var(--clip-torn-note);
  background: var(--paper-sheet-warm, #f4efe4);

  .mp-input {
    background: var(--paper-sheet-bg, #faf8f3);
  }
}

.mp-inline-switch {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

/* 开关行 */
.mp-switches {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 16px;
  padding: 10px 16px;
  border-radius: 0;
  clip-path: var(--clip-torn-note);
  background: var(--paper-sheet-muted, #f0ece3);
}

.mp-error {
  margin: 0;
  padding: 8px 12px;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  background: #f6e7e5;
  color: #9e3a33;
  font-size: 12px;
}

/* 页脚 */
.mp-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 24px;
  border-top: 1px dashed rgba(35, 33, 30, 0.14);
  flex-shrink: 0;
}

.mp-foot__left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.mp-foot__right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.mp-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 36px;
  padding: 0 14px;
  border-radius: 0;
  clip-path: var(--clip-torn-btn);
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;

  &:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
}

.mp-btn--outline {
  border: 0;
  background: var(--paper-sheet-muted, #f0ece3);
  color: var(--paper-ink, #23211e);

  &:hover:not(:disabled) {
    background: var(--paper-sheet-warm, #f4efe4);
  }
}

.mp-btn--ghost {
  border: 0;
  background: transparent;
  color: var(--paper-ink-muted, #6c665d);

  &:hover:not(:disabled) {
    background: rgba(35, 33, 30, 0.06);
    color: var(--paper-ink, #23211e);
  }
}

.mp-btn--primary {
  padding: 0 20px;
  border: 0;
  background: var(--paper-ink, #23211e);
  color: #faf8f3;

  &:hover:not(:disabled) {
    background: #35322d;
  }
}

.mp-test-result {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;

  &.is-ok {
    color: #059669;
  }

  &.is-fail {
    color: #e11d48;
  }
}

.mp-spin {
  animation: mp-spin 0.9s linear infinite;
}

@keyframes mp-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
