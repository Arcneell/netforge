import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n'
import { sitesApi, switchesApi } from '@/api'
import Pagination from '@/components/Pagination.vue'
import { deferred, mountView, serverError, settle, stubMatchMedia } from '@/test/viewHarness'
import SwitchesListView from './SwitchesListView.vue'

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  switchesApi: { list: vi.fn(), delete: vi.fn() },
  sitesApi: { overview: vi.fn() },
}))

const list = vi.mocked(switchesApi.list)
const overview = vi.mocked(sitesApi.overview)
const sites = [
  { id: 3, code: 'PAR', name: 'Paris', rooms: [{ id: 7, code: 'R1' }] },
  { id: 4, code: 'LYO', name: 'Lyon', rooms: [{ id: 8, code: 'R2' }] },
]
const page = (name: string, total = 120) => ({
  items: [{ id: name.length, name: name }],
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

describe('SwitchesListView', () => {
  it('shows error state when load fails', async () => {
    list.mockRejectedValue(serverError())
    const { wrapper, ui } = await mountView(SwitchesListView)
    await settle()

    expect(ui.toasts.some((x) => x.kind === 'error')).toBe(true)
    expect(wrapper.text()).not.toContain(i18n.global.t('common.empty.title'))
    expect(wrapper.text()).toContain(i18n.global.t('errors.unknown'))
  })

  it('ignores stale page response', async () => {
    list.mockResolvedValueOnce(page('first-load') as never)
    const { wrapper } = await mountView(SwitchesListView)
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

  it('?site=3 filters the list and shows a clearable chip', async () => {
    const { wrapper } = await mountView(SwitchesListView, { query: { site: '3' } })
    await settle()
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ site_id: 3 }))
    expect(wrapper.text()).toContain('Site : PAR')
    await wrapper.find('button[aria-label="Remove filter Site"]').trigger('click')
    await settle()
    expect(wrapper.text()).not.toContain('Site : PAR')
    expect(list.mock.calls.at(-1)![0]).not.toHaveProperty('site_id', 3)
  })

  it('ignores junk ?site=abc', async () => {
    const { wrapper } = await mountView(SwitchesListView, { query: { site: 'abc' } })
    await settle()
    expect(
      list.mock.calls.every(
        (c) =>
          !('site_id' in (c[0] as object)) || (c[0] as { site_id?: number }).site_id === undefined,
      ),
    ).toBe(true)
    expect(wrapper.text()).not.toContain('Site : ')
  })

  it('ignores an unknown site id once options load', async () => {
    const { wrapper } = await mountView(SwitchesListView, { query: { site: '99' } })
    await settle()
    expect((list.mock.calls.at(-1)![0] as { site_id?: number }).site_id).toBeUndefined()
    expect(wrapper.text()).not.toContain('Site : ')
  })

  it('presses All only when no filter is active', async () => {
    const pressed = (w: { find: (s: string) => { text: () => string } }) =>
      w.find('button[aria-pressed="true"]').text()
    const a = await mountView(SwitchesListView)
    await settle()
    expect(pressed(a.wrapper)).toBe('All')
    const b = await mountView(SwitchesListView, { query: { site: '3' } })
    await settle()
    expect(b.wrapper.find('button[aria-pressed="true"]').exists()).toBe(false)
  })

  it('picking a site drops a room from another site in the same write', async () => {
    const { wrapper } = await mountView(SwitchesListView, { query: { room: '8' } })
    await settle()
    const sel = wrapper.find('select[aria-label="Site"]')
    ;(sel.element as HTMLSelectElement).value = '3'
    await sel.trigger('change')
    await settle()
    expect(wrapper.vm.$router.currentRoute.value.query).toEqual({ site: '3' })
  })
})
