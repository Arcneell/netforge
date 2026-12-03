import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n'
import { sitesApi, subnetsApi, vlansApi } from '@/api'
import type { Site, Vlan } from '@/api'
import type { SubnetTreeNode } from '@/api/endpoints/subnets'
import Pagination from '@/components/Pagination.vue'
import PrefixTreeTable from '@/components/prefixes/PrefixTreeTable.vue'
import { deferred, mountView, serverError, settle, stubMatchMedia } from '@/test/viewHarness'
import SubnetsListView from './SubnetsListView.vue'

vi.mock('@/api/endpoints/vrfs', () => ({ vrfsApi: { list: vi.fn().mockResolvedValue([]) } }))

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  subnetsApi: { list: vi.fn(), delete: vi.fn(), tree: vi.fn() },
  vlansApi: { list: vi.fn() },
  sitesApi: { list: vi.fn() },
}))

const list = vi.mocked(subnetsApi.list)
const tree = vi.mocked(subnetsApi.tree)
const t = i18n.global.t

type Wrapper = Awaited<ReturnType<typeof mountView>>['wrapper']

const page = (name: string, total = 120) => ({
  items: [{ id: name.length, cidr: name }],
  total,
  page: 1,
  page_size: 50,
})

function node(over: Partial<SubnetTreeNode> & { id: number; cidr: string }): SubnetTreeNode {
  return {
    site_id: 3,
    vrf_id: null,
    vlan_id: null,
    parent_subnet_id: null,
    description: null,
    gateway: null,
    usable: 254,
    used: 0,
    size: 256,
    allocated: 0,
    free_blocks: [],
    free_blocks_truncated: false,
    children: [],
    ...over,
  }
}

function fixture(): SubnetTreeNode[] {
  return [
    node({
      id: 1,
      cidr: '10.10.0.0/16',
      size: 65536,
      usable: 65534,
      allocated: 512,
      free_blocks: [{ cidr: '10.10.24.0/21', size: 2048 }],
      children: [
        node({ id: 2, cidr: '10.10.0.0/24', used: 250, parent_subnet_id: 1 }),
        node({ id: 3, cidr: '10.10.1.0/24', used: 10, parent_subnet_id: 1 }),
      ],
    }),
  ]
}

const sites = [{ id: 3, code: 'PAR1', name: 'Paris' }] as Site[]
const vlans = [
  { id: 2, vlan_id: 20, name: 'Servers' },
  { id: 4, vlan_id: 40, name: 'Voice' },
] as Vlan[]
const pageOf = (items: unknown[]) => ({ items, total: items.length, page: 1, page_size: 200 })

beforeEach(() => {
  stubMatchMedia()
  localStorage.clear()
  list.mockReset()
  tree.mockReset()
  tree.mockResolvedValue(fixture())
  list.mockResolvedValue(page('row') as never)
  vi.mocked(sitesApi.list).mockResolvedValue(pageOf(sites) as never)
  vi.mocked(vlansApi.list).mockResolvedValue(pageOf(vlans) as never)
})
afterEach(() => vi.unstubAllGlobals())

function btn(wrapper: Wrapper, text: string) {
  return wrapper.findAll('button').find((b) => b.text().includes(text))
}

