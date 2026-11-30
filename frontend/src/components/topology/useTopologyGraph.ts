import { computed, type ComputedRef, type Ref } from 'vue'
import dagre from '@dagrejs/dagre'
import type { TopologyEdgeData, TopologyNodeData, TopologyResponse } from '@/api'
import {
  BAND_FOLDED,
  BAND_HEADER,
  BAND_PAD,
  LARGE_SWITCH_PORTS,
  PLATE_DEVICE,
  PLATE_DEVICE_GROUP,
  PLATE_SERVER,
  PLATE_SWITCH,
  PLATE_SWITCH_LARGE,
  isRackDevice,
  type BandNodeData,
  type DeviceGroupNodeData,
  type FocusState,
  type LinkEdgeData,
  type Point,
  type ServerNodeData,
  type TopologyFlowEdge,
  type TopologyFlowNode,
} from './types'

/**
 * Pure transform: one topology payload + what the user has folded open
 * → positioned Vue Flow nodes and edges.
 *
 * The shape of the picture is the whole design:
 *
 * - **One band per site.** Inside it the graph flows left to right, so
 *   dagre's ranks fall out as the real network tiers (core, distribution,
 *   access, then what hangs off them) and the picture reads like a diagram.
 * - **Bands fold.** On an estate with a dozen sites, folded is the readable
 *   "everything" view: each site becomes a summary strip and the inter-site
 *   cables run between the strips, so the first thing on screen is the WAN
 *   topology rather than four hundred plates. Unfold the one you care about.
 * - **Rooms are not containers.** Two levels of nested boxes is what made
 *   the earliest map unreadable. A room is a caption on the plate now.
 * - **Devices fold too**, into one plate per switch — and that plate stays
 *   on the canvas when unfolded, as the header and the way back.
 * - **Cables that leave a band are routed**, not drawn straight: they run in
 *   lanes down the channels between band columns, so two of them never
 *   overlap and the eye can follow one across the whole canvas.
 *
 * Layout is synchronous, so the whole thing stays an ordinary `computed`.
 * It never measures the DOM: plate dimensions are fixed in `types.ts` and
 * the components render to them.
 */

const UNPLACED_BAND = 'band-unplaced'

export interface UseTopologyGraphOptions {
  response: Ref<TopologyResponse | null>
  /** Flow ids of device-group plates the user has unfolded. */
  expandedGroups: Ref<ReadonlySet<string>>
  /** Band ids the user has folded to a summary strip. */
  collapsedBands: Ref<ReadonlySet<string>>
  /** Current selection (API element id) — drives focus dim and auto-reveal. */
  selectedId: Ref<string | null>
}

export interface UseTopologyGraph {
  nodes: ComputedRef<TopologyFlowNode[]>
  edges: ComputedRef<TopologyFlowEdge[]>
  focus: ComputedRef<FocusState | null>
  /** Every band on the canvas, in render order. */
  bandIds: ComputedRef<string[]>
  /** Group plate holding this device (or attach edge), if any. */
  deviceGroupOf: (id: string) => string | null
  /** Band holding this node or edge, if any. */
  bandOf: (id: string) => string | null
  /** Band the selection is showing open although the user folded it. */
  revealedBandId: ComputedRef<string | null>
  /** Device-group plate the selection is showing open although it is folded. */
  revealedGroupId: ComputedRef<string | null>
}

// ---------------------------------------------------------------------------
// Grouping
// ---------------------------------------------------------------------------

interface GroupAnchor {
  switchId: string | null
  roomId: string | null
  unassigned: boolean
  /** Servers, kept in a bundle of their own. */
  rack: boolean
}

interface Grouping {
  /** dev flow id → group flow id */
  groupOfDevice: Map<string, string>
  /** group flow id → member device flow ids, sorted for determinism */
  members: Map<string, string[]>
  /** group flow id → anchor metadata */
  anchors: Map<string, GroupAnchor>
  /** attach edge id → device flow id (its target) */
  deviceOfAttachEdge: Map<string, string>
}

function computeGrouping(response: TopologyResponse | null): Grouping {
  const groupOfDevice = new Map<string, string>()
  const members = new Map<string, string[]>()
  const anchors = new Map<string, GroupAnchor>()
  const deviceOfAttachEdge = new Map<string, string>()
  if (!response) return { groupOfDevice, members, anchors, deviceOfAttachEdge }

  const nodeById = new Map(response.nodes.map((n) => [n.data.id, n.data]))
  const switchesOfDevice = new Map<string, string[]>()
  for (const { data: ed } of response.edges) {
    if (ed.kind !== 'attachment') continue
    deviceOfAttachEdge.set(ed.id, ed.target)
    const list = switchesOfDevice.get(ed.target) ?? []
    if (!list.includes(ed.source)) list.push(ed.source)
    switchesOfDevice.set(ed.target, list)
  }

  for (const { data: nd } of response.nodes) {
    if (nd.kind !== 'device') continue
    // Servers bundle separately from the printers and desk phones, so the
    // rack kit on a switch is always one glance away rather than buried in
    // a count that mixes the two.
    const rack = isRackDevice(nd.device_type)
    const prefix = rack ? 'srvgroup' : 'devgroup'
    const attached = (switchesOfDevice.get(nd.id) ?? []).sort()
    let groupId: string
    if (attached.length > 0) {
      // Multi-homed devices live in their first switch's group; cables from
      // the other switches still run to the device itself.
      groupId = `${prefix}-${attached[0]}`
      anchors.set(groupId, { switchId: attached[0]!, roomId: null, unassigned: false, rack })
    } else {
      const roomId = nd.parent ?? null
      groupId = `${prefix}-${roomId ?? 'unplaced'}`
      anchors.set(groupId, { switchId: null, roomId, unassigned: true, rack })
    }
    groupOfDevice.set(nd.id, groupId)
    const list = members.get(groupId) ?? []
    list.push(nd.id)
    members.set(groupId, list)
  }
  for (const list of members.values()) {
    list.sort((a, b) => {
      const la = nodeById.get(a)?.label ?? a
      const lb = nodeById.get(b)?.label ?? b
      return la.localeCompare(lb) || a.localeCompare(b)
    })
  }
  return { groupOfDevice, members, anchors, deviceOfAttachEdge }
}

