import type { ComputedRef, InjectionKey } from 'vue'
import type { Edge, Node } from '@vue-flow/core'
import type { TopologyEdgeData, TopologyNodeData } from '@/api'

/**
 * Fixed plate dimensions, shared by the layout pass and the node components.
 *
 * The layout runs before the DOM exists, so it cannot measure anything: the
 * components must render at exactly these sizes (they set explicit px widths)
 * or edges will visibly miss their plates.
 */
export const PLATE_SWITCH = { w: 212, h: 62 } as const
export const PLATE_SWITCH_LARGE = { w: 244, h: 62 } as const
/**
 * Same height as a switch, so rack equipment lines up across a rank, and
 * wider — it has to fit `room · switch:port` without truncating, which is
 * the whole reason a server gets its own plate.
 */
export const PLATE_SERVER = { w: 258, h: 62 } as const
export const PLATE_DEVICE = { w: 160, h: 46 } as const
export const PLATE_DEVICE_GROUP = { w: 200, h: 52 } as const

/**
 * Device types that are rack equipment rather than something on a desk.
 *
 * They never share a bundle with the printers and desk phones: "which switch
 * is this server on, and in which room" is a question people come to this
 * page with, and a plate saying "23 devices" cannot answer it. They get
 * their own counted plate per switch, and unfolding it shows each server
 * with the port it is patched into.
 */
export const RACK_DEVICE_TYPES = new Set(['server'])

export function isRackDevice(deviceType: string | null | undefined): boolean {
  return RACK_DEVICE_TYPES.has(deviceType ?? '')
}

/** A switch qualifies for the large plate once it reaches this port count. */
export const LARGE_SWITCH_PORTS = 48

/** Zoom level below which secondary node text is hidden via CSS. */
export const DETAIL_ZOOM_THRESHOLD = 0.55

/** Swimlane geometry, shared by the layout and the band component. */
export const BAND_HEADER = 34
export const BAND_PAD = 22
/** A folded band is a summary strip — these are its full outer dimensions. */
export const BAND_FOLDED = { w: 340, h: 74 } as const

// ---------------------------------------------------------------------------
// Node payloads
// ---------------------------------------------------------------------------

export interface SwitchNodeData {
  topo: TopologyNodeData
  /**
   * No incident edge in the *visible* payload. Derived client-side because
   * "isolated" only means anything relative to the edges actually on screen
   * (a VLAN filter can legitimately hide the cable that connects it).
   */
  isolated: boolean
  /** Room label — the plate carries its location as a caption, not a box. */
  roomLabel: string | null
  [key: string]: unknown
}

export interface DeviceNodeData {
  topo: TopologyNodeData
  roomLabel: string | null
  [key: string]: unknown
}

/** Where a server is plugged in, as it should read on the plate. */
export interface Uplink {
  switchLabel: string
  portLabel: string | null
  /** Extra attachments beyond the one shown. */
  more: number
}

export interface ServerNodeData {
  topo: TopologyNodeData
  roomLabel: string | null
  /** Null when nothing records a port for it — itself worth seeing. */
  uplink: Uplink | null
  [key: string]: unknown
}

/**
 * The bundle of devices hanging off one switch (or parked in a room with no
 * attachment at all).
 *
 * The plate stays on the canvas in both states: folded it stands in for its
 * members, unfolded it becomes their header and the only control that can
 * fold them back. An unfolded group with no visible handle was a one-way
 * door — the canvas only ever accumulated.
 */
export interface DeviceGroupNodeData {
  count: number
  expanded: boolean
  /** Rack equipment (servers) rather than desk devices — rendered as a plate. */
  rack: boolean
  /** Distinct `device_type` values inside, most frequent first. */
  deviceTypes: string[]
  /** Label of the switch (or room) the group hangs off, for the aria-label. */
  anchorLabel: string
  /** True for the per-room "no attachment" bucket. */
  unassigned: boolean
  [key: string]: unknown
}

