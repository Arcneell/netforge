import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n'
import { ApiError, roomsApi, sitesApi } from '@/api'
import type { SiteOverview } from '@/api'
import { __resetBreakpointForTests } from '@/composables/useBreakpoint'
import { useUiStore } from '@/stores/ui'
import { mountAt, stubViewport } from '@/test/mobileHarness'
import { settle } from '@/test/viewHarness'
import SitesView from './SitesView.vue'

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  sitesApi: { overview: vi.fn(), delete: vi.fn(), list: vi.fn() },
  roomsApi: { delete: vi.fn() },
}))

const overview = vi.mocked(sitesApi.overview)
const fixture = (): SiteOverview[] => [
  {
    id: 1,
    code: 'PAR',
    name: 'Paris',
    address: '1 rue X',
    rooms: [
      { id: 7, code: 'MDF-01', description: 'Main', switch_count: 3, device_count: 5 },
      { id: 8, code: 'IDF-02', description: null, switch_count: 0, device_count: 0 },
    ],
    subnet_count: 4,
    ip_count: 120,
    vlan_count: 6,
    switch_count: 3,
    device_count: 5,
  },
  {
    id: 2,
    code: 'LYO',
    name: 'Lyon',
    address: null,
    rooms: [],
    subnet_count: 0,
    ip_count: 0,
    vlan_count: 0,
    switch_count: 0,
    device_count: 0,
  },
]

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  stubViewport(false)
  overview.mockReset()
  overview.mockResolvedValue(fixture())
  vi.mocked(sitesApi.delete).mockReset()
  vi.mocked(roomsApi.delete).mockReset()
})
afterEach(() => {
  __resetBreakpointForTests()
  vi.unstubAllGlobals()
})

async function mountPage(path = '/sites', admin = true) {
  const res = await mountAt(SitesView, { admin, path })
  await settle()
  return res
}
const card = (w: Awaited<ReturnType<typeof mountPage>>['wrapper'], code: string) =>
  w.find(`[data-row-id="site-${code === 'PAR' ? 1 : 2}"]`)

describe('SitesView', () => {
  it('renders both cards with counts and subtitle', async () => {
    const { wrapper } = await mountPage()
    expect(wrapper.text()).toContain('2 sites, 2 rooms')
    expect(card(wrapper, 'PAR').text()).toContain('PAR')
    expect(card(wrapper, 'PAR').text()).toContain('Paris')
    expect(card(wrapper, 'PAR').text()).toContain('120')
    expect(card(wrapper, 'LYO').text()).toContain('Lyon')
  })

  it('links counts to filtered views', async () => {
    const { wrapper } = await mountPage()
    const hrefs = card(wrapper, 'PAR')
      .findAll('a')
      .map((a) => a.attributes('href'))
    expect(hrefs).toContain('/subnets?site=1')
    expect(hrefs).toContain('/ips?site=1')
    expect(hrefs).toContain('/vlans?site=1')
    expect(hrefs).toContain('/switches?site=1')
    expect(hrefs).toContain('/devices?site=1')
  })

  it('renders zero counts as plain text', async () => {
    const { wrapper } = await mountPage()
    expect(card(wrapper, 'LYO').find('a').exists()).toBe(false)
  })

  it('links room counts to switches / devices filtered by room', async () => {
    const { wrapper } = await mountPage()
    const hrefs = card(wrapper, 'PAR')
      .findAll('a')
      .map((a) => a.attributes('href'))
    expect(hrefs).toContain('/switches?room=7')
    expect(hrefs).toContain('/devices?room=7')
    expect(hrefs).not.toContain('/switches?room=8')
  })

  it('pluralises room counts and the subtitle correctly for 1', async () => {
    overview.mockResolvedValue([
      {
        ...fixture()[0],
        rooms: [{ id: 7, code: 'MDF-01', description: null, switch_count: 1, device_count: 1 }],
      },
    ])
    const { wrapper } = await mountPage()
    const text = wrapper.text()
    expect(text).toContain('1 site, 1 room')
    expect(text).not.toContain('1 rooms')
    expect(text).toContain('1 switch')
    expect(text).not.toContain('1 switches')
    expect(text).toContain('1 device')
    expect(text).not.toContain('1 devices')
  })

  it('pluralises room counts for 2 and 0', async () => {
    const { wrapper } = await mountPage()
    const text = card(wrapper, 'PAR').text()
    expect(text).toContain('3 switches')
    expect(text).toContain('5 devices')
    expect(text).toContain('0 switches')
    expect(text).toContain('0 devices')
  })

  it('hides admin actions from a viewer', async () => {
    const { wrapper } = await mountPage('/sites', false)
    const text = wrapper.text()
    expect(text).not.toContain(i18n.global.t('site.new'))
    expect(text).not.toContain(i18n.global.t('site.addRoom'))
    expect(wrapper.find('[aria-label^="Edit"]').exists()).toBe(false)
    expect(wrapper.find('[aria-label^="Delete"]').exists()).toBe(false)
  })

  it('keeps the site and toasts when delete returns 409', async () => {
    vi.mocked(sitesApi.delete).mockRejectedValue(new ApiError(409, 'CONFLICT', 'Site has rooms'))
    const { wrapper } = await mountPage()
    await wrapper.find('[aria-label="Delete PAR"]').trigger('click')
    await settle()
    const confirm = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Delete',
    )!
    confirm.click()
    await settle()
    expect(sitesApi.delete).toHaveBeenCalledWith(1)
    expect(useUiStore().toasts.some((x) => x.kind === 'error')).toBe(true)
    expect(card(wrapper, 'PAR').exists()).toBe(true)
  })

  it('rings the room named by ?highlight=room-7', async () => {
    const { wrapper } = await mountPage('/sites?highlight=room-7')
    await settle()
    expect(wrapper.find('[data-row-id="room-7"]').classes().join(' ')).toContain('ring-2')
  })

  it('shows the empty state', async () => {
    overview.mockResolvedValue([])
    const { wrapper } = await mountPage()
    expect(wrapper.text()).toContain(i18n.global.t('site.empty'))
  })
})