// ---------------------------------------------------------------------------
// Layout helpers
// ---------------------------------------------------------------------------

interface Dim {
  w: number
  h: number
}

function switchDim(nd: TopologyNodeData): Dim {
  return (nd.ports_total ?? 0) >= LARGE_SWITCH_PORTS ? PLATE_SWITCH_LARGE : PLATE_SWITCH
}

/** An edge as the layout needs it: identified, so parallel cables survive. */
interface LayoutEdge {
  id: string
  source: string
  target: string
}

interface Placement {
  positions: Map<string, Point>
  /** Bend points per edge id, in the same coordinate space as `positions`. */
  edgePoints: Map<string, Point[]>
  w: number
  h: number
}

/**
 * dagre left-to-right over one connected component. Ranks become tiers: a
 * core switch and everything cascading off it read as columns.
 *
 * The edge polylines are kept, not just the node boxes. Dagre inserts dummy
 * nodes for every rank an edge spans and threads the cable between the real
 * plates — that routing is the difference between a diagram and a pile of
 * lines, and re-deriving it from the two endpoints is impossible.
 */
function layoutComponent(
  leafIds: string[],
  dims: Map<string, Dim>,
  edges: LayoutEdge[],
): Placement {
  // Multigraph: two switches joined by a LAG are two edges, not one.
  const g = new dagre.graphlib.Graph({ multigraph: true })
  g.setGraph({ rankdir: 'LR', nodesep: 30, ranksep: 96, edgesep: 26, ranker: 'tight-tree' })
  g.setDefaultEdgeLabel(() => ({}))
  for (const id of leafIds) {
    const d = dims.get(id)!
    g.setNode(id, { width: d.w, height: d.h })
  }
  for (const ed of edges) g.setEdge(ed.source, ed.target, {}, ed.id)
  dagre.layout(g)

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const id of leafIds) {
    const pos = g.node(id)
    minX = Math.min(minX, pos.x - pos.width / 2)
    minY = Math.min(minY, pos.y - pos.height / 2)
    maxX = Math.max(maxX, pos.x + pos.width / 2)
    maxY = Math.max(maxY, pos.y + pos.height / 2)
  }
  const positions = new Map<string, Point>()
  for (const id of leafIds) {
    const pos = g.node(id)
    positions.set(id, { x: pos.x - pos.width / 2 - minX, y: pos.y - pos.height / 2 - minY })
  }
  const edgePoints = new Map<string, Point[]>()
  for (const ed of edges) {
    const points = g.edge({ v: ed.source, w: ed.target, name: ed.id })?.points as
      Point[] | undefined
    if (!points?.length) continue
    edgePoints.set(
      ed.id,
      points.map((p) => ({ x: p.x - minX, y: p.y - minY })),
    )
  }
  return { positions, edgePoints, w: maxX - minX, h: maxY - minY }
}

/**
 * Lay out one band: dagre per connected component, components stacked as
 * rows so the band stays a wide strip rather than a tall column.
 */
