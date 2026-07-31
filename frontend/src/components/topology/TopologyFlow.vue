<script setup lang="ts">
import { computed, onBeforeUnmount, provide, ref, watch } from 'vue'
import { VueFlow, useVueFlow, type NodeDragEvent, type NodeMouseEvent } from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { toPng } from 'html-to-image'
import SwitchNode from './nodes/SwitchNode.vue'
import ServerNode from './nodes/ServerNode.vue'
import DeviceNode from './nodes/DeviceNode.vue'
import DeviceGroupNode from './nodes/DeviceGroupNode.vue'
import BandNode from './nodes/BandNode.vue'
import LinkEdge from './edges/LinkEdge.vue'
import {
  DETAIL_ZOOM_THRESHOLD,
  TOPOLOGY_GRAPH_API,
  type FocusState,
  type TopologyFlowEdge,
  type TopologyFlowNode,
} from './types'

/**
 * The Vue Flow wrapper. Nodes are ordinary Vue components in the DOM, which
 * is the point of the whole rebuild: design tokens apply directly (both
 * themes for free), plates are keyboard-focusable, and Playwright can see
 * the graph.
 *
 * Positions come fully computed from `useTopologyGraph`; this component only
 * renders, forwards interactions, and owns viewport concerns (fit, the
 * zoom-detail threshold, PNG export).
 */
const props = withDefaults(
  defineProps<{
    nodes: TopologyFlowNode[]
    edges: TopologyFlowEdge[]
    focus: FocusState | null
    /** Screen px on the right covered by the inspector, for `centerOn`. */
    rightGutter?: number
  }>(),
  { rightGutter: 0 },
)

const emit = defineEmits<{
  (e: 'select', id: string): void
  (e: 'toggle-group', id: string): void
  (e: 'toggle-band', id: string): void
  (e: 'select-clear'): void
}>()

const wrapper = ref<HTMLDivElement | null>(null)
const { fitView, setNodes, setEdges, setCenter, findNode, viewport, onNodesInitialized } =
  useVueFlow()

/**
 * The opening frame: the whole estate, never blown up past 1:1.
 *
 * The layout packs its bands towards a landscape block precisely so this can
 * be an honest fit — without the cap a two-switch deployment would render at
 * 4× and look like a mistake.
 */
function frameAll(duration = 0) {
  fitView({ padding: 0.05, maxZoom: 1, duration })
}

/**
 * Frame a layout that has just been replaced.
 *
 * `fitView` measures the DOM, and after a fold the new plates have not been
 * measured yet — fitting straight away frames the *old* bounds and leaves
 * half the graph off-canvas. So the fit is armed here and fired by the
 * measurement pass instead.
 */
let pendingFit: number | null = null
function flushFit() {
  if (pendingFit === null) return
  const duration = pendingFit
  pendingFit = null
  frameAll(duration)
}
function refit(duration = 260) {
  pendingFit = duration
}

// One provide instead of threading callbacks through every `node.data` —
// node and edge components inject this to read focus and report activation.
const hoveredBand = ref<string | null>(null)

provide(TOPOLOGY_GRAPH_API, {
  focus: computed(() => props.focus),
  hoveredBand: computed(() => hoveredBand.value),
  setHoveredBand: (id: string | null) => {
    hoveredBand.value = id
  },
  select: (id: string) => emit('select', id),
  toggleGroup: (id: string) => emit('toggle-group', id),
  toggleBand: (id: string) => emit('toggle-band', id),
})

/** Raised while a new layout is being taken up, so the cables can stand down. */
const reflowing = ref(false)
let reflowTimer: number | undefined

// A new transform result replaces the internal model wholesale — expanding a
// group or changing a filter re-runs the deterministic layout, dropping any
// manual drags (same semantics as Re-run layout).
watch(
  () => props.nodes,
  (nodes) => {
    reflowing.value = true
    window.clearTimeout(reflowTimer)
    reflowTimer = window.setTimeout(() => {
      reflowing.value = false
    }, 300)
    setNodes(nodes)
    setEdges(props.edges)
  },
)
watch(
  () => props.edges,
  (edges) => setEdges(edges),
)

