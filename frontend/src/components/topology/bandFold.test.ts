import { describe, expect, it } from 'vitest'
import { nextTick, ref } from 'vue'
import type { TopologyEdgeData, TopologyNodeData, TopologyResponse } from '@/api'
import { toggleBandState, useBandFoldInit } from './bandFold'
import { useTopologyGraph } from './useTopologyGraph'

function node(partial: Partial<TopologyNodeData> & { id: string }): { data: TopologyNodeData } {
  return {
    data: {
      label: partial.id,
      kind: 'switch',
      entity_id: 1,
      parent: null,
      ...partial,
    } as TopologyNodeData,
  }
}

function twoSites(): TopologyResponse {
  return {
    nodes: [
      node({ id: 'site-1', kind: 'site' }),
      node({ id: 'room-1', kind: 'room', parent: 'site-1' }),
      node({ id: 'sw-1', parent: 'room-1' }),
      node({ id: 'site-2', kind: 'site' }),
      node({ id: 'room-2', kind: 'room', parent: 'site-2' }),
      node({ id: 'sw-9', parent: 'room-2' }),
    ],
    edges: [
      {
        data: { id: 'link-9', kind: 'link', source: 'sw-1', target: 'sw-9' } as TopologyEdgeData,
      },
    ],
    stats: {},
    truncated: false,
  } as unknown as TopologyResponse
}

function setup() {
  const response = ref<TopologyResponse | null>(null)
  const filterKey = ref('0:0:0:true')
  const collapsedBands = ref<ReadonlySet<string>>(new Set<string>())
  const expandedGroups = ref<ReadonlySet<string>>(new Set<string>())
  const selectedId = ref<string | null>(null)
  const graph = useTopologyGraph({ response, expandedGroups, collapsedBands, selectedId })
  useBandFoldInit(response, graph.bandIds, filterKey, collapsedBands)
  return { response, filterKey, collapsedBands, selectedId, graph }
}

describe('band fold state across reloads', () => {
  it('opens a multi-site estate folded', async () => {
    const { response, collapsedBands } = setup()
    response.value = twoSites()
    await nextTick()
    expect([...collapsedBands.value].sort()).toEqual(['site-1', 'site-2'])
  })

  it('keeps an unfolded band unfolded when the payload reloads with the same filters', async () => {
    const { response, collapsedBands } = setup()
    response.value = twoSites()
    await nextTick()
    // The user unfolds site-1, then saves a link: loadGraph() swaps the payload.
    collapsedBands.value = new Set(['site-2'])
    response.value = twoSites()
    await nextTick()
    expect([...collapsedBands.value]).toEqual(['site-2'])
  })

  it('folds bands that appeared and keeps the user choice for the others', async () => {
    const { response, collapsedBands } = setup()
    response.value = twoSites()
    await nextTick()
    collapsedBands.value = new Set(['site-2'])
    const next = twoSites()
    next.nodes.push(
      node({ id: 'site-3', kind: 'site' }),
      node({ id: 'room-3', kind: 'room', parent: 'site-3' }),
      node({ id: 'sw-30', parent: 'room-3' }),
    )
    response.value = next
    await nextTick()
    expect([...collapsedBands.value].sort()).toEqual(['site-2', 'site-3'])
  })

  it('re-initialises the bands when a filter changed', async () => {
    const { response, filterKey, collapsedBands } = setup()
    response.value = twoSites()
    await nextTick()
    collapsedBands.value = new Set<string>()
    filterKey.value = '1:0:0:true'
    response.value = twoSites()
    await nextTick()
    expect([...collapsedBands.value].sort()).toEqual(['site-1', 'site-2'])
  })
})

describe('folding a band the selection is revealing', () => {
  it('folds it on the first click instead of doing nothing', async () => {
    const { response, collapsedBands, selectedId, graph } = setup()
    response.value = twoSites()
    await nextTick()

    // Selected from the list: the folded band shows open.
    selectedId.value = 'sw-9'
    expect(graph.revealedBandId.value).toBe('site-2')
    expect(graph.nodes.value.map((n) => n.id)).toContain('sw-9')

    // The click on its fold toggle: the effective state is "open", so it folds.
    const { collapsed, folds } = toggleBandState(
      collapsedBands.value,
      'site-2',
      graph.revealedBandId.value,
    )
    expect(folds).toBe(true)
    // Stored state already says folded; nothing is flipped open.
    expect(collapsed.has('site-2')).toBe(true)
    collapsedBands.value = collapsed
    selectedId.value = null

    expect(graph.revealedBandId.value).toBeNull()
    expect(graph.nodes.value.map((n) => n.id)).not.toContain('sw-9')
  })

  it('still toggles a plain band against the stored state', () => {
    const open = toggleBandState(new Set(['a']), 'a', null)
    expect(open.collapsed.has('a')).toBe(false)
    expect(open.folds).toBe(false)
    const fold = toggleBandState(new Set<string>(), 'a', null)
    expect(fold.collapsed.has('a')).toBe(true)
    expect(fold.folds).toBe(true)
  })
})