function layoutBand(leafIds: string[], dims: Map<string, Dim>, bandEdges: LayoutEdge[]): Placement {
  const adjacency = new Map<string, string[]>()
  for (const { source: a, target: b } of bandEdges) {
    adjacency.set(a, [...(adjacency.get(a) ?? []), b])
    adjacency.set(b, [...(adjacency.get(b) ?? []), a])
  }
  const seen = new Set<string>()
  const components: string[][] = []
  for (const id of leafIds) {
    if (seen.has(id)) continue
    const component: string[] = []
    const queue = [id]
    seen.add(id)
    while (queue.length) {
      const current = queue.shift()!
      component.push(current)
      for (const next of adjacency.get(current) ?? []) {
        if (!seen.has(next)) {
          seen.add(next)
          queue.push(next)
        }
      }
    }
    components.push(component.sort())
  }

  // Chains are the site's actual cabling and get a row each. Lone nodes —
  // an unpatched switch, a bundle of devices nobody has plugged in — carry
  // no shape worth a row of their own, so they wrap into a shelf underneath
  // instead of becoming a tall column of one-item rows.
  const chains = components.filter((c) => c.length > 1)
  const singles = components.filter((c) => c.length === 1).map((c) => c[0]!)

  const laid = chains
    .map((component) => {
      const componentSet = new Set(component)
      const edges = bandEdges.filter(
        (ed) => componentSet.has(ed.source) && componentSet.has(ed.target),
      )
      return { component, placement: layoutComponent(component, dims, edges) }
    })
    // Biggest first: the backbone reads at the top of its band.
    .sort(
      (a, b) =>
        b.component.length - a.component.length ||
        (a.component[0] ?? '').localeCompare(b.component[0] ?? ''),
    )

  const ROW_GAP = 28
  const CELL_GAP = 14
  const positions = new Map<string, Point>()
  const edgePoints = new Map<string, Point[]>()
  let y = 0
  let w = 0
  for (const { component, placement } of laid) {
    for (const id of component) {
      const pos = placement.positions.get(id)!
      positions.set(id, { x: pos.x, y: pos.y + y })
    }
    for (const [edgeId, pts] of placement.edgePoints) {
      edgePoints.set(
        edgeId,
        pts.map((p) => ({ x: p.x, y: p.y + y })),
      )
    }
    y += placement.h + ROW_GAP
    w = Math.max(w, placement.w)
  }

  if (singles.length) {
    // Wrap against the width the chains already established, so the shelf of
    // strays never makes the band wider than its own cabling does.
    const wrapAt = Math.max(w, 640)
    let x = 0
    let rowH = 0
    for (const id of singles) {
      const d = dims.get(id)!
      if (x > 0 && x + d.w > wrapAt) {
        x = 0
        y += rowH + CELL_GAP
        rowH = 0
      }
      positions.set(id, { x, y })
      x += d.w + CELL_GAP
      rowH = Math.max(rowH, d.h)
      w = Math.max(w, x - CELL_GAP)
    }
    y += rowH + ROW_GAP
  }

  return { positions, edgePoints, w, h: Math.max(0, y - ROW_GAP) }
}

interface BandLayout {
  origins: Map<string, Point>
  /** Band-level polyline per inter-site cable id. */
  edgePoints: Map<string, Point[]>
}

/**
 * Place the bands, and route the cables that run between them.
 *
 * This is the same dagre pass used inside a band, one level up and in the
 * same direction: bands are the nodes, inter-site cables are the edges.
 * Dagre puts connected sites near each other and threads each cable around
 * the bands it would otherwise cross — which is the whole problem, and not
 * one worth solving by hand.
 *
 * An earlier attempt packed the bands into columns for a nice aspect ratio
 * and then routed the cables through reserved gutters and channels. Every
 * cable came out a five-legged detour, and a dozen of them read as a lattice
 * laid over the sites. Letting the layout engine decide *where the bands go*
 * is what makes the cables short in the first place.
 */
function layoutBandGraph(
  bandOrder: string[],
  boxes: Map<string, Dim>,
  bandEdges: LayoutEdge[],
): BandLayout {
  const g = new dagre.graphlib.Graph({ multigraph: true })
  // Sideways, the same direction the plates flow inside a band: the whole
  // page then reads left to right at every scale, from the core site out to
  // the edge ones and, inside each, from the core switch out to the drops.
  g.setGraph({ rankdir: 'LR', nodesep: 56, ranksep: 128, edgesep: 24, ranker: 'tight-tree' })
  g.setDefaultEdgeLabel(() => ({}))
  for (const band of bandOrder) {
    const box = boxes.get(band)!
    g.setNode(band, { width: box.w, height: box.h })
  }
  for (const ed of bandEdges) g.setEdge(ed.source, ed.target, {}, ed.id)
  dagre.layout(g)

  let minX = Infinity
  let minY = Infinity
  for (const band of bandOrder) {
    const pos = g.node(band)
    minX = Math.min(minX, pos.x - pos.width / 2)
    minY = Math.min(minY, pos.y - pos.height / 2)
  }
  const origins = new Map<string, Point>()
  for (const band of bandOrder) {
    const pos = g.node(band)
    origins.set(band, { x: pos.x - pos.width / 2 - minX, y: pos.y - pos.height / 2 - minY })
  }
  const edgePoints = new Map<string, Point[]>()
  for (const ed of bandEdges) {
    const pts = g.edge({ v: ed.source, w: ed.target, name: ed.id })?.points as Point[] | undefined
    if (!pts?.length) continue
    edgePoints.set(
      ed.id,
      pts.map((pt) => ({ x: pt.x - minX, y: pt.y - minY })),
    )
  }
  return { origins, edgePoints }
}

// ---------------------------------------------------------------------------
// Graph build
// ---------------------------------------------------------------------------

interface BuiltGraph {
  nodes: TopologyFlowNode[]
  edges: TopologyFlowEdge[]
  nodeIds: Set<string>
  edgeEndpoints: Map<string, [string, string]>
  /** Visible node id → parent band id. */
  parentOf: Map<string, string>
  /** Nodes focus flows through rather than stopping at (unfolded plates). */
  passThrough: Set<string>
  bandIds: string[]
  /** API node/edge id → band it belongs to, emitted or folded away. */
  bandOfElement: Map<string, string>
}

const EMPTY_GRAPH: BuiltGraph = {
  nodes: [],
  edges: [],
  nodeIds: new Set(),
  edgeEndpoints: new Map(),
  parentOf: new Map(),
  passThrough: new Set(),
  bandIds: [],
  bandOfElement: new Map(),
}