// Fit on the first measurement, and afterwards only when a fold has armed
// one: unfolding a device group also re-initialises nodes, and yanking the
// viewport back to the whole graph right when someone zoomed into a switch
// is hostile.
let fitted = false
onNodesInitialized(() => {
  if (!fitted) {
    fitted = true
    pendingFit = 0
  }
  flushFit()
})

/** Below the threshold, secondary node text (`.nf-detail`) is CSS-hidden. */
const zoomFar = computed(() => viewport.value.zoom < DETAIL_ZOOM_THRESHOLD)

/** True for the length of a band drag, so the canvas can recede around it. */
const dragging = ref(false)
/** Band that has just been put down, for the length of its settle. */
const settling = ref<string | null>(null)
let settleTimer: number | undefined

function onDragStop({ node }: NodeDragEvent) {
  dragging.value = false
  settling.value = node.id
  window.clearTimeout(settleTimer)
  settleTimer = window.setTimeout(() => {
    settling.value = null
  }, 340)
}

onBeforeUnmount(() => {
  window.clearTimeout(settleTimer)
  window.clearTimeout(reflowTimer)
})

function onNodeClick({ node }: NodeMouseEvent) {
  if (node.type === 'deviceGroup') emit('toggle-group', node.id)
  else if (node.type === 'switch' || node.type === 'server' || node.type === 'device') {
    emit('select', node.id)
  }
}

// ---------------------------------------------------------------------------
// Imperative controls for the toolbar
// ---------------------------------------------------------------------------

function fit() {
  frameAll(260)
}

/** Re-apply the computed layout, discarding manual drags. */
function resetLayout() {
  setNodes(props.nodes.map((n) => ({ ...n, position: { ...n.position } })))
  setEdges(props.edges)
  refit()
}

/**
 * Bring a node into view. Selecting always opens the inspector over the right
 * of the canvas, so true centring would park the selection underneath it —
 * the target point is nudged right by half the panel, which lands the node in
 * the middle of what is still visible.
 */
function centerOn(id: string) {
  const node = findNode(id)
  if (!node) return
  const zoom = Math.max(viewport.value.zoom, 0.85)
  const gutter = props.rightGutter / zoom
  setCenter(
    node.computedPosition.x + node.dimensions.width / 2 + gutter / 2,
    node.computedPosition.y + node.dimensions.height / 2,
    { zoom, duration: 280 },
  )
}

/** Current view as a PNG data-URI; `skipFonts` fallback if embedding chokes. */
async function exportPng(): Promise<string | null> {
  if (!wrapper.value) return null
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--color-bg').trim()
  const options = { backgroundColor: bg ? `rgb(${bg})` : undefined, pixelRatio: 2 }
  try {
    return await toPng(wrapper.value, options)
  } catch {
    try {
      return await toPng(wrapper.value, { ...options, skipFonts: true })
    } catch {
      return null
    }
  }
}

defineExpose({ fit, refit, resetLayout, centerOn, exportPng })
</script>

