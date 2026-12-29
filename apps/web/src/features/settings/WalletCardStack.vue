<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import AppIcon from '@/components/ui/AppIcon.vue';
import WorkspaceSticker from '@/components/ui/WorkspaceSticker.vue';
import type { PaperStyle } from '@/stores/preferences';

export type SettingsCardKey = 'profile' | 'space' | 'preferences';

const props = defineProps<{
  activeCard: SettingsCardKey;
  reducedMotion: boolean;
  displayName: string;
  bio: string;
  email: string;
  avatarUrl: string | null;
  avatarColor: string;
  workspaceName: string;
  workspaceDescription?: string;
  workspaceSlug: string;
  workspaceId: string;
  memberCount: number;
  pendingInviteCount?: number;
  roleLabel: string;
  paperStyle: PaperStyle;
}>();

const emit = defineEmits<{
  select: [card: SettingsCardKey];
  copy: [text: string, label: string];
}>();

const flippedCard = ref<SettingsCardKey | null>(null);

watch(
  () => props.activeCard,
  () => {
    flippedCard.value = null;
  },
);

const CARD_ORDER: SettingsCardKey[] = ['profile', 'space', 'preferences'];

const spaceSubtitle = computed(() => {
  const desc = (props.workspaceDescription ?? '').trim();
  if (desc) return desc;
  if ((props.pendingInviteCount ?? 0) > 0) return `${props.pendingInviteCount} 条待接受邀请`;
  return '暂无空间简介';
});

const userInitial = computed(() => props.displayName.trim().slice(0, 1).toUpperCase() || 'U');

const orderedCards = computed(() => {
  const rest = CARD_ORDER.filter((key) => key !== props.activeCard);
  return [props.activeCard, ...rest];
});

function stackIndex(key: SettingsCardKey): number {
  return orderedCards.value.indexOf(key);
}

function cardLabel(key: SettingsCardKey): string {
  if (key === 'profile') return '个人';
  if (key === 'space') return '空间';
  return '偏好与安全';
}

function toggleFlip(key: SettingsCardKey) {
  if (props.activeCard !== key) return;
  flippedCard.value = flippedCard.value === key ? null : key;
}

defineExpose({
  flipActive: () => toggleFlip(props.activeCard),
});
</script>

