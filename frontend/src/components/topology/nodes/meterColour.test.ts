import { mount } from '@vue/test-utils'
import { ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { i18n } from '@/i18n'
import { TOPOLOGY_GRAPH_API } from '../types'
import BandNode from './BandNode.vue'
import SwitchNode from './SwitchNode.vue'

const provide = { [TOPOLOGY_GRAPH_API as symbol]: { focus: ref(null) } }
const global = {
  plugins: [i18n],
  provide,
  stubs: { Handle: true },
}

function bandMeter(used: number, total: number) {
  const w = mount(BandNode, {
    props: {
      id: 'b',
      data: {
        topo: null,
        collapsed: true,
        switchCount: 1,
        serverCount: 0,
        deviceCount: 0,
        linkCount: 0,
        portsUsed: used,
        portsTotal: total,
        unplaced: false,
      },
    },
    global,
  })
  return w.find('div.h-full[style*=width]')
}

function switchMeter(used: number, total: number) {
  const w = mount(SwitchNode, {
    props: {
      id: 's',
      data: {
        topo: {
          id: 's',
          label: 'sw',
          kind: 'switch',
          entity_id: 1,
          ports_used: used,
          ports_total: total,
        },
        isolated: false,
        roomLabel: null,
      },
    },
    global,
  })
  return w.find('div.h-full[style*=width]')
}

describe.each([
  ['BandNode', bandMeter],
  ['SwitchNode', switchMeter],
])('%s port meter colour', (_name, meter) => {
  it('is neutral below 80 %', () => {
    const c = meter(79, 100).classes()
    expect(c).not.toContain('bg-warning')
    expect(c).not.toContain('bg-danger')
  })
  it('is warning from 80 %', () => {
    expect(meter(80, 100).classes()).toContain('bg-warning')
  })
  it('stays warning at 89 % and is danger from 90 %', () => {
    expect(meter(89, 100).classes()).toContain('bg-warning')
    expect(meter(90, 100).classes()).toContain('bg-danger')
  })
})
