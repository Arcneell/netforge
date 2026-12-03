import { afterEach, describe, expect, it } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n } from '@/i18n'
import type { VlanMatrix } from '@/api'
import VlanMobileList from './VlanMobileList.vue'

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
      cells: [
        { site_id: 1, subnets: [sub(5, 10)] },
        { site_id: 2, subnets: [sub(6, 20), sub(7, 30)] },
      ],
    },
    { ...base, id: 13, vlan_id: 998, name: 'BUSY', port_count: 3, cells: [] },
    { ...base, id: 14, vlan_id: 997, name: 'FREE', cells: [] },
  ],
}

function setup(canDelete = true) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:p(.*)*', component: { template: '<div />' } }],
  })
  return mount(VlanMobileList, {
    props: { matrix, canDelete },
    global: { plugins: [i18n, router] },
  })
}

describe('VlanMobileList', () => {
  it('collapsed shows name and site count', () => {
    const w = setup()
    const li = w.findAll('li')[0]!
    expect(li.text()).toContain('USERS')
    expect(li.text()).toContain('2 sites')
    expect(li.find('button').attributes('aria-expanded')).toBe('false')
    expect(w.find('a[href="/subnets/5"]').exists()).toBe(false)
  })

  it('tap expands with sites, subnet links and detail link', async () => {
    const w = setup()
    await w.findAll('li')[0]!.find('button').trigger('click')
    const li = w.findAll('li')[0]!
    expect(li.find('button').attributes('aria-expanded')).toBe('true')
    expect(li.text()).toContain('LON')
    expect(li.text()).toContain('PAR')
    expect(li.find('a[href="/subnets/5"]').exists()).toBe(true)
    expect(li.find('a[href="/subnets/7"]').exists()).toBe(true)
    expect(li.find('a[href="/vlans/10"]').text()).toBe('View VLAN')
  })

  it('orphan with ports has no delete button', async () => {
    const w = setup()
    await w.findAll('li')[1]!.find('button').trigger('click')
    const li = w.findAll('li')[1]!
    expect(li.text()).toContain('used by 3 ports')
    expect(li.findAll('button')).toHaveLength(1)
  })

  it('free orphan emits delete-vlan', async () => {
    const w = setup()
    await w.findAll('li')[2]!.find('button').trigger('click')
    const del = w.findAll('li')[2]!.findAll('button')[1]!
    expect(del.text()).toBe('Delete')
    await del.trigger('click')
    expect(w.emitted('delete-vlan')![0]![0]).toMatchObject({ id: 14 })
  })

  it('canDelete false hides delete', async () => {
    const w = setup(false)
    await w.findAll('li')[2]!.find('button').trigger('click')
    expect(w.findAll('li')[2]!.findAll('button')).toHaveLength(1)
  })
})
