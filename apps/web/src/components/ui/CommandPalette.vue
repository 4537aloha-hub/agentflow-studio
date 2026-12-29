<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import AppIcon from './AppIcon.vue';
import type { AppIconName } from './AppIcon.vue';
import { useSystemHealthStore } from '@/stores/system-health';
import { useWorkspaceStore } from '@/stores/workspaces';

const open = defineModel<boolean>('open', { default: false });

const router = useRouter();
const health = useSystemHealthStore();
const workspaces = useWorkspaceStore();

const query = ref('');
const activeIndex = ref(0);
const searchInput = ref<HTMLInputElement | null>(null);
const itemRefs = ref<Array<HTMLElement | null>>([]);

const isMac =
  typeof navigator !== 'undefined' &&
  /Mac|iPod|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
const shortcutHint = isMac ? '⌘K' : 'Ctrl+K';

type CommandGroup = '导航' | '设置' | '工作空间' | '操作';

interface CommandAction {
  id: string;
  group: CommandGroup;
  title: string;
  keywords: string[];
  icon: AppIconName;
  typeHint?: string;
  run: () => void | Promise<void>;
}

const isSearching = computed(() => query.value.trim().length > 0);

const commands = computed<CommandAction[]>(() => {
  const base: CommandAction[] = [
    {
      id: 'nav-studio',
      group: '导航',
      title: '工作室',
      keywords: ['home', 'studio', 'dashboard', 'workflow', '工作台', '工作流', '画布', '总览'],
      icon: 'canvas',
      run: () => void router.push({ name: 'dashboard' }),
    },
    {
      id: 'nav-knowledge',
      group: '导航',
      title: '知识库',
      keywords: ['knowledge', 'dataset', 'rag', '文档', '向量', '召回'],
      icon: 'knowledge',
      run: () => void router.push({ name: 'knowledge-list' }),
    },
    {
      id: 'nav-models',
      group: '导航',
      title: '模型供应商',
      keywords: ['model', 'llm', 'provider', '模型', '供应商', 'api key'],
      icon: 'models',
      run: () => void router.push({ name: 'models' }),
    },
    {
      id: 'nav-tools',
      group: '导航',
      title: 'MCP 与工具',
      keywords: ['mcp', 'tools', 'approval', '工具', '审批'],
      icon: 'tools',
      run: () => void router.push({ name: 'tools-mcp' }),
    },
    {
      id: 'nav-agent',
      group: '导航',
      title: '对话调试',
      keywords: ['agent', 'chat', '对话', '调试', '会话'],
      icon: 'agent',
      run: () => void router.push({ name: 'agent-workbench' }),
    },
    {
      id: 'nav-runs',
      group: '导航',
      title: '运行记录',
      keywords: ['run', 'debug', 'trace', 'history', '运行', '日志', '快照'],
      icon: 'runs',
      run: () => void router.push({ name: 'run-debug' }),
    },
    {
      id: 'nav-analytics',
      group: '导航',
      title: '运行分析',
      keywords: ['analytics', 'metrics', 'cost', 'token', '分析', '统计', '耗时'],
      icon: 'analytics',
      run: () => void router.push({ name: 'analytics' }),
    },
    {
      id: 'set-profile',
      group: '设置',
      title: '个人资料',
      keywords: ['profile', 'avatar', 'name', 'bio', '个人', '头像', '昵称', '简介'],
      icon: 'user',
      typeHint: '设置',
      run: () => void router.push({ path: '/settings', query: { card: 'profile' } }),
    },
    {
      id: 'set-space',
      group: '设置',
      title: '工作空间',
      keywords: ['workspace', 'members', 'invite', '空间', '成员', '邀请', '权限'],
      icon: 'workspace',
      typeHint: '设置',
      run: () => void router.push({ path: '/settings', query: { card: 'space' } }),
    },
    {
      id: 'set-preferences',
      group: '设置',
      title: '偏好与安全',
      keywords: ['preferences', 'security', 'password', 'theme', '偏好', '安全', '密码', '点阵'],
      icon: 'sliders',
      typeHint: '设置',
      run: () => void router.push({ path: '/settings', query: { card: 'preferences' } }),
    },
    {
      id: 'act-refresh-health',
      group: '操作',
      title: '刷新健康检查',
      keywords: ['health', 'refresh', 'check', 'status', '健康', '检查', '刷新'],
      icon: 'pulse',
      run: () => void health.refresh(),
    },
  ];

  const switchItems: CommandAction[] = workspaces.workspaces
    .filter((ws) => ws.id !== workspaces.currentWorkspaceId)
    .map((ws) => ({
      id: `ws-${ws.id}`,
      group: '工作空间',
      title: ws.name,
      keywords: ['switch', 'workspace', '切换', ws.slug, ws.name],
      icon: 'workspace',
      typeHint: '切换',
      run: () => {
        workspaces.select(ws.id);
        const routeName = String(router.currentRoute.value.name ?? '');
        if (
          routeName === 'workflow-editor' ||
          routeName === 'workflow-versions' ||
          routeName === 'workflow-detail'
        ) {
          void router.push({ name: 'dashboard' });
        } else if (routeName === 'knowledge-detail') {
          void router.push({ name: 'knowledge-list' });
        } else if (routeName === 'application-detail') {
          void router.push({ name: 'applications' });
        }
      },
    }));

  const navAndSettings = base.filter((item) => item.group !== '操作');
  const actions = base.filter((item) => item.group === '操作');
  return [...navAndSettings, ...switchItems, ...actions];
});

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return commands.value;
  return commands.value.filter((cmd) => {
    const haystack = [cmd.title, cmd.group, ...cmd.keywords].join(' ').toLowerCase();
    return haystack.includes(q);
  });
});