interface LogicalEdge {
  id: string
  source: string
  target: string
  data: LinkEdgeData
  /** At least one endpoint stands in for something folded away. */
  aggregated: boolean
}

function buildGraph(
  response: TopologyResponse | null,
  grouping: Grouping,
  expandedGroups: ReadonlySet<string>,
  collapsedBands: ReadonlySet<string>,
): BuiltGraph {
  if (!response) return EMPTY_GRAPH

  const nodeById = new Map(response.nodes.map((n) => [n.data.id, n.data]))
  const allNodes = response.nodes.map((n) => n.data)
  const allEdges = response.edges.map((e) => e.data)

  const siteOfRoom = (roomId: string | null | undefined): string | null =>
    roomId ? (nodeById.get(roomId)?.parent ?? null) : null
  const roomLabelOf = (roomId: string | null | undefined): string | null =>
    roomId ? (nodeById.get(roomId)?.label ?? null) : null

  // --- band membership, computed for everything before anything is folded --
  const bandOfSwitch = new Map<string, string>()
  for (const nd of allNodes) {
    if (nd.kind !== 'switch') continue
    const siteId = siteOfRoom(nd.parent)
    bandOfSwitch.set(nd.id, siteId && nodeById.has(siteId) ? siteId : UNPLACED_BAND)
  }
  const bandOfGroup = new Map<string, string>()
  for (const [groupId, anchor] of grouping.anchors) {
    // Devices follow the switch they hang off, so a drop never floats away
    // from the port it is plugged into.
    const siteId = anchor.switchId
      ? (bandOfSwitch.get(anchor.switchId) ?? null)
      : siteOfRoom(anchor.roomId)
    bandOfGroup.set(
      groupId,
      siteId && (siteId === UNPLACED_BAND || nodeById.has(siteId)) ? siteId : UNPLACED_BAND,
    )
  }
  const bandOfDevice = new Map<string, string>()
  for (const [devId, groupId] of grouping.groupOfDevice) {
    bandOfDevice.set(devId, bandOfGroup.get(groupId) ?? UNPLACED_BAND)
  }

  // Servers go through the same grouping as everything else, but their plate
  // carries the port they are patched into — so the attachments are indexed.
  const serverIds = new Set(
    allNodes
      .filter((nd) => nd.kind === 'device' && isRackDevice(nd.device_type))
      .map((nd) => nd.id),
  )
  const attachmentsOfServer = new Map<string, TopologyEdgeData[]>()
  for (const ed of allEdges) {
    if (ed.kind !== 'attachment' || !serverIds.has(ed.target)) continue
    attachmentsOfServer.set(ed.target, [...(attachmentsOfServer.get(ed.target) ?? []), ed])
  }

  const bandOfNode = (apiId: string): string | null =>
    bandOfSwitch.get(apiId) ?? bandOfDevice.get(apiId) ?? bandOfGroup.get(apiId) ?? null

  // --- per-band statistics, independent of what is folded ------------------
  interface BandStats {
    switchCount: number
    serverCount: number
    deviceCount: number
    linkCount: number
    portsUsed: number
    portsTotal: number
  }
  const stats = new Map<string, BandStats>()
  const statsFor = (band: string): BandStats => {
    let s = stats.get(band)
    if (!s) {
      s = {
        switchCount: 0,
        serverCount: 0,
        deviceCount: 0,
        linkCount: 0,
        portsUsed: 0,
        portsTotal: 0,
      }
      stats.set(band, s)
    }
    return s
  }
  for (const [swId, band] of bandOfSwitch) {
    const s = statsFor(band)
    s.switchCount += 1
    s.portsUsed += nodeById.get(swId)?.ports_used ?? 0
    s.portsTotal += nodeById.get(swId)?.ports_total ?? 0
  }
  for (const [devId, band] of bandOfDevice) {
    if (serverIds.has(devId)) statsFor(band).serverCount += 1
    else statsFor(band).deviceCount += 1
  }
  for (const ed of allEdges) {
    if (ed.kind !== 'link') continue
    const a = bandOfNode(ed.source)
    const b = bandOfNode(ed.target)
    if (a) statsFor(a).linkCount += 1
    if (b && b !== a) statsFor(b).linkCount += 1
  }

  const isFolded = (band: string) => collapsedBands.has(band)
  const isExpanded = (groupId: string) => expandedGroups.has(groupId)

  // --- visible leaves ------------------------------------------------------
  const incident = new Set<string>()
  for (const ed of allEdges) {
    incident.add(ed.source)
    incident.add(ed.target)
  }

  const dims = new Map<string, Dim>()
  const leafData = new Map<string, TopologyFlowNode['data']>()
  const leafType = new Map<string, string>()
  const leafBand = new Map<string, string>()

  const switches = allNodes
    .filter((nd) => nd.kind === 'switch')
    .sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id))
  for (const nd of switches) {
    const band = bandOfSwitch.get(nd.id)!
    if (isFolded(band)) continue
    dims.set(nd.id, switchDim(nd))
    leafType.set(nd.id, 'switch')
    leafBand.set(nd.id, band)
    leafData.set(nd.id, {
      topo: nd,
      isolated: !incident.has(nd.id),
      roomLabel: roomLabelOf(nd.parent),
    })
  }

  for (const [groupId, memberIds] of [...grouping.members.entries()].sort()) {
    const band = bandOfGroup.get(groupId)!
    if (isFolded(band)) continue
    const anchor = grouping.anchors.get(groupId)!
    const expanded = isExpanded(groupId)
    const typeCounts = new Map<string, number>()
    for (const devId of memberIds) {
      const t = nodeById.get(devId)?.device_type
      if (t) typeCounts.set(t, (typeCounts.get(t) ?? 0) + 1)
    }
    const anchorNode = anchor.switchId ?? anchor.roomId
    const data: DeviceGroupNodeData = {
      count: memberIds.length,
      expanded,
      rack: anchor.rack,
      deviceTypes: [...typeCounts.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t),
      anchorLabel: anchorNode ? (nodeById.get(anchorNode)?.label ?? '') : '',
      unassigned: anchor.unassigned,
    }
    // The plate is emitted in both states: folded it stands in for its
    // members, unfolded it is their header and the only way to fold back.
    dims.set(groupId, PLATE_DEVICE_GROUP)
    leafType.set(groupId, 'deviceGroup')
    leafBand.set(groupId, band)
    leafData.set(groupId, data)

    if (!expanded) continue
    for (const devId of memberIds) {
      const nd = nodeById.get(devId)!
      leafBand.set(devId, band)
      if (!anchor.rack) {
        dims.set(devId, PLATE_DEVICE)
        leafType.set(devId, 'device')
        leafData.set(devId, { topo: nd, roomLabel: roomLabelOf(nd.parent) })
        continue
      }
      // A server plate answers the two questions it exists for: where it
      // lives, and which switch port it is patched into.
      const attachments = attachmentsOfServer.get(devId) ?? []
      const [first] = attachments
      dims.set(devId, PLATE_SERVER)
      leafType.set(devId, 'server')
      leafData.set(devId, {
        topo: nd,
        roomLabel: roomLabelOf(nd.parent),
        uplink: first
          ? {
              switchLabel: nodeById.get(first.source)?.label ?? first.source,
              portLabel: first.port_a_label || (first.port_a ? `#${first.port_a}` : null),
              more: attachments.length - 1,
            }
          : null,
      } satisfies ServerNodeData)
    }
  }

  // --- logical edges -------------------------------------------------------
  // Resolve each API endpoint to the flow node that currently stands for it:
  // itself, its group plate, or its band strip.
  const resolveSwitch = (swId: string): string => {
    const band = bandOfSwitch.get(swId)
    return band && isFolded(band) ? band : swId
  }

  const logical: LogicalEdge[] = []
  for (const ed of allEdges) {
    if (ed.kind === 'link') {
      const a = resolveSwitch(ed.source)
      const b = resolveSwitch(ed.target)
      if (a === b) continue
      logical.push({
        id: ed.id,
        source: a,
        target: b,
        data: { topo: ed, parallelIndex: 0, parallelCount: 1 },
        aggregated: a !== ed.source || b !== ed.target,
      })
      continue
    }

    // Attachment: switch → device.
    const groupId = grouping.groupOfDevice.get(ed.target)
    if (!groupId) continue
    const band = bandOfGroup.get(groupId)!
    const a = resolveSwitch(ed.source)

    if (isFolded(band)) {
      if (a === band) continue
      logical.push({
        id: ed.id,
        source: a,
        target: band,
        data: { topo: ed, parallelIndex: 0, parallelCount: 1 },
        aggregated: true,
      })
      continue
    }

    const anchor = grouping.anchors.get(groupId)!
    if (isExpanded(groupId)) {
      // Unfolded: the anchor's drops hang off the plate, so the plate reads
      // as the trunk head rather than as a node floating beside its members.
      const source = ed.source === anchor.switchId ? groupId : a
      logical.push({
        id: ed.id,
        source,
        target: ed.target,
        data: { topo: ed, parallelIndex: 0, parallelCount: 1 },
        aggregated: source !== ed.source && source !== groupId,
      })
    } else {
      logical.push({
        id: ed.id,
        source: a,
        target: groupId,
        data: { topo: ed, parallelIndex: 0, parallelCount: 1 },
        aggregated: true,
      })
    }
  }

  // An unfolded plate has to stay tied to what it opened, in both directions:
  // one trunk up to the switch it hangs off, and a hairline down to each
  // member that has no cable of its own (an unattached bundle has none at
  // all, and those devices would otherwise float away from their plate).
  for (const [groupId, memberIds] of [...grouping.members.entries()].sort()) {
    if (!dims.has(groupId) || !isExpanded(groupId)) continue
    const anchorSwitch = grouping.anchors.get(groupId)!.switchId

    if (anchorSwitch) {
      const source = resolveSwitch(anchorSwitch)
      if (source !== groupId) {
        logical.push({
          id: `trunk-${anchorSwitch}-${groupId}`,
          source,
          target: groupId,
          data: { aggregatedCount: memberIds.length, parallelIndex: 0, parallelCount: 1 },
          aggregated: true,
        })
      }
    }

    for (const devId of memberIds) {
      if (logical.some((ed) => ed.source === groupId && ed.target === devId)) continue
      logical.push({
        id: `member-${groupId}-${devId}`,
        source: groupId,
        target: devId,
        data: { parallelIndex: 0, parallelCount: 1 },
        aggregated: false,
      })
    }
  }

  // Everything that stands in for folded-away detail collapses per endpoint
  // pair and carries a count; real cables stay individual so a LAG still
  // shows as N lines.
  const emitted: LogicalEdge[] = []
  const bundles = new Map<string, { source: string; target: string; members: LogicalEdge[] }>()
  for (const ed of logical) {
    if (!ed.aggregated) {
      emitted.push(ed)
      continue
    }
    const key = [ed.source, ed.target].sort().join('|')
    const bundle = bundles.get(key) ?? { source: ed.source, target: ed.target, members: [] }
    bundle.members.push(ed)
    bundles.set(key, bundle)
  }
  for (const [key, bundle] of [...bundles.entries()].sort()) {
    if (bundle.members.length === 1) {
      emitted.push(bundle.members[0]!)
      continue
    }
    const counted = bundle.members.reduce((sum, m) => sum + (m.data.aggregatedCount ?? 1), 0)
    emitted.push({
      id: `bundle-${key}`,
      source: bundle.source,
      target: bundle.target,
      data: { bundledCount: counted, parallelIndex: 0, parallelCount: 1 },
      aggregated: true,
    })
  }

  // Parallel cables (LAGs) share an unordered endpoint pair; index them so
  // the edge component can fan the paths out.
  const byPair = new Map<string, LogicalEdge[]>()
  for (const ed of emitted) {
    const key = [ed.source, ed.target].sort().join('~')
    const list = byPair.get(key) ?? []
    list.push(ed)
    byPair.set(key, list)
  }
  for (const list of byPair.values()) {
    list.sort((a, b) => a.id.localeCompare(b.id))
    list.forEach((ed, i) => {
      ed.data.parallelIndex = i
      ed.data.parallelCount = list.length
    })
  }

  // --- lay out each band, then pack the bands ------------------------------
  /** A leaf reports its own band; a folded band strip *is* its band. */
  const bandOfFlowNode = (flowId: string): string => leafBand.get(flowId) ?? flowId

  const leavesByBand = new Map<string, string[]>()
  for (const [leafId, band] of leafBand) {
    const list = leavesByBand.get(band) ?? []
    list.push(leafId)
    leavesByBand.set(band, list)
  }
  for (const list of leavesByBand.values()) list.sort()

  const placements = new Map<string, Placement>()
  for (const [band, leafIds] of leavesByBand) {
    const bandEdges = emitted
      .filter((ed) => leafBand.get(ed.source) === band && leafBand.get(ed.target) === band)
      .map((ed) => ({ id: ed.id, source: ed.source, target: ed.target }))
    placements.set(band, layoutBand(leafIds, dims, bandEdges))
  }

  // Every band the payload knows about — folded ones have no placement but
  // still need a strip on screen.
  const knownBands = new Set<string>([...stats.keys(), ...placements.keys()])
  const bandOrder = allNodes
    .filter((nd) => nd.kind === 'site' && knownBands.has(nd.id))
    .sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id))
    .map((nd) => nd.id)
  if (knownBands.has(UNPLACED_BAND)) bandOrder.push(UNPLACED_BAND)

  const bandBoxes = new Map<string, Dim>()
  for (const band of bandOrder) {
    if (isFolded(band)) {
      bandBoxes.set(band, { w: BAND_FOLDED.w, h: BAND_FOLDED.h })
      continue
    }
    const placement = placements.get(band)
    bandBoxes.set(band, {
      w: (placement?.w ?? 240) + BAND_PAD * 2,
      h: (placement?.h ?? 0) + BAND_HEADER + BAND_PAD * 2,
    })
  }

  // Cables between two bands are the band graph's edges — dagre uses them to
  // decide which sites sit near which, then hands back their routes.
  const crossing = emitted.filter((ed) => bandOfFlowNode(ed.source) !== bandOfFlowNode(ed.target))
  const bandLayout = layoutBandGraph(
    bandOrder,
    bandBoxes,
    crossing.map((ed) => ({
      id: ed.id,
      source: bandOfFlowNode(ed.source),
      target: bandOfFlowNode(ed.target),
    })),
  )

  // --- emit nodes ----------------------------------------------------------
  const nodes: TopologyFlowNode[] = []
  const parentOf = new Map<string, string>()

  for (const band of bandOrder) {
    const box = bandBoxes.get(band)!
    const origin = bandLayout.origins.get(band)!
    const site = band === UNPLACED_BAND ? null : (nodeById.get(band) ?? null)
    const s = statsFor(band)

    nodes.push({
      id: band,
      type: 'band',
      position: origin,
      data: {
        topo: site,
        collapsed: isFolded(band),
        switchCount: s.switchCount,
        serverCount: s.serverCount,
        deviceCount: s.deviceCount,
        linkCount: s.linkCount,
        portsUsed: s.portsUsed,
        portsTotal: s.portsTotal,
        unplaced: band === UNPLACED_BAND,
      } satisfies BandNodeData,
      style: { width: `${box.w}px`, height: `${box.h}px` },
      zIndex: -1,
      selectable: false,
      // Sites can be rearranged by hand. Their plates cannot — the cables
      // inside a band are routed relative to it, so the band moves as one
      // piece and everything it holds stays true.
      draggable: true,
    })

    if (isFolded(band)) continue
    const placement = placements.get(band)
    for (const leafId of leavesByBand.get(band) ?? []) {
      const pos = placement!.positions.get(leafId)!
      parentOf.set(leafId, band)
      nodes.push({
        id: leafId,
        type: leafType.get(leafId)!,
        position: { x: pos.x + BAND_PAD, y: pos.y + BAND_HEADER + BAND_PAD },
        data: leafData.get(leafId)!,
        parentNode: band,
        extent: 'parent' as const,
        // Cable paths are computed by the layout, not derived from live node
        // positions, so a dragged plate would leave its cables behind. The
        // layout is deterministic — moving a plate by hand has nothing to
        // add, and a graph that lies about what is connected has plenty to
        // take away.
        draggable: false,
      })
    }
  }

  // --- route the cables that leave their band ------------------------------
  // Absolute geometry, because a routed path is drawn in canvas space.
  const absBox = new Map<string, { x: number; y: number; w: number; h: number }>()
  for (const band of bandOrder) {
    const origin = bandLayout.origins.get(band)!
    const box = bandBoxes.get(band)!
    absBox.set(band, { ...origin, ...box })
    if (isFolded(band)) continue
    const placement = placements.get(band)
    for (const leafId of leavesByBand.get(band) ?? []) {
      const pos = placement!.positions.get(leafId)!
      const d = dims.get(leafId)!
      absBox.set(leafId, {
        x: origin.x + pos.x + BAND_PAD,
        y: origin.y + pos.y + BAND_HEADER + BAND_PAD,
        w: d.w,
        h: d.h,
      })
    }
  }

  // Cables inside a band inherit dagre's own polyline, kept relative to the
  // band so it survives the band being dragged. Parallel cables share a
  // route, so the fan-out rides on top of it.
  for (const band of bandOrder) {
    if (isFolded(band)) continue
    const placement = placements.get(band)
    if (!placement) continue
    for (const ed of emitted) {
      const pts = placement.edgePoints.get(ed.id)
      if (!pts) continue
      const spread = (ed.data.parallelIndex - (ed.data.parallelCount - 1) / 2) * 12
      ed.data.bandId = band
      ed.data.points = pts.map((p) => ({
        x: p.x + BAND_PAD,
        y: p.y + BAND_HEADER + BAND_PAD + spread,
      }))
    }
  }

  // --- inter-site cables ---------------------------------------------------
  // dagre routed these at band level, and that route is what makes them read
  // as plumbing instead of rubber bands. It is stored along with where both
  // bands were at the time, so the edge component can warp it when a site is
  // dragged rather than throwing it away and drawing a fresh curve.
  for (const ed of crossing) {
    const pts = bandLayout.edgePoints.get(ed.id)
    if (!pts || pts.length < 2) continue
    const sourceBand = bandOfFlowNode(ed.source)
    const targetBand = bandOfFlowNode(ed.target)
    const points = pts.map((pt) => ({ ...pt }))

    // Pull each end in from the band border to the plate that owns the cable.
    // A folded band is its own plate, so its end already lands right.
    for (const [nodeId, index] of [
      [ed.source, 0],
      [ed.target, points.length - 1],
    ] as const) {
      const box = absBox.get(nodeId)
      if (!box || bandOfFlowNode(nodeId) === nodeId) continue
      const neighbour = points[index === 0 ? 1 : index - 1]!
      const cx = box.x + box.w / 2
      const cy = box.y + box.h / 2
      const dx = neighbour.x - cx
      const dy = neighbour.y - cy
      const scale =
        dx === 0 && dy === 0
          ? 0
          : Math.min(
              dx === 0 ? Infinity : box.w / 2 / Math.abs(dx),
              dy === 0 ? Infinity : box.h / 2 / Math.abs(dy),
            )
      points[index] = { x: cx + dx * scale, y: cy + dy * scale }
    }

    // Parallel cables share dagre's route, so they keep a small offset.
    const spread = (ed.data.parallelIndex - (ed.data.parallelCount - 1) / 2) * 10
    ed.data.crossBand = true
    ed.data.sourceBand = sourceBand
    ed.data.targetBand = targetBand
    ed.data.sourceOrigin = { ...bandLayout.origins.get(sourceBand)! }
    ed.data.targetOrigin = { ...bandLayout.origins.get(targetBand)! }
    ed.data.points = spread ? points.map((pt) => ({ x: pt.x + spread, y: pt.y })) : points
  }

  const edges: TopologyFlowEdge[] = emitted.map((ed) => ({
    id: ed.id,
    source: ed.source,
    target: ed.target,
    type: 'link',
    // Stated on every cable rather than only the routed ones, so "is this a
    // WAN link" is one read instead of an absence check.
    data: { ...ed.data, crossBand: ed.data.crossBand ?? false },
    // A bundle stands for several cables at once, so there is nothing single
    // for the inspector to describe — leave it un-clickable rather than
    // opening an empty panel.
    selectable: !ed.data.bundledCount && !ed.id.startsWith('trunk-'),
    focusable: false,
    // Under the plates. A cable that passes behind a switch should be
    // occluded by it — drawn on top it reads as a cable *into* that switch,
    // which is exactly the "what is connected to what" confusion to avoid.
    zIndex: 0,
  }))

  // API ids the caller may want to reveal: every switch, device and cable
  // maps to the band that currently holds it, folded or not.
  const bandOfElement = new Map<string, string>()
  for (const [swId, band] of bandOfSwitch) bandOfElement.set(swId, band)
  for (const [devId, band] of bandOfDevice) bandOfElement.set(devId, band)
  for (const ed of allEdges) {
    const band = bandOfNode(ed.source) ?? bandOfNode(ed.target)
    if (band) bandOfElement.set(ed.id, band)
  }

  return {
    nodes,
    edges,
    nodeIds: new Set(nodes.map((n) => n.id)),
    edgeEndpoints: new Map(edges.map((e) => [e.id, [e.source, e.target]])),
    parentOf,
    passThrough: new Set(
      [...leafType.entries()]
        .filter(([id, type]) => type === 'deviceGroup' && isExpanded(id))
        .map(([id]) => id),
    ),
    bandIds: bandOrder,
    bandOfElement,
  }
}

