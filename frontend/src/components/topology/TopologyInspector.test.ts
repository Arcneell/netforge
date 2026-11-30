import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import type { TopologyNodeData } from '@/api'
import { i18n } from '@/i18n'
import TopologyInspector from './TopologyInspector.vue'
import { inspectorLayoutClass } from './inspectorLayout'

const sw = {
  id: 'sw-1',
  label: 'core-01',
  kind: 'switch',
  entity_id: 1,
  parent: null,
} as unknown as TopologyNodeData

const mounted: VueWrapper[] = []

function mountInspector(node: TopologyNodeData | null = sw) {
  const wrapper = mount(TopologyInspector, {
    props: {
      node,
      edge: null,
      neighbours: [],
      locationLabel: null,
      sourceLabel: '',
      targetLabel: '',
      isAdmin: false,
    },
    global: { plugins: [i18n] },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return wrapper
}

const press = (key: string) =>
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))

afterEach(() => {
  while (mounted.length) mounted.pop()!.unmount()
})

describe('inspector layout', () => {
  it('floats over the graph', () => {
    expect(inspectorLayoutClass('graph')).toContain('absolute')
  })

  it('is a reserved side column next to the list, never overlaying the tables', () => {
    const cls = inspectorLayoutClass('list')
    expect(cls).not.toContain('absolute')
    expect(cls).toContain('flex-shrink-0')
  })
})

describe('inspector accessibility', () => {
  it('closes on Escape', () => {
    const wrapper = mountInspector()
    press('Escape')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('ignores Escape when nothing is selected, and other keys', () => {
    const empty = mountInspector(null)
    press('Escape')
    expect(empty.emitted('close')).toBeUndefined()
    const selected = mountInspector()
    press('a')
    expect(selected.emitted('close')).toBeUndefined()
  })

  it('announces only the title, not the whole panel', () => {
    const wrapper = mountInspector()
    expect(wrapper.find('aside').attributes('aria-live')).toBeUndefined()
    expect(wrapper.find('[aria-live="polite"]').text()).toContain('core-01')
  })
})
