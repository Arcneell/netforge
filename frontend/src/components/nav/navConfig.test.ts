import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n } from '@/i18n'
import { useAuthStore } from '@/stores/auth'
import AppSidebar from '@/components/AppSidebar.vue'
import { isMoreActive, mobilePrimaryItems, visibleNavGroups } from './navConfig'

const paths = (isAdmin: boolean) =>
  visibleNavGroups(isAdmin).flatMap((g) => g.items.map((i) => i.to))

describe('navConfig', () => {
  it('shows four domain groups to an admin', () => {
    const groups = visibleNavGroups(true)
    expect(groups.map((g) => g.legendKey)).toEqual([
      null,
      'nav.sections.ipam',
      'nav.sections.infrastructure',
      'nav.sections.tools',
    ])
    expect(paths(true)).toEqual([
      '/',
      '/subnets',
      '/ips',
      '/vlans',
      '/sites',
      '/switches',
      '/devices',
      '/topology',
      '/assistant',
      '/data',
      '/settings',
    ])
  })

  it('hides admin-only items and the empty tools group from viewers', () => {
    expect(visibleNavGroups(false).map((g) => g.legendKey)).not.toContain('nav.sections.tools')
    const p = paths(false)
    for (const admin of ['/assistant', '/data', '/settings']) expect(p).not.toContain(admin)
  })

  it('lists mobile primary items in config order', () => {
    expect(mobilePrimaryItems(false).map((i) => i.to)).toEqual(['/subnets', '/ips', '/vlans'])
  })
})

describe('AppSidebar', () => {
  // The ui store reads the system colour scheme on creation; jsdom has no matchMedia.
  beforeEach(() => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockReturnValue({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    )
  })
  afterEach(() => vi.unstubAllGlobals())

  it('renders the domain legends for an admin', () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    useAuthStore().user = { id: 1, role: 'admin' } as never
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
    })
    const wrapper = mount(AppSidebar, { global: { plugins: [pinia, i18n, router] } })
    const legends = wrapper.findAll('p.nf-legend').map((p) => p.text())
    expect(legends).toEqual(['IPAM', 'Infrastructure', 'Tools'])
  })
})

describe('isMoreActive', () => {
  it('is true on a non-primary visible item, prefix matched', () => {
    expect(isMoreActive('/switches/3', true)).toBe(true)
    expect(isMoreActive('/', true)).toBe(true)
  })
  it('is false on primary items and hidden admin items', () => {
    expect(isMoreActive('/subnets', true)).toBe(false)
    expect(isMoreActive('/settings', false)).toBe(false)
  })
})
