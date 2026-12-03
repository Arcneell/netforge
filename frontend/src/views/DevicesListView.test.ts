import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n'
import { devicesApi, sitesApi } from '@/api'
import Pagination from '@/components/Pagination.vue'
import { deferred, mountView, serverError, settle, stubMatchMedia } from '@/test/viewHarness'
import DevicesListView from './DevicesListView.vue'

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  devicesApi: { list: vi.fn(), delete: vi.fn() },
  sitesApi: { overview: vi.fn() },
}))

const list = vi.mocked(devicesApi.list)
const overview = vi.mocked(sitesApi.overview)
const sites = [{ id: 3, code: 'PAR', name: 'Paris', rooms: [{ id: 7, code: 'R1' }] }]
const page = (name: string, total = 120) => ({
  items: [{ id: name.length, name }],
  total,
  page: 1,
  page_size: 50,
})

beforeEach(() => {
  stubMatchMedia()
  list.mockReset()
  list.mockResolvedValue(page('x') as never)
  overview.mockReset()
  overview.mockResolvedValue(sites as never)
})
afterEach(() => vi.unstubAllGlobals())

describe('DevicesListView', () => {
  it('shows error state when load fails', async () => {
    list.mockRejectedValue(serverError())
    const { wrapper, ui } = await mountView(DevicesListView)
    await settle()

    expect(ui.toasts.some((x) => x.kind === 'error')).toBe(true)
    expect(wrapper.text()).not.toContain(i18n.global.t('common.empty.title'))
    expect(wrapper.text()).toContain(i18n.global.t('errors.unknown'))
  })

  it('ignores stale page response', async () => {
    list.mockResolvedValueOnce(page('first-load') as never)
    const { wrapper } = await mountView(DevicesListView)
    await settle()

    const slow = deferred<ReturnType<typeof page>>()
    const fast = deferred<ReturnType<typeof page>>()
    list.mockReturnValueOnce(slow.promise as never).mockReturnValueOnce(fast.promise as never)
    wrapper.findComponent(Pagination).vm.$emit('update:page', 2)
    await settle()
    wrapper.findComponent(Pagination).vm.$emit('update:page', 3)
    await settle()

    fast.resolve(page('page-three'))
    await settle()
    slow.resolve(page('page-two'))
    await settle()

    expect(wrapper.text()).toContain('page-three')
    expect(wrapper.text()).not.toContain('page-two')
  })

  it('?room=7&type=printer filters through the API', async () => {
    const { wrapper } = await mountView(DevicesListView, { query: { room: '7', type: 'printer' } })
    await settle()
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ room_id: 7, type: 'printer' }))
    expect(wrapper.text()).toContain('Room : PAR / R1')
  })

  it('ignores a junk type', async () => {
    await mountView(DevicesListView, { query: { type: 'toaster' } })
    await settle()
    expect((list.mock.calls.at(-1)![0] as { type?: string }).type).toBeUndefined()
  })

  it('?q= feeds the search and the API', async () => {
    const { wrapper } = await mountView(DevicesListView, { query: { q: 'cam' } })
    await settle()
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'cam' }))
    expect((wrapper.find('input[type="search"]').element as HTMLInputElement).value).toBe('cam')
  })

  it('does not press All while a room filter is active', async () => {
    const { wrapper } = await mountView(DevicesListView, { query: { room: '7' } })
    await settle()
    expect(wrapper.find('button[aria-pressed="true"]').exists()).toBe(false)
  })
})
