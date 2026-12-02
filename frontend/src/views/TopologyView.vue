<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import {
  Cable,
  ChevronsDownUp,
  ChevronsUpDown,
  Download,
  HardDrive,
  LayoutGrid,
  List as ListIcon,
  Maximize,
  Network,
  Plus,
  RotateCcw,
  Server,
  Sparkles,
  TriangleAlert,
} from '@lucide/vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import Segmented from '@/components/ui/Segmented.vue'
import Button from '@/components/ui/Button.vue'
import Badge from '@/components/ui/Badge.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import EmptyState from '@/components/EmptyState.vue'
import TopologyFlow from '@/components/topology/TopologyFlow.vue'
import TopologyFilters from '@/components/topology/TopologyFilters.vue'
import TopologyLegend from '@/components/topology/TopologyLegend.vue'
import TopologyInspector from '@/components/topology/TopologyInspector.vue'
import { inspectorLayoutClass } from '@/components/topology/inspectorLayout'
import { toggleBandState, useBandFoldInit } from '@/components/topology/bandFold'
import TopologyListView from '@/components/topology/TopologyListView.vue'
import { useTopologyGraph } from '@/components/topology/useTopologyGraph'
import LinkEditor from '@/components/editors/LinkEditor.vue'
import LinkSuggestionsModal from '@/components/ai/LinkSuggestionsModal.vue'
import {
  aiApi,
  fetchAllPages,
  linksApi,
  roomsApi,
  sitesApi,
  switchesApi,
  topologyApi,
  vlansApi,
} from '@/api'
import type {
  AIStatus,
  Link,
  Room,
  Site,
  Switch,
  TopologyEdgeData,
  TopologyNodeData,
  TopologyResponse,
  TopologyStats,
  Vlan,
} from '@/api'
import { useApiErrorMessage } from '@/composables/useApiErrorMessage'
import { useToast } from '@/composables/useToast'
import { useAuth } from '@/composables/useAuth'

/**
 * The topology page has two views over one payload.
 *
 * The graph (Vue Flow) is the pointer-driven one: site/room containers,
 * plates for switches, and devices aggregated into per-switch "N devices"
 * plates that expand on demand — that aggregation is what keeps a graph with
 * hundreds of devices readable. The list is the same nodes and edges as two
 * real tables, the fastest path for "which switch has a free port".
 *
 * Filters are server-side: every change is one request, so the payload and
 * its `stats` always describe exactly what is on screen. Everything else
 * (expansion, selection, focus dim) is client state — no refetch.
 *
 * This component owns data and mutations; the `components/topology/*` pieces
 * are presentation over props and events.
 */

const { t, n } = useI18n()
const router = useRouter()
const { describe } = useApiErrorMessage()
const { error: toastError, success: toastSuccess } = useToast()
const { isAdmin } = useAuth()

type ViewMode = 'graph' | 'list'

const graph = ref<TopologyResponse | null>(null)
const loading = ref(true)
const sites = ref<Site[]>([])
const rooms = ref<Room[]>([])
const vlans = ref<Vlan[]>([])
// Only needed to hand LinkEditor a switch list it would otherwise refetch.
const switches = ref<Switch[]>([])

// AI surface state. Loaded once on mount; the Suggest button only appears when
// the backend reports `enabled`, so self-hosters without an API key never see
// a control that cannot work.
const aiStatus = ref<AIStatus | null>(null)
const aiModalOpen = ref(false)

const viewMode = ref<ViewMode>('graph')
const siteFilter = ref(0) // 0 = every site
const roomFilter = ref(0)
const vlanFilter = ref(0)
const showDevices = ref(true)
const selectedId = ref<string | null>(null)
/** Device-group plates the user has unfolded — pure client state. */
const expandedGroups = ref<ReadonlySet<string>>(new Set<string>())
/** Site bands folded to a summary strip — pure client state. */
const collapsedBands = ref<ReadonlySet<string>>(new Set<string>())

const flowRef = ref<InstanceType<typeof TopologyFlow> | null>(null)

/** Inspector width + its margin — the canvas keeps selections clear of it. */
const INSPECTOR_GUTTER = 364