/**
 * A site swimlane: one horizontal band holding that site's flow.
 *
 * Rooms are NOT containers — nesting two levels of boxes is what made the
 * earlier map unreadable. A room is a caption on the plate instead.
 *
 * A band folds to a summary strip. On an estate with a dozen sites that is
 * the readable "everything" view: the strips carry the counts, and the
 * inter-site cables run between them, so the first thing on screen is the
 * WAN topology rather than four hundred plates.
 */
export interface BandNodeData {
  topo: TopologyNodeData | null
  collapsed: boolean
  switchCount: number
  serverCount: number
  /** Everything else plugged in — servers are counted separately. */
  deviceCount: number
  /** Cables with at least one end in this band. */
  linkCount: number
  /** Ports used / ports total across the band's switches, or null. */
  portsUsed: number
  portsTotal: number
  /** True for the trailing "no site" band. */
  unplaced: boolean
  [key: string]: unknown
}

// ---------------------------------------------------------------------------
// Edge payloads
// ---------------------------------------------------------------------------

export interface Point {
  x: number
  y: number
}

export interface LinkEdgeData {
  /** Absent on the synthetic switch→device-group aggregate edge. */
  topo?: TopologyEdgeData
  /** Device count behind an aggregate edge; undefined on real edges. */
  aggregatedCount?: number
  /** Cables folded into one band-to-band run; undefined on single cables. */
  bundledCount?: number
  /** Endpoints sit in different site bands — a WAN/inter-site cable. */
  crossBand?: boolean
  /**
   * dagre's routed polyline for a cable inside a band, in coordinates
   * relative to that band. Relative, not absolute, because the band can be
   * dragged: the edge component adds its live position, so the cable moves
   * with the site instead of being left behind.
   *
   * Drawing a straight line between the two endpoints instead is what made
   * cables cross plates and pile up on each other.
   */
  points?: Point[]
  /** Band the points are relative to, for a cable inside one. */
  bandId?: string
  /**
   * For a cable between two sites: the bands it joins and where they were
   * when its route was computed.
   *
   * The route itself is dagre's, which is what makes it look like plumbing
   * rather than a rubber band. Sites can be dragged, though, so the edge
   * component warps the stored route by how far each end has since moved —
   * interpolated along the path, so both ends stay attached and the shape in
   * between survives. Recomputing a fresh curve on every frame instead is
   * what made the cables ugly.
   */
  sourceBand?: string
  targetBand?: string
  sourceOrigin?: Point
  targetOrigin?: Point
  /**
   * Position among the edges sharing this unordered endpoint pair, so
   * parallel cables (LAGs) fan out instead of overlapping.
   */
  parallelIndex: number
  parallelCount: number
  [key: string]: unknown
}

export type TopologyFlowNode = Node<
  SwitchNodeData | ServerNodeData | DeviceNodeData | DeviceGroupNodeData | BandNodeData
>
export type TopologyFlowEdge = Edge<LinkEdgeData>

// ---------------------------------------------------------------------------
// Focus + interaction plumbing
// ---------------------------------------------------------------------------

/**
 * What the current selection keeps lit. Everything visible and not in either
 * set gets the dim treatment.
 */
export interface FocusState {
  selectedId: string
  /** Node and edge ids to render dimmed. */
  dimmed: ReadonlySet<string>
  /** Kept nodes/edges other than the selection itself (accent treatment). */
  neighbours: ReadonlySet<string>
}

/**
 * Injected by TopologyFlow so node/edge components can react to selection and
 * report clicks without threading callbacks through every `node.data`.
 */
export interface TopologyGraphApi {
  focus: ComputedRef<FocusState | null>
  /**
   * Site the pointer is over. Its inter-site cables light up, which is how
   * "what is this site wired to" gets answered without clicking anything —
   * at rest those cables sit well back so the sites read first.
   */
  hoveredBand: ComputedRef<string | null>
  setHoveredBand: (bandId: string | null) => void
  select: (id: string) => void
  toggleGroup: (groupId: string) => void
  toggleBand: (bandId: string) => void
}

export const TOPOLOGY_GRAPH_API: InjectionKey<TopologyGraphApi> = Symbol('topology-graph-api')
