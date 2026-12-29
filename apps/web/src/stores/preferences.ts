import { ref, watch } from 'vue';
import { defineStore } from 'pinia';

export type PaperStyle = 'dots' | 'plain';

interface StoredPreferences {
  paperStyle: PaperStyle;
  reducedMotion: boolean;
  showShortcutHint: boolean;
}

const STORAGE_KEY = 'agentflow.preferences.v1';

function readStoredPreferences(): StoredPreferences {
  const systemReduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const fallback: StoredPreferences = {
    paperStyle: 'dots',
    reducedMotion: Boolean(systemReduced),
    showShortcutHint: true,
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<StoredPreferences>;
    return {
      paperStyle: parsed.paperStyle === 'plain' ? 'plain' : 'dots',
      reducedMotion:
        typeof parsed.reducedMotion === 'boolean' ? parsed.reducedMotion : fallback.reducedMotion,
      showShortcutHint:
        typeof parsed.showShortcutHint === 'boolean'
          ? parsed.showShortcutHint
          : fallback.showShortcutHint,
    };
  } catch {
    return fallback;
  }
}

export function applyPreferencesToDocument(prefs: StoredPreferences): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-af-paper', prefs.paperStyle);
  root.setAttribute('data-af-reduced-motion', prefs.reducedMotion ? 'true' : 'false');
}

export const usePreferencesStore = defineStore('preferences', () => {
  const initial = readStoredPreferences();
  const paperStyle = ref<PaperStyle>(initial.paperStyle);
  const reducedMotion = ref(initial.reducedMotion);
  const showShortcutHint = ref(initial.showShortcutHint);

  applyPreferencesToDocument(initial);

  watch(
    [paperStyle, reducedMotion, showShortcutHint],
    ([paper, motion, shortcut]) => {
      const next: StoredPreferences = {
        paperStyle: paper,
        reducedMotion: motion,
        showShortcutHint: shortcut,
      };
      applyPreferencesToDocument(next);
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota or private-mode failures.
      }
    },
    { immediate: false },
  );

  function setPaperStyle(value: PaperStyle): void {
    paperStyle.value = value;
  }

  function setReducedMotion(value: boolean): void {
    reducedMotion.value = value;
  }

  function setShowShortcutHint(value: boolean): void {
    showShortcutHint.value = value;
  }

  return {
    paperStyle,
    reducedMotion,
    showShortcutHint,
    setPaperStyle,
    setReducedMotion,
    setShowShortcutHint,
  };
});