<template>
  <div
    ref="wrapper"
    class="nf-canvas w-full h-full bg-bg overflow-hidden"
    :class="{
      'nf-zoom-far': zoomFar,
      'has-focus': !!focus,
      'is-dragging': dragging,
      'is-reflowing': reflowing,
    }"
  >
    <VueFlow
      :nodes="nodes"
      :edges="edges"
      :min-zoom="0.12"
      :max-zoom="2.5"
      :nodes-connectable="false"
      :nodes-focusable="false"
      :edges-focusable="false"
      :delete-key-code="null"
      :selection-key-code="null"
      :multi-selection-key-code="null"
      :elements-selectable="false"
      @node-click="onNodeClick"
      @node-drag-start="dragging = true"
      @node-drag-stop="onDragStop"
      @pane-click="emit('select-clear')"
    >
      <Background pattern-color="transparent" :gap="26" :size="1" />

      <template #node-switch="nodeProps">
        <SwitchNode :id="nodeProps.id" :data="nodeProps.data" />
      </template>
      <template #node-server="nodeProps">
        <ServerNode :id="nodeProps.id" :data="nodeProps.data" />
      </template>
      <template #node-device="nodeProps">
        <DeviceNode :id="nodeProps.id" :data="nodeProps.data" />
      </template>
      <template #node-deviceGroup="nodeProps">
        <DeviceGroupNode :id="nodeProps.id" :data="nodeProps.data" />
      </template>
      <template #node-band="nodeProps">
        <BandNode
          :id="nodeProps.id"
          :data="nodeProps.data"
          :class="{ 'is-settling': settling === nodeProps.id }"
        />
      </template>
      <template #edge-link="edgeProps">
        <LinkEdge
          :id="edgeProps.id"
          :source="edgeProps.source"
          :target="edgeProps.target"
          :data="edgeProps.data"
        />
      </template>
    </VueFlow>
  </div>
</template>

<style>
@import '@vue-flow/core/dist/style.css';

/* -------------------------------------------------------------------------
   Canvas surface
   ------------------------------------------------------------------------- */

/* Dot grid inherits the border token, so the theme flip is CSS-only — no
   colour prop for a script to keep in sync. */
.vue-flow__background circle {
  fill: rgb(var(--color-border));
}

/* Handles exist because Vue Flow needs them to resolve an edge; the paths
   are computed from geometry, so the handles are invisible and inert. */
.nf-hidden-handle {
  opacity: 0;
  pointer-events: none;
  width: 2px;
  height: 2px;
  min-width: 0;
  min-height: 0;
  border: none;
}

.vue-flow__node-switch,
.vue-flow__node-server,
.vue-flow__node-device,
.vue-flow__node-deviceGroup {
  cursor: pointer;
}

/* -------------------------------------------------------------------------
   Dragging a site

   Sites are rearranged by hand, so the band has to say so before it is
   touched and behave like a picked-up object while it is: it lifts off the
   canvas, and everything else recedes so the eye stays on the thing being
   moved. The cables follow because their geometry is read from live
   positions, not baked at layout time.
   ------------------------------------------------------------------------- */

/* Sites glide to their new place when the layout changes — folding one open
   rearranges the others, and watching them travel is what makes it read as
   the same diagram rearranging rather than a different one appearing. The
   cables cannot follow an SVG path along a transition, so they fade out for
   the length of it and come back on the far side. */
.vue-flow__node-band {
  cursor: grab;
  transition:
    transform 300ms cubic-bezier(0.2, 0.9, 0.25, 1),
    opacity 160ms cubic-bezier(0.2, 0.9, 0.25, 1);
}
.vue-flow__node-band:active {
  cursor: grabbing;
}

/* Under the hand it has to track the cursor exactly — a transition here
   would read as lag, not as weight. */
.vue-flow__node-band.dragging {
  transition: none;
}

.nf-canvas.is-reflowing .vue-flow__edge {
  opacity: 0;
  transition: opacity 120ms linear;
}
.vue-flow__edge {
  transition: opacity 200ms linear 80ms;
}

/* Picking a site up. Vue Flow stamps `dragging` on the node for the length
   of the gesture, so the whole thing is one CSS state: the band leaves the
   canvas — bigger, brighter, with a real shadow under it — and everything
   else steps back so the eye stays on what is in the hand. */
