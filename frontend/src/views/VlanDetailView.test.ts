import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n'
import { ApiError, vlansApi } from '@/api'
import type { VlanDetail } from '@/api'
import { mount, enableAutoUnmount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { settle, stubMatchMedia } from '@/test/viewHarness'
import VlanDetailView from './VlanDetailView.vue'

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  vlansApi: { detail: vi.fn(), delete: vi.fn() },
}))

const t = i18n.global.t.bind(i18n.global)

const detail = (over: Partial<VlanDetail> = {}): VlanDetail =>
  ({
    vlan: { id: 5, vlan_id: 10, name: 'USERS', description: 'Staff', color: '#336699' },
    sites: [{ id: 1, code: 'PAR', name: 'Paris', subnet_count: 1, port_count: 2 }],
    subnets: [
      {
        id: 7,
        cidr: '10.0.7.0/24',
        site_id: 1,
        site_code: 'PAR',
        vrf_id: null,
        description: 'Users LAN',
        used: 50,
        usable: 100,
      },
    ],
    ports: [
      {
        port_id: 1,
        port_number: 4,
        port_label: 'uplink',
        mode: 'trunk',
        tagged: false,
        switch_id: 3,
        switch_name: 'sw-core',
        site_id: 1,
      },
      {
        port_id: 2,
        port_number: 5,
        port_label: null,
        mode: 'trunk',
        tagged: true,
        switch_id: 3,
        switch_name: 'sw-core',
        site_id: 1,
      },
    ],
    ports_total: 2,
    ...over,
  }) as unknown as VlanDetail

beforeEach(() => {
  stubMatchMedia()
  vi.mocked(vlansApi.detail).mockReset()
  vi.mocked(vlansApi.delete).mockReset()
})
enableAutoUnmount(afterEach)
afterEach(() => vi.unstubAllGlobals())

async function mountAtId(admin = false, rid = '5') {
  const pinia = createPinia()
  setActivePinia(pinia)
  if (admin) useAuthStore().user = { role: 'admin' } as never
  const stub = { template: '<div />' }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/vlans', name: 'vlans', component: stub },
      { path: '/vlans/:id', name: 'vlan-detail', component: stub },
      { path: '/:pathMatch(.*)*', component: stub },
    ],
  })
  await router.push(`/vlans/${rid}`)
  await router.isReady()
  const wrapper = mount(VlanDetailView, { global: { plugins: [pinia, i18n, router] } })
  return { wrapper, router }
}

const mountWithId = async (admin = false) => (await mountAtId(admin)).wrapper

describe('VlanDetailView', () => {
  it('shows a dedicated empty text when no site uses the VLAN', async () => {
    vi.mocked(vlansApi.detail).mockResolvedValue(detail({ sites: [] }))
    const wrapper = await mountWithId()
    await settle()
    expect(wrapper.text()).toContain('No site for this VLAN.')
  })

  it('renders the title, band, links, roles and truncation note', async () => {
    vi.mocked(vlansApi.detail).mockResolvedValue(detail({ ports_total: 250 }))
    const wrapper = await mountWithId()
    await settle()
    expect(wrapper.text()).toContain('VLAN 10 — USERS')
    const band = wrapper.get('[data-testid="vlan-band"]').text()
    expect(band).toContain('250')
    expect(band).toContain('50%')
    expect(wrapper.find('a[href="/subnets/7"]').exists()).toBe(true)
    expect(wrapper.find('a[href="/switches/3"]').exists()).toBe(true)
    expect(wrapper.text()).toContain(t('vlan.detail.native'))
    expect(wrapper.text()).toContain(t('vlan.detail.tagged'))
    expect(wrapper.text()).toContain(t('vlan.detail.portsTruncated', { shown: 2, total: 250 }))
  })

  it('shows not found on 404', async () => {
    vi.mocked(vlansApi.detail).mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'nope'))
    const wrapper = await mountWithId()
    await settle()
    expect(wrapper.text()).toContain(t('vlan.detail.notFound'))
    expect(wrapper.find('a[href="/vlans"]').exists()).toBe(true)
  })

  it('hides Edit and Delete from viewers', async () => {
    vi.mocked(vlansApi.detail).mockResolvedValue(detail())
    const wrapper = await mountWithId(false)
    await settle()
    expect(wrapper.text()).not.toContain(t('common.edit'))
    expect(wrapper.text()).not.toContain(t('common.delete'))
  })

  it('warns when deleting a VLAN in use, then goes to /vlans', async () => {
    vi.mocked(vlansApi.detail).mockResolvedValue(detail())
    vi.mocked(vlansApi.delete).mockResolvedValue(undefined as never)
    const { wrapper, router } = await mountAtId(true)
    const push = vi.spyOn(router, 'push')
    await settle()
    const del = wrapper.findAll('button').find((b) => b.text() === t('common.delete'))!
    await del.trigger('click')
    await settle()
    expect(document.body.textContent).toContain('1 prefix and 2 ports use this VLAN')
    const confirm = Array.from(document.body.querySelectorAll('button')).filter(
      (b) => b.textContent?.trim() === t('common.confirm'),
    )
    confirm[confirm.length - 1]!.click()
    await settle()
    expect(vlansApi.delete).toHaveBeenCalledWith(5)
    expect(push).toHaveBeenCalledWith({ name: 'vlans' })
  })

  it('worst fill is per site (summed), not per prefix', async () => {
    const sn = (id: number, used: number) => ({
      id,
      cidr: `10.0.${id}.0/24`,
      site_id: 1,
      site_code: 'PAR',
      vrf_id: null,
      description: null,
      used,
      usable: 254,
    })
    vi.mocked(vlansApi.detail).mockResolvedValue(
      detail({ subnets: [sn(1, 254), sn(2, 0)] as never }),
    )
    const wrapper = await mountWithId()
    await settle()
    const band = wrapper.get('[data-testid="vlan-band"]').text()
    expect(band).toContain('50%')
    expect(band).not.toContain('100%')
  })

  it('shows not found for a non-numeric id without calling the API', async () => {
    const { wrapper } = await mountAtId(false, 'abc')
    await settle()
    expect(wrapper.text()).toContain(t('vlan.detail.notFound'))
    expect(vlansApi.detail).not.toHaveBeenCalled()
  })
})
