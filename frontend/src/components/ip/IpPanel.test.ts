import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, enableAutoUnmount, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n, setLocale } from '@/i18n'
import { ApiError, devicesApi, ipsApi, portsApi, subnetsApi, switchesApi } from '@/api'
import type { IpContext } from '@/api/types'
import { useAuthStore } from '@/stores/auth'
import { __resetBreakpointForTests } from '@/composables/useBreakpoint'
import { __resetIpPanelForTests, useIpPanel } from '@/composables/useIpPanel'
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

let panel: ReturnType<typeof useIpPanel>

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
  const Host = {
    components: { IpPanel },
    setup() {
      panel = useIpPanel()
      return {}
    },
    template: '<IpPanel />',
  }
  mount(Host, { attachTo: document.body, global: { plugins: [pinia, i18n, router] } })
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

  it('translates the port mode', async () => {
    vi.spyOn(ipsApi, 'context').mockResolvedValue(makeCtx())
    setLocale('fr')
    try {
      await mountPanel(false)
      expect(text()).toContain('mode Accès')
      expect(text()).not.toContain('mode access')
    } finally {
      setLocale('en')
    }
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

describe('IpPanel edit / create', () => {
  const button = (name: string) =>
    Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === name)

  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn()
    const page = (items: unknown[]) => ({ items, total: items.length, page: 1, page_size: 200 })
    vi.spyOn(devicesApi, 'list').mockResolvedValue(page([]) as never)
    vi.spyOn(switchesApi, 'list').mockResolvedValue(page([]) as never)
    vi.spyOn(portsApi, 'portOccupancy').mockResolvedValue([])
    vi.spyOn(subnetsApi, 'list').mockResolvedValue(
      page([{ id: 3, cidr: '10.10.21.0/24' }]) as never,
    )
  })

  async function editMode(admin = true) {
    vi.spyOn(ipsApi, 'context').mockResolvedValue(makeCtx())
    const router = await mountPanel(admin)
    button('Edit')?.click()
    await flushPromises()
    return router
  }

  it('Edit swaps the view for the form with Save / Release / Cancel', async () => {
    await editMode()
    expect(document.body.querySelector('[data-testid="ip-edit-form"]')).not.toBeNull()
    expect(button('Save')).toBeDefined()
    expect(button('Release')).toBeDefined()
    button('Cancel')!.click()
    await flushPromises()
    expect(document.body.querySelector('[data-testid="ip-edit-form"]')).toBeNull()
    expect(button('Edit')).toBeDefined()
  })

  it('Release confirm deletes the record and closes the panel', async () => {
    const del = vi.spyOn(ipsApi, 'delete').mockResolvedValue(undefined)
    const router = await editMode()
    button('Release')!.click()
    await flushPromises()
    expect(document.body.textContent).toContain('Release 10.0.0.5?')
    expect(document.body.textContent).toContain('The record is deleted.')
    // The confirm dialog is the last "Release" button in the DOM (the panel footer has the first).
    const releases = Array.from(document.body.querySelectorAll('button')).filter(
      (b) => b.textContent?.trim() === 'Release',
    )
    releases[releases.length - 1]!.click()
    await flushPromises()
    expect(del).toHaveBeenCalledWith(5)
    expect(router.currentRoute.value.query.ip).toBeUndefined()
  })

  it('Esc on the confirm closes only the confirm, not the panel', async () => {
    const router = await editMode()
    button('Release')!.click()
    await flushPromises()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(document.body.textContent).not.toContain('The record is deleted.')
    expect(document.body.querySelector('[data-testid="ip-edit-form"]')).not.toBeNull()
    expect(router.currentRoute.value.query.ip).toBe('5')
  })

  it('viewers never get the form, even when asked to create', async () => {
    vi.spyOn(ipsApi, 'context').mockResolvedValue(makeCtx())
    await mountPanel(false)
    await panel.openCreate({ subnetId: 3, address: null })
    await flushPromises()
    expect(document.body.querySelector('[data-testid="ip-edit-form"]')).toBeNull()
    expect(button('Save')).toBeUndefined()
    expect(button('Release')).toBeUndefined()
  })

  it('keeps the same dialog mounted when a created IP switches to view mode', async () => {
    vi.spyOn(ipsApi, 'context').mockResolvedValue(makeCtx())
    vi.spyOn(subnetsApi, 'nextFree').mockResolvedValue({ address: '10.10.21.47' })
    await mountPanel(true)
    await panel.openCreate({ subnetId: 3, address: null })
    await flushPromises()
    const dialog = document.body.querySelector('[role="dialog"]')
    expect(dialog).not.toBeNull()
    await panel.openIp(5)
    await flushPromises()
    expect(document.body.querySelector('[role="dialog"]')).toBe(dialog)
    expect(document.body.querySelector('[data-testid="ip-edit-form"]')).toBeNull()
    expect(document.body.textContent).toContain('srv-app')
  })

  it('closes the create sheet on a path change and on Back, not on query changes', async () => {
    vi.spyOn(ipsApi, 'context').mockResolvedValue(makeCtx())
    vi.spyOn(subnetsApi, 'nextFree').mockResolvedValue({ address: '10.10.21.47' })
    const router = await mountPanel(true)
    await router.push('/subnets/1')
    await panel.openCreate({ subnetId: 3, address: null })
    await flushPromises()
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull()
    await router.push({ path: '/subnets/1', query: { status: 'dhcp' } })
    await flushPromises()
    expect(panel.createRequest.value).not.toBeNull()
    await router.push('/subnets/2')
    await flushPromises()
    expect(panel.createRequest.value).toBeNull()
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()

    await panel.openCreate({ subnetId: 3, address: null })
    await flushPromises()
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull()
    router.back()
    await flushPromises()
    expect(panel.createRequest.value).toBeNull()
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
  })

  it('create mode renders the form with only Save / Cancel; Cancel closes', async () => {
    vi.spyOn(ipsApi, 'context').mockResolvedValue(makeCtx())
    vi.spyOn(subnetsApi, 'nextFree').mockResolvedValue({ address: '10.10.21.47' })
    await mountPanel(true)
    await panel.openCreate({ subnetId: 3, address: null })
    await flushPromises()
    expect(document.body.textContent).toContain('New IP')
    expect(button('Save')).toBeDefined()
    expect(button('Release')).toBeUndefined()
    button('Cancel')!.click()
    await flushPromises()
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
  })
})