interface GroupedSection {
  group: CommandGroup;
  items: Array<{ item: CommandAction; flatIndex: number }>;
}

const groupedSections = computed<GroupedSection[]>(() => {
  const order: CommandGroup[] = ['导航', '设置', '工作空间', '操作'];
  const map = new Map<CommandGroup, Array<{ item: CommandAction; flatIndex: number }>>();
  filtered.value.forEach((item, flatIndex) => {
    const bucket = map.get(item.group) ?? [];
    bucket.push({ item, flatIndex });
    map.set(item.group, bucket);
  });
  return order
    .map((group) => ({ group, items: map.get(group) ?? [] }))
    .filter((section) => section.items.length > 0);
});

watch(open, (isOpen) => {
  if (isOpen) {
    query.value = '';
    activeIndex.value = 0;
    itemRefs.value = [];
    void nextTick(() => searchInput.value?.focus());
  } else {
    query.value = '';
    activeIndex.value = 0;
  }
});

watch(filtered, (list) => {
  if (activeIndex.value >= list.length) activeIndex.value = 0;
});

function setItemRef(index: number, el: unknown) {
  itemRefs.value[index] = el instanceof HTMLElement ? el : null;
}

function scrollActiveIntoView() {
  void nextTick(() => {
    itemRefs.value[activeIndex.value]?.scrollIntoView({ block: 'nearest' });
  });
}

function execute(action: CommandAction | undefined) {
  if (!action) return;
  open.value = false;
  void action.run();
}

function handleGlobalKeydown(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    open.value = !open.value;
    return;
  }
  if (!open.value) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    open.value = false;
  } else if (event.key === 'ArrowDown') {
    event.preventDefault();
    if (filtered.value.length) {
      activeIndex.value = (activeIndex.value + 1) % filtered.value.length;
      scrollActiveIntoView();
    }
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    if (filtered.value.length) {
      activeIndex.value = (activeIndex.value - 1 + filtered.value.length) % filtered.value.length;
      scrollActiveIntoView();
    }
  } else if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    execute(filtered.value[activeIndex.value]);
  }
}

onMounted(() => window.addEventListener('keydown', handleGlobalKeydown));
onUnmounted(() => window.removeEventListener('keydown', handleGlobalKeydown));
</script>

<template>
  <Teleport to="body">
    <Transition name="cmd-fade">
      <div
        v-if="open"
        class="cmd-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label="全局命令面板"
        @click.self="open = false"
      >
        <div class="cmd-panel-wrap torn-panel-wrap">
          <div class="cmd-panel torn-panel">
            <div class="cmd-search">
              <AppIcon name="search" :size="16" class="cmd-search__icon" />
              <input
                ref="searchInput"
                v-model="query"
                type="text"
                class="cmd-search__input"
                placeholder="搜索页面、设置或操作..."
                aria-label="搜索命令面板"
                autocomplete="off"
              />
              <kbd class="cmd-esc">ESC</kbd>
            </div>

            <div class="cmd-list" role="listbox">
              <div v-if="!filtered.length" class="cmd-empty">未找到相关页面或操作</div>

              <template v-else>
                <div
                  v-for="(section, sectionIdx) in groupedSections"
                  :key="section.group"
                  class="cmd-group"
                >
                  <div
                    class="cmd-group__label"
                    :class="{ 'cmd-group__label--first': sectionIdx === 0 }"
                  >
                    {{ section.group }}
                  </div>
                  <button
                    v-for="{ item, flatIndex } in section.items"
                    :key="item.id"
                    :ref="(el) => setItemRef(flatIndex, el)"
                    type="button"
                    class="cmd-item"
                    :class="{ 'is-active': flatIndex === activeIndex }"
                    role="option"
                    :aria-selected="flatIndex === activeIndex"
                    @mouseenter="activeIndex = flatIndex"
                    @click="execute(item)"
                  >
                    <AppIcon :name="item.icon" :size="16" class="cmd-item__icon" />
                    <span class="cmd-item__title">{{ item.title }}</span>
                    <span v-if="isSearching && item.typeHint" class="cmd-item__hint">
                      {{ item.typeHint }}
                    </span>
                    <AppIcon
                      v-if="flatIndex === activeIndex"
                      name="corner-down-left"
                      :size="14"
                      class="cmd-item__enter"
                    />
                  </button>
                </div>
              </template>
            </div>

            <footer class="cmd-footer">
              <div class="cmd-footer__left">
                <span><kbd class="cmd-kbd">↑↓</kbd> 切换</span>
                <span><kbd class="cmd-kbd">↵</kbd> 打开</span>
              </div>
              <kbd class="cmd-kbd">{{ shortcutHint }}</kbd>
            </footer>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.cmd-backdrop {
  position: fixed;
  inset: 0;
  z-index: 120;
  display: grid;
  place-items: start center;
  padding: min(14vh, 110px) 16px 24px;
  background: rgba(35, 33, 30, 0.24);
  backdrop-filter: blur(4px);
}

