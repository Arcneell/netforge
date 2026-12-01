<script setup lang="ts">
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { useAuth } from '@/composables/useAuth'
import { ServerCrash } from '@lucide/vue'
import Spinner from '@/components/ui/Spinner.vue'

const { status, isAuthenticated, consumePostLoginPath, fetchMe } = useAuth()
const { t, locale } = useI18n()
const route = useRoute()
const router = useRouter()

const isBooting = computed(() => status.value === 'loading')
const isUnreachable = computed(() => status.value === 'error')

// Re-ask the backend who we are. On success the app proceeds normally; if the
// answer is now "signed out" the router guard never saw it, so send the visitor
// to /login ourselves when the current route needs a session.
async function retry() {
  await fetchMe()
  if (status.value === 'anonymous' && route.meta.requiresAuth) {
    router.replace({
      path: '/login',
      query: route.fullPath && route.fullPath !== '/' ? { next: route.fullPath } : undefined,
    })
  }
}

watch(
  [() => route.meta.titleKey, locale],
  ([titleKey]) => {
    const appName = t('app.name')
    document.title = titleKey ? `${t(String(titleKey))} · ${appName}` : appName
  },
  { immediate: true },
)

// Honor the post-login `next` path stashed by LoginView before the OAuth dance.
// The backend hard-redirects to "/" after /auth/callback (see backend/app/routers/auth.py),
// so we restore the original destination on the first authenticated render.
watch(isAuthenticated, (auth) => {
  if (!auth) return
  const next = consumePostLoginPath()
  if (next && next !== route.fullPath && next !== '/') {
    router.replace(next)
  }
})
</script>

<template>
  <div v-if="isBooting" class="min-h-screen flex items-center justify-center">
    <Spinner :label="t('auth.loadingSession')" />
  </div>
  <main
    v-else-if="isUnreachable"
    class="min-h-screen flex items-center justify-center px-4 bg-bg text-fg"
  >
    <div
      class="nf-plate-lip w-full max-w-92 bg-plate text-plate-fg border border-plate-border rounded-lg px-6 py-6"
      role="alert"
    >
      <ServerCrash class="w-6 h-6 text-plate-fg-muted" aria-hidden="true" />
      <h1 class="text-lg font-semibold mt-3">{{ t('auth.unreachable.title') }}</h1>
      <p class="text-base text-plate-fg-muted mt-2">{{ t('auth.unreachable.body') }}</p>
      <button
        type="button"
        data-test="auth-retry"
        class="mt-5 w-full inline-flex items-center justify-center gap-2 h-10 px-4 rounded-md bg-primary-600 hover:bg-primary-500 active:translate-y-px text-white text-base font-medium transition-[background-color,transform] duration-150 ease-panel"
        @click="retry"
      >
        {{ t('auth.unreachable.retry') }}
      </button>
    </div>
  </main>
  <RouterView v-else />
</template>
