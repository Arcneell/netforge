import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import Button from './Button.vue'

describe('Button touch targets', () => {
  it.each(['sm', 'md', 'lg'] as const)('size %s has a 44px mobile min height', (size) => {
    const w = mount(Button, { props: { size }, slots: { default: 'Go' } })
    expect(w.classes()).toContain('max-md:min-h-11')
    expect(w.classes()).not.toContain('max-md:min-w-11')
  })

  it('iconOnly adds a 44px mobile min width', () => {
    const w = mount(Button, { props: { iconOnly: true, ariaLabel: 'x' } })
    expect(w.classes()).toContain('max-md:min-h-11')
    expect(w.classes()).toContain('max-md:min-w-11')
  })
})
