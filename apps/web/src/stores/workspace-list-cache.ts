import { onBeforeUnmount, ref } from 'vue';

export interface WorkspaceListCacheEntry<T> {
  items: T[];
  total: number;
  loadedAt: number;
}

/** 按 workspaceId 隔离的轻量内存列表缓存（支持 Stale-While-Revalidate 零闪烁切页） */
export function createWorkspaceListCache<T>() {
  const entries = new Map<string, WorkspaceListCacheEntry<T>>();
  return {
    get(workspaceId: string): WorkspaceListCacheEntry<T> | undefined {
      return entries.get(workspaceId);
    },
    set(workspaceId: string, items: T[], total = items.length): void {
      entries.set(workspaceId, { items, total, loadedAt: Date.now() });
    },
    patch(workspaceId: string, updater: (entry: WorkspaceListCacheEntry<T>) => void): void {
      const entry = entries.get(workspaceId);
      if (entry) updater(entry);
    },
    clear(workspaceId?: string): void {
      if (workspaceId) entries.delete(workspaceId);
      else entries.clear();
    },
  };
}

/** 仅当加载超过 delayMs（默认 150ms）时才显示占位加载态，避免快响应下闪烁 */
export function useDelayedLoading(delayMs = 150) {
  const visible = ref(false);
  let timer: ReturnType<typeof setTimeout> | null = null;

  function start() {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      visible.value = true;
    }, delayMs);
  }

  function stop() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    visible.value = false;
  }

  onBeforeUnmount(stop);
  return { visible, start, stop };
}

/** 全局跨路由切页复用的工作空间列表缓存实例 */
export const studioListCache = createWorkspaceListCache<unknown>();
export const datasetListCache = createWorkspaceListCache<unknown>();
export const modelListCache = createWorkspaceListCache<unknown>();
export const mcpOverviewCache = createWorkspaceListCache<unknown>();
