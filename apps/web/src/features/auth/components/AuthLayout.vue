<template>
  <main class="auth-canvas">
    <div class="auth-container">
      <RouterLink to="/landing" class="auth-brand" aria-label="返回 AgentFlow Studio 首页">
        <svg
          class="auth-brand__logo"
          width="28"
          height="28"
          viewBox="0 0 28 28"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <rect width="28" height="28" rx="8" fill="#18181B" />
          <path
            d="M8.5 19.5V11.5C8.5 9.84315 9.84315 8.5 11.5 8.5H15.5"
            stroke="#FAFAFA"
            stroke-width="2.2"
            stroke-linecap="round"
          />
          <path
            d="M19.5 8.5V16.5C19.5 18.1569 18.1569 19.5 16.5 19.5H12.5"
            stroke="#FAFAFA"
            stroke-width="2.2"
            stroke-linecap="round"
            stroke-opacity="0.4"
          />
          <circle cx="19.5" cy="8.5" r="2.25" fill="#FAFAFA" />
          <circle cx="8.5" cy="19.5" r="2.25" fill="#FAFAFA" />
        </svg>
        <span class="auth-brand__name">AgentFlow Studio</span>
      </RouterLink>

      <div class="auth-card-wrap torn-wrapper">
        <div class="auth-card torn-node-surface">
          <slot />
        </div>
      </div>
    </div>
  </main>
</template>

<style scoped>
.auth-canvas {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 44px 20px;
  box-sizing: border-box;
  background-color: var(--paper-desk-bg, #e8e5de);
  background-image: radial-gradient(
    var(--paper-desk-dot, rgba(58, 53, 46, 0.11)) 1.15px,
    transparent 1.15px
  );
  background-size: 22px 22px;
  background-attachment: fixed;
  color: var(--paper-ink, #23211e);
}

.auth-container {
  width: 100%;
  max-width: 412px;
  display: flex;
  flex-direction: column;
}

.auth-brand {
  align-self: center;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 24px;
  text-decoration: none;
  color: var(--paper-ink, #23211e);
  transition: opacity 140ms ease;
}

.auth-card-wrap {
  width: 100%;
  filter: var(--paper-drop-lg);
}

.auth-card {
  width: 100%;
  padding: 32px 30px 28px;
  box-sizing: border-box;
  background-color: var(--paper-sheet-bg, #faf8f3);
}

.auth-brand:hover {
  opacity: 0.82;
}

.auth-brand__logo {
  display: block;
  width: 28px;
  height: 28px;
  flex-shrink: 0;
}

.auth-brand__name {
  font-size: 15px;
  font-weight: 700;
  letter-spacing: -0.02em;
  white-space: nowrap;
}
</style>
