import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { __resetBreakpointForTests } from '@/composables/useBreakpoint'
import { stubViewport } from '@/components/nav/mobileHarness'
import Segmented from './Segmented.vue'

const options = [
  { value: 'a', label: 'A' },
  { value: 'b', label: 'B' },
]

afterEach(() => {
  __resetBreakpointForTests()
  vi.unstubAllGlobals()
})

describe('Segmented', () => {
  it('emits the picked value and marks the active one', async () => {
    stubViewport(false)
    const w = mount(Segmented, { props: { modelValue: 'a', options } })
    expect(w.findAll('button')[0]!.attributes('aria-pressed')).toBe('true')
    await w.findAll('button')[1]!.trigger('click')
    expect(w.emitted('update:modelValue')![0]).toEqual(['b'])
  })

  it('has 44 px targets on mobile only', () => {
    stubViewport(true)
    const mobile = mount(Segmented, { props: { modelValue: 'a', options } })
    expect(mobile.findAll('button').every((b) => b.classes().includes('min-h-11'))).toBe(true)
    mobile.unmount()
    __resetBreakpointForTests()
    stubViewport(false)
    const desktop = mount(Segmented, { props: { modelValue: 'a', options } })
    expect(desktop.findAll('button').some((b) => b.classes().includes('min-h-11'))).toBe(false)
  })
})
