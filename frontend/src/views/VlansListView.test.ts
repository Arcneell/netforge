import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n } from '@/i18n'
import { vlansApi } from '@/api'
import type { VlanMatrix } from '@/api'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import DataTable from '@/components/DataTable.vue'
import VlanMatrixTable from '@/components/vlans/VlanMatrixTable.vue'
import VlanMobileList from '@/components/vlans/VlanMobileList.vue'
import { __resetBreakpointForTests } from '@/composables/useBreakpoint'
import { mountAt, stubViewport } from '@/components/nav/mobileHarness'
import { useAuthStore } from '@/stores/auth'
import { settle } from '@/test/viewHarness'
import VlansListView from './VlansListView.vue'

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  vlansApi: { matrix: vi.fn(), delete: vi.fn() },
}))

const matrix = vi.mocked(vlansApi.matrix)
const del = vi.mocked(vlansApi.delete)

const sub = (id: number, cidr: string, used: number, usable: number) => ({
  id,
  cidr,
  used,
  usable,
})
const fixture = (): VlanMatrix => ({
  sites: [
    { id: 1, code: 'PAR', name: 'Paris' },
    { id: 2, code: 'LYO', name: 'Lyon' },
  ],
  vlans: [
    {
      id: 10,
      vlan_id: 10,
      name: 'users',
      color: null,
      description: null,
      port_count: 3,
      cells: [
        { site_id: 1, subnets: [sub(100, '10.0.10.0/24', 95, 100)] },
        { site_id: 2, subnets: [sub(101, '10.1.10.0/24', 10, 100)] },
      ],
    },
    {
      id: 20,
      vlan_id: 20,
      name: 'voice',
      color: null,
      description: null,
      port_count: 0,
      cells: [{ site_id: 2, subnets: [sub(102, '10.1.20.0/24', 10, 100)] }],
    },
    {
      id: 30,
      vlan_id: 30,
      name: 'spare',
      color: null,
      description: null,
      port_count: 0,
      cells: [],
    },
    {
      id: 40,
      vlan_id: 40,
      name: 'legacy',
      color: null,
      description: null,
      port_count: 2,
      cells: [],
    },
  ],
})

