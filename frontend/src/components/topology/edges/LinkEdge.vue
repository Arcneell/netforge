<script setup lang="ts">
import { computed, inject, ref } from 'vue'
import { EdgeLabelRenderer, useVueFlow, type GraphNode } from '@vue-flow/core'
import { useI18n } from 'vue-i18n'
import { TOPOLOGY_GRAPH_API, type LinkEdgeData, type Point } from '../types'

/**
 * Cables. Never a straight line between two plates — that is what made the
 * graph unreadable: cables ran over the plates in between, and every cable
 * off one switch left from the same pixel and travelled as one thick line.
 *
 * **Inside a band**, the path is dagre's own routing, held relative to the
 * band so it moves when the site is dragged. Dagre inserts dummy nodes for
 * every rank an edge spans and threads the cable between the real plates, so
 * following one end to end is following a line.
 *
 * **Across bands**, the path is dagre's band-level route, warped by however
 * far each end's site has since been dragged — so it keeps the shape the
 * layout gave it instead of snapping to a rubber band, and still follows the
 * hand. Long-dashed and always flowing, so a WAN run reads as a live link
 * rather than a longer local one.
 *
 * At rest the stroke carries all the meaning — width by speed, dash by
 * media, matching the legend. The `port ↔ port · speed` label only appears
 * on hover or selection: a label on every edge is the clutter this whole
 * rebuild exists to remove.
 */
const props = defineProps<{
  id: string
  source: string
  target: string
  data: LinkEdgeData
}>()

const { t, n } = useI18n()
const { findNode } = useVueFlow()
const api = inject(TOPOLOGY_GRAPH_API)!

const hovered = ref(false)

function box(node: GraphNode) {
  const { x, y } = node.computedPosition
  const w = node.dimensions.width
  const h = node.dimensions.height
  return { x, y, w, h, cx: x + w / 2, cy: y + h / 2 }
}

/**
 * Smooth a polyline: every bend becomes a quadratic through the corner, so
 * dagre's routing keeps its shape without reading as a folded wire.
 */
function smoothPath(points: Point[]): string {
  if (points.length < 2) return ''
  const [first] = points
  const last = points[points.length - 1]!
  if (points.length === 2) return `M ${first!.x},${first!.y} L ${last.x},${last.y}`
  let d = `M ${first!.x},${first!.y}`
  for (let i = 1; i < points.length - 1; i += 1) {
    const p = points[i]!
    const next = points[i + 1]!
    d += ` Q ${p.x},${p.y} ${(p.x + next.x) / 2},${(p.y + next.y) / 2}`
  }
  return `${d} L ${last.x},${last.y}`
}

/** Point roughly halfway along a polyline, for the hover label. */
function midpointOf(points: Point[]): Point {
  const mid = points[Math.floor(points.length / 2)]
  return mid ?? { x: 0, y: 0 }
}

/** How far a band has moved since its cables were routed. */
function bandShift(bandId: string | undefined, origin: Point | undefined): Point {
  if (!bandId || !origin) return { x: 0, y: 0 }
  const band = findNode(bandId)
  if (!band) return { x: 0, y: 0 }
  return { x: band.computedPosition.x - origin.x, y: band.computedPosition.y - origin.y }
}

const geometry = computed(() => {
  const sourceNode = findNode(props.source)
  const targetNode = findNode(props.target)
  if (!sourceNode || !targetNode) return null
  // Dimensions are measured after mount; skip the 0×0 first frame.
  if (!sourceNode.dimensions.width || !targetNode.dimensions.width) return null

  const points = props.data.points
  if (points && points.length >= 2) {
    let moved: Point[]
    if (props.data.crossBand) {
      // Warp: both ends follow their own site, and the shape dagre routed in
      // between is carried along by interpolating between the two shifts.
      const a = bandShift(props.data.sourceBand, props.data.sourceOrigin)
      const b = bandShift(props.data.targetBand, props.data.targetOrigin)
      const last = points.length - 1
      moved = points.map((pt, i) => {
        const k = last === 0 ? 0 : i / last
        return { x: pt.x + a.x + (b.x - a.x) * k, y: pt.y + a.y + (b.y - a.y) * k }
      })
    } else {
      // Inside a band: the route is relative to it, so it just rides along.
      const band = props.data.bandId ? findNode(props.data.bandId) : null
      const ox = band?.computedPosition.x ?? 0
      const oy = band?.computedPosition.y ?? 0
      moved = points.map((pt) => ({ x: pt.x + ox, y: pt.y + oy }))
    }
    const mid = midpointOf(moved)
    return { path: smoothPath(moved), labelX: mid.x, labelY: mid.y }
  }

  // Fallback for a pair the layout never routed (a synthetic hairline between
  // two nodes in different components): a plain left-to-right flow line.
  const a = box(sourceNode)
  const b = box(targetNode)
  const spread = (props.data.parallelIndex - (props.data.parallelCount - 1) / 2) * 14
  const [from, to] = a.cx <= b.cx ? [a, b] : [b, a]
  const sx = from.x + from.w
  const sy = from.cy + spread
  const ex = to.x
  const ey = to.cy + spread
  const dxc = Math.max(28, Math.abs(ex - sx) * 0.5)
  return {
    path: `M ${sx},${sy} C ${sx + dxc},${sy} ${ex - dxc},${ey} ${ex},${ey}`,
    labelX: (sx + ex) / 2,
    labelY: (sy + ey) / 2,
  }
})

const isAttachment = computed(
  () =>
    props.data.aggregatedCount !== undefined ||
    props.id.startsWith('member-') ||
    (props.data.topo?.kind === 'attachment' && !props.data.bundledCount),
)