.vue-flow__node-band.dragging {
  cursor: grabbing;
  z-index: 20 !important;
}
.vue-flow__node-band.dragging .nf-band {
  border-color: rgb(var(--color-primary-500));
  background: rgb(var(--color-surface));
  box-shadow:
    0 0 0 1px rgb(var(--color-primary-500) / 0.45),
    0 34px 60px -16px rgb(10 14 13 / 0.5);
  /* The tilt is what sells it: a shelf lying flat on the canvas versus one
     held in the air at an angle. Scale alone is barely readable on a band
     the width of a site. */
  transform: rotate(-0.8deg) scale(1.045);
}
.dark .vue-flow__node-band.dragging .nf-band {
  border-color: rgb(var(--color-primary-400));
  box-shadow:
    0 0 0 1px rgb(var(--color-primary-400) / 0.5),
    0 34px 60px -16px rgb(0 0 0 / 0.75);
}

/* Landing. The band overshoots a hair and settles, which is the difference
   between a value changing and an object being put down. */
.vue-flow__node-band.is-settling .nf-band {
  animation: nf-band-settle 420ms cubic-bezier(0.2, 0.9, 0.25, 1);
}

@keyframes nf-band-settle {
  0% {
    transform: rotate(-0.8deg) scale(1.045);
  }
  45% {
    transform: rotate(0.25deg) scale(0.985);
  }
  75% {
    transform: rotate(0deg) scale(1.006);
  }
  100% {
    transform: none;
  }
}

/* While one site is being moved, the rest steps back rather than competing —
   and its own cables come up to full, so you can see what travels with it. */
.nf-canvas.is-dragging .vue-flow__node-band:not(.dragging) {
  opacity: 0.5;
}
.nf-canvas.is-dragging .vue-flow__node-band:not(.dragging) .nf-band {
  transform: scale(0.994);
}
.nf-canvas.is-dragging .vue-flow__edge {
  opacity: 0.45;
}

.nf-band {
  transition:
    opacity 180ms ease,
    transform 160ms cubic-bezier(0.2, 0.9, 0.25, 1),
    box-shadow 160ms cubic-bezier(0.2, 0.9, 0.25, 1),
    border-color 160ms cubic-bezier(0.2, 0.9, 0.25, 1);
}

/* -------------------------------------------------------------------------
   Node states

   One vocabulary for every node type: `is-rest` / `is-neighbour` /
   `is-selected` / `is-dim`. Components pick their surface, this owns what
   selection does to it, so the four kinds of plate can never drift apart.
   ------------------------------------------------------------------------- */

.nf-node {
  transition:
    opacity 180ms cubic-bezier(0.2, 0.9, 0.25, 1),
    transform 180ms cubic-bezier(0.2, 0.9, 0.25, 1),
    box-shadow 180ms cubic-bezier(0.2, 0.9, 0.25, 1),
    border-color 180ms cubic-bezier(0.2, 0.9, 0.25, 1);
}

/* The accent tab down a plate's mounting edge. */
.nf-node-tab {
  background: rgb(var(--color-primary-500));
  transition: background-color 180ms ease;
}
.dark .nf-node-tab {
  background: rgb(var(--color-primary-400));
}

/* The server's rail: an outline where a switch has a solid bar, so rack kit
   and the switch feeding it are told apart at a glance. */
.nf-node-rail {
  border-inline-start: 1px solid rgb(var(--color-primary-500));
  border-inline-end: 1px solid rgb(var(--color-primary-500));
}
.dark .nf-node-rail {
  border-color: rgb(var(--color-primary-400));
}
.nf-node-server.is-unpatched .nf-node-rail {
  border-color: rgb(var(--color-warning));
}

.nf-node:hover {
  transform: translateY(-1px);
}
.nf-node-slot:hover {
  border-color: rgb(var(--color-primary-500));
  border-style: solid;
  background: rgb(var(--color-surface));
}
.nf-node-slot:hover .nf-node-chevron {
  transform: translateX(2px);
  color: rgb(var(--color-primary-600));
}
.nf-node-chevron {
  transition:
    transform 160ms ease,
    color 160ms ease;
}

.nf-node.is-dim {
  opacity: 0.14;
}

