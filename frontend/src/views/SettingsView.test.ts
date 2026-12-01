import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n'
import { roomsApi, sitesApi } from '@/api'
import { mountView, serverError, settle, stubMatchMedia } from '@/test/viewHarness'
import SettingsView from './SettingsView.vue'

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  sitesApi: { list: vi.fn(), delete: vi.fn() },
  roomsApi: { list: vi.fn(), delete: vi.fn() },
}))

beforeEach(() => stubMatchMedia())
afterEach(() => vi.unstubAllGlobals())

describe('SettingsView', () => {
  it('shows error state when load fails', async () => {
    vi.mocked(sitesApi.list).mockRejectedValue(serverError())
    vi.mocked(roomsApi.list).mockRejectedValue(serverError())
    const { wrapper, ui } = await mountView(SettingsView)
    await settle()

    expect(ui.toasts.some((x) => x.kind === 'error')).toBe(true)
    expect(wrapper.text()).not.toContain(i18n.global.t('site.emptyTitle'))
  })
})
