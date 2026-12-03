import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n } from '@/i18n'
import type { Port, PortOccupancy } from '@/api'
import PortTable from './PortTable.vue'

enableAutoUnmount(afterEach)

const openIp = vi.hoisted(() => vi.fn())
vi.mock('@/composables/useIpPanel', () => ({ useIpPanel: () => ({ openIp }) }))
const auth = vi.hoisted(() => ({ isAdmin: { value: true, __v_isRef: true } }))
vi.mock('@/composables/useAuth', () => ({ useAuth: () => auth }))

const port = (id: number): Port =>
  ({ id, switch_id: 1, number: id, label: null, mode: 'access', admin_status: 'up' }) as Port

const occupancy: PortOccupancy[] = [
  {
    port_id: 1,
    number: 1,
    mode: 'access',
    admin_status: 'up',
    occupant: { kind: 'ip', id: 42, label: '10.0.0.5 (pc-1)' },
  },
  {
    port_id: 2,
    number: 2,
    mode: 'access',
    admin_status: 'up',
    occupant: { kind: 'device', id: 8, label: 'printer' },
  },
]

function setup() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/devices/:id/edit', name: 'device-edit', component: { template: '<div />' } },
    ],
  })
  const wrapper = mount(PortTable, {
    props: { ports: [port(1), port(2), port(3)], vlans: new Map(), occupancy },
    global: { plugins: [createPinia(), i18n, router] },
  })
  return wrapper
}

describe('PortTable occupant column', () => {
  it('shows an IP occupant as a button opening the panel without selecting the row', async () => {
    openIp.mockReset()
    const wrapper = setup()
    const btn = wrapper.findAll('button').find((b) => b.text() === '10.0.0.5 (pc-1)')!
    expect(btn).toBeTruthy()
    await btn.trigger('click')
    expect(openIp).toHaveBeenCalledWith(42)
    expect(wrapper.emitted('select')).toBeUndefined()
  })

  it('links a device occupant to device-edit for admins', () => {
    auth.isAdmin.value = true
    const wrapper = setup()
    const a = wrapper.findAll('a').find((x) => x.text() === 'printer')!
    expect(a.attributes('href')).toBe('/devices/8/edit')
  })

  it('shows a device occupant as plain text for viewers', () => {
    auth.isAdmin.value = false
    const wrapper = setup()
    expect(wrapper.findAll('a')).toHaveLength(0)
    expect(wrapper.text()).toContain('printer')
    auth.isAdmin.value = true
  })
})

describe('PortTable mobile cards', () => {
  it('keeps port, label, mode, VLAN and occupant; hides status and notes', () => {
    const labels = setup()
      .findAll('dt')
      .map((d) => d.text())
    expect(labels).toContain(i18n.global.t('port.fields.mode'))
    expect(labels).toContain(i18n.global.t('port.fields.nativeVlan'))
    expect(labels).toContain(i18n.global.t('port.fields.occupant'))
    expect(labels).not.toContain(i18n.global.t('port.fields.adminStatus'))
    expect(labels).not.toContain(i18n.global.t('port.fields.notes'))
  })
})