.nf-node.is-neighbour {
  border-color: rgb(var(--color-primary-500) / 0.7);
}
.dark .nf-node.is-neighbour {
  border-color: rgb(var(--color-primary-400) / 0.7);
}

.nf-node.is-selected {
  border-color: rgb(var(--color-primary-500));
  box-shadow:
    0 0 0 3px rgb(var(--color-primary-500) / 0.24),
    0 6px 16px -6px rgb(10 14 13 / 0.3);
  transform: translateY(-1px);
}
.dark .nf-node.is-selected {
  border-color: rgb(var(--color-primary-400));
  box-shadow:
    0 0 0 3px rgb(var(--color-primary-400) / 0.26),
    0 6px 16px -6px rgb(0 0 0 / 0.5);
}

/* A switch with no cable and nothing plugged in is the single most
   actionable thing on the canvas — the tab goes dark and the border breaks,
   so it reads as "unmounted" without needing a legend lookup. */
.nf-node.is-isolated {
  border-style: dashed;
  border-color: rgb(var(--color-plate-fg-muted) / 0.55);
}
.nf-node.is-isolated .nf-node-tab {
  background: rgb(var(--color-plate-fg-muted) / 0.45);
}

/* -------------------------------------------------------------------------
   Bands
   ------------------------------------------------------------------------- */

.nf-band.is-dim {
  opacity: 0.4;
}
.nf-band.is-unplaced {
  border-style: dashed;
}
.nf-band-rule {
  background: rgb(var(--color-primary-500));
}
.dark .nf-band-rule {
  background: rgb(var(--color-primary-400));
}
.nf-band.is-unplaced .nf-band-rule {
  background: rgb(var(--color-fg-subtle));
}

/* -------------------------------------------------------------------------
   Edges
   ------------------------------------------------------------------------- */

/* An inter-site cable is always flowing, the way NetBird's control centre
   draws a live link: the dash pattern travels along the path forever. At
   0.2 opacity it is a pulse rather than a distraction, and it is what makes
   a WAN run read as carrying something instead of being a drawn line. */
.nf-edge-live {
  animation: nf-dash-drift 1.1s linear infinite;
}

@keyframes nf-dash-drift {
  to {
    stroke-dashoffset: -24;
  }
}

/* The travelling stroke on a focused cable. Two dashes chasing along the
   path: enough to say "current" without the canvas ever looking busy,
   because it only ever runs on the handful of edges you selected. */
.nf-edge-flow {
  stroke-dasharray: 6 22;
  animation: nf-edge-travel 1.4s linear infinite;
  opacity: 0.9;
}

@keyframes nf-edge-travel {
  to {
    stroke-dashoffset: -28;
  }
}

/* Entrance: the graph assembles rather than appearing. One pass on mount —
   `animation` does not re-run on re-render, so expanding a group does not
   replay it for the whole canvas. */
.vue-flow__node {
  animation: nf-node-in 260ms cubic-bezier(0.2, 0.9, 0.25, 1) both;
}
.vue-flow__node-band {
  animation-duration: 200ms;
}

@keyframes nf-node-in {
  from {
    opacity: 0;
    transform: translateY(6px) scale(0.985);
  }
}

/* Zoomed out, secondary text is noise — one class flip hides all of it. */
.nf-zoom-far .nf-detail {
  visibility: hidden;
}

@media (prefers-reduced-motion: reduce) {
  .nf-node,
  .nf-band,
  .nf-node-chevron {
    transition-duration: 1ms;
  }
  .nf-node:hover,
  .nf-node.is-selected {
    transform: none;
  }
  .vue-flow__node {
    animation: none;
  }
  .nf-edge-flow,
  .nf-edge-live {
    animation: none;
  }
  .nf-edge-flow {
    stroke-dasharray: none;
    opacity: 0.5;
  }
  .vue-flow__node-band,
  .vue-flow__edge {
    transition: none;
  }
  .vue-flow__node-band.is-settling .nf-band {
    animation: none;
  }
}
</style>
