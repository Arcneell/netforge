import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import EmptyState from './EmptyState.vue'

describe('EmptyState', () => {
  it('renders the default icon without an icon prop', () => {
    const wrapper = mount(EmptyState, { props: { title: 'Nothing' } })
    expect(wrapper.find('svg').exists()).toBe(true)
  })
})
