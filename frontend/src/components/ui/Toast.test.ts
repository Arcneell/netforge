import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { i18n } from '@/i18n'
import Toast from './Toast.vue'

enableAutoUnmount(afterEach)
afterEach(() => vi.unstubAllGlobals())

describe('Toast container', () => {
  it('sits above the mobile tab bar with a 1rem gap', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    )
    const w = mount(Toast, { global: { plugins: [createPinia(), i18n] } })
    expect(w.find('.fixed').classes()).toContain('max-md:bottom-[calc(var(--nf-tabbar-h)+1rem)]')
  })

  it('spans the screen width minus gutters on mobile', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    )
    const w = mount(Toast, { global: { plugins: [createPinia(), i18n] } })
    expect(w.find('.fixed').classes()).toContain('max-md:left-4')
  })
})
