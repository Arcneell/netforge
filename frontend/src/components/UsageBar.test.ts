import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import UsageBar from './UsageBar.vue'

describe('UsageBar', () => {
  it('flags danger at 94 %', () => {
    const w = mount(UsageBar, { props: { used: 240, total: 254 } })
    const meter = w.get('[role="meter"]')
    expect(meter.attributes('aria-valuenow')).toBe('94')
    expect(meter.attributes('aria-valuemin')).toBe('0')
    expect(meter.attributes('aria-valuemax')).toBe('100')
    expect(w.get('[data-segment="used"]').classes()).toContain('bg-danger')
  })

  it('uses warning colour between 80 and 90 %', () => {
    const w = mount(UsageBar, { props: { used: 85, total: 100 } })
    expect(w.get('[data-segment="used"]').classes()).toContain('bg-warning')
  })

  it('renders carved then used segments', () => {
    const w = mount(UsageBar, { props: { used: 10, carved: 20, total: 100 } })
    const carved = w.get('[data-segment="carved"]')
    const used = w.get('[data-segment="used"]')
    expect(carved.attributes('style')).toContain('width: 20%')
    expect(used.attributes('style')).toContain('width: 10%')
    expect(carved.classes()).toContain('bg-usage-carved')
    expect(used.classes()).toContain('bg-primary-600')
    expect(w.text()).toContain('30%')
    expect(w.get('[role="meter"]').attributes('aria-valuenow')).toBe('30')
  })

  it('shows an empty track when total is 0', () => {
    const w = mount(UsageBar, { props: { used: 5, total: 0 } })
    expect(w.get('[role="meter"]').attributes('aria-valuenow')).toBe('0')
    for (const seg of w.findAll('[data-segment]')) {
      expect(seg.attributes('style')).toContain('width: 0%')
    }
  })

  it('block variant puts figures above the bar', () => {
    const w = mount(UsageBar, { props: { used: 10, total: 100, variant: 'block' } })
    expect(w.text()).toContain('10 / 100')
    const html = w.html()
    expect(html.indexOf('10 / 100')).toBeLessThan(html.indexOf('role="meter"'))
  })
})
