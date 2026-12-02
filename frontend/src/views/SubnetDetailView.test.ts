import type { App } from 'vue'
import { enableAutoUnmount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n'
import { ApiError, subnetsApi, vlansApi, sitesApi } from '@/api'
import type { Subnet, SubnetIpEntry } from '@/api/types'
import { __resetIpPanelForTests, useIpPanel } from '@/composables/useIpPanel'
import { __resetBreakpointForTests } from '@/composables/useBreakpoint'
import { stubViewport } from '@/components/nav/mobileHarness'
import { mountView, settle, stubMatchMedia } from '@/test/viewHarness'
import SubnetDetailView from './SubnetDetailView.vue'

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  subnetsApi: { get: vi.fn(), utilization: vi.fn(), ips: vi.fn(), nextFree: vi.fn() },
  vlansApi: { get: vi.fn() },
  sitesApi: { get: vi.fn() },
}))

const t = i18n.global.t.bind(i18n.global)

const subnet = {
  id: 1,
  cidr: '10.10.21.0/24',
  gateway: '10.10.21.1',
  vlan_id: null,
  site_id: 3,
  parent_subnet_id: null,
  description: 'Servers',
  dhcp_enabled: false,
} as unknown as Subnet

const e = (address: string, status: string, over: Partial<SubnetIpEntry> = {}): SubnetIpEntry => ({
  address,
  status,
  ...over,
})
const entries = [
  ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => e(`10.10.21.${n}`, 'free')),
  e('10.10.21.10', 'assigned', {
    ip_id: 7,
    hostname: 'srv-app',
    connected_port: {
      port_id: 1,
      port_number: 2,
      port_label: null,
      switch_id: 4,
      switch_name: 'sw-a',
    },
  }),
  e('10.10.21.11', 'reserved', { ip_id: 8, hostname: 'res-host' }),
]

beforeEach(() => {
  stubMatchMedia()
  localStorage.setItem('netforge.subnet.view', JSON.stringify('table'))
  vi.mocked(subnetsApi.get).mockResolvedValue(subnet)
  vi.mocked(subnetsApi.utilization).mockResolvedValue({ usable: 254, free: 244 } as never)
  vi.mocked(subnetsApi.ips).mockReset()
  vi.mocked(subnetsApi.ips).mockResolvedValue({ subnet, ips: entries } as never)
  vi.mocked(subnetsApi.ips).mockClear()
  vi.mocked(subnetsApi.nextFree).mockResolvedValue({ address: '10.10.21.2' } as never)
  vi.mocked(vlansApi.get).mockReset()
  vi.mocked(sitesApi.get).mockResolvedValue({ id: 3, name: 'Paris' } as never)
})
enableAutoUnmount(afterEach)
afterEach(() => {
  __resetIpPanelForTests()
  __resetBreakpointForTests()
  localStorage.clear()
  vi.unstubAllGlobals()
})

// The composable injects the router: run it inside the mounted app's context.
const panel = (wrapper: { vm: { $: { appContext: { app: App } } } }) =>
  wrapper.vm.$.appContext.app.runWithContext(() => useIpPanel())

