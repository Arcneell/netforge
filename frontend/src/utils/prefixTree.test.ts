import { describe, expect, it } from 'vitest'
import type { SubnetFreeBlock, SubnetTreeNode } from '@/api/endpoints/subnets'
import {
  countReal,
  countWatched,
  defaultExpanded,
  expandableIds,
  filterTree,
  flattenPrefixTree,
  freeBlockFit,
  isContainer,
  matchesUsage,
  parseUsageFilter,
  prefixFree,
  prefixTags,
  prefixUsage,
  saturatedChildren,
} from './prefixTree'

let nextId = 1
function node(over: Partial<SubnetTreeNode> = {}): SubnetTreeNode {
  return {
    id: nextId++,
    cidr: '10.0.0.0/24',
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
const fb = (cidr: string, size = 64): SubnetFreeBlock => ({ cidr, size })

describe('prefixUsage', () => {
  it('leaf uses usable', () => {
    const u = prefixUsage(node({ usable: 254, used: 127 }))
    expect(u).toMatchObject({ carved: 0, used: 127, total: 254, ratio: 0.5 })
  })
  it('real container uses size and allocated', () => {
    const u = prefixUsage(node({ size: 65536, allocated: 16384, used: 10, children: [node()] }))
    expect(u).toMatchObject({ carved: 16384, used: 10, total: 65536 })
  })
  it('synthetic ignores used', () => {
    const u = prefixUsage(node({ synthetic: true, size: 65536, allocated: 512, used: 30 }))
    expect(u).toMatchObject({ carved: 512, used: 0, total: 65536 })
  })
  it('isContainer', () => {
    expect(isContainer(node())).toBe(false)
    expect(isContainer(node({ allocated: 4 }))).toBe(true)
    expect(isContainer(node({ children: [node()] }))).toBe(true)
    expect(isContainer(node({ synthetic: true }))).toBe(true)
  })
})

describe('prefixFree', () => {
  it('leaf', () => expect(prefixFree(node({ usable: 254, used: 127 }))).toBe(127))
  it('container', () =>
    expect(prefixFree(node({ size: 65536, allocated: 16384, used: 10, children: [node()] }))).toBe(
      49142,
    ))
  it('overfull', () => expect(prefixFree(node({ usable: 10, used: 20 }))).toBe(0))
})

describe('prefixTags', () => {
  const hot = () => node({ usable: 100, used: 92 })
  it('nearlyFull leaf', () =>
    expect(prefixTags(node({ usable: 100, used: 95 }))).toEqual([{ kind: 'nearlyFull' }]))
  it('saturated children', () =>
    expect(prefixTags(node({ size: 1000, allocated: 300, children: [hot()] }))).toEqual([
      { kind: 'saturatedChildren', count: 1 },
    ]))
  it('healthy container', () =>
    expect(prefixTags(node({ size: 1000, allocated: 100, children: [node()] }))).toEqual([
      { kind: 'container' },
    ]))
  it('active leaf', () =>
    expect(prefixTags(node({ usable: 100, used: 50 }))).toEqual([{ kind: 'active' }]))
  it('nearly full container with saturated children', () =>
    expect(prefixTags(node({ size: 1000, allocated: 910, children: [hot(), hot()] }))).toEqual([
      { kind: 'nearlyFull' },
      { kind: 'saturatedChildren', count: 2 },
    ]))
  it('saturatedChildren excludes synthetic children', () =>
    expect(
      saturatedChildren(
        node({
          children: [node({ synthetic: true, size: 100, allocated: 100, children: [node()] })],
        }),
      ),
    ).toBe(0))
})

describe('usage filter', () => {
  it('parse', () => {
    expect(parseUsageFilter('bogus')).toBeNull()
    expect(parseUsageFilter(null)).toBeNull()
    expect(parseUsageFilter('watch')).toBe('watch')
  })
  it('synthetic never matches', () => {
    const syn = node({
      synthetic: true,
      size: 1000,
      allocated: 950,
      children: [node({ usable: 100, used: 95 })],
    })
    expect(matchesUsage(syn, 'watch')).toBe(false)
  })
  it('warning and empty', () => {
    expect(matchesUsage(node({ usable: 100, used: 85 }), 'warning')).toBe(true)
    expect(matchesUsage(node({ usable: 100, used: 10 }), 'warning')).toBe(false)
    expect(matchesUsage(node(), 'empty')).toBe(true)
    expect(matchesUsage(node({ used: 1 }), 'empty')).toBe(false)
  })
})

function deepTree() {
  const hotLeaf = node({ cidr: '10.0.1.0/24', usable: 100, used: 95 })
  const okLeaf = node({ cidr: '10.0.2.0/24', usable: 100, used: 5 })
  const mid = node({
    cidr: '10.0.0.0/16',
    size: 65536,
    allocated: 256,
    children: [hotLeaf, okLeaf],
  })
  const sibling = node({ cidr: '10.1.0.0/16', usable: 100, used: 1 })
  const root = node({
    cidr: '10.0.0.0/8',
    size: 1 << 24,
    allocated: 131072,
    children: [mid, sibling],
  })
  return { root, mid, hotLeaf, okLeaf, sibling }
}

describe('counts and filter', () => {
  it('countWatched', () => {
    const { root } = deepTree()
    expect(countWatched([root])).toBe(2)
  })
  it('countReal skips synthetic', () => {
    const syn = node({ synthetic: true, children: [node(), node()] })
    expect(countReal([syn])).toBe(2)
  })
  it('filterTree keeps ancestor chain, drops healthy siblings, input untouched', () => {
    const { root, hotLeaf } = deepTree()
    const before = JSON.stringify(root)
    const out = filterTree([root], (n) => matchesUsage(n, 'watch'))
    expect(out).toHaveLength(1)
    expect(out[0].children.map((c) => c.cidr)).toEqual(['10.0.0.0/16'])
    expect(out[0].children[0].children.map((c) => c.id)).toEqual([hotLeaf.id])
    expect(JSON.stringify(root)).toBe(before)
    expect(out[0]).not.toBe(root)
  })
})

describe('expansion', () => {
  it('defaultExpanded = roots with children only', () => {
    const { root, mid } = deepTree()
    const lone = node()
    const d = defaultExpanded([root, lone])
    expect(d.has(root.id)).toBe(true)
    expect(d.has(mid.id)).toBe(false)
    expect(d.has(lone.id)).toBe(false)
  })
  it('expandableIds includes free-block holders', () => {
    const { root, mid } = deepTree()
    const f = node({ free_blocks: [fb('10.9.0.0/24')] })
    const ids = expandableIds([root, f])
    expect(ids.has(root.id) && ids.has(mid.id) && ids.has(f.id)).toBe(true)
  })
})

describe('flattenPrefixTree', () => {
  const mk = () =>
    node({
      cidr: '10.0.0.0/24',
      allocated: 96,
      children: [node({ cidr: '10.0.0.128/27' }), node({ cidr: '10.0.0.0/26' })],
      free_blocks: [fb('10.0.0.192/26'), fb('10.0.0.64/26'), fb('10.0.0.160/27', 32)],
    })
  const label = (r: ReturnType<typeof flattenPrefixTree>[number]) =>
    r.kind === 'prefix' ? r.node.cidr : r.kind === 'free' ? r.block.cidr : 't'

  it('merges by numeric address', () => {
    const root = mk()
    const rows = flattenPrefixTree([root], new Set([root.id]), { showFree: true })
    expect(rows.map(label)).toEqual([
      '10.0.0.0/24',
      '10.0.0.0/26',
      '10.0.0.64/26',
      '10.0.0.128/27',
      '10.0.0.160/27',
      '10.0.0.192/26',
    ])
    expect(rows.map((r) => r.kind)).toEqual(['prefix', 'prefix', 'free', 'prefix', 'free', 'free'])
    expect(rows.map((r) => r.depth)).toEqual([0, 1, 1, 1, 1, 1])
  })
  it('collapsed shows root only', () => {
    const root = mk()
    const rows = flattenPrefixTree([root], new Set(), { showFree: true })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ kind: 'prefix', expandable: true, expanded: false })
  })
  it('showFree false hides free rows', () => {
    const root = mk()
    const rows = flattenPrefixTree([root], new Set([root.id]), { showFree: false })
    expect(rows.every((r) => r.kind === 'prefix')).toBe(true)
    expect(rows).toHaveLength(3)
  })
  it('truncated row closes list', () => {
    const root = mk()
    root.free_blocks_truncated = true
    const rows = flattenPrefixTree([root], new Set([root.id]), { showFree: true })
    const last = rows[rows.length - 1]
    expect(last).toMatchObject({ kind: 'freeTruncated', depth: 1, key: `t${root.id}` })
  })
  it('numeric order 10.0.20 vs 10.0.100', () => {
    const root = node({
      children: [node({ cidr: '10.0.100.0/24' }), node({ cidr: '10.0.20.0/24' })],
    })
    const rows = flattenPrefixTree([root], new Set([root.id]), { showFree: false })
    expect(rows.map(label).slice(1)).toEqual(['10.0.20.0/24', '10.0.100.0/24'])
  })
  it('free-only node expandable only with showFree; synthetic gets no free rows', () => {
    const n = node({ free_blocks: [fb('10.0.0.0/25')] })
    const on = flattenPrefixTree([n], new Set([n.id]), { showFree: true })
    expect(on.map((r) => r.kind)).toEqual(['prefix', 'free'])
    const off = flattenPrefixTree([n], new Set([n.id]), { showFree: false })
    expect(off[0]).toMatchObject({ expandable: false })
    const syn = node({ synthetic: true, free_blocks: [fb('10.0.0.0/25')], children: [node()] })
    const rows = flattenPrefixTree([syn], new Set([syn.id]), { showFree: true })
    expect(rows.map((r) => r.kind)).toEqual(['prefix', 'prefix'])
  })
  it('keys unique', () => {
    const root = mk()
    const rows = flattenPrefixTree([root], new Set([root.id]), { showFree: true })
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length)
  })
})

describe('freeBlockFit', () => {
  const parent = (cidrs: string[]) => node({ children: cidrs.map((cidr) => node({ cidr })) })
  it('fits', () =>
    expect(freeBlockFit(fb('10.10.24.0/21', 2048), parent(['10.10.0.0/24']))).toEqual({
      count: 8,
      prefix: 24,
    }))
  it('too small', () =>
    expect(freeBlockFit(fb('10.10.24.0/26', 64), parent(['10.10.0.0/24']))).toBeNull())
  it('no children', () => expect(freeBlockFit(fb('10.10.24.0/21'), node())).toBeNull())
  it('most common prefix', () =>
    expect(
      freeBlockFit(fb('10.10.24.0/21', 2048), parent(['10.0.0.0/24', '10.0.1.0/24', '10.0.2.0/23']))
        ?.prefix,
    ).toBe(24))
  it('tie goes to longer prefix', () =>
    expect(
      freeBlockFit(fb('10.10.24.0/21', 2048), parent(['10.0.0.0/24', '10.0.2.0/23']))?.prefix,
    ).toBe(24))
})