// ---------------------------------------------------------------------------
// Composable
// ---------------------------------------------------------------------------

export function useTopologyGraph(options: UseTopologyGraphOptions): UseTopologyGraph {
  const { response, expandedGroups, collapsedBands, selectedId } = options

  const grouping = computed(() => computeGrouping(response.value))

  const deviceGroupOf = (id: string): string | null => {
    const g = grouping.value
    const devId = id.startsWith('attach-') ? (g.deviceOfAttachEdge.get(id) ?? null) : id
    return devId ? (g.groupOfDevice.get(devId) ?? null) : null
  }

  // Selecting something the canvas has folded away — from the list view, or
  // from a neighbour link — unfolds exactly what it takes to show it. A
  // selection the graph refuses to display would look like a broken click.
  const revealBandId = computed<string | null>(() => {
    const id = selectedId.value
    if (!id) return null
    const band = preBuild.value.bandOfElement.get(id)
    return band && collapsedBands.value.has(band) ? band : null
  })

  const revealGroupId = computed<string | null>(() => {
    const id = selectedId.value
    if (!id || (!id.startsWith('dev-') && !id.startsWith('attach-'))) return null
    const groupId = deviceGroupOf(id)
    return groupId && !expandedGroups.value.has(groupId) ? groupId : null
  })

  /**
   * A first pass with the user's own fold state, used only to answer "which
   * band holds this id" for the reveal logic. Cheap: same inputs as the real
   * build, so Vue caches it, and the second pass differs only by the reveal.
   */
  const preBuild = computed(() =>
    buildGraph(response.value, grouping.value, expandedGroups.value, collapsedBands.value),
  )

  const built = computed(() => {
    const bandReveal = revealBandId.value
    const groupReveal = revealGroupId.value
    if (!bandReveal && !groupReveal) return preBuild.value

    const bands = new Set(collapsedBands.value)
    if (bandReveal) bands.delete(bandReveal)
    const groups = new Set(expandedGroups.value)
    if (groupReveal) groups.add(groupReveal)
    return buildGraph(response.value, grouping.value, groups, bands)
  })

  const focus = computed<FocusState | null>(() => {
    const id = selectedId.value
    const g = built.value
    if (!id || g.nodes.length === 0) return null

    const keep = new Set<string>()
    if (g.nodeIds.has(id)) {
      keep.add(id)
      for (const [edgeId, [source, target]] of g.edgeEndpoints) {
        if (source !== id && target !== id) continue
        keep.add(edgeId)
        keep.add(source === id ? target : source)
      }
    } else if (g.edgeEndpoints.has(id)) {
      const [source, target] = g.edgeEndpoints.get(id)!
      keep.add(id)
      keep.add(source)
      keep.add(target)
    } else {
      // Selection exists in the payload but not on the canvas (shouldn't
      // happen thanks to auto-reveal) — don't dim the world over it.
      return null
    }

    // An unfolded group plate is scaffolding, not a destination: the cable
    // really runs switch → plate → device. Focus passes straight through it,
    // so selecting the switch lights the drops it feeds and selecting a
    // device lights its way back up to the port. Stopping at the plate broke
    // the chain exactly where someone is trying to follow it.
    for (const passId of [...keep]) {
      if (!g.passThrough.has(passId)) continue
      for (const [edgeId, [source, target]] of g.edgeEndpoints) {
        if (source !== passId && target !== passId) continue
        keep.add(edgeId)
        keep.add(source === passId ? target : source)
      }
    }

    // Bands stay lit so the selection keeps its site context.
    for (const kept of [...keep]) {
      let parent = g.parentOf.get(kept)
      while (parent) {
        keep.add(parent)
        parent = g.parentOf.get(parent)
      }
    }

    const dimmed = new Set<string>()
    for (const nodeId of g.nodeIds) if (!keep.has(nodeId)) dimmed.add(nodeId)
    for (const edgeId of g.edgeEndpoints.keys()) if (!keep.has(edgeId)) dimmed.add(edgeId)
    keep.delete(id)
    return { selectedId: id, dimmed, neighbours: keep }
  })

  return {
    nodes: computed(() => built.value.nodes),
    edges: computed(() => built.value.edges),
    focus,
    bandIds: computed(() => built.value.bandIds),
    deviceGroupOf,
    bandOf: (id: string) => built.value.bandOfElement.get(id) ?? null,
    revealedBandId: revealBandId,
    revealedGroupId: revealGroupId,
  }
}