describe('SubnetDetailView', () => {
  it('shows tabs with counts and filters rows by tab', async () => {
    const { wrapper } = await mountView(SubnetDetailView, { admin: true })
    await settle()
    const tabs = wrapper.findAll('[role="tab"]')
    expect(tabs).toHaveLength(5)
    expect(tabs[0]!.text()).toContain('10')
    expect(tabs[1]!.text()).toContain('1')
    await tabs[1]!.trigger('click')
    expect(wrapper.text()).toContain('srv-app')
    expect(wrapper.text()).not.toContain('res-host')
  })

  it('filters rows with the text filter (switch name)', async () => {
    const { wrapper } = await mountView(SubnetDetailView, { admin: true })
    await settle()
    await wrapper.find('input[type="search"]').setValue('sw-a')
    expect(wrapper.text()).toContain('srv-app')
    expect(wrapper.text()).not.toContain('res-host')
  })

  it('renders the hostname inside a real table with the connected port', async () => {
    const { wrapper } = await mountView(SubnetDetailView, { admin: true })
    await settle()
    expect(wrapper.find('table').text()).toContain('srv-app')
    expect(wrapper.find('table').text()).toContain('sw-a')
  })

  it('Réserver on a free range opens a create request with its first address', async () => {
    const { wrapper } = await mountView(SubnetDetailView, { admin: true })
    await settle()
    const btn = wrapper.findAll('button').find((b) => b.text() === t('ip.range.reserve'))
    expect(btn).toBeTruthy()
    await btn!.trigger('click')
    expect(panel(wrapper).createRequest.value).toEqual({ subnetId: 1, address: '10.10.21.2' })
  })

  it('viewer sees no Réserver and no floating button', async () => {
    const { wrapper } = await mountView(SubnetDetailView)
    await settle()
    expect(wrapper.findAll('button').some((b) => b.text() === t('ip.range.reserve'))).toBe(false)
    expect(wrapper.find('[data-testid="floating-reserve"]').exists()).toBe(false)
  })

  it('admin on mobile gets a floating reserve button with no preset address', async () => {
    stubViewport(true)
    const { wrapper } = await mountView(SubnetDetailView, { admin: true })
    await settle()
    const btn = wrapper.find('[data-testid="floating-reserve"]')
    expect(btn.exists()).toBe(true)
    await btn.trigger('click')
    expect(panel(wrapper).createRequest.value).toEqual({ subnetId: 1, address: null })
  })

  it('clicking an IP row opens the panel via ?ip=', async () => {
    const { wrapper } = await mountView(SubnetDetailView)
    await settle()
    await wrapper.find('tr[data-row-id="10.10.21.10"]').trigger('click')
    await settle()
    expect(wrapper.vm.$router.currentRoute.value.query.ip).toBe('7')
  })

  it('admin next-free opens a create request with the returned address', async () => {
    const { wrapper } = await mountView(SubnetDetailView, { admin: true })
    await settle()
    const btn = wrapper.findAll('button').find((b) => b.text().includes(t('subnet.nextFree')))
    await btn!.trigger('click')
    await settle()
    expect(panel(wrapper).createRequest.value).toEqual({ subnetId: 1, address: '10.10.21.2' })
  })

  it('viewer next-free only toasts', async () => {
    const { wrapper, ui } = await mountView(SubnetDetailView)
    await settle()
    const btn = wrapper.findAll('button').find((b) => b.text().includes(t('subnet.nextFree')))
    await btn!.trigger('click')
    await settle()
    expect(panel(wrapper).createRequest.value).toBeNull()
    expect(ui.toasts.length).toBeGreaterThan(0)
  })

  it('reloads when the panel version changes', async () => {
    const { wrapper } = await mountView(SubnetDetailView, { admin: true })
    await settle()
    expect(subnetsApi.ips).toHaveBeenCalledTimes(1)
    panel(wrapper).notifyChanged()
    await settle()
    expect(subnetsApi.ips).toHaveBeenCalledTimes(2)
  })

  it('a failed reload after a panel save keeps the page and notifies', async () => {
    const { wrapper, ui } = await mountView(SubnetDetailView, { admin: true })
    await settle()
    const router = wrapper.vm.$router
    const replace = vi.spyOn(router, 'replace')
    vi.mocked(subnetsApi.ips).mockRejectedValue(new ApiError(500, 'INTERNAL', 'boom'))
    panel(wrapper).notifyChanged()
    await settle()
    expect(replace).not.toHaveBeenCalled()
    expect(ui.toasts.length).toBeGreaterThan(0)
    expect(wrapper.text()).toContain('10.10.21.0/24')
  })

  it('keeps the too-large notice and renders tabs without counts', async () => {
    vi.mocked(subnetsApi.ips).mockRejectedValue(new ApiError(400, 'SUBNET_TOO_LARGE', 'big'))
    const { wrapper } = await mountView(SubnetDetailView, { admin: true })
    await settle()
    expect(wrapper.text()).toContain(t('subnet.tooLargeTitle'))
    const tabs = wrapper.findAll('[role="tab"]')
    expect(tabs).toHaveLength(5)
    expect(tabs[0]!.text()).not.toMatch(/\d/)
  })
})
