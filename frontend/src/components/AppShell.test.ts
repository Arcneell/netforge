import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import { __resetBreakpointForTests } from '@/composables/useBreakpoint'
import AppShell from './AppShell.vue'
import { mountAt, stubViewport } from './nav/mobileHarness'

const TABS = 'nav[aria-label="Main navigation"]'

enableAutoUnmount(afterEach)
afterEach(() => {
  __resetBreakpointForTests()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('AppShell', () => {
  it('renders the tab bar and no sidebar on mobile', async () => {
    stubViewport(true)
    const { wrapper } = await mountAt(AppShell)
    expect(wrapper.find(TABS).exists()).toBe(true)
    expect(wrapper.find('aside').exists()).toBe(false)
  })

  it('renders the sidebar and no tab bar on desktop', async () => {
    stubViewport(false)
    const { wrapper } = await mountAt(AppShell)
    expect(wrapper.find('aside').exists()).toBe(true)
    expect(wrapper.find(TABS).exists()).toBe(false)
  })

  it('opens the More sheet from the tab bar', async () => {
    stubViewport(true)
    const { wrapper } = await mountAt(AppShell)
    await wrapper.findAll(`${TABS} > *`).at(-1)!.trigger('click')
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull()
  })
})
