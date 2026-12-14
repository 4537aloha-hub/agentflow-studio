<template>
  <main class="auth-page">
    <section class="auth-shell" aria-label="AgentFlow Studio 身份验证">
      <RouterLink class="auth-brand" to="/" aria-label="AgentFlow Studio 工作台">
        <span class="auth-brand__mark" aria-hidden="true">AF</span>
        <span>AgentFlow Studio</span>
      </RouterLink>
      <slot />
      <p class="auth-shell__footer">登录状态由服务端校验，浏览器不会保存访问令牌。</p>
    </section>
  </main>
</template>