// Payload + fold state + selection → positioned Vue Flow nodes/edges.
const {
  nodes: flowNodes,
  edges: flowEdges,
  focus,
  bandIds,
  deviceGroupOf,
  bandOf,
  revealedBandId,
  revealedGroupId,
} = useTopologyGraph({ response: graph, expandedGroups, collapsedBands, selectedId })

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

// Guards against a slow response for a filter the user has already changed
// landing after a fast one for the filter now selected.
let loadSeq = 0
// Set when the latest load failed, so a 500 is not shown as "no devices yet".
const loadError = ref(false)

async function loadGraph() {
  const seq = ++loadSeq
  loading.value = true
  try {
    const data = await topologyApi.get({
      siteId: siteFilter.value || null,
      roomId: roomFilter.value || null,
      vlanId: vlanFilter.value || null,
      includeDevices: showDevices.value,
    })
    if (seq !== loadSeq) return
    graph.value = data
    loadError.value = false
    // A node that dropped out of the new payload cannot stay selected.
    if (selectedId.value && !elementById.value.has(selectedId.value)) {
      selectedId.value = null
    }
  } catch (err) {
    if (seq !== loadSeq) return
    loadError.value = true
    toastError(describe(err))
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

async function loadReference() {
  try {
    // The backend caps page_size, so `fetchAllPages` loops until the whole
    // list is in memory — a deployment with more rooms than one page still
    // gets a complete filter dropdown instead of a silently truncated one.
    const [sts, rms, vls, sws] = await Promise.all([
      fetchAllPages((p) => sitesApi.list(p)),
      fetchAllPages((p) => roomsApi.list(p)),
      fetchAllPages((p) => vlansApi.list(p)),
      fetchAllPages((p) => switchesApi.list(p)),
    ])
    sites.value = sts
    rooms.value = rms
    vlans.value = vls
    switches.value = sws
  } catch (err) {
    toastError(describe(err))
  }
}

onMounted(async () => {
  // The AI probe is independent: a 403/404 there must not stop the graph from
  // loading, so it resolves on its own and only hides a button on failure.
  aiApi
    .status()
    .then((s) => {
      aiStatus.value = s
    })
    .catch(() => {
      aiStatus.value = null
    })
  await Promise.all([loadReference(), loadGraph()])
})

// Changing the site clears a now-inconsistent room selection before the
// refetch, so the two filters can never disagree.
watch(siteFilter, () => {
  const room = rooms.value.find((r) => r.id === roomFilter.value)
  if (room && siteFilter.value && room.site_id !== siteFilter.value) {
    roomFilter.value = 0
  }
  loadGraph()
})
watch([roomFilter, vlanFilter, showDevices], () => loadGraph())

// A new filter set is a new graph — carrying unfolded plates across payloads
// would pin stale group ids and surprise more than it helps.
watch([siteFilter, roomFilter, vlanFilter, showDevices], () => {
  expandedGroups.value = new Set<string>()
})

/**
 * A multi-site estate opens folded.
 *
 * Unfolding everything at once is the state the page used to be stuck in —
 * hundreds of plates, cables over cables, nothing findable. Folded, each
 * site is a strip carrying its counts and the inter-site cables run between
 * the strips, so the landing view is the WAN topology and you unfold the one
 * site you came for. A single-site deployment has nothing to summarise, so
 * it opens straight onto its switches.
 *
 * A reload with the same filters (a saved link) keeps the user's fold state;
 * only a changed filter set starts over.
 */
useBandFoldInit(
  graph,
  bandIds,
  computed(() =>
    [siteFilter.value, roomFilter.value, vlanFilter.value, showDevices.value].join(':'),
  ),
  collapsedBands,
)

const allBandsFolded = computed(
  () => bandIds.value.length > 0 && bandIds.value.every((id) => collapsedBands.value.has(id)),
)

// ---------------------------------------------------------------------------
// Derived
// ---------------------------------------------------------------------------

const nodes = computed<TopologyNodeData[]>(() => (graph.value?.nodes ?? []).map((x) => x.data))
const edges = computed<TopologyEdgeData[]>(() => (graph.value?.edges ?? []).map((x) => x.data))
// Every count is required on the wire; this only covers the pre-first-load
// window where there is no payload yet.
const EMPTY_STATS: TopologyStats = {
  sites: 0,
  rooms: 0,
  switches: 0,
  devices: 0,
  links: 0,
  attachments: 0,
  isolated_switches: 0,
  unplaced_nodes: 0,
  link_types: {},
}
const stats = computed<TopologyStats>(() => graph.value?.stats ?? EMPTY_STATS)

const nodeById = computed(() => new Map(nodes.value.map((nd) => [nd.id, nd])))
const edgeById = computed(() => new Map(edges.value.map((ed) => [ed.id, ed])))
const elementById = computed(() => {
  const map = new Map<string, TopologyNodeData | TopologyEdgeData>()
  for (const [id, nd] of nodeById.value) map.set(id, nd)
  for (const [id, ed] of edgeById.value) map.set(id, ed)
  return map
})

const isEmpty = computed(
  () =>
    !loading.value &&
    !loadError.value &&
    !nodes.value.some((nd) => nd.kind === 'switch' || nd.kind === 'device'),
)

const selectedNode = computed(() =>
  selectedId.value ? (nodeById.value.get(selectedId.value) ?? null) : null,
)
const selectedEdge = computed(() =>
  selectedId.value ? (edgeById.value.get(selectedId.value) ?? null) : null,
)
const hasSelection = computed(() => !!(selectedNode.value || selectedEdge.value))

/** Every edge touching the selected node, for the inspector's neighbour list. */
const selectedNeighbours = computed(() => {
  const nd = selectedNode.value
  if (!nd) return []
  return edges.value
    .filter((ed) => ed.source === nd.id || ed.target === nd.id)
    .map((ed) => ({
      edge: ed,
      other: nodeById.value.get(ed.source === nd.id ? ed.target : ed.source) ?? null,
    }))
})

/** "SITE / ROOM" — a bare room code is ambiguous across sites. */
const selectedLocation = computed(() => {
  const node = selectedNode.value
  if (!node?.parent) return null
  const room = nodeById.value.get(node.parent)
  if (!room) return null
  const site = room.parent ? nodeById.value.get(room.parent) : null
  return site ? `${site.label} / ${room.label}` : room.label
})

function nodeLabelOf(id: string): string {
  return nodeById.value.get(id)?.label ?? id
}

// Inline chips in the command bar — a full row of stat tiles was paying a
// third of the viewport for four numbers.
const statChips = computed(() => [
  { key: 'switches', value: stats.value.switches ?? 0, icon: Server },
  { key: 'devices', value: stats.value.devices ?? 0, icon: HardDrive },
  { key: 'links', value: stats.value.links ?? 0, icon: Cable },
  { key: 'sites', value: stats.value.sites ?? 0, icon: Network },
])

const viewModeOptions = computed(() => [
  { value: 'graph' as ViewMode, label: t('topology.view.graph'), icon: LayoutGrid },
  { value: 'list' as ViewMode, label: t('topology.view.list'), icon: ListIcon },
])

// The two counts worth acting on. Rendered only when non-zero: a row of
// zeroes is noise, a row that appears is a finding.
const warnings = computed(() =>
  [
    { key: 'isolated', count: stats.value.isolated_switches ?? 0 },
    { key: 'unplaced', count: stats.value.unplaced_nodes ?? 0 },
  ].filter((w) => w.count > 0),
)

// ---------------------------------------------------------------------------
// Selection + expansion
// ---------------------------------------------------------------------------

function select(id: string) {
  selectedId.value = id
  if (viewMode.value === 'graph') flowRef.value?.centerOn(id)
}
function clearSelection() {
  selectedId.value = null
}

function toggleGroup(id: string) {
  // A plate the selection is revealing looks open; folding it means dropping
  // the selection, the stored state is already "folded".
  if (id === revealedGroupId.value) {
    selectedId.value = null
    return
  }
  const next = new Set(expandedGroups.value)
  if (next.has(id)) {
    next.delete(id)
    // A selection hidden by the fold would instantly re-open the plate via
    // auto-reveal — clear it instead.
    if (selectedId.value && deviceGroupOf(selectedId.value) === id) selectedId.value = null
  } else {
    next.add(id)
  }
  expandedGroups.value = next
}

/**
 * Folding a band rewrites the whole layout, so the frame follows it —
 * `refit` arms the canvas rather than fitting now, because the new plates
 * have not been measured yet.
 */
function toggleBand(id: string) {
  const { collapsed, folds } = toggleBandState(collapsedBands.value, id, revealedBandId.value)
  if (folds && selectedId.value && bandOf(selectedId.value) === id) selectedId.value = null
  flowRef.value?.refit()
  collapsedBands.value = collapsed
}

function setAllBands(folded: boolean) {
  if (folded) selectedId.value = null
  flowRef.value?.refit()
  collapsedBands.value = folded ? new Set(bandIds.value) : new Set()
}

/** Open the entity's own page — the graph answers "how", detail pages "what". */
function openEntity(node: TopologyNodeData) {
  if (node.kind === 'switch') {
    router.push({ name: 'switch-detail', params: { id: node.entity_id } })
  } else if (node.kind === 'device') {
    router.push({ name: 'devices', query: { highlight: String(node.entity_id) } })
  } else {
    router.push({
      name: 'settings',
      query: { tab: node.kind === 'site' ? 'sites' : 'rooms', highlight: String(node.entity_id) },
    })
  }
}

async function exportPng() {
  const uri = await flowRef.value?.exportPng()
  if (!uri) return
  const a = document.createElement('a')
  a.href = uri
  a.download = 'netforge-topology.png'
  a.click()
}

// ---------------------------------------------------------------------------
// Link editing
// ---------------------------------------------------------------------------

const linkEditorOpen = ref(false)
const editingLink = ref<Link | null>(null)
const linkDeleteConfirmOpen = ref(false)
const deletingLink = ref<TopologyEdgeData | null>(null)
const deleteBusy = ref(false)

/** `link-<id>` on a cable edge; attachments have no Link row behind them. */
function linkIdOf(edge: TopologyEdgeData): number | null {
  if (edge.kind !== 'link') return null
  const id = Number(edge.id.slice('link-'.length))
  return Number.isFinite(id) ? id : null
}

function openNewLink() {
  editingLink.value = null
  linkEditorOpen.value = true
}

async function openEditLink(edge: TopologyEdgeData) {
  const id = linkIdOf(edge)
  if (id === null) return
  try {
    // The graph payload carries render data, not the full Link row the editor
    // needs (endpoints, description) — fetch it rather than reconstruct it.
    editingLink.value = await linksApi.get(id)
    linkEditorOpen.value = true
  } catch (err) {
    toastError(describe(err))
  }
}

function askDeleteLink(edge: TopologyEdgeData) {
  if (linkIdOf(edge) === null) return
  deletingLink.value = edge
  linkDeleteConfirmOpen.value = true
}

async function deleteLink() {
  const edge = deletingLink.value
  const id = edge ? linkIdOf(edge) : null
  if (id === null) return
  deleteBusy.value = true
  try {
    await linksApi.delete(id)
    toastSuccess(t('link.deletedToast'))
    if (selectedId.value === edge!.id) clearSelection()
    await loadGraph()
  } catch (err) {
    toastError(describe(err))
  } finally {
    deleteBusy.value = false
    linkDeleteConfirmOpen.value = false
    deletingLink.value = null
  }
}

// A named handler rather than an inlined multi-statement `@close` — the Vue
// template parser trips on `a = 1\nb = null` inside an attribute (see the
// same note in SettingsView).
function closeLinkEditor() {
  linkEditorOpen.value = false
  editingLink.value = null
}

async function onLinkSaved() {
  linkEditorOpen.value = false
  editingLink.value = null
  await loadGraph()
}
</script>

<template>
  <!-- Full-bleed console: two slim bars, then the canvas takes every
       remaining pixel. Panels (inspector, legend) float over the canvas
       instead of reserving columns — the graph is the page. -->
  <div class="h-full flex flex-col min-h-0 nf-stagger">
    <!-- ---------------------------- Command bar --------------------------- -->
    <header
      class="flex items-center gap-3 sm:gap-4 h-14 px-4 sm:px-6 border-b border-border bg-surface shrink-0"
    >
      <h1 class="nf-display text-lg font-bold text-fg whitespace-nowrap">
        {{ t('nav.topology') }}
      </h1>

      <div class="hidden md:flex items-center gap-4 ms-2 min-w-0 overflow-hidden">
        <span
          v-for="chip in statChips"
          :key="chip.key"
          class="nf-legend flex items-center gap-1.5 whitespace-nowrap"
        >
          <component :is="chip.icon" class="w-3 h-3" :stroke-width="2" aria-hidden="true" />
          <span class="text-sm font-semibold text-fg tabular-nums">{{ n(chip.value) }}</span>
          {{ t(`topology.stats.${chip.key}`) }}
        </span>
      </div>

      <div v-if="warnings.length || graph?.truncated" class="hidden sm:flex items-center gap-1.5">
        <Badge v-for="w in warnings" :key="w.key" tone="warning">
          {{ t(`topology.warnings.${w.key}`, w.count) }}
        </Badge>
        <Badge v-if="graph?.truncated" tone="warning">
          <TriangleAlert class="w-3.5 h-3.5" :stroke-width="2" aria-hidden="true" />
          {{ t('topology.truncatedNotice') }}
        </Badge>
      </div>

      <div class="ms-auto flex items-center gap-2">
        <Button
          v-if="aiStatus?.enabled && isAdmin"
          variant="secondary"
          size="sm"
          @click="aiModalOpen = true"
        >
          <Sparkles class="w-4 h-4" :stroke-width="1.9" aria-hidden="true" />
          <span class="hidden sm:inline">{{ t('topology.suggestLinks') }}</span>
        </Button>
        <Button v-if="isAdmin" variant="primary" size="sm" @click="openNewLink">
          <Plus class="w-4 h-4" :stroke-width="1.9" aria-hidden="true" />
          <span class="hidden sm:inline">{{ t('link.new') }}</span>
        </Button>
      </div>
    </header>

    <!-- ---------------------------- Control bar --------------------------- -->
    <div
      class="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 sm:px-6 py-2 border-b border-border shrink-0"
    >
      <TopologyFilters
        v-model:site="siteFilter"
        v-model:room="roomFilter"
        v-model:vlan="vlanFilter"
        v-model:show-devices="showDevices"
        :sites="sites"
        :rooms="rooms"
        :vlans="vlans"
      />

      <div class="ms-auto flex items-center gap-1.5">
        <template v-if="viewMode === 'graph'">
          <Button
            variant="ghost"
            size="sm"
            :title="t('topology.fit')"
            :aria-label="t('topology.fit')"
            @click="flowRef?.fit()"
          >
            <Maximize class="w-4 h-4" :stroke-width="1.9" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            :title="t('topology.relayout')"
            :aria-label="t('topology.relayout')"
            @click="flowRef?.resetLayout()"
          >
            <RotateCcw class="w-4 h-4" :stroke-width="1.9" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            :title="t('topology.exportPng')"
            :aria-label="t('topology.exportPng')"
            @click="exportPng"
          >
            <Download class="w-4 h-4" :stroke-width="1.9" aria-hidden="true" />
          </Button>
          <Button
            v-if="bandIds.length > 1"
            variant="ghost"
            size="sm"
            :title="allBandsFolded ? t('topology.band.unfoldAll') : t('topology.band.foldAll')"
            :aria-label="allBandsFolded ? t('topology.band.unfoldAll') : t('topology.band.foldAll')"
            @click="setAllBands(!allBandsFolded)"
          >
            <component
              :is="allBandsFolded ? ChevronsUpDown : ChevronsDownUp"
              class="w-4 h-4"
              :stroke-width="1.9"
              aria-hidden="true"
            />
          </Button>
          <div class="w-px h-5 bg-border mx-1" aria-hidden="true" />
        </template>
        <Segmented
          v-model="viewMode"
          :options="viewModeOptions"
          :aria-label="t('topology.view.label')"
        />
      </div>
    </div>

    <!-- ------------------------------- Body -------------------------------- -->
    <!-- Skeleton on first load only. A filter change keeps the previous graph
         on screen so the page does not blink between two similar views. -->
    <div v-if="loading && !graph" class="flex-1 min-h-0 p-4">
      <Skeleton class="h-full w-full rounded-lg" />
    </div>

    <div
      v-else-if="loadError"
      class="flex-1 min-h-0 grid place-items-center px-6 text-base text-fg-muted"
      role="alert"
    >
      {{ t('errors.unknown') }}
    </div>

    <div v-else-if="isEmpty" class="flex-1 min-h-0 grid place-items-center">
      <EmptyState
        :icon="Network"
        :title="t('topology.empty.title')"
        :description="t('topology.empty.body')"
      >
        <template #action>
          <Button variant="primary" @click="router.push({ name: 'switches' })">
            {{ t('topology.empty.cta') }}
          </Button>
        </template>
      </EmptyState>
    </div>

    <div v-else class="relative flex-1 min-h-0 flex">
      <!-- ------------------------------ Graph ------------------------------ -->
      <div v-if="viewMode === 'graph'" class="h-full flex flex-col flex-1 min-w-0">
        <TopologyFlow
          ref="flowRef"
          class="flex-1 min-h-0"
          :nodes="flowNodes"
          :edges="flowEdges"
          :focus="focus"
          :right-gutter="INSPECTOR_GUTTER"
          @select="select"
          @toggle-group="toggleGroup"
          @toggle-band="toggleBand"
          @select-clear="clearSelection"
        />
        <TopologyLegend class="shrink-0" />
      </div>

      <!-- ------------------------------ List ------------------------------- -->
      <div v-else class="h-full flex-1 min-w-0 overflow-y-auto px-4 sm:px-6 py-4">
        <TopologyListView
          :nodes="nodes"
          :edges="edges"
          :selected-id="selectedId"
          :is-admin="isAdmin"
          @select="select"
          @edit-link="openEditLink"
          @delete-link="askDeleteLink"
        />
      </div>

      <!-- ---------------------------- Inspector ---------------------------- -->
      <!-- Exists only while something is selected. Floats over the graph; a
           reserved side column next to the list so it never covers the tables. -->
      <Transition
        enter-active-class="transition duration-150 ease-panel"
        enter-from-class="opacity-0 translate-x-2"
        enter-to-class="opacity-100 translate-x-0"
        leave-active-class="transition duration-100 ease-panel"
        leave-from-class="opacity-100 translate-x-0"
        leave-to-class="opacity-0 translate-x-2"
      >
        <TopologyInspector
          v-if="hasSelection"
          :class="inspectorLayoutClass(viewMode)"
          :node="selectedNode"
          :edge="selectedEdge"
          :neighbours="selectedNeighbours"
          :location-label="selectedLocation"
          :source-label="selectedEdge ? nodeLabelOf(selectedEdge.source) : ''"
          :target-label="selectedEdge ? nodeLabelOf(selectedEdge.target) : ''"
          :is-admin="isAdmin"
          @close="clearSelection"
          @select="select"
          @open-entity="openEntity"
          @edit-link="openEditLink"
          @delete-link="askDeleteLink"
        />
      </Transition>
    </div>

    <LinkEditor
      :open="linkEditorOpen"
      :link="editingLink"
      :switches="switches"
      @close="closeLinkEditor"
      @saved="onLinkSaved"
    />

    <LinkSuggestionsModal :open="aiModalOpen" @close="aiModalOpen = false" @accepted="loadGraph" />

    <ConfirmDialog
      :open="linkDeleteConfirmOpen"
      :title="t('link.edit')"
      :message="t('link.deleteConfirm')"
      :confirm-label="t('common.delete')"
      variant="danger"
      :loading="deleteBusy"
      @confirm="deleteLink"
      @cancel="linkDeleteConfirmOpen = false"
    />
  </div>
</template>