<template>
  <aside class="wallet-stack-wrap" aria-label="设置卡片导航">
    <div class="wallet-stack" :class="{ 'wallet-stack--reduced': reducedMotion }">
      <div
        v-for="key in CARD_ORDER"
        :key="key"
        class="wallet-slot"
        :class="[
          `wallet-slot--${stackIndex(key)}`,
          {
            'wallet-slot--active': activeCard === key,
            'wallet-slot--flipped': flippedCard === key,
          },
        ]"
        :role="activeCard === key ? 'region' : 'button'"
        :tabindex="activeCard === key ? -1 : 0"
        :aria-label="activeCard === key ? `${cardLabel(key)} 卡片` : `切换到 ${cardLabel(key)}`"
        @click="activeCard !== key && emit('select', key)"
        @keydown.enter.prevent="activeCard !== key && emit('select', key)"
        @keydown.space.prevent="activeCard !== key && emit('select', key)"
      >
        <div class="wallet-card-inner">
          <!-- 正面 -->
          <div class="wallet-card wallet-card--front" :class="`wallet-card--${key}`">
            <div class="wallet-card__top">
              <span class="wallet-card__eyebrow">{{ cardLabel(key) }}</span>
              <span v-if="key === 'profile'" class="wallet-role-chip">
                {{ roleLabel }}
              </span>
              <span v-else-if="key === 'space'" class="wallet-role-chip">
                {{ memberCount }} 人
              </span>
              <span v-else class="wallet-role-chip">
                {{ paperStyle === 'dots' ? '暖白点阵' : '柔和纯白' }}
              </span>
            </div>

            <!-- Card 1: 个人 -->
            <div v-if="key === 'profile'" class="wallet-card__body">
              <div
                class="wallet-avatar"
                :style="!avatarUrl ? { backgroundColor: avatarColor, color: '#18181b' } : undefined"
              >
                <img
                  v-if="avatarUrl"
                  :src="avatarUrl"
                  :alt="displayName"
                  class="wallet-avatar__img"
                />
                <template v-else>{{ userInitial }}</template>
              </div>
              <div class="wallet-card__copy">
                <strong class="wallet-card__title">{{ displayName || '未命名成员' }}</strong>
                <p class="wallet-card__desc">{{ bio || '暂无个人简介' }}</p>
              </div>
            </div>

            <!-- Card 2: 空间 -->
            <div v-else-if="key === 'space'" class="wallet-card__body">
              <WorkspaceSticker :seed="workspaceId || workspaceSlug" :size="44" :radius="14" />
              <div class="wallet-card__copy">
                <strong class="wallet-card__title">{{ workspaceName || '当前空间' }}</strong>
                <p class="wallet-card__desc">{{ spaceSubtitle }}</p>
              </div>
            </div>

            <!-- Card 3: 偏好与安全 -->
            <div v-else class="wallet-card__body">
              <div class="pref-card-badge" aria-hidden="true">
                <AppIcon name="sliders" :size="19" />
              </div>
              <div class="wallet-card__copy">
                <strong class="wallet-card__title">界面与账号</strong>
                <p class="wallet-card__desc">{{ email || '未读取邮箱' }}</p>
              </div>
            </div>

            <button
              v-if="activeCard === key"
              type="button"
              class="wallet-flip-btn"
              title="翻转查看背面信息 (F)"
              aria-label="翻转卡片"
              @click.stop="toggleFlip(key)"
            >
              <AppIcon name="refresh" :size="13" />
            </button>
          </div>

          <!-- 背面 -->
          <div class="wallet-card wallet-card--back">
            <div class="wallet-card__top">
              <span class="wallet-card__eyebrow">{{ cardLabel(key) }} · 背面</span>
              <button
                type="button"
                class="wallet-flip-btn wallet-flip-btn--inline"
                title="翻回正面 (F)"
                aria-label="翻回正面"
                @click.stop="toggleFlip(key)"
              >
                <AppIcon name="refresh" :size="13" />
              </button>
            </div>

            <div v-if="key === 'profile'" class="wallet-back-content">
              <span class="wallet-back-label">登录邮箱</span>
              <div class="wallet-back-row">
                <span class="wallet-back-value">{{ email }}</span>
                <button
                  type="button"
                  class="wallet-back-copy"
                  @click.stop="emit('copy', email, '邮箱')"
                >
                  复制
                </button>
              </div>
            </div>

            <div v-else-if="key === 'space'" class="wallet-back-content">
              <div class="wallet-back-group">
                <span class="wallet-back-label">空间标识（Slug）</span>
                <div class="wallet-back-row">
                  <span class="wallet-back-value mono">{{ workspaceSlug || '—' }}</span>
                  <button
                    type="button"
                    class="wallet-back-copy"
                    @click.stop="emit('copy', workspaceSlug, '空间 Slug')"
                  >
                    复制
                  </button>
                </div>
              </div>
              <div class="wallet-back-group">
                <span class="wallet-back-label">空间 ID</span>
                <div class="wallet-back-row">
                  <span class="wallet-back-value mono">{{ workspaceId || '—' }}</span>
                  <button
                    type="button"
                    class="wallet-back-copy"
                    @click.stop="emit('copy', workspaceId, '空间 ID')"
                  >
                    复制
                  </button>
                </div>
              </div>
            </div>

            <div v-else class="wallet-back-content">
              <span class="wallet-back-label">快捷操作</span>
              <div class="wallet-shortcut-list">
                <div class="wallet-shortcut-row">
                  <span>切换卡片</span>
                  <kbd class="wallet-kbd">1 / 2 / 3</kbd>
                </div>
                <div class="wallet-shortcut-row">
                  <span>翻转当前卡</span>
                  <kbd class="wallet-kbd">F</kbd>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="wallet-hints" aria-label="快速切换卡片">
      <button
        v-for="(key, idx) in CARD_ORDER"
        :key="key"
        type="button"
        class="wallet-hint-btn"
        :class="{ 'wallet-hint-btn--active': activeCard === key }"
        :title="`快捷键 ${idx + 1}`"
        @click="emit('select', key)"
      >
        {{ cardLabel(key) }}
      </button>
    </div>
  </aside>
</template>

<style scoped>
.wallet-stack-wrap {
  display: flex;
  flex-direction: column;
  gap: 18px;
  width: 100%;
  max-width: 340px;
}

.wallet-stack {
  position: relative;
  height: 320px;
  perspective: 1100px;
}

.wallet-slot {
  position: absolute;
  left: 0;
  right: 0;
  height: 228px;
  border-radius: 0;
  filter: var(--paper-drop-md);
  transform-origin: top center;
  transition:
    transform 320ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 240ms ease,
    filter 200ms ease;
  cursor: pointer;
  outline: none;
}

.wallet-slot:focus-visible {
  box-shadow: 0 0 0 3px rgba(24, 24, 27, 0.16);
}

/* Apple Wallet 向上露出标题耳：transform-origin: top center 保证缩放不挤压卡耳文字 */
.wallet-slot--2 {
  top: 0;
  z-index: 1;
  transform: translateY(0) scale(0.94);
  opacity: 0.96;
}

.wallet-slot--1 {
  top: 0;
  z-index: 2;
  transform: translateY(44px) scale(0.97);
  opacity: 0.98;
}

.wallet-slot--0 {
  top: 0;
  z-index: 3;
  transform: translateY(88px) scale(1);
  cursor: default;
}

.wallet-slot--2:hover {
  transform: translateY(-4px) scale(0.945);
}

.wallet-slot--1:hover {
  transform: translateY(40px) scale(0.975);
}

.wallet-card-inner {
  position: relative;
  width: 100%;
  height: 100%;
  transform-style: preserve-3d;
  transition: transform 360ms cubic-bezier(0.22, 1, 0.36, 1);
}