.cmd-panel-wrap {
  width: min(568px, calc(100vw - 32px));
}

.cmd-panel {
  width: 100%;
  background-color: var(--paper-sheet-bg, #faf8f3);
  overflow: hidden;
}

.cmd-search {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 54px;
  padding: 0 20px;
  border-bottom: 1px dashed rgba(35, 33, 30, 0.14);
}

.cmd-search__icon {
  color: #a1a1aa;
  flex-shrink: 0;
}

.cmd-search__input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  color: #18181b;
  font-size: 14.5px;
  font-family: inherit;
}

.cmd-search__input::placeholder {
  color: #a1a1aa;
}

.cmd-esc {
  flex-shrink: 0;
  font-family: inherit;
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  padding: 3px 6px;
  border-radius: 6px;
  background: rgba(24, 24, 27, 0.045);
  border: 1px solid rgba(24, 24, 27, 0.07);
  color: #71717a;
}

.cmd-list {
  max-height: 360px;
  overflow-y: auto;
  padding: 6px 8px 8px;
  scrollbar-width: thin;
  scrollbar-color: rgba(24, 24, 27, 0.16) transparent;
}

.cmd-list::-webkit-scrollbar {
  width: 5px;
}

.cmd-list::-webkit-scrollbar-button {
  display: none;
}

.cmd-list::-webkit-scrollbar-track {
  background: transparent;
}

.cmd-list::-webkit-scrollbar-thumb {
  background: rgba(24, 24, 27, 0.14);
  border-radius: 999px;
}

.cmd-list::-webkit-scrollbar-thumb:hover {
  background: rgba(24, 24, 27, 0.24);
}

.cmd-empty {
  padding: 32px 16px;
  text-align: center;
  color: #a1a1aa;
  font-size: 13px;
}

.cmd-group__label {
  padding: 10px 10px 4px;
  font-size: 11px;
  font-weight: 500;
  color: #a1a1aa;
  letter-spacing: 0.02em;
}

.cmd-group__label--first {
  padding-top: 6px;
}

.cmd-item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  height: 40px;
  padding: 0 12px;
  border: none;
  clip-path: var(--clip-torn-btn);
  background: transparent;
  color: var(--paper-ink-secondary, #4a4640);
  text-align: left;
  cursor: pointer;
  transition: background-color 110ms ease;
}

.cmd-item.is-active {
  background: rgba(35, 33, 30, 0.085);
  color: var(--paper-ink, #23211e);
}

.cmd-item__icon {
  color: var(--paper-ink-muted, #6c665d);
  flex-shrink: 0;
}

.cmd-item.is-active .cmd-item__icon {
  color: var(--paper-ink, #23211e);
}

.cmd-item__title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13.5px;
  font-weight: 500;
}

.cmd-item__hint {
  flex-shrink: 0;
  font-size: 11.5px;
  color: #a1a1aa;
}

.cmd-item__enter {
  flex-shrink: 0;
  color: #71717a;
}

.cmd-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 38px;
  padding: 0 20px;
  border-top: 1px dashed rgba(35, 33, 30, 0.12);
  background: rgba(240, 236, 227, 0.65);
  font-size: 11.5px;
  color: var(--paper-ink-muted, #6c665d);
}

.cmd-footer__left {
  display: flex;
  align-items: center;
  gap: 14px;
}

.cmd-footer__left span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.cmd-kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 1.5px 5px;
  border-radius: 5px;
  background: rgba(24, 24, 27, 0.045);
  border: 1px solid rgba(24, 24, 27, 0.08);
  color: #52525b;
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 500;
  line-height: 1.2;
}

.cmd-fade-enter-active,
.cmd-fade-leave-active {
  transition: opacity 150ms ease;
}

.cmd-fade-enter-active .cmd-panel,
.cmd-fade-leave-active .cmd-panel {
  transition:
    transform 180ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 150ms ease;
}

.cmd-fade-enter-from,
.cmd-fade-leave-to {
  opacity: 0;
}

.cmd-fade-enter-from .cmd-panel,
.cmd-fade-leave-to .cmd-panel {
  opacity: 0;
  transform: translateY(-6px) scale(0.985);
}
</style>
