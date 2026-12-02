import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, enableAutoUnmount, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n } from '@/i18n'
import { ApiError } from '@/api'
import { ipsApi } from '@/api'
import type { IpContext } from '@/api/types'
import { useAuthStore } from '@/stores/auth'
import { __resetBreakpointForTests } from '@/composables/useBreakpoint'
import { __resetIpPanelForTests } from '@/composables/useIpPanel'
import { stubViewport } from '@/components/nav/mobileHarness'
import IpPanel from './IpPanel.vue'

enableAutoUnmount(afterEach)
afterEach(() => {
  __resetBreakpointForTests()
  __resetIpPanelForTests()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})
beforeEach(() => stubViewport(false))

function makeCtx(over: Partial<IpContext> = {}): IpContext {
  return {
    ip: {
      id: 5,
      subnet_id: 1,
      address: '10.0.0.5',
      hostname: 'srv-app',
      mac: 'aa:bb:cc:dd:ee:ff',
      device_id: 3,
      status: 'assigned',
      description: 'App server',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-02-01T10:00:00Z',
    },
    subnet: { id: 1, cidr: '10.0.0.0/24', gateway: '10.0.0.1' },
    site: { id: 1, code: 'PAR', name: 'Paris' },
    vlan: { id: 9, vlan_id: 30, name: 'Servers', color: null },
    device: { id: 3, name: 'srv-01' },
    ports: [
      {
        port_id: 11,
        port_number: 2,
        port_label: 'uplink-a',
        switch_id: 4,
        switch_name: 'sw-a',
        port_mode: 'access',
        room: { id: 1, code: 'R1' },
        via: 'ip',
        uplinks: [
          {
            local_port_number: 48,
            remote_switch_id: 8,
            remote_switch_name: 'sw-core',
            remote_port_number: 1,
          },
        ],
      },
    ],
    ...over,
  } as IpContext
}

async function mountPanel(admin: boolean) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().user = { id: 1, role: admin ? 'admin' : 'viewer' } as never
  const stub = { template: '<div />' }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/devices/:id/edit', name: 'device-edit', component: stub },
      { path: '/:p(.*)*', component: stub },
    ],
  })
  await router.push('/x?ip=5')
  await router.isReady()
  mount(IpPanel, { attachTo: document.body, global: { plugins: [pinia, i18n, router] } })
  await flushPromises()
  return router
}

const text = () => document.body.textContent ?? ''

describe('IpPanel view mode', () => {
  it('renders identity and the network path', async () => {
    vi.spyOn(ipsApi, 'context').mockResolvedValue(makeCtx())
    await mountPanel(false)
    expect(text()).toContain('10.0.0.5')
    expect(text()).toContain('srv-app')
    expect(text()).toContain('PAR')
    expect(text()).toContain('R1')
    expect(text()).toContain('30')
    expect(text()).toContain('Servers')
    expect(text()).toContain('sw-a · port 2')
    expect(text()).toContain('sw-core · port 1')
  })

  it('shows "Not connected" without ports', async () => {
    vi.spyOn(ipsApi, 'context').mockResolvedValue(makeCtx({ ports: [] }))
    await mountPanel(false)
    expect(text()).toContain('Not connected')
  })

  const button = (name: string) =>
    Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === name)

  it('hides Edit for viewers', async () => {
    vi.spyOn(ipsApi, 'context').mockResolvedValue(makeCtx())
    await mountPanel(false)
    expect(button('Edit')).toBeUndefined()
  })

  it('shows Edit for admins', async () => {
    vi.spyOn(ipsApi, 'context').mockResolvedValue(makeCtx())
    await mountPanel(true)
    expect(button('Edit')).toBeDefined()
  })

  it('shows not-found on 404 and closes from the close button', async () => {
    vi.spyOn(ipsApi, 'context').mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'nope'))
    const router = await mountPanel(true)
    expect(text()).toContain('This address no longer exists')
    button('Close')!.click()
    await flushPromises()
    expect(router.currentRoute.value.query.ip).toBeUndefined()
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
  })

  it('shows an alert on a non-404 error', async () => {
    vi.spyOn(ipsApi, 'context').mockRejectedValue(new ApiError(500, 'UNKNOWN', 'boom'))
    await mountPanel(true)
    expect(document.body.querySelector('[role="alert"]')).not.toBeNull()
    expect(document.body.querySelector('[data-testid="ip-panel-not-found"]')).toBeNull()
  })
})