describe('SubnetsListView', () => {
  it('loads the tree by default with the legend and a watch count', async () => {
    const { wrapper } = await mountView(SubnetsListView)
    await settle()

    expect(tree).toHaveBeenCalled()
    expect(list).not.toHaveBeenCalled()
    expect(wrapper.findComponent(PrefixTreeTable).exists()).toBe(true)
    expect(wrapper.text()).toContain('10.10.0.0/24')
    expect(wrapper.text()).toContain(t('usage.legend.carved'))
    expect(btn(wrapper, t('prefix.views.watch'))!.text()).toContain('2')
    expect(btn(wrapper, t('views.all'))!.attributes('aria-pressed')).toBe('true')
  })

  it('filters to watched nodes with ?usage=watch and hides free rows', async () => {
    const { wrapper } = await mountView(SubnetsListView, { query: { usage: 'watch' } })
    await settle()

    expect(wrapper.text()).toContain('10.10.0.0/24')
    expect(wrapper.text()).not.toContain('10.10.1.0/24')
    expect(wrapper.text()).not.toContain('10.10.24.0/21')
    expect(btn(wrapper, t('prefix.views.watch'))!.attributes('aria-pressed')).toBe('true')
  })

  it('passes deep-linked ids to the tree call', async () => {
    await mountView(SubnetsListView, { query: { site: '3', usage: 'watch' } })
    await settle()
    expect(tree).toHaveBeenCalledWith({ vrf_id: 0, site_id: 3, vlan_id: undefined })
  })

  it('ignores junk filter values', async () => {
    const { wrapper } = await mountView(SubnetsListView, { query: { usage: 'bogus', site: 'abc' } })
    await settle()
    expect(tree).toHaveBeenCalledWith({ vrf_id: 0, site_id: undefined, vlan_id: undefined })
    expect(btn(wrapper, t('views.all'))!.attributes('aria-pressed')).toBe('true')
    expect(btn(wrapper, t('views.save'))).toBeUndefined()
    expect(wrapper.findComponent(PrefixTreeTable).exists()).toBe(true)
    expect(wrapper.findAll('button[aria-label^="Remove filter"]')).toHaveLength(0)
    expect(wrapper.text()).not.toContain('bogus')
    expect(wrapper.text()).not.toContain('abc')
  })

  it('picking a VLAN chip writes the query and reloads the tree', async () => {
    const { wrapper } = await mountView(SubnetsListView)
    await settle()
    tree.mockClear()

    await wrapper.find('select[aria-label="VLAN"]').setValue('2')
    await settle()

    expect(wrapper.vm.$route.query.vlan).toBe('2')
    expect(tree).toHaveBeenCalledWith({ vrf_id: 0, site_id: undefined, vlan_id: 2 })
  })

  it('create-here pushes to the create form with a prefilled query', async () => {
    const { wrapper } = await mountView(SubnetsListView, { admin: true })
    await settle()
    const push = vi.spyOn(wrapper.vm.$router, 'push').mockResolvedValue(undefined)

    await btn(wrapper, t('prefix.free.createHere'))!.trigger('click')

    expect(push).toHaveBeenCalledTimes(1)
    const arg = push.mock.calls[0]![0] as { name: string; query: Record<string, string> }
    expect(arg.name).toBe('subnet-new')
    expect(arg.query).toMatchObject({ cidr: '10.10.24.0/21', parent: '1', site: '3' })
    expect(arg.query.from).toBe('/')
  })

  it('hides creation for viewers', async () => {
    const { wrapper } = await mountView(SubnetsListView)
    await settle()
    expect(btn(wrapper, t('subnet.new'))).toBeUndefined()
    expect(btn(wrapper, t('prefix.free.createHere'))).toBeUndefined()
  })

  it('shows creation for admins', async () => {
    const { wrapper } = await mountView(SubnetsListView, { admin: true })
    await settle()
    expect(btn(wrapper, t('subnet.new'))).toBeDefined()
  })

  it('typing in search switches to list mode with q', async () => {
    const { wrapper } = await mountView(SubnetsListView)
    await settle()
    await wrapper.find('input[type="search"]').setValue('10.10')
    await new Promise((r) => setTimeout(r, 300))
    await settle()

    expect(list).toHaveBeenCalledWith(expect.objectContaining({ q: '10.10' }))
    expect(wrapper.findComponent(PrefixTreeTable).exists()).toBe(false)
  })

  it('shows error state when load fails', async () => {
    list.mockRejectedValue(serverError())
    const { wrapper, ui } = await mountView(SubnetsListView, { query: { q: 'x' } })
    await settle()

    expect(ui.toasts.some((x) => x.kind === 'error')).toBe(true)
    expect(wrapper.text()).not.toContain(t('common.empty.title'))
    expect(wrapper.text()).toContain(t('errors.unknown'))
  })

  it('ignores stale page response', async () => {
    list.mockResolvedValueOnce(page('first-load') as never)
    const { wrapper } = await mountView(SubnetsListView, { query: { q: 'x' } })
    await settle()

    const slow = deferred<ReturnType<typeof page>>()
    const fast = deferred<ReturnType<typeof page>>()
    list.mockReturnValueOnce(slow.promise as never).mockReturnValueOnce(fast.promise as never)
    wrapper.findComponent(Pagination).vm.$emit('update:page', 2)
    await settle()
    wrapper.findComponent(Pagination).vm.$emit('update:page', 3)
    await settle()

    fast.resolve(page('page-three'))
    await settle()
    slow.resolve(page('page-two'))
    await settle()

    expect(wrapper.text()).toContain('page-three')
    expect(wrapper.text()).not.toContain('page-two')
  })

  it('shows error state when the tree load fails', async () => {
    tree.mockRejectedValue(serverError())
    const { wrapper, ui } = await mountView(SubnetsListView)
    await settle()

    expect(ui.toasts.some((x) => x.kind === 'error')).toBe(true)
    expect(wrapper.text()).not.toContain(t('common.empty.title'))
    expect(wrapper.text()).toContain(t('errors.unknown'))
  })

  it('switching to list clears usage', async () => {
    const { wrapper } = await mountView(SubnetsListView, { query: { usage: 'watch' } })
    await settle()
    await btn(wrapper, t('subnet.viewList'))!.trigger('click')
    await settle()
    expect(wrapper.vm.$route.query.usage).toBeUndefined()
    expect(list).toHaveBeenCalled()
    expect(wrapper.find('select[aria-label="Usage"]').exists()).toBe(false)
  })

  it('switching to tree clears q', async () => {
    const { wrapper } = await mountView(SubnetsListView, { query: { q: '10.' } })
    await settle()
    await btn(wrapper, t('subnet.viewTree'))!.trigger('click')
    await settle()
    expect(wrapper.vm.$route.query.q).toBeUndefined()
    expect(wrapper.findComponent(PrefixTreeTable).exists()).toBe(true)
  })

  it('saves the current filters as a view', async () => {
    const { wrapper } = await mountView(SubnetsListView, { query: { site: '3' } })
    await settle()

    await btn(wrapper, t('views.save'))!.trigger('click')
    await wrapper.find(`input[aria-label="${t('views.nameLabel')}"]`).setValue('Paris')
    await btn(wrapper, t('views.saveConfirm'))!.trigger('click')
    await settle()

    const key = Object.keys(localStorage).find((k) => k.endsWith('.prefixes'))!
    expect(key).toMatch(/^netforge\.views\..+\.prefixes$/)
    expect(JSON.parse(localStorage.getItem(key)!)[0]).toMatchObject({
      name: 'Paris',
      query: { site: '3' },
    })
    expect(btn(wrapper, 'Paris')!.attributes('aria-pressed')).toBe('true')
  })
})
