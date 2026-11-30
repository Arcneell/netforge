import { describe, expect, it } from 'vitest'
import { ref } from 'vue'
import type { TopologyEdgeData, TopologyNodeData, TopologyResponse } from '@/api'
import { useTopologyGraph } from './useTopologyGraph'
import type { BandNodeData, DeviceGroupNodeData, ServerNodeData, SwitchNodeData } from './types'

// ---------------------------------------------------------------------------
// Fixture builders — the wire shape, without dragging HTTP into the tests.
// ---------------------------------------------------------------------------

function node(partial: Partial<TopologyNodeData> & { id: string }): { data: TopologyNodeData } {
  return {
    data: {
      label: partial.id,
      kind: 'switch',
      entity_id: 1,
      parent: null,
      vendor: null,
      model: null,
      management_ip: null,
      ports_total: null,
      ports_used: null,
      device_type: null,
      child_count: null,
      ...partial,
    } as TopologyNodeData,
  }
}

function edge(
  partial: Partial<TopologyEdgeData> & { id: string; source: string; target: string },
): {
  data: TopologyEdgeData
} {
  return {
    data: {
      kind: 'link',
      link_type: null,
      speed_mbps: null,
      port_a: null,
      port_b: null,
      port_a_label: null,
      port_b_label: null,
      ...partial,
    } as TopologyEdgeData,
  }
}

function response(
  nodes: Array<{ data: TopologyNodeData }>,
  edges: Array<{ data: TopologyEdgeData }> = [],
): TopologyResponse {
  return {
    nodes,
    edges,
    stats: {
      sites: 0,
      rooms: 0,
      switches: 0,
      devices: 0,
      links: 0,
      attachments: 0,
      isolated_switches: 0,
      unplaced_nodes: 0,
      link_types: {},
    },
    truncated: false,
  } as TopologyResponse
}

/**
 * 1 site / 1 room / 2 linked switches / 2 devices on sw-1, 1 unattached,
 * plus one server on sw-2 — servers take a different path through the
 * transform, so the fixture has to carry one.
 */
function sampleResponse(): TopologyResponse {
  return response(
    [
      node({ id: 'site-1', kind: 'site', label: 'HQ' }),
      node({ id: 'room-1', kind: 'room', label: 'R101', parent: 'site-1' }),
      node({ id: 'sw-1', label: 'core-01', parent: 'room-1', ports_total: 48 }),
      node({ id: 'sw-2', label: 'access-01', parent: 'room-1', ports_total: 24 }),
      node({ id: 'dev-1', kind: 'device', label: 'ap-01', parent: 'room-1', device_type: 'ap' }),
      node({
        id: 'dev-2',
        kind: 'device',
        label: 'cam-01',
        parent: 'room-1',
        device_type: 'camera',
      }),
      node({
        id: 'dev-3',
        kind: 'device',
        label: 'prn-01',
        parent: 'room-1',
        device_type: 'printer',
      }),
      node({
        id: 'dev-4',
        kind: 'device',
        label: 'srv-01',
        parent: 'room-1',
        device_type: 'server',
      }),
    ],
    [
      edge({ id: 'link-1', source: 'sw-1', target: 'sw-2', speed_mbps: 10000 }),
      edge({ id: 'attach-1', kind: 'attachment', source: 'sw-1', target: 'dev-1' }),
      edge({ id: 'attach-2', kind: 'attachment', source: 'sw-1', target: 'dev-2' }),
      edge({
        id: 'attach-4',
        kind: 'attachment',
        source: 'sw-2',
        target: 'dev-4',
        port_a: 7,
        port_a_label: 'Gi1/0/7',
      }),
      // dev-3 has no attachment: it must land in the room's unassigned group.
    ],
  )
}

/** Two sites joined by one inter-site cable. */
function twoSiteResponse(): TopologyResponse {
  const data = sampleResponse()
  data.nodes.push(
    node({ id: 'site-2', kind: 'site', label: 'DR' }),
    node({ id: 'room-2', kind: 'room', label: 'R201', parent: 'site-2' }),
    node({ id: 'sw-9', label: 'core-dr', parent: 'room-2', ports_total: 24 }),
  )
  data.edges.push(edge({ id: 'link-9', source: 'sw-1', target: 'sw-9', speed_mbps: 1000 }))
  return data
}

