import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n } from '@/i18n'
import { ApiError, authApi } from '@/api'
import { useAuthStore } from '@/stores/auth'
import { stubMatchMedia } from '@/test/viewHarness'
import App from './App.vue'

beforeEach(() => stubMatchMedia())
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function mountApp() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div data-test="home" />' } },
      { path: '/login', name: 'login', component: { template: '<div data-test="login" />' } },
    ],
  })
  await router.push('/')
  await router.isReady()
  const wrapper = mount(App, { global: { plugins: [pinia, i18n, router] } })
  return { wrapper, router }
}

describe('App', () => {
  it('shows retry screen on error status and retry refetches', async () => {
    const me = vi
      .spyOn(authApi, 'me')
      .mockRejectedValueOnce(new ApiError(502, 'BAD_GATEWAY', 'down'))
      .mockResolvedValueOnce({ id: 1, role: 'admin' } as never)
    const { wrapper } = await mountApp()
    await useAuthStore().fetchMe()
    await flushPromises()
    expect(wrapper.text()).toContain(i18n.global.t('auth.unreachable.title'))
    expect(wrapper.find('[data-test="home"]').exists()).toBe(false)

    await wrapper.find('[data-test="auth-retry"]').trigger('click')
    await flushPromises()
    expect(me).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).not.toContain(i18n.global.t('auth.unreachable.title'))
    expect(wrapper.find('[data-test="home"]').exists()).toBe(true)
  })
})
