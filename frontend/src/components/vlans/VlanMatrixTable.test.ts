import { afterEach, describe, expect, it } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n } from '@/i18n'
import type { VlanMatrix } from '@/api'
import VlanMatrixTable from './VlanMatrixTable.vue'

enableAutoUnmount(afterEach)

const sub = (id: number, used: number, usable = 100) => ({
  id,
  cidr: `10.0.${id}.0/24`,
  used,
  usable,
})
const base = { color: null, description: null, port_count: 0 }

const matrix: VlanMatrix = {
  sites: [
    { id: 1, code: 'LON', name: 'London' },
    { id: 2, code: 'PAR', name: 'Paris' },
  ],
  vlans: [
    {
      ...base,
      id: 10,
      vlan_id: 210,
      name: 'USERS',
      cells: [{ site_id: 1, subnets: [sub(5, 95)] }],
    },
    {
      ...base,
      id: 11,
      vlan_id: 220,
      name: 'VOICE',
      cells: [{ site_id: 2, subnets: [sub(6, 10), sub(7, 10)] }],
    },
    { ...base, id: 12, vlan_id: 999, name: 'GHOST', cells: [] },
    { ...base, id: 13, vlan_id: 998, name: 'BUSY', port_count: 3, cells: [] },
  ],
}

function setup(canDelete = true) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/subnets', name: 'subnets', component: { template: '<div />' } },
      { path: '/:p(.*)*', component: { template: '<div />' } },
    ],
  })
  return mount(VlanMatrixTable, {
    props: { matrix, canDelete },
    global: { plugins: [i18n, router] },
  })
}

describe('VlanMatrixTable', () => {
  it('headers are site codes with site name title', () => {
    const w = setup()
    const ths = w.findAll('th')
    expect(ths.map((h) => h.text())).toEqual(['VLAN', 'LON', 'PAR'])
    expect(ths[1]!.attributes('title')).toBe('London')
  })

  it('VLAN name links to detail', () => {
    const w = setup()
    expect(w.find('a[href="/vlans/10"]').text()).toContain('USERS')
  })

  it('single-subnet cell shows CIDR and links to subnet', () => {
    const w = setup()
    expect(w.find('a[href="/subnets/5"]').text()).toContain('10.0.5.0/24')
  })

  it('multi-subnet cell shows count and links to filtered list', () => {
    const w = setup()
    const a = w.find('a[href^="/subnets?"]')
    expect(a.text()).toContain('2 subnets')
    expect(a.attributes('href')).toContain('vlan=11')
  })

  it('absent cell shows a dash', () => {
    const w = setup()
    const cells = w.findAll('tbody tr')[0]!.findAll('td')
    expect(cells[2]!.text()).toBe('—')
  })

  it('danger tint at 95 percent only', () => {
    const w = setup()
    const cells = w.findAll('tbody tr')[0]!.findAll('td')
    expect(cells[1]!.classes().join(' ')).toContain('bg-danger')
    const other = w.findAll('tbody tr')[1]!.findAll('td')[2]!
    expect(other.classes().join(' ')).not.toContain('bg-danger')
  })

  it('orphan row spans all sites with delete button', async () => {
    const w = setup()
    const td = w.findAll('tbody tr')[2]!.findAll('td')[1]!
    expect(td.attributes('colspan')).toBe('2')
    expect(td.text()).toContain('No subnet on any site')
    expect(td.text()).toContain('delete?')
    await td.find('button').trigger('click')
    expect(w.emitted('delete-vlan')![0]![0]).toMatchObject({ id: 12 })
  })

  it('orphan with ports has no button', () => {
    const w = setup()
    const td = w.findAll('tbody tr')[3]!.findAll('td')[1]!
    expect(td.text()).toContain('used by 3 ports')
    expect(td.find('button').exists()).toBe(false)
  })

  it('canDelete false hides the button', () => {
    expect(setup(false).find('button').exists()).toBe(false)
  })

  it('wrapper scrolls and first column is sticky', () => {
    const w = setup()
    expect(w.classes()).toContain('overflow-x-auto')
    expect(w.find('tbody td').classes()).toContain('sticky')
    expect(w.find('th').classes()).toContain('sticky')
  })
})
