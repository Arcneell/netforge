import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n } from '@/i18n'
import type { Site, Vlan } from '@/api'
import type { SubnetFreeBlock, SubnetTreeNode } from '@/api/endpoints/subnets'
import type { PrefixRow } from '@/utils/prefixTree'
import { __resetBreakpointForTests } from '@/composables/useBreakpoint'
import PrefixTreeTable from './PrefixTreeTable.vue'

enableAutoUnmount(afterEach)

function node(over: Partial<SubnetTreeNode> & { id: number; cidr: string }): SubnetTreeNode {
  return {
    site_id: 1,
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

const child = node({ id: 2, cidr: '10.10.0.0/24', used: 10 })
const full = node({ id: 3, cidr: '10.10.1.0/24', used: 242 })
const parent = node({
  id: 1,
  cidr: '10.10.0.0/16',
  size: 65536,
  usable: 65534,
  allocated: 512,
  children: [child, full],
})
const block: SubnetFreeBlock = { cidr: '10.10.24.0/21', size: 2048 }
const synthetic = node({ id: -1, cidr: '10.0.0.0/8', synthetic: true, size: 1 << 24 })

const prefixRow = (n: SubnetTreeNode, over: Partial<PrefixRow> = {}): PrefixRow =>
  ({
    kind: 'prefix',
    key: `p${n.id}`,
    node: n,
    depth: 0,
    expandable: false,
    expanded: false,
    ...over,
  }) as PrefixRow

const freeRow: PrefixRow = {
  kind: 'free',
  key: 'f1',
  block,
  parent,
  depth: 1,
  fit: { count: 8, prefix: 24 },
}

const sites = new Map<number, Site>([[1, { id: 1, code: 'PAR1' } as Site]])
const vlans = new Map<number, Vlan>()

function stubMedia(mobile: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((q: string) => ({
      matches: mobile && q.includes('max-width'),
      media: q,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )
}

function setup(rows: PrefixRow[], canCreate = true) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:p(.*)*', component: { template: '<div />' } }],
  })
  return mount(PrefixTreeTable, {
    props: { rows, sitesById: sites, vlansById: vlans, canCreate },
    global: { plugins: [i18n, router] },
  })
}

beforeEach(() => {
  __resetBreakpointForTests()
  stubMedia(false)
})
afterEach(() => {
  vi.unstubAllGlobals()
  __resetBreakpointForTests()
})

describe('PrefixTreeTable desktop', () => {
  it('renders seven headers in order', () => {
    const w = setup([prefixRow(child)])
    expect(w.findAll('th').map((h) => h.text())).toEqual([
      'Prefix',
      'Site',
      'VLAN',
      'Usage',
      'Free',
      'State',
      'Description',
    ])
  })

  it('toggle button reflects state and emits toggle without open', async () => {
    const w = setup([prefixRow(parent, { expandable: true, expanded: true })])
    const btn = w.find('button[aria-expanded]')
    expect(btn.attributes('aria-expanded')).toBe('true')
    expect(btn.attributes('aria-label')).toBe('Collapse 10.10.0.0/16')
    await btn.trigger('click')
    expect(w.emitted('toggle')).toEqual([[1]])
    expect(w.emitted('open')).toBeUndefined()
  })

  it('row click emits open and shows site code', async () => {
    const w = setup([prefixRow(child)])
    expect(w.text()).toContain('PAR1')
    await w.find('tbody tr').trigger('click')
    expect(w.emitted('open')).toEqual([[2]])
  })

  it('synthetic row has no link and click emits nothing', async () => {
    const w = setup([prefixRow(synthetic)])
    expect(w.find('a').exists()).toBe(false)
    expect(w.text()).toContain('Auto')
    await w.find('tbody tr').trigger('click')
    expect(w.emitted('open')).toBeUndefined()
  })

  it('free row shows size, fit and emits create-here', async () => {
    const w = setup([freeRow])
    expect(w.text()).toContain('Free space')
    expect(w.text()).toContain('2,048 addresses, room for 8 × /24')
    await w
      .findAll('button')
      .find((b) => b.text() === 'Create a prefix here')!
      .trigger('click')
    expect(w.emitted('create-here')).toEqual([[block, parent]])
  })

  it('free row without fit only shows addresses; no button when canCreate=false', () => {
    const w = setup([{ ...freeRow, fit: null } as PrefixRow], false)
    expect(w.text()).toContain('2,048 addresses')
    expect(w.text()).not.toContain('room for')
    expect(w.find('button').exists()).toBe(false)
  })

  it('shows state tags', () => {
    const leaf = node({ id: 5, cidr: '10.5.0.0/24', used: 241 })
    const w = setup([prefixRow(leaf), prefixRow(parent)])
    expect(w.text()).toContain('Nearly full')
    expect(w.text()).toContain('1 saturated child')
  })

  it('freeTruncated row shows muted notice', () => {
    const w = setup([{ kind: 'freeTruncated', key: 't1', parent, depth: 1 }])
    expect(w.text()).toContain('Smaller free blocks not shown')
  })
})

describe('PrefixTreeTable mobile', () => {
  beforeEach(() => {
    __resetBreakpointForTests()
    stubMedia(true)
  })

  it('renders stacked li rows and no table', () => {
    const w = setup([prefixRow(child), freeRow])
    expect(w.find('table').exists()).toBe(false)
    expect(w.findAll('li')).toHaveLength(2)
    expect(w.text()).toContain('Create here')
  })

  it('renders the CIDR as a link to the prefix, none for synthetic rows', () => {
    const w = setup([prefixRow(child), prefixRow(synthetic)])
    const links = w.findAll('a')
    expect(links).toHaveLength(1)
    expect(links[0]!.attributes('href')).toBe('/subnets/2')
    expect(links[0]!.text()).toBe('10.10.0.0/24')
  })

  it('hides create button when canCreate=false', () => {
    const w = setup([freeRow], false)
    expect(w.text()).not.toContain('Create here')
    expect(w.text()).toContain('Free space')
  })
})
