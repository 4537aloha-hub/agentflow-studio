<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';

const scrolled = ref(false);

function handleScroll() {
  scrolled.value = window.scrollY > 12;
}

function scrollToSection(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
}

onMounted(() => {
  handleScroll();
  window.addEventListener('scroll', handleScroll, { passive: true });
});

onUnmounted(() => {
  window.removeEventListener('scroll', handleScroll);
});
</script>

<template>
  <header class="landing-header" :class="{ 'landing-header--scrolled': scrolled }">
    <div class="landing-header__shell">
      <div class="landing-header__bar-wrap torn-bar-wrap">
        <div class="landing-header__inner torn-bar">
          <RouterLink to="/landing" class="landing-brand" aria-label="AgentFlow Studio 首页">
            <svg
              class="landing-brand__logo"
              width="28"
              height="28"
              viewBox="0 0 28 28"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
            >
              <rect width="28" height="28" rx="6" fill="#23211E" />
              <path
                d="M8.5 19.5V11.5C8.5 9.84315 9.84315 8.5 11.5 8.5H15.5"
                stroke="#FAF8F3"
                stroke-width="2.2"
                stroke-linecap="round"
              />
              <path
                d="M19.5 8.5V16.5C19.5 18.1569 18.1569 19.5 16.5 19.5H12.5"
                stroke="#FAF8F3"
                stroke-width="2.2"
                stroke-linecap="round"
                stroke-opacity="0.4"
              />
              <circle cx="19.5" cy="8.5" r="2.25" fill="#FAF8F3" />
              <circle cx="8.5" cy="19.5" r="2.25" fill="#FAF8F3" />
            </svg>
            <span class="landing-brand__name">AgentFlow Studio</span>
          </RouterLink>

          <nav class="landing-nav" aria-label="页面导航">
            <a
              href="#workflow"
              class="landing-nav__link"
              @click.prevent="scrollToSection('workflow')"
            >
              工作流
            </a>
            <a
              href="#capabilities"
              class="landing-nav__link"
              @click.prevent="scrollToSection('capabilities')"
            >
              能力
            </a>
            <a
              href="#templates"
              class="landing-nav__link"
              @click.prevent="scrollToSection('templates')"
            >
              模板
            </a>
          </nav>

          <div class="landing-header__actions">
            <RouterLink to="/login" class="landing-header__login">登录</RouterLink>
            <span class="torn-btn-wrap">
              <RouterLink to="/" class="landing-header__cta torn-btn">进入工作室</RouterLink>
            </span>
          </div>
        </div>
      </div>
    </div>
  </header>
</template>

<style scoped>
.landing-header {
  position: sticky;
  top: 0;
  z-index: 40;
  padding: 12px 24px 6px;
  background: linear-gradient(180deg, rgba(232, 229, 222, 0.92) 0%, rgba(232, 229, 222, 0) 100%);
  pointer-events: none;
}

.landing-header__shell {
  max-width: 1120px;
  margin: 0 auto;
  pointer-events: auto;
}

.landing-header__bar-wrap {
  width: 100%;
}

.landing-header--scrolled .landing-header__bar-wrap {
  filter: var(--paper-drop-lg);
}

.landing-header__inner {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  height: 58px;
  padding: 0 22px;
  background-color: var(--paper-sheet-bg, #faf8f3);
}

.landing-brand {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  text-decoration: none;
  color: var(--paper-ink, #23211e);
  justify-self: start;
}

.landing-brand__logo {
  display: block;
  width: 28px;
  height: 28px;
  flex-shrink: 0;
}

.landing-brand__name {
  font-size: 14.5px;
  font-weight: 700;
  letter-spacing: -0.02em;
  white-space: nowrap;
}

.landing-nav {
  display: inline-flex;
  align-items: center;
  gap: 28px;
}

.landing-nav__link {
  font-size: 13.5px;
  font-weight: 500;
  color: var(--paper-ink-muted, #6c665d);
  text-decoration: none;
  transition: color 140ms ease;
}

.landing-nav__link:hover {
  color: var(--paper-ink, #23211e);
}

.landing-header__actions {
  justify-self: end;
  display: inline-flex;
  align-items: center;
  gap: 16px;
}

.landing-header__login {
  font-size: 13.5px;
  font-weight: 500;
  color: var(--paper-ink-muted, #6c665d);
  text-decoration: none;
  white-space: nowrap;
  transition: color 140ms ease;
}

.landing-header__login:hover {
  color: var(--paper-ink, #23211e);
}

.landing-header__cta {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 34px;
  padding: 0 16px;
  background: var(--paper-ink, #23211e);
  color: #faf8f3;
  font-size: 13px;
  font-weight: 600;
  text-decoration: none !important;
  white-space: nowrap;
  transition: background-color 140ms ease;
}

.landing-header__cta:hover {
  background: #35322d;
}

@media (max-width: 680px) {
  .landing-header {
    padding: 10px 14px 4px;
  }

  .landing-nav {
    display: none;
  }

  .landing-header__inner {
    grid-template-columns: 1fr auto;
    padding: 0 14px;
  }
}
</style>
