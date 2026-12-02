import type { App } from 'vue'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n } from '@/i18n'
import { useAuthStore } from '@/stores/auth'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { portsApi, switchesApi, vlansApi } from '@/api'
import { __resetIpPanelForTests, useIpPanel } from '@/composables/useIpPanel'
import { settle, serverError, stubMatchMedia } from '@/test/viewHarness'
import SwitchDetailView from './SwitchDetailView.vue'

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  switchesApi: { get: vi.fn() },
  vlansApi: { list: vi.fn() },
  portsApi: { listForSwitch: vi.fn(), portOccupancy: vi.fn() },
}))

async function mountView() {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().user = { role: 'admin' } as never
  const stub = { template: '<div />' }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/switches', name: 'switches', component: stub },
      { path: '/switches/:id', name: 'switch-detail', component: stub },
      { path: '/:pathMatch(.*)*', component: stub },
    ],
  })
  await router.push('/switches/1')
  await router.isReady()
  return { wrapper: mount(SwitchDetailView, { global: { plugins: [pinia, i18n, router] } }) }
}

const page = (items: unknown[]) => ({ items, total: items.length, page: 1, page_size: 200 })

beforeEach(() => {
  stubMatchMedia()
  localStorage.setItem('netforge.switch.tab', JSON.stringify('table'))
  vi.mocked(switchesApi.get).mockResolvedValue({ id: 1, name: 'sw-core', port_count: 2 } as never)
  vi.mocked(vlansApi.list).mockResolvedValue(page([]) as never)
  vi.mocked(portsApi.listForSwitch).mockResolvedValue(
    page([
      { id: 1, switch_id: 1, number: 1, label: 'uplink-x', mode: 'access', admin_status: 'up' },
    ]) as never,
  )
  vi.mocked(portsApi.portOccupancy).mockReset()
  vi.mocked(portsApi.portOccupancy).mockResolvedValue([])
})
enableAutoUnmount(afterEach)
afterEach(() => {
  __resetIpPanelForTests()
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('SwitchDetailView', () => {
  it('survives a failed occupancy load: switch and ports render, no redirect', async () => {
    vi.mocked(portsApi.portOccupancy).mockRejectedValue(serverError())
    const { wrapper } = await mountView()
    const replace = vi.spyOn(wrapper.vm.$router, 'replace')
    await settle()
    expect(replace).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('sw-core')
    expect(wrapper.text()).toContain('uplink-x')
  })

  it('reloads occupancy when the IP panel reports a change', async () => {
    const { wrapper } = await mountView()
    await settle()
    expect(portsApi.portOccupancy).toHaveBeenCalledTimes(1)
    const app = (wrapper.vm.$ as unknown as { appContext: { app: App } }).appContext.app
    app.runWithContext(() => useIpPanel()).notifyChanged()
    await settle()
    expect(portsApi.portOccupancy).toHaveBeenCalledTimes(2)
  })
})
