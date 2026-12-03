import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import { __resetBreakpointForTests } from '@/composables/useBreakpoint'
import MobileTabBar from './MobileTabBar.vue'
import { mountAt, stubViewport } from '@/test/mobileHarness'

enableAutoUnmount(afterEach)
afterEach(() => {
  __resetBreakpointForTests()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('MobileTabBar', () => {
  it('renders Search, Prefixes, IP addresses, VLANs, More for a viewer, in that order', async () => {
    stubViewport(true)
    const { wrapper } = await mountAt(MobileTabBar)
    const cells = wrapper.findAll('nav > *')
    expect(cells.map((c) => c.text())).toEqual([
      'Search',
      'Prefixes',
      'IP addresses',
      'VLANs',
      'More',
    ])
  })

  it('labels the nav distinctly from the desktop sidebar', async () => {
    stubViewport(true)
    const { wrapper } = await mountAt(MobileTabBar)
    expect(wrapper.find('nav').attributes('aria-label')).toBe('Main navigation')
  })

  it('marks the current route with aria-current="page"', async () => {
    stubViewport(true)
    const { wrapper } = await mountAt(MobileTabBar, { path: '/subnets' })
    const current = wrapper.findAll('[aria-current="page"]')
    expect(current).toHaveLength(1)
    expect(current[0]!.text()).toBe('Prefixes')
  })

  it('emits open-search and open-more', async () => {
    stubViewport(true)
    const { wrapper } = await mountAt(MobileTabBar)
    const cells = wrapper.findAll('nav > *')
    await cells[0]!.trigger('click')
    await cells[4]!.trigger('click')
    expect(wrapper.emitted('open-search')).toHaveLength(1)
    expect(wrapper.emitted('open-more')).toHaveLength(1)
  })

  it('keeps every cell at least 44px tall', async () => {
    stubViewport(true)
    const { wrapper } = await mountAt(MobileTabBar)
    for (const c of wrapper.findAll('nav > *')) expect(c.classes()).toContain('min-h-11')
  })
})

describe('MobileTabBar More state', () => {
  it('marks More current on a non-primary route', async () => {
    stubViewport(true)
    const { wrapper } = await mountAt(MobileTabBar, { path: '/switches' })
    const current = wrapper.findAll('[aria-current="page"]')
    expect(current).toHaveLength(1)
    expect(current[0]!.text()).toBe('More')
    expect(current[0]!.classes()).toContain('border-primary-400')
  })
})