beforeEach(() => {
  stubViewport(false)
  matrix.mockReset()
  del.mockReset()
  matrix.mockResolvedValue(fixture())
  localStorage.clear()
})
afterEach(() => {
  __resetBreakpointForTests()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function mountPage(path = '/vlans', admin = true) {
  const res = await mountAt(VlansListView, { admin, path })
  await settle()
  return res
}

type Wrapper = Awaited<ReturnType<typeof mountPage>>['wrapper']
const pressedLabels = (w: Wrapper) =>
  w
    .findAll('button[aria-pressed="true"]')
    .map((b) => b.text())
    .join('|')
const shownMatrix = (w: Wrapper) => w.findComponent(VlanMatrixTable).props('matrix') as VlanMatrix
const clickList = async (w: Wrapper) => {
  const btn = w.findAll('button').find((b) => b.text() === i18n.global.t('vlan.modes.list'))!
  await btn.trigger('click')
  await settle()
}

describe('VlansListView', () => {
  it('renders the matrix by default with counts and subtitle', async () => {
    const { wrapper } = await mountPage()
    expect(matrix).toHaveBeenCalledTimes(1)
    expect(wrapper.findComponent(VlanMatrixTable).exists()).toBe(true)
    const watch = wrapper.findAll('button').find((b) => b.text().includes('Watch list'))!
    expect(watch.text()).toContain('1')
    expect(wrapper.text()).toContain('4 VLANs on 2 sites, 1 to watch')
  })

  it('?usage=watch keeps only the hot VLAN', async () => {
    const { wrapper } = await mountPage('/vlans?usage=watch')
    expect(shownMatrix(wrapper).vlans.map((v) => v.id)).toEqual([10])
  })

  it('?site=<id> keeps a single site column', async () => {
    const { wrapper } = await mountPage('/vlans?site=2')
    expect(shownMatrix(wrapper).sites.map((s) => s.code)).toEqual(['LYO'])
  })

  it('ignores junk filters and keeps All pressed', async () => {
    const { wrapper } = await mountPage('/vlans?site=abc&usage=bogus')
    expect(shownMatrix(wrapper).vlans).toHaveLength(4)
    expect(pressedLabels(wrapper)).toContain('All')
  })

  it('ignores a site that is not in the matrix', async () => {
    const { wrapper } = await mountPage('/vlans?site=99')
    expect(shownMatrix(wrapper).vlans).toHaveLength(4)
    expect(shownMatrix(wrapper).sites).toHaveLength(2)
    expect(pressedLabels(wrapper)).toContain('All')
  })

  it('writes q to the URL after the debounce and filters rows', async () => {
    const { wrapper, router } = await mountPage()
    await wrapper.find('input[type="search"]').setValue('users')
    expect(router.currentRoute.value.query.q).toBeUndefined()
    await new Promise((r) => setTimeout(r, 300))
    await settle()
    expect(router.currentRoute.value.query.q).toBe('users')
    expect(shownMatrix(wrapper).vlans.map((v) => v.id)).toEqual([10])
  })

  it('does not write any query on mount', async () => {
    const { router } = await mountPage()
    expect(router.currentRoute.value.fullPath).toBe('/vlans')
  })

  it('list mode renders a DataTable with site and prefix counts and stores the mode', async () => {
    const { wrapper } = await mountPage()
    await clickList(wrapper)
    expect(localStorage.getItem('netforge.vlans.mode')).toContain('list')
    expect(wrapper.findComponent(VlanMatrixTable).exists()).toBe(false)
    expect(wrapper.findComponent(DataTable).exists()).toBe(true)
    const rows = wrapper.findAll('tbody tr')
    expect(rows).toHaveLength(4)
    expect(rows[0]!.text()).toContain('users')
    // users: 2 sites and 2 prefixes
    expect(rows[0]!.findAll('td').filter((c) => c.text() === '2')).toHaveLength(2)
  })

  it('deleting an in-use VLAN warns, then deletes and reloads', async () => {
    del.mockResolvedValue(undefined as never)
    const { wrapper } = await mountPage()
    wrapper.findComponent(VlanMatrixTable).vm.$emit('delete-vlan', fixture().vlans[0])
    await settle()
    const dialog = wrapper.findComponent(ConfirmDialog)
    expect(dialog.props('open')).toBe(true)
    expect(dialog.props('message')).toContain(
      i18n.global.t('vlan.deleteInUse', { subnets: 2, ports: 3 }),
    )
    dialog.vm.$emit('confirm')
    await settle()
    expect(del).toHaveBeenCalledWith(10)
    expect(matrix).toHaveBeenCalledTimes(2)
  })

  it('viewer sees no create or delete controls', async () => {
    const { wrapper } = await mountPage('/vlans', false)
    expect(wrapper.text()).not.toContain('New VLAN')
    expect(wrapper.findComponent(VlanMatrixTable).props('canDelete')).toBe(false)
    expect(wrapper.text()).not.toContain(i18n.global.t('common.delete'))
    await clickList(wrapper)
    expect(wrapper.find('button[aria-label="Edit"]').exists()).toBe(false)
    expect(wrapper.find('button[aria-label="Delete"]').exists()).toBe(false)
  })

  it('redirects a legacy ?highlight=<id> to the detail page', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    useAuthStore().user = { id: 1, role: 'admin' } as never
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/vlans', name: 'vlans', component: { template: '<div />' } },
        { path: '/vlans/:id', name: 'vlan-detail', component: { template: '<div />' } },
      ],
    })
    await router.push('/vlans?highlight=5')
    await router.isReady()
    const replace = vi.spyOn(router, 'replace')
    mount(VlansListView, { global: { plugins: [pinia, i18n, router] } })
    await settle()
    expect(replace).toHaveBeenCalledWith({ name: 'vlan-detail', params: { id: 5 } })
  })

  it('renders the mobile list on mobile', async () => {
    stubViewport(true)
    const { wrapper } = await mountPage()
    expect(wrapper.findComponent(VlanMobileList).exists()).toBe(true)
    expect(wrapper.findComponent(VlanMatrixTable).exists()).toBe(false)
  })
})
