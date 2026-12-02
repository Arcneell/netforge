import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n } from '@/i18n'
import { ApiError, authApi } from '@/api'
import { useAuthStore } from '@/stores/auth'
import { stubMatchMedia } from '@/test/viewHarness'
import App from './App.vue'

// Keep the guarded admin route from firing real API calls once it is allowed through.
vi.mock('@/views/forms/SubnetFormView.vue', () => ({ default: { template: '<div />' } }))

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

describe('App retry re-runs the router guard (real router)', () => {
  async function outageThenRetry(role: 'admin' | 'viewer') {
    const { router } = await import('@/router')
    const pinia = createPinia()
    setActivePinia(pinia)
    vi.spyOn(authApi, 'me')
      .mockRejectedValueOnce(new ApiError(502, 'BAD_GATEWAY', 'down'))
      .mockResolvedValueOnce({ id: 1, role } as never)
    await router.push('/login')
    await router.push('/subnets/new') // guard lets it through while backend is down
    await router.isReady()
    const wrapper = mount(App, { global: { plugins: [pinia, i18n, router] } })
    await vi.waitFor(() => expect(useAuthStore().status).toBe('error'))
    expect(router.currentRoute.value.path).toBe('/subnets/new')
    // Resolves once the forced re-navigation (and any guard redirect) has
    // finished, lazy route components included — a fixed sleep was flaky in CI.
    const settled = new Promise<void>((resolve) => {
      const off = router.afterEach(() => {
        off()
        resolve()
      })
    })
    await wrapper.find('[data-test="auth-retry"]').trigger('click')
    await vi.waitFor(() => expect(useAuthStore().status).not.toBe('error'))
    await settled
    await flushPromises()
    const path = router.currentRoute.value.path
    wrapper.unmount() // vue-router resets currentRoute on unmount
    return path
  }

  it('viewer retrying on a minRole admin route ends on /403', async () => {
    const path = await outageThenRetry('viewer')
    expect(path).toBe('/403')
  })

  it('admin retrying on a minRole admin route stays on it', async () => {
    const path = await outageThenRetry('admin')
    expect(path).toBe('/subnets/new')
  })
})
