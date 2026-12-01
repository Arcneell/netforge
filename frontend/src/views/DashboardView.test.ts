import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n'
import { devicesApi, subnetsApi, switchesApi, vlansApi } from '@/api'
import { mountView, serverError, settle, stubMatchMedia } from '@/test/viewHarness'
import DashboardView from './DashboardView.vue'

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  subnetsApi: { list: vi.fn(), capacityOverview: vi.fn() },
  vlansApi: { list: vi.fn() },
  switchesApi: { list: vi.fn() },
  devicesApi: { list: vi.fn() },
  auditApi: { list: vi.fn() },
}))

beforeEach(() => stubMatchMedia())
afterEach(() => vi.unstubAllGlobals())

describe('DashboardView', () => {
  it('shows error state when load fails', async () => {
    vi.mocked(subnetsApi.list).mockRejectedValue(serverError())
    vi.mocked(vlansApi.list).mockResolvedValue({ items: [], total: 0, page: 1, page_size: 1 })
    vi.mocked(switchesApi.list).mockResolvedValue({ items: [], total: 0, page: 1, page_size: 1 })
    vi.mocked(devicesApi.list).mockResolvedValue({ items: [], total: 0, page: 1, page_size: 1 })
    vi.mocked(subnetsApi.capacityOverview).mockResolvedValue({
      fullest: [],
      full: [],
      unused: [],
      total_subnets: 0,
    })
    const { wrapper, ui } = await mountView(DashboardView, { admin: true })
    await settle()

    expect(ui.toasts.some((x) => x.kind === 'error')).toBe(true)
    expect(wrapper.text()).toContain(i18n.global.t('errors.unknown'))
    expect(wrapper.text()).not.toContain(i18n.global.t('dashboard.recent.empty'))
  })
})