.wallet-slot--flipped .wallet-card-inner {
  transform: rotateY(180deg);
}

.wallet-stack--reduced .wallet-slot,
.wallet-stack--reduced .wallet-card-inner {
  transition: none !important;
}

.wallet-stack--reduced .wallet-slot--flipped .wallet-card-inner {
  transform: none;
}

.wallet-stack--reduced .wallet-slot--flipped .wallet-card--front {
  display: none;
}

.wallet-stack--reduced .wallet-slot--flipped .wallet-card--back {
  transform: none;
  display: flex;
}

.wallet-card {
  position: absolute;
  inset: 0;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 14px 22px 22px;
  border-radius: 0;
  border: 0;
  background-color: var(--paper-sheet-bg, #faf8f3);
  clip-path: var(--clip-torn-card);
  box-shadow: none;
  backface-visibility: hidden;
  -webkit-backface-visibility: hidden;
  overflow: hidden;
}

.wallet-card::before {
  content: '';
  position: absolute;
  inset: 0;
  background-image: var(--paper-texture-url);
  background-size: 360px 360px;
  mix-blend-mode: multiply;
  opacity: 0.4;
  pointer-events: none;
  z-index: 0;
}

.wallet-card > * {
  position: relative;
  z-index: 1;
}

.wallet-card--space {
  background-color: #f6f2e8;
}

.wallet-card--preferences {
  background-color: #f1ede3;
}

.wallet-card--back {
  transform: rotateY(180deg);
  background-color: var(--paper-sheet-bg, #faf8f3);
}

.wallet-card__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 26px;
  line-height: 1.3;
}

.wallet-card__eyebrow {
  font-size: 12px;
  font-weight: 600;
  color: #71717a;
  letter-spacing: 0.01em;
}

.wallet-role-chip {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  background: rgba(24, 24, 27, 0.055);
  color: #52525b;
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}

.wallet-card__body {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
  margin: auto 0;
  padding: 6px 0;
}

.wallet-avatar {
  width: 44px;
  height: 44px;
  border-radius: 999px;
  background: #eef2ff;
  color: #18181b;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 17px;
  font-weight: 600;
  overflow: hidden;
  flex-shrink: 0;
  box-shadow: inset 0 0 0 1px rgba(24, 24, 27, 0.06);
}

.wallet-avatar__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.wallet-space-badge {
  width: 44px;
  height: 44px;
  border-radius: 15px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 16px;
  font-weight: 600;
  flex-shrink: 0;
  box-shadow: inset 0 0 0 1px rgba(24, 24, 27, 0.06);
}

.pref-card-badge {
  width: 44px;
  height: 44px;
  border-radius: 999px;
  background: #f4f4f5;
  color: #18181b;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.wallet-card__copy {
  min-width: 0;
  flex: 1;
}

.wallet-card__title {
  display: block;
  font-size: 17px;
  font-weight: 700;
  color: #18181b;
  letter-spacing: -0.02em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wallet-card__desc {
  margin: 3px 0 0;
  font-size: 12px;
  color: #71717a;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wallet-flip-btn {
  position: absolute;
  right: 16px;
  bottom: 16px;
  width: 28px;
  height: 28px;
  border: 1px solid rgba(24, 24, 27, 0.08);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.9);
  color: #71717a;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    color 140ms ease,
    background-color 140ms ease,
    border-color 140ms ease;
}

.wallet-flip-btn:hover {
  color: #18181b;
  background: #f4f4f5;
  border-color: rgba(24, 24, 27, 0.16);
}

.wallet-flip-btn--inline {
  position: static;
}

.wallet-back-content {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: auto;
  padding-bottom: 6px;
}

.wallet-back-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.wallet-back-label {
  font-size: 11.5px;
  font-weight: 500;
  color: #71717a;
}

.wallet-back-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.wallet-back-value {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
  color: #18181b;
}

.wallet-back-copy {
  height: 26px;
  padding: 0 10px;
  border: 1px solid rgba(24, 24, 27, 0.12);
  border-radius: 999px;
  background: #ffffff;
  color: #18181b;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  flex-shrink: 0;
}

.wallet-back-copy:hover {
  background: #f4f4f5;
}

.wallet-shortcut-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.wallet-shortcut-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12.5px;
  color: #52525b;
}

.wallet-kbd {
  padding: 2px 7px;
  border-radius: 6px;
  background: #f4f4f5;
  border: 1px solid #e4e4e7;
  font-family: var(--af-font-mono, monospace);
  font-size: 11px;
  font-weight: 600;
  color: #18181b;
}

.wallet-hints {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 4px;
}

.wallet-hint-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 28px;
  padding: 0 12px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #71717a;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.wallet-hint-btn:hover {
  background: rgba(24, 24, 27, 0.05);
  color: #18181b;
}

.wallet-hint-btn--active {
  background: rgba(24, 24, 27, 0.07);
  color: #18181b;
  font-weight: 600;
}
</style>