function makeGraph(data: TopologyResponse | null = sampleResponse()) {
  const responseRef = ref<TopologyResponse | null>(data)
  const expandedGroups = ref<ReadonlySet<string>>(new Set<string>())
  // Tests drive the fold state explicitly; the "fold a multi-site estate by
  // default" rule lives in the view, not in the transform.
  const collapsedBands = ref<ReadonlySet<string>>(new Set<string>())
  const selectedId = ref<string | null>(null)
  const graph = useTopologyGraph({
    response: responseRef,
    expandedGroups,
    collapsedBands,
    selectedId,
  })
  return { graph, responseRef, expandedGroups, collapsedBands, selectedId }
}

const idsOf = (items: Array<{ id: string }>) => items.map((x) => x.id)

// ---------------------------------------------------------------------------

describe('useTopologyGraph', () => {
  it('returns nothing for a missing payload', () => {
    const { graph } = makeGraph(null)
    expect(graph.nodes.value).toEqual([])
    expect(graph.edges.value).toEqual([])
    expect(graph.focus.value).toBeNull()
  })

  it('aggregates attached devices into one group plate per switch', () => {
    const { graph } = makeGraph()
    const ids = idsOf(graph.nodes.value)
    expect(ids).toContain('devgroup-sw-1')
    expect(ids).not.toContain('dev-1')
    expect(ids).not.toContain('dev-2')

    const group = graph.nodes.value.find((n) => n.id === 'devgroup-sw-1')!
    expect(group.type).toBe('deviceGroup')
    const data = group.data as DeviceGroupNodeData
    expect(data.count).toBe(2)
    expect(data.unassigned).toBe(false)
    expect(data.anchorLabel).toBe('core-01')
    expect(data.deviceTypes).toEqual(['ap', 'camera'])
  })

  it('collapses the attach edges of a folded group into one counted bundle', () => {
    const { graph } = makeGraph()
    const bundle = graph.edges.value.find((e) => e.id.startsWith('bundle-'))
    expect(bundle).toBeDefined()
    expect([bundle!.source, bundle!.target].sort()).toEqual(['devgroup-sw-1', 'sw-1'])
    expect(bundle!.data!.bundledCount).toBe(2)
    // A bundle stands for several cables, so there is nothing single to inspect.
    expect(bundle!.selectable).toBe(false)
    expect(idsOf(graph.edges.value)).not.toContain('attach-1')
  })

  it('parks unattached devices in a per-room unassigned group', () => {
    const { graph } = makeGraph()
    const group = graph.nodes.value.find((n) => n.id === 'devgroup-room-1')
    expect(group).toBeDefined()
    const data = group!.data as DeviceGroupNodeData
    expect(data.count).toBe(1)
    expect(data.unassigned).toBe(true)
  })

  it('keeps the group plate when unfolded, as the way back', () => {
    const { graph, expandedGroups } = makeGraph()
    expandedGroups.value = new Set(['devgroup-sw-1'])

    const ids = idsOf(graph.nodes.value)
    // The plate stays: without it an unfolded group could never be folded.
    expect(ids).toContain('devgroup-sw-1')
    expect(ids).toContain('dev-1')
    expect(ids).toContain('dev-2')
    const plate = graph.nodes.value.find((n) => n.id === 'devgroup-sw-1')!
    expect((plate.data as DeviceGroupNodeData).expanded).toBe(true)

    // Drops now hang off the plate, and one trunk carries the switch to it.
    const attach = graph.edges.value.find((e) => e.id === 'attach-1')!
    expect(attach.source).toBe('devgroup-sw-1')
    expect(attach.target).toBe('dev-1')
    const trunk = graph.edges.value.find((e) => e.id === 'trunk-sw-1-devgroup-sw-1')!
    expect(trunk.source).toBe('sw-1')
    expect(trunk.data!.aggregatedCount).toBe(2)
  })

  it('puts every leaf in its site band, and emits the band first', () => {
    const { graph } = makeGraph()
    const ids = idsOf(graph.nodes.value)
    // Rooms are captions now, not containers: only the site band is drawn.
    expect(ids).toContain('site-1')
    expect(ids).not.toContain('room-1')

    for (const n of graph.nodes.value) {
      const parent = 'parentNode' in n ? n.parentNode : undefined
      if (parent) expect(ids.indexOf(parent)).toBeLessThan(ids.indexOf(n.id))
    }
    for (const leaf of ['sw-1', 'sw-2', 'devgroup-sw-1', 'devgroup-room-1']) {
      const node = graph.nodes.value.find((n) => n.id === leaf)!
      expect(node.parentNode, `band of ${leaf}`).toBe('site-1')
    }
    // The room survives as a caption on the plate.
    const sw = graph.nodes.value.find((n) => n.id === 'sw-1')!
    expect((sw.data as SwitchNodeData).roomLabel).toBe('R101')
  })

  it('produces finite positions and band sizes for every node', () => {
    const { graph, expandedGroups } = makeGraph()
    expandedGroups.value = new Set(['devgroup-sw-1', 'devgroup-room-1'])
    for (const n of graph.nodes.value) {
      expect(Number.isFinite(n.position.x), `x of ${n.id}`).toBe(true)
      expect(Number.isFinite(n.position.y), `y of ${n.id}`).toBe(true)
      if (n.type === 'band') {
        const style = n.style as { width: string; height: string }
        expect(parseFloat(style.width)).toBeGreaterThan(0)
        expect(parseFloat(style.height)).toBeGreaterThan(0)
      }
    }
  })

  it('flags a cable whose endpoints sit in different bands', () => {
    const { graph } = makeGraph(twoSiteResponse())
    const wan = graph.edges.value.find((e) => e.id === 'link-9')!
    expect(wan.data!.crossBand).toBe(true)
    const local = graph.edges.value.find((e) => e.id === 'link-1')!
    expect(local.data!.crossBand).toBe(false)
  })

  it('marks a switch with no incident edge as isolated', () => {
    const data = sampleResponse()
    data.nodes.push(node({ id: 'sw-3', label: 'spare-01', parent: 'room-1' }))
    const { graph } = makeGraph(data)
    const spare = graph.nodes.value.find((n) => n.id === 'sw-3')!
    expect((spare.data as SwitchNodeData).isolated).toBe(true)
    const core = graph.nodes.value.find((n) => n.id === 'sw-1')!
    expect((core.data as SwitchNodeData).isolated).toBe(false)
  })

  it('keeps the closed neighbourhood and its band lit on selection', () => {
    const { graph, selectedId } = makeGraph()
    selectedId.value = 'sw-1'
    const focus = graph.focus.value!
    expect(focus.selectedId).toBe('sw-1')
    // Direct neighbours, their edges, and the site band stay lit…
    for (const kept of ['sw-2', 'link-1', 'devgroup-sw-1', 'site-1']) {
      expect(focus.neighbours.has(kept), `${kept} kept`).toBe(true)
      expect(focus.dimmed.has(kept), `${kept} not dimmed`).toBe(false)
    }
    // …while the unrelated unassigned group dims.
    expect(focus.dimmed.has('devgroup-room-1')).toBe(true)
  })

  it('selecting an edge keeps both endpoints and dims the rest', () => {
    const { graph, selectedId } = makeGraph()
    selectedId.value = 'link-1'
    const focus = graph.focus.value!
    expect(focus.neighbours.has('sw-1')).toBe(true)
    expect(focus.neighbours.has('sw-2')).toBe(true)
    expect(focus.dimmed.has('devgroup-sw-1')).toBe(true)
  })

  it('auto-reveals the group hiding a device selected from outside the graph', () => {
    const { graph, selectedId } = makeGraph()
    selectedId.value = 'dev-1'
    expect(idsOf(graph.nodes.value)).toContain('dev-1')
    expect(graph.focus.value!.dimmed.has('sw-2')).toBe(true)
    // Same reveal for the attach edge behind the aggregate.
    selectedId.value = 'attach-2'
    expect(idsOf(graph.edges.value)).toContain('attach-2')
  })

  it('indexes parallel edges sharing an endpoint pair', () => {
    const data = sampleResponse()
    data.edges.push(edge({ id: 'link-2', source: 'sw-2', target: 'sw-1', speed_mbps: 10000 }))
    const { graph } = makeGraph(data)
    const pair = graph.edges.value.filter((e) => e.id === 'link-1' || e.id === 'link-2')
    expect(pair.map((e) => e.data!.parallelCount)).toEqual([2, 2])
    expect(pair.map((e) => e.data!.parallelIndex).sort()).toEqual([0, 1])
  })

  it('is deterministic for the same payload', () => {
    const a = makeGraph()
    const b = makeGraph()
    expect(a.graph.nodes.value).toEqual(b.graph.nodes.value)
    expect(a.graph.edges.value).toEqual(b.graph.edges.value)
  })

  it('folds a band to a strip that stands in for everything inside it', () => {
    const { graph, collapsedBands } = makeGraph()
    collapsedBands.value = new Set(['site-1'])

    const ids = idsOf(graph.nodes.value)
    expect(ids).toEqual(['site-1'])
    const band = graph.nodes.value[0]!.data as BandNodeData
    expect(band.collapsed).toBe(true)
    // The strip carries what it is standing in for, servers counted apart.
    expect(band.switchCount).toBe(2)
    expect(band.serverCount).toBe(1)
    expect(band.deviceCount).toBe(3)
    expect(band.portsTotal).toBe(72)
    // Cables wholly inside the folded band have nowhere to go.
    expect(graph.edges.value).toEqual([])
  })

  it('runs inter-site cables between the strips when both bands are folded', () => {
    const data = twoSiteResponse()
    const { graph, collapsedBands } = makeGraph(data)
    collapsedBands.value = new Set(['site-1', 'site-2'])

    expect(idsOf(graph.nodes.value).sort()).toEqual(['site-1', 'site-2'])
    const wan = graph.edges.value.find((e) => e.id === 'link-9')!
    // The folded strips become the endpoints, so the landing view is the
    // WAN topology rather than four hundred plates.
    expect([wan.source, wan.target].sort()).toEqual(['site-1', 'site-2'])
    expect(wan.data!.crossBand).toBe(true)
  })

  it('gives every in-band cable the routed polyline dagre computed', () => {
    const { graph } = makeGraph()
    const local = graph.edges.value.find((e) => e.id === 'link-1')!
    const points = local.data!.points!
    // Dagre threads the cable between the plates in the ranks it spans;
    // the two endpoints alone cannot describe that, so the bend points
    // have to survive the transform.
    expect(points.length).toBeGreaterThanOrEqual(2)
    for (const p of points) {
      expect(Number.isFinite(p.x)).toBe(true)
      expect(Number.isFinite(p.y)).toBe(true)
    }
    // Canvas space, not band-local: the edge layer draws in absolute coords.
    const band = graph.nodes.value.find((n) => n.id === 'site-1')!
    expect(points[0]!.x).toBeGreaterThanOrEqual(band.position.x)
  })

  it('routes inter-site cables with dagre, not with a rubber band', () => {
    const data = twoSiteResponse()
    data.nodes.push(
      node({ id: 'site-3', kind: 'site', label: 'CO' }),
      node({ id: 'room-3', kind: 'room', label: 'R301', parent: 'site-3' }),
      node({ id: 'sw-8', label: 'core-co', parent: 'room-3', ports_total: 24 }),
    )
    data.edges.push(edge({ id: 'link-8', source: 'sw-1', target: 'sw-8', speed_mbps: 1000 }))
    const { graph } = makeGraph(data)

    const leaving = graph.edges.value.filter((e) => e.source === 'sw-1' && e.data?.crossBand)
    expect(leaving.length).toBe(2)
    const signatures = new Set<string>()
    for (const e of leaving) {
      const pts = e.data!.points!
      expect(pts.length).toBeGreaterThanOrEqual(2)
      for (const pt of pts) {
        expect(Number.isFinite(pt.x)).toBe(true)
        expect(Number.isFinite(pt.y)).toBe(true)
      }
      signatures.add(pts.map((pt) => `${Math.round(pt.x)},${Math.round(pt.y)}`).join(' '))
    }
    // Two cables must not share a path, or they draw as one line.
    expect(signatures.size).toBe(2)
  })

  it('records where both sites were, so a dragged one can take its cables', () => {
    const { graph } = makeGraph(twoSiteResponse())
    const wan = graph.edges.value.find((e) => e.id === 'link-9')!
    expect(wan.data!.crossBand).toBe(true)
    expect(wan.data!.sourceBand).toBe('site-1')
    expect(wan.data!.targetBand).toBe('site-2')

    // The route is dagre's; the origins are what lets the edge component warp
    // it when a site moves, instead of throwing the shape away.
    for (const band of ['site-1', 'site-2'] as const) {
      const node = graph.nodes.value.find((n) => n.id === band)!
      const origin = band === 'site-1' ? wan.data!.sourceOrigin! : wan.data!.targetOrigin!
      expect(origin).toEqual({ x: node.position.x, y: node.position.y })
    }
  })

  it('keeps in-band cable paths relative to their band', () => {
    const { graph } = makeGraph()
    const local = graph.edges.value.find((e) => e.id === 'link-1')!
    expect(local.data!.bandId).toBe('site-1')
    // Relative, so dragging the site moves the cables with it. Absolute
    // points would strand every cable the moment a band was moved.
    const band = graph.nodes.value.find((n) => n.id === 'site-1')!
    const style = band.style as { width: string }
    for (const pt of local.data!.points!) {
      expect(pt.x).toBeGreaterThanOrEqual(0)
      expect(pt.x).toBeLessThanOrEqual(parseFloat(style.width))
    }
  })

  it('lets sites be dragged but not the plates inside them', () => {
    const { graph } = makeGraph()
    const band = graph.nodes.value.find((n) => n.id === 'site-1')!
    expect(band.draggable).toBe(true)
    // A plate dragged on its own would part company with its cables, which
    // are routed relative to the band, not to it.
    const plate = graph.nodes.value.find((n) => n.id === 'sw-1')!
    expect(plate.draggable).toBe(false)
  })

  it('unfolds the band holding a selection made from outside the graph', () => {
    const data = twoSiteResponse()
    const { graph, collapsedBands, selectedId } = makeGraph(data)
    collapsedBands.value = new Set(['site-1', 'site-2'])

    selectedId.value = 'sw-9'
    // Auto-reveal opens only the band that was hiding it.
    expect(idsOf(graph.nodes.value)).toContain('sw-9')
    expect(idsOf(graph.nodes.value)).not.toContain('sw-1')
    expect(graph.bandOf('sw-9')).toBe('site-2')
  })

  it('lists every band, folded or not', () => {
    const { graph, collapsedBands } = makeGraph(twoSiteResponse())
    expect(graph.bandIds.value).toEqual(['site-2', 'site-1'])
    collapsedBands.value = new Set(['site-1', 'site-2'])
    expect(graph.bandIds.value).toEqual(['site-2', 'site-1'])
  })

  it('bundles servers apart from the desk devices on the same switch', () => {
    const { graph } = makeGraph()
    const ids = idsOf(graph.nodes.value)
    // A printer and a server on the same estate never share a count: "23
    // devices" cannot answer "where are my servers".
    expect(ids).toContain('srvgroup-sw-2')
    expect(ids).toContain('devgroup-sw-1')

    const bundle = graph.nodes.value.find((n) => n.id === 'srvgroup-sw-2')!
    const data = bundle.data as DeviceGroupNodeData
    expect(data.rack).toBe(true)
    expect(data.count).toBe(1)
    expect(data.anchorLabel).toBe('access-01')
    expect(
      (graph.nodes.value.find((n) => n.id === 'devgroup-sw-1')!.data as DeviceGroupNodeData).rack,
    ).toBe(false)
  })

  it('unfolds a server bundle into plates carrying their patch point', () => {
    const { graph, expandedGroups } = makeGraph()
    expandedGroups.value = new Set(['srvgroup-sw-2'])

    const server = graph.nodes.value.find((n) => n.id === 'dev-4')!
    expect(server.type).toBe('server')
    const data = server.data as ServerNodeData
    expect(data.roomLabel).toBe('R101')
    expect(data.uplink).toEqual({ switchLabel: 'access-01', portLabel: 'Gi1/0/7', more: 0 })
  })

  it('flags a server with no recorded port', () => {
    const data = sampleResponse()
    data.edges = data.edges.filter((e) => e.data.id !== 'attach-4')
    const { graph, expandedGroups } = makeGraph(data)
    // With no attachment it falls into the room bucket, still a server one.
    expandedGroups.value = new Set(['srvgroup-room-1'])
    const server = graph.nodes.value.find((n) => n.id === 'dev-4')!.data as ServerNodeData
    expect(server.uplink).toBeNull()
  })

  it('sits a server bundle in the band of the switch feeding it', () => {
    const data = twoSiteResponse()
    // Server documented in site 1's room but patched into site 2's switch:
    // it belongs next to the port it uses.
    data.edges = data.edges.filter((e) => e.data.id !== 'attach-4')
    data.edges.push(edge({ id: 'attach-9', kind: 'attachment', source: 'sw-9', target: 'dev-4' }))
    const { graph } = makeGraph(data)
    expect(graph.bandOf('dev-4')).toBe('site-2')
    const bundle = graph.nodes.value.find((n) => n.id === 'srvgroup-sw-9')!
    expect(bundle.parentNode).toBe('site-2')
  })

  it('resolves the group plate hiding a device or attach edge', () => {
    const { graph } = makeGraph()
    expect(graph.deviceGroupOf('dev-1')).toBe('devgroup-sw-1')
    expect(graph.deviceGroupOf('attach-2')).toBe('devgroup-sw-1')
    expect(graph.deviceGroupOf('dev-3')).toBe('devgroup-room-1')
    expect(graph.deviceGroupOf('sw-1')).toBeNull()
  })
})
