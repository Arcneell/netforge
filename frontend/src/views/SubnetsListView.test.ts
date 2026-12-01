import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n'
import { subnetsApi } from '@/api'
import Pagination from '@/components/Pagination.vue'
import { deferred, mountView, serverError, settle, stubMatchMedia } from '@/test/viewHarness'
import SubnetsListView from './SubnetsListView.vue'

vi.mock('@/api/endpoints/vrfs', () => ({ vrfsApi: { list: vi.fn().mockResolvedValue([]) } }))

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  subnetsApi: { list: vi.fn(), delete: vi.fn(), tree: vi.fn() },
  vlansApi: { list: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, page_size: 200 }) },
  sitesApi: { list: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, page_size: 200 }) },
}))

const list = vi.mocked(subnetsApi.list)
const page = (name: string, total = 120) => ({
  items: [{ id: name.length, cidr: name }],
  total,
  page: 1,
  page_size: 50,
})

beforeEach(() => {
  stubMatchMedia()
  list.mockReset()
})
afterEach(() => vi.unstubAllGlobals())

describe('SubnetsListView', () => {
  it('shows error state when load fails', async () => {
    list.mockRejectedValue(serverError())
    const { wrapper, ui } = await mountView(SubnetsListView)
    await settle()

    expect(ui.toasts.some((x) => x.kind === 'error')).toBe(true)
    expect(wrapper.text()).not.toContain(i18n.global.t('common.empty.title'))
    expect(wrapper.text()).toContain(i18n.global.t('errors.unknown'))
  })

  it('ignores stale page response', async () => {
    list.mockResolvedValueOnce(page('first-load') as never)
    const { wrapper } = await mountView(SubnetsListView)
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

  it('shows error state when the tree load fails', async () => {
    list.mockResolvedValue(page('row') as never)
    vi.mocked(subnetsApi.tree).mockRejectedValue(serverError())
    const { wrapper, ui } = await mountView(SubnetsListView)
    await settle()
    ui.toasts.length = 0

    await wrapper.findAll('[role="group"] button').at(-1)!.trigger('click')
    await settle()

    expect(ui.toasts.some((x) => x.kind === 'error')).toBe(true)
    expect(wrapper.text()).not.toContain(i18n.global.t('common.empty.title'))
    expect(wrapper.text()).toContain(i18n.global.t('errors.unknown'))
  })
})
