import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { i18n } from '@/i18n'
import type { Port, PortOccupancy, Vlan } from '@/api'
import SwitchRackView from './SwitchRackView.vue'

const ports = [
  {
    id: 1,
    switch_id: 1,
    number: 12,
    label: null,
    mode: 'access',
    admin_status: 'up',
    native_vlan_id: 5,
    connected_device_id: 9,
  },
  { id: 2, switch_id: 1, number: 13, label: null, mode: 'access', admin_status: 'up' },
] as Port[]
const vlans = new Map([[5, { id: 5, vlan_id: 21, name: 'it' } as Vlan]])
const occupancy = [
  {
    port_id: 1,
    number: 12,
    mode: 'access',
    admin_status: 'up',
    occupant: { kind: 'device', id: 9, label: 'pc-it-047' },
  },
] as PortOccupancy[]

describe('SwitchRackView live line', () => {
  it('shows state, VLAN and occupant of the tapped port in text', async () => {
    const wrapper = mount(SwitchRackView, {
      props: { ports, vlans, occupancy },
      global: { plugins: [i18n] },
    })
    expect(wrapper.find('[aria-live="polite"]').text()).toBe('')
    await wrapper
      .findAll('button')
      .find((b) => b.text() === '12')!
      .trigger('click')
    const live = wrapper.find('[aria-live="polite"]').text()
    expect(live).toContain('Port 12 · access · VLAN 21 · pc-it-047')
    expect(live).toContain('21')
    expect(live).toContain('pc-it-047')
    expect(wrapper.emitted('select')).toHaveLength(1)
  })
})