const strokeWidth = computed(() => {
  if (isAttachment.value) return 1.25
  const speed = props.data.topo?.speed_mbps ?? 0
  if (speed >= 10_000) return 3
  if (speed >= 1_000) return 2
  return 1.4
})

function formatSpeed(mbps: number | null | undefined): string | null {
  if (!mbps) return null
  return mbps >= 1000 ? `${n(mbps / 1000)} Gb/s` : `${n(mbps)} Mb/s`
}

/** Same dash key as the legend: DAC dashed, virtual dotted, drops fine. */
const dashArray = computed(() => {
  if (props.data.aggregatedCount !== undefined) return '2 4'
  if (props.data.crossBand) return '7 5'
  const media = props.data.topo?.link_type
  if (media === 'dac') return '5 3'
  if (media === 'virtual') return '2 3'
  return undefined
})

const label = computed(() => {
  if (props.data.bundledCount !== undefined) {
    return t('topology.edge.bundle', props.data.bundledCount)
  }
  if (props.data.aggregatedCount !== undefined) {
    return t('topology.group.devices', props.data.aggregatedCount)
  }
  const ed = props.data.topo
  if (!ed) return null
  const portA = ed.port_a_label || (ed.port_a ? `#${ed.port_a}` : null)
  const portB = ed.port_b_label || (ed.port_b ? `#${ed.port_b}` : null)
  const ports = portA || portB ? `${portA ?? '—'} ↔ ${portB ?? '—'}` : null
  const speed = formatSpeed(ed.speed_mbps)
  const media = ed.link_type ? t(`link.types.${ed.link_type}`) : null
  const parts = [ports, speed ?? media].filter(Boolean)
  return parts.length ? parts.join(' · ') : null
})

const state = computed<'selected' | 'neighbour' | 'dim' | 'rest'>(() => {
  const f = api.focus.value
  if (!f) return 'rest'
  if (f.selectedId === props.id) return 'selected'
  if (f.neighbours.has(props.id)) return 'neighbour'
  if (f.dimmed.has(props.id)) return 'dim'
  return 'rest'
})

/** Band an endpoint belongs to — itself, when the endpoint is the band. */
function bandIdOf(nodeId: string): string | null {
  const node = findNode(nodeId)
  return node ? (node.parentNode ?? node.id) : null
}

/** Hovering a site brings up every cable that leaves it. */
const bandHovered = computed(() => {
  const band = api.hoveredBand.value
  if (!band || !props.data.crossBand) return false
  return bandIdOf(props.source) === band || bandIdOf(props.target) === band
})

const lit = computed(
  () => state.value === 'selected' || state.value === 'neighbour' || bandHovered.value,
)

const strokeClass = computed(() => {
  if (lit.value) return 'stroke-primary-500 dark:stroke-primary-400'
  return isAttachment.value ? 'stroke-fg-subtle' : 'stroke-fg-muted'
})

/** Both ends are folded strips, so this cable *is* what is on screen. */
const betweenStrips = computed(() => {
  if (!props.data.crossBand) return false
  return !findNode(props.source)?.parentNode && !findNode(props.target)?.parentNode
})

const opacity = computed(() => {
  if (state.value === 'dim') return 0.08
  if (lit.value) return 1
  if (isAttachment.value) return 0.4
  if (!props.data.crossBand) return 0.62
  // An inter-site cable between two folded sites is the topology being asked
  // about, so it reads plainly. Once a site is unfolded, the same cable is
  // context running past its plates — a dozen of them at full strength drown
  // the sites they connect, so they sit back until hovered or selected.
  return betweenStrips.value ? 0.5 : 0.2
})

const showLabel = computed(
  () => !!label.value && !!geometry.value && (hovered.value || state.value === 'selected'),
)
</script>

<script lang="ts">
// Edges render inside the SVG edge layer; inheritAttrs off keeps Vue Flow's
// pass-through attrs (marker ids and the like) from landing on the <g>.
export default { inheritAttrs: false }
</script>

<template>
  <g v-if="geometry" class="nf-edge" :class="{ 'is-lit': lit }">
    <path
      :d="geometry.path"
      fill="none"
      :class="[strokeClass, { 'nf-edge-live': data.crossBand }]"
      :stroke-width="strokeWidth"
      :stroke-dasharray="dashArray"
      :opacity="opacity"
      stroke-linecap="round"
    />
    <!-- Travelling stroke on the focused path: the one animation on the
         canvas, and it says "this is the cable you asked about". -->
    <path
      v-if="lit"
      class="nf-edge-flow stroke-primary-500 dark:stroke-primary-400"
      :d="geometry.path"
      fill="none"
      :stroke-width="strokeWidth + 0.6"
      stroke-linecap="round"
    />
    <!-- Fat invisible twin: the hover/click target a 1.4px line can't be. -->
    <path
      :d="geometry.path"
      fill="none"
      stroke="transparent"
      :stroke-width="16"
      class="cursor-pointer"
      @mouseenter="hovered = true"
      @mouseleave="hovered = false"
      @click.stop="api.select(id)"
    />
    <EdgeLabelRenderer>
      <div
        v-if="showLabel"
        class="nf-edge-label absolute z-10 px-2 py-1 rounded-md font-mono text-2xs nf-plate nf-plate-lip text-plate-fg! pointer-events-none whitespace-nowrap"
        :style="{
          transform: `translate(-50%, -50%) translate(${geometry.labelX}px, ${geometry.labelY}px)`,
        }"
      >
        {{ label }}
      </div>
    </EdgeLabelRenderer>
  </g>
</template>
