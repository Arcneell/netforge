import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n } from '@/i18n'
import { searchApi } from '@/api'
import { deferred, settle } from '@/test/viewHarness'
import GlobalSearch from './GlobalSearch.vue'

const openIp = vi.hoisted(() => vi.fn())
vi.mock('@/composables/useIpPanel', () => ({ useIpPanel: () => ({ openIp }) }))

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  searchApi: { search: vi.fn() },
}))

const search = vi.mocked(searchApi.search)
const DEBOUNCE_MS = 260

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

beforeEach(() => {
  search.mockReset()
  openIp.mockReset()
})
afterEach(() => vi.unstubAllGlobals())

describe('GlobalSearch', () => {
  it('clears results when query shortened mid-flight', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
    })
    const wrapper = mount(GlobalSearch, {
      props: { open: true },
      global: { plugins: [i18n, router], stubs: { teleport: true, transition: false } },
    })
    const input = wrapper.find('input')

    const inflight = deferred<Awaited<ReturnType<typeof searchApi.search>>>()
    search.mockReturnValueOnce(inflight.promise)
    await input.setValue('switch')
    await wait(DEBOUNCE_MS)
    expect(search).toHaveBeenCalledTimes(1)

    // The user backspaces below the 2-char threshold while the request is out.
    await input.setValue('s')
    await wait(DEBOUNCE_MS)

    inflight.resolve({ results: [{ type: 'switch', id: 1, label: 'core-sw' }] })
    await settle()

    expect(wrapper.findAll('[role="option"]')).toHaveLength(0)
    expect(wrapper.text()).not.toContain('core-sw')
    // And the "Loading…" placeholder must not be stuck on.
    expect(wrapper.text()).toContain(i18n.global.t('common.searchHint'))
  })

  it('opens the IP panel for an ip result, without navigating', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
    })
    const push = vi.spyOn(router, 'push')
    const wrapper = mount(GlobalSearch, {
      props: { open: true },
      global: { plugins: [i18n, router], stubs: { teleport: true, transition: false } },
    })
    search.mockResolvedValueOnce({
      results: [{ type: 'ip', id: 42, label: '10.0.0.5', parent_id: 7 }],
    })
    await wrapper.find('input').setValue('10.0.0')
    await wait(DEBOUNCE_MS)
    await settle()

    await wrapper.find('[role="option"]').trigger('click')

    expect(openIp).toHaveBeenCalledWith(42)
    expect(push).not.toHaveBeenCalled()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('opens the VLAN detail page for a vlan result', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
    })
    const push = vi.spyOn(router, 'push').mockResolvedValue(undefined)
    const wrapper = mount(GlobalSearch, {
      props: { open: true },
      global: { plugins: [i18n, router], stubs: { teleport: true, transition: false } },
    })
    search.mockResolvedValueOnce({ results: [{ type: 'vlan', id: 9, label: 'VLAN 10 USERS' }] })
    await wrapper.find('input').setValue('users')
    await wait(DEBOUNCE_MS)
    await settle()

    await wrapper.find('[role="option"]').trigger('click')

    expect(push).toHaveBeenCalledWith({ name: 'vlan-detail', params: { id: 9 } })
  })
})

describe('GlobalSearch mobile', () => {
  it('renders a full-screen panel with a 44px close button', async () => {
    const { stubViewport } = await import('@/test/mobileHarness')
    const { __resetBreakpointForTests } = await import('@/composables/useBreakpoint')
    __resetBreakpointForTests()
    stubViewport(true)
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
    })
    const wrapper = mount(GlobalSearch, {
      props: { open: true },
      global: { plugins: [i18n, router], stubs: { teleport: true, transition: false } },
    })
    expect(wrapper.find('[data-testid="search-fullscreen"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="search-close"]').classes()).toContain('max-md:min-h-11')
    await wrapper.find('[data-testid="search-close"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
    __resetBreakpointForTests()
  })

  it('gives the inner clear button a 44px touch target', async () => {
    const { stubViewport } = await import('@/test/mobileHarness')
    const { __resetBreakpointForTests } = await import('@/composables/useBreakpoint')
    __resetBreakpointForTests()
    stubViewport(true)
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
    })
    const wrapper = mount(GlobalSearch, {
      props: { open: true },
      global: { plugins: [i18n, router], stubs: { teleport: true, transition: false } },
    })
    await wrapper.find('input').setValue('ab')
    const clear = wrapper.find(`button[aria-label="${i18n.global.t('common.reset')}"]`)
    expect(clear.exists()).toBe(true)
    expect(clear.classes()).toContain('max-md:min-h-11')
    expect(clear.classes()).toContain('max-md:min-w-11')
    wrapper.unmount()
    __resetBreakpointForTests()
  })
})

describe('GlobalSearch sites and rooms', () => {
  it.each([
    ['site' as const, 3, 'site-3'],
    ['room' as const, 4, 'room-4'],
  ])('routes a %s result to the Sites page', async (type, id, key) => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
    })
    const push = vi.spyOn(router, 'push').mockResolvedValue(undefined)
    const wrapper = mount(GlobalSearch, {
      props: { open: true },
      global: { plugins: [i18n, router], stubs: { teleport: true, transition: false } },
    })
    search.mockResolvedValueOnce({ results: [{ type, id, label: 'X' }] })
    await wrapper.find('input').setValue('par')
    await wait(DEBOUNCE_MS)
    await settle()
    await wrapper.find('[role="option"]').trigger('click')
    expect(push).toHaveBeenCalledWith({ name: 'sites', query: { highlight: key } })
  })
})
