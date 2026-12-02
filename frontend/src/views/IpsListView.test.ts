import type { App } from 'vue'
import { enableAutoUnmount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ipsApi, sitesApi, subnetsApi, vlansApi } from '@/api'
import { __resetIpPanelForTests, useIpPanel } from '@/composables/useIpPanel'
import { __resetBreakpointForTests } from '@/composables/useBreakpoint'
import { stubViewport } from '@/components/nav/mobileHarness'
import { mountView, settle, stubMatchMedia } from '@/test/viewHarness'
import IpsListView from './IpsListView.vue'

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  ipsApi: { list: vi.fn() },
  sitesApi: { list: vi.fn() },
  vlansApi: { list: vi.fn() },
  subnetsApi: { list: vi.fn() },
}))

const page = <T>(items: T[]) => ({ items, total: items.length, page: 1, page_size: 200 })

const rows = [
  {
    id: 7,
    subnet_id: 1,
    subnet_cidr: '10.0.0.0/24',
    address: '10.0.0.10',
    hostname: 'pc-1',
    mac: 'aa:bb:cc:dd:ee:ff',
    status: 'assigned',
    connected_port: { port_id: 1, port_number: 2, switch_id: 4, switch_name: 'sw-a' },
  },
  {
    id: 8,
    subnet_id: 1,
    subnet_cidr: '10.0.0.0/24',
    address: '10.0.0.11',
    hostname: null,
    mac: null,
    status: 'reserved',
    connected_port: null,
  },
]

beforeEach(() => {
  stubMatchMedia()
  vi.mocked(ipsApi.list).mockReset()
  vi.mocked(ipsApi.list).mockResolvedValue({
    items: rows,
    total: 2,
    page: 1,
    page_size: 50,
  } as never)
  vi.mocked(sitesApi.list).mockResolvedValue(page([{ id: 2, code: 'PAR', name: 'Paris' }]) as never)
  vi.mocked(vlansApi.list).mockResolvedValue(page([{ id: 5, vlan_id: 10, name: 'srv' }]) as never)
  vi.mocked(subnetsApi.list).mockResolvedValue(
    page([
      { id: 1, cidr: '10.0.0.0/24', site_id: 2 },
      { id: 3, cidr: '10.1.0.0/24', site_id: 9 },
    ]) as never,
  )
})
enableAutoUnmount(afterEach)
afterEach(() => {
  __resetIpPanelForTests()
  __resetBreakpointForTests()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

const panel = (wrapper: { vm: { $: { appContext: { app: App } } } }) =>
  wrapper.vm.$.appContext.app.runWithContext(() => useIpPanel())

describe('IpsListView', () => {
  it('loads with the filters taken from the URL', async () => {
    const { wrapper } = await mountView(IpsListView, {
      query: { site: '2', status: 'assigned', q: 'pc' },
    })
    await settle()
    expect(ipsApi.list).toHaveBeenLastCalledWith({
      site_id: 2,
      status: 'assigned',
      q: 'pc',
      page: 1,
      page_size: 50,
    })
    expect(wrapper.text()).toContain('10.0.0.10')
    expect(wrapper.text()).toContain('sw-a · port 2')
  })

  it('opens the IP panel on row click, keeping the filters', async () => {
    const { wrapper } = await mountView(IpsListView, { query: { status: 'assigned' } })
    await settle()
    await wrapper.find('tbody tr').trigger('click')
    await settle()
    expect(panel(wrapper).ipId.value).toBe(7)
    const route = wrapper.vm.$.appContext.config.globalProperties.$route
    expect(route.query).toEqual({ status: 'assigned', ip: '7' })
  })

  it('links the prefix to its subnet', async () => {
    const { wrapper } = await mountView(IpsListView)
    await settle()
    expect(wrapper.find('a[href="/subnets/1"]').exists()).toBe(true)
  })

  it('hides the add button from viewers and shows it to admins', async () => {
    const viewer = await mountView(IpsListView)
    await settle()
    expect(viewer.wrapper.text()).not.toContain('Reserve an IP')
    const admin = await mountView(IpsListView, { admin: true })
    await settle()
    expect(admin.wrapper.text()).toContain('Reserve an IP')
  })

  it('add button opens the create panel prefilled with the subnet filter', async () => {
    const { wrapper } = await mountView(IpsListView, { admin: true, query: { subnet: '1' } })
    await settle()
    const btn = wrapper.findAll('button').find((b) => b.text().includes('Reserve an IP'))!
    await btn.trigger('click')
    expect(panel(wrapper).createRequest.value).toEqual({ subnetId: 1, address: null })
  })

  it('shows the floating add button for admins on mobile only', async () => {
    stubViewport(true)
    const { wrapper } = await mountView(IpsListView, { admin: true })
    await settle()
    const fab = wrapper.find('[data-testid="floating-reserve"]')
    expect(fab.exists()).toBe(true)
    expect(fab.classes()).toContain('min-h-11')
    expect(fab.classes()).toContain('bottom-[calc(var(--nf-tabbar-h)+1rem)]')
  })

  it('reloads when the panel reports a change', async () => {
    const { wrapper } = await mountView(IpsListView)
    await settle()
    const before = vi.mocked(ipsApi.list).mock.calls.length
    panel(wrapper).notifyChanged()
    await settle()
    expect(vi.mocked(ipsApi.list).mock.calls.length).toBe(before + 1)
  })

  it('invites to clear filters on an empty filtered result', async () => {
    vi.mocked(ipsApi.list).mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      page_size: 50,
    } as never)
    const { wrapper } = await mountView(IpsListView, { query: { status: 'dhcp' } })
    await settle()
    expect(wrapper.text()).toContain('No matches')
    expect(wrapper.text()).toContain('Clear filters')
  })
})
