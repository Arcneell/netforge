import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { __resetBreakpointForTests } from '@/composables/useBreakpoint'
import MobileMoreSheet from './MobileMoreSheet.vue'
import { mountAt, stubViewport } from '@/test/mobileHarness'

enableAutoUnmount(afterEach)
afterEach(() => {
  __resetBreakpointForTests()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

const dialog = () => document.body.querySelector('[role="dialog"]') as HTMLElement
const entries = () => Array.from(dialog().querySelectorAll('a')).map((a) => a.textContent?.trim())

describe('MobileMoreSheet', () => {
  it('lists the non-primary entries for a viewer and hides admin tools', async () => {
    stubViewport(true)
    await mountAt(MobileMoreSheet, { props: { open: true } })
    expect(entries()).toEqual(['Overview', 'Sites', 'Switches', 'Devices', 'Topology'])
    expect(dialog().textContent).not.toContain('Tools')
  })

  it('also lists the Tools group for an admin', async () => {
    stubViewport(true)
    await mountAt(MobileMoreSheet, { admin: true, props: { open: true } })
    expect(entries()).toEqual([
      'Overview',
      'Sites',
      'Switches',
      'Devices',
      'Topology',
      'Assistant',
      'Data',
      'Settings',
    ])
    expect(
      Array.from(dialog().querySelectorAll('p.nf-legend')).map((p) => p.textContent?.trim()),
    ).toContain('Tools')
  })

  it('navigates and closes when an entry is tapped', async () => {
    stubViewport(true)
    const { wrapper, router } = await mountAt(MobileMoreSheet, { props: { open: true } })
    const link = Array.from(dialog().querySelectorAll('a')).find(
      (a) => a.textContent?.trim() === 'Switches',
    )!
    link.click()
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/switches')
    expect(wrapper.emitted('close')).toBeTruthy()
  })

  it('offers theme toggle, locale switcher and logout', async () => {
    stubViewport(true)
    await mountAt(MobileMoreSheet, { props: { open: true } })
    expect(dialog().querySelector('[role="group"]')).not.toBeNull()
    expect(dialog().textContent).toContain('Sign out')
  })
})

describe('MobileMoreSheet current route', () => {
  it('flags the current route link with aria-current', async () => {
    stubViewport(true)
    await mountAt(MobileMoreSheet, { path: '/switches', props: { open: true } })
    const cur = Array.from(dialog().querySelectorAll('a[aria-current="page"]'))
    expect(cur.map((a) => a.textContent?.trim())).toEqual(['Switches'])
  })

  it('keeps aria-current on the parent entry of a detail route', async () => {
    stubViewport(true)
    await mountAt(MobileMoreSheet, { path: '/switches/3', props: { open: true } })
    const cur = Array.from(dialog().querySelectorAll('a[aria-current="page"]'))
    expect(cur.map((a) => a.textContent?.trim())).toEqual(['Switches'])
  })
})
