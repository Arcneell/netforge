import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import { __resetBreakpointForTests } from '@/composables/useBreakpoint'
import AppShell from './AppShell.vue'
import MobileMoreSheet from './nav/MobileMoreSheet.vue'
import { mountAt, stubViewport } from '@/test/mobileHarness'
import { nextTick } from 'vue'

type Listener = (e: { matches: boolean }) => void

/** Controllable mobile query: returns a setter that flips it and notifies listeners. */
function controllableViewport(mobile: boolean) {
  let matches = mobile
  const listeners = new Set<Listener>()
  vi.stubGlobal(
    'matchMedia',
    vi.fn((q: string) => ({
      get matches() {
        return q.includes('max-width') ? matches : false
      },
      media: q,
      addEventListener: (_: string, l: Listener) => listeners.add(l),
      removeEventListener: (_: string, l: Listener) => listeners.delete(l),
    })),
  )
  return (next: boolean) => {
    matches = next
    listeners.forEach((l) => l({ matches: next }))
  }
}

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

  async function openMore(wrapper: Awaited<ReturnType<typeof mountAt>>['wrapper']) {
    await wrapper.findAll(`${TABS} > *`).at(-1)!.trigger('click')
    expect(wrapper.findComponent(MobileMoreSheet).props('open')).toBe(true)
  }

  it('closes the More sheet on route change', async () => {
    stubViewport(true)
    const { wrapper, router } = await mountAt(AppShell)
    await openMore(wrapper)
    await router.push('/switches')
    await nextTick()
    expect(wrapper.findComponent(MobileMoreSheet).props('open')).toBe(false)
  })

  it('closes the More sheet when leaving mobile and does not reopen it coming back', async () => {
    const setMobile = controllableViewport(true)
    const { wrapper } = await mountAt(AppShell)
    await openMore(wrapper)
    setMobile(false)
    await nextTick()
    setMobile(true)
    await nextTick()
    expect(wrapper.findComponent(MobileMoreSheet).props('open')).toBe(false)
  })

  it('closes the More sheet when global search opens', async () => {
    stubViewport(true)
    const { wrapper } = await mountAt(AppShell)
    await openMore(wrapper)
    await wrapper.findAll(`${TABS} > *`)[0]!.trigger('click')
    expect(wrapper.findComponent(MobileMoreSheet).props('open')).toBe(false)
    expect(document.body.querySelectorAll('[role="dialog"]')).toHaveLength(1)
  })
})
