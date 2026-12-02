import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n'
import { aiApi, sitesApi, roomsApi, switchesApi, topologyApi, vlansApi } from '@/api'
import { mountView, serverError, settle, stubMatchMedia } from '@/test/viewHarness'
import TopologyFilters from '@/components/topology/TopologyFilters.vue'
import TopologyView from './TopologyView.vue'

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  topologyApi: { get: vi.fn() },
  aiApi: { status: vi.fn() },
  sitesApi: { list: vi.fn() },
  roomsApi: { list: vi.fn() },
  vlansApi: { list: vi.fn() },
  switchesApi: { list: vi.fn() },
  linksApi: {},
}))

// Vue Flow needs real layout; the error / empty states never render it.
vi.mock('@/components/topology/TopologyFlow.vue', () => ({
  default: { name: 'TopologyFlow', template: '<div />' },
}))

const emptyPage = { items: [], total: 0, page: 1, page_size: 100 }

beforeEach(() => {
  stubMatchMedia()
  vi.mocked(aiApi.status).mockRejectedValue(serverError())
  for (const api of [sitesApi, roomsApi, vlansApi, switchesApi]) {
    vi.mocked(api.list).mockResolvedValue(emptyPage as never)
  }
})
afterEach(() => vi.unstubAllGlobals())

describe('TopologyView', () => {
  it('shows an error state, not the empty-state CTA, when the load fails', async () => {
    vi.mocked(topologyApi.get).mockRejectedValue(serverError())
    const { wrapper, ui } = await mountView(TopologyView)
    await settle()

    expect(ui.toasts.some((x) => x.kind === 'error')).toBe(true)
    expect(wrapper.text()).toContain(i18n.global.t('errors.unknown'))
    expect(wrapper.text()).not.toContain(i18n.global.t('topology.empty.cta'))
    expect(wrapper.text()).not.toContain(i18n.global.t('topology.empty.title'))
  })

  it('clears the error when a later load succeeds', async () => {
    vi.mocked(topologyApi.get).mockRejectedValueOnce(serverError())
    vi.mocked(topologyApi.get).mockResolvedValue({
      nodes: [],
      edges: [],
      stats: {},
    } as never)
    const { wrapper } = await mountView(TopologyView)
    await settle()
    expect(wrapper.text()).toContain(i18n.global.t('errors.unknown'))

    wrapper.findComponent(TopologyFilters).vm.$emit('update:showDevices', false)
    await settle()

    expect(wrapper.text()).not.toContain(i18n.global.t('errors.unknown'))
    expect(wrapper.text()).toContain(i18n.global.t('topology.empty.cta'))
  })
})
