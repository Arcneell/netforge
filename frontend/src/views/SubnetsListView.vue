<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { List, Network, Plus, Pencil, Search, Trash2, X } from '@lucide/vue'
import PageHeader from '@/components/PageHeader.vue'
import DataTable, { type DataTableColumn } from '@/components/DataTable.vue'
import EmptyState from '@/components/EmptyState.vue'
import Pagination from '@/components/Pagination.vue'
import Button from '@/components/ui/Button.vue'
import Badge from '@/components/ui/Badge.vue'
import HelpTooltip from '@/components/ui/HelpTooltip.vue'
import Input from '@/components/ui/Input.vue'
import Segmented from '@/components/ui/Segmented.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import VlanBadge from '@/components/VlanBadge.vue'
import UsageBar from '@/components/UsageBar.vue'
import UsageLegend from '@/components/UsageLegend.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import PrefixTreeTable from '@/components/prefixes/PrefixTreeTable.vue'
import ViewsBar, { type FilterChip } from '@/components/views/ViewsBar.vue'
import { fetchAllPages, sitesApi, subnetsApi, vlansApi } from '@/api'
import type { Site, Subnet, Vlan } from '@/api'
import type { SubnetFreeBlock, SubnetTreeNode } from '@/api/endpoints/subnets'
import { vrfsApi } from '@/api/endpoints/vrfs'
import type { Vrf } from '@/api/endpoints/vrfs'
import { useAuth } from '@/composables/useAuth'
import { useDebounce } from '@/composables/useDebounce'
import { useQueryFilters } from '@/composables/useQueryFilters'
import { useSavedViews, type SavedView } from '@/composables/useSavedViews'
import { useStoredRef } from '@/composables/useStoredRef'
import { useToast } from '@/composables/useToast'
import { useApiErrorMessage } from '@/composables/useApiErrorMessage'
import {
  countReal,
  countWatched,
  defaultExpanded,
  expandableIds,
  filterTree,
  flattenPrefixTree,
  matchesUsage,
  parseUsageFilter,
  type UsageFilter,
} from '@/utils/prefixTree'

const { t } = useI18n()
const { isAdmin } = useAuth()
const { success } = useToast()
const { notify } = useApiErrorMessage()
const route = useRoute()
const router = useRouter()

const FILTER_KEYS = ['vrf', 'site', 'vlan', 'usage', 'q'] as const
type FilterKey = (typeof FILTER_KEYS)[number]
const { filters, page, setFilters } = useQueryFilters(FILTER_KEYS)
const pageSize = 50

const items = ref<Subnet[]>([])
const total = ref(0)
const loading = ref(false)
const loadError = ref(false)

const vlans = ref<Vlan[]>([])
const vlansById = ref<Map<number, Vlan>>(new Map())
const sites = ref<Site[]>([])
const sitesById = computed(() => new Map(sites.value.map((s) => [s.id, s])))
const vrfs = ref<Vrf[]>([])

// URL values are strings and may be junk (hand-edited, stale link): anything
// that is not a positive integer is ignored, but left in the URL untouched.
function toId(raw: string | null, allowZero = false): number | undefined {
  if (raw === null) return undefined
  const n = Number(raw)
  if (!Number.isInteger(n)) return undefined
  return n > 0 || (allowZero && n === 0) ? n : undefined
}

// vrf: undefined = every VRF (list) / global (tree), 0 = global only, N = VRF N.
const vrfId = computed(() => toId(filters.vrf.value, true))
const siteId = computed(() => toId(filters.site.value))
const vlanId = computed(() => toId(filters.vlan.value))
const usageFilter = computed<UsageFilter | null>(() => parseUsageFilter(filters.usage.value))

// The view's current query: the normalised filters the page actually uses
// (junk dropped; it may stay in the URL).
const currentQuery = computed(() => {
  const q: Record<string, string> = {}
  if (vrfId.value !== undefined) q.vrf = String(vrfId.value)
  if (siteId.value !== undefined) q.site = String(siteId.value)
  if (vlanId.value !== undefined) q.vlan = String(vlanId.value)
  if (usageFilter.value !== null) q.usage = usageFilter.value
  const text = filters.q.value?.trim()
  if (text) q.q = text
  return q
})
const hasActiveFilters = computed(() => Object.keys(currentQuery.value).length > 0)

// Mode: a search forces the list, a usage filter forces the tree, otherwise
// the user's last manual choice (tree by default).
const storedMode = useStoredRef<'list' | 'tree'>('netforge.prefixes.mode', 'tree')
const mode = computed<'list' | 'tree'>(() => {
  if (filters.q.value !== null) return 'list'
  if (usageFilter.value !== null) return 'tree'
  return storedMode.value === 'list' ? 'list' : 'tree'
})

// Search: the input is local, the URL only gets the debounced value.
const searchInput = ref(filters.q.value ?? '')
const searchQuery = useDebounce(searchInput, 200)
watch(searchQuery, (v) => {
  const next = v.trim() || null
  if (next !== filters.q.value) setFilters({ q: next })
})
// Back / forward or "clear filters" change the URL: mirror it in the input.
watch(
  () => filters.q.value,
  (v) => {
    if ((v ?? '') !== searchInput.value.trim()) {
      searchInput.value = v ?? ''
      searchQuery.flush()
    }
  },
)

const tree = ref<SubnetTreeNode[]>([])
const treeLoaded = ref(false)
const treeLoading = ref(false)
const treeError = ref(false)
const expanded = ref<Set<number>>(new Set())

const deleteTarget = ref<Subnet | null>(null)
const deleting = ref(false)

// Monotonic sequence counters so a stale in-flight response from an earlier
// filter combination can't overwrite the fresh data.
let listLoadSeq = 0
let treeLoadSeq = 0

async function load() {
  const seq = ++listLoadSeq
  loading.value = true
  loadError.value = false
  try {
    const res = await subnetsApi.list({
      page: page.value,
      page_size: pageSize,
      vrf_id: vrfId.value,
      site_id: siteId.value,
      vlan_id: vlanId.value,
      q: filters.q.value?.trim() || undefined,
    })
    if (seq !== listLoadSeq) return // a newer call has been issued — discard.
    items.value = res.items
    total.value = res.total
  } catch (err) {
    if (seq !== listLoadSeq) return
    loadError.value = true
    notify(err)
  } finally {
    if (seq === listLoadSeq) loading.value = false
  }
}

async function loadTree() {
  const seq = ++treeLoadSeq
  treeLoading.value = true
  treeError.value = false
  try {
    // The tree always shows one scope: global unless a VRF is picked.
    const res = await subnetsApi.tree({
      vrf_id: vrfId.value !== undefined && vrfId.value > 0 ? vrfId.value : 0,
      site_id: siteId.value,
      vlan_id: vlanId.value,
    })
    if (seq !== treeLoadSeq) return
    tree.value = res
    treeLoaded.value = true
    resetExpanded()
  } catch (err) {
    if (seq !== treeLoadSeq) return
    tree.value = []
    treeError.value = true
    notify(err)
  } finally {
    if (seq === treeLoadSeq) treeLoading.value = false
  }
}

async function loadVlans() {
  // `fetchAllPages` walks the server's 200-row pages. Failure is non-fatal:
  // the page still renders without VLAN context.
  try {
    const all = await fetchAllPages((p) => vlansApi.list(p))
    vlans.value = all
    vlansById.value = new Map(all.map((v) => [v.id, v]))
  } catch {
    vlans.value = []
    vlansById.value = new Map()
  }
}

async function loadSites() {
  try {
    sites.value = await fetchAllPages((p) => sitesApi.list(p))
  } catch {
    sites.value = []
  }
}

async function loadVrfs() {
  try {
    vrfs.value = await vrfsApi.list()
  } catch {
    vrfs.value = []
  }
}

// One key per data request: the usage filter is applied client side, so it
// is not part of it.
const loadKey = computed(() =>
  mode.value === 'tree'
    ? `tree|${vrfId.value}|${siteId.value}|${vlanId.value}`
    : `list|${vrfId.value}|${siteId.value}|${vlanId.value}|${filters.q.value ?? ''}|${page.value}`,
)
watch(
  loadKey,
  () => {
    if (mode.value === 'tree') void loadTree()
    else void load()
  },
  { immediate: true },
)

onMounted(() => {
  void loadVlans()
  void loadVrfs()
  void loadSites()
})

const displayedTree = computed(() => {
  const f = usageFilter.value
  return f === null ? tree.value : filterTree(tree.value, (n) => matchesUsage(n, f))
})

function resetExpanded() {
  expanded.value =
    usageFilter.value === null ? defaultExpanded(tree.value) : expandableIds(displayedTree.value)
}
watch(usageFilter, resetExpanded)

function toggleNode(id: number) {
  const next = new Set(expanded.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  expanded.value = next
}

const rows = computed(() =>
  flattenPrefixTree(displayedTree.value, expanded.value, { showFree: usageFilter.value === null }),
)

function switchMode(next: 'list' | 'tree') {
  storedMode.value = next
  if (next === 'list' && filters.usage.value !== null) setFilters({ usage: null })
  if (next === 'tree' && filters.q.value !== null) {
    searchInput.value = ''
    searchQuery.flush()
    setFilters({ q: null })
  }
}

const modeOptions = computed(() => [
  { value: 'list' as const, label: t('subnet.viewList'), icon: List },
  { value: 'tree' as const, label: t('subnet.viewTree'), icon: Network },
])

function clearFilters() {
  searchInput.value = ''
  searchQuery.flush()
  setFilters({ vrf: null, site: null, vlan: null, usage: null, q: null })
}

// Saved views.
const builtIns = computed<SavedView[]>(() => [
  { id: 'all', name: t('views.all'), query: {} as Record<string, string>, builtIn: true },
  { id: 'watch', name: t('prefix.views.watch'), query: { usage: 'watch' }, builtIn: true },
])
const { views, save, remove, activeId } = useSavedViews('prefixes', builtIns)
const activeViewId = computed(() => activeId(currentQuery.value))
const counts = computed(() => (treeLoaded.value ? { watch: countWatched(tree.value) } : undefined))
const canSave = computed(() => hasActiveFilters.value && activeViewId.value === null)

function selectView(view: SavedView) {
  const patch: Record<FilterKey, string | null> = {
    vrf: null,
    site: null,
    vlan: null,
    usage: null,
    q: null,
  }
  for (const key of FILTER_KEYS) patch[key] = view.query[key] ?? null
  setFilters(patch)
}

function saveView(name: string) {
  save(name, currentQuery.value)
}

function updateFilter(key: string, value: string | null) {
  if ((FILTER_KEYS as readonly string[]).includes(key)) setFilters({ [key]: value })
}

const vlanLabel = (v: Vlan) => `${v.vlan_id} — ${v.name}`

const chips = computed<FilterChip[]>(() => {
  const list: FilterChip[] = [
    {
      key: 'site',
      label: t('prefix.chips.site'),
      value: siteId.value === undefined ? null : String(siteId.value),
      valueLabel: sitesById.value.get(siteId.value ?? -1)?.code ?? null,
      options: sites.value.map((x) => ({ value: String(x.id), label: x.code })),
    },
    {
      key: 'vlan',
      label: t('prefix.chips.vlan'),
      value: vlanId.value === undefined ? null : String(vlanId.value),
      valueLabel: vlansById.value.has(vlanId.value ?? -1)
        ? vlanLabel(vlansById.value.get(vlanId.value ?? -1)!)
        : null,
      options: vlans.value.map((v) => ({ value: String(v.id), label: vlanLabel(v) })),
    },
    {
      key: 'vrf',
      label: t('prefix.chips.vrf'),
      value: vrfId.value === undefined ? null : String(vrfId.value),
      valueLabel:
        vrfId.value === 0
          ? t('subnet.vrfFilterGlobal')
          : (vrfs.value.find((v) => v.id === vrfId.value)?.name ?? null),
      options: [
        { value: '0', label: t('subnet.vrfFilterGlobal') },
        ...vrfs.value.map((v) => ({ value: String(v.id), label: v.name })),
      ],
    },
  ]
  if (mode.value === 'tree') {
    list.push({
      key: 'usage',
      label: t('prefix.chips.usage'),
      value: usageFilter.value,
      valueLabel: usageFilter.value ? t(`prefix.usage.${usageFilter.value}`) : null,
      options: (['watch', 'warning', 'empty'] as const).map((u) => ({
        value: u,
        label: t(`prefix.usage.${u}`),
      })),
    })
  }
  return list
})

const subtitle = computed(() =>
  mode.value === 'tree' && treeLoaded.value
    ? t(
        'prefix.summary',
        { n: countReal(tree.value), watch: countWatched(tree.value) },
        countReal(tree.value),
      )
    : t('subnet.subtitle'),
)

function openSubnet(id: number) {
  void router.push(`/subnets/${id}`)
}

function createHere(block: SubnetFreeBlock, parent: SubnetTreeNode) {
  void router.push({
    name: 'subnet-new',
    query: {
      cidr: block.cidr,
      parent: String(parent.id),
      site: String(parent.site_id),
      vrf: parent.vrf_id ? String(parent.vrf_id) : undefined,
      from: route.fullPath,
    },
  })
}

// Create and edit are full pages, not modals — see components/FormPage.vue.
function onNew() {
  void router.push({ name: 'subnet-new' })
}

function onEdit(s: Subnet) {
  void router.push({ name: 'subnet-edit', params: { id: s.id } })
}

function onRowClick(s: Subnet) {
  void router.push(`/subnets/${s.id}`)
}

async function confirmDelete() {
  if (!deleteTarget.value) return
  deleting.value = true
  try {
    await subnetsApi.delete(deleteTarget.value.id)
    success(t('common.success'))
    deleteTarget.value = null
    void load()
  } catch (err) {
    notify(err)
  } finally {
    deleting.value = false
  }
}

// Computed so `t()` re-runs when the UI locale is switched.
const columns = computed<DataTableColumn[]>(() => [
  { key: 'cidr', label: t('prefix.columns.prefix') },
  { key: 'site_id', label: t('prefix.columns.site'), hideOnSm: true },
  { key: 'vlan_id', label: t('prefix.columns.vlan'), cellClass: 'w-40' },
  { key: 'usage', label: t('prefix.columns.usage'), cellClass: 'w-40' },
  { key: 'free', label: t('prefix.columns.free'), hideOnSm: true, cellClass: 'tabular-nums' },
  { key: 'description', label: t('prefix.columns.description'), hideOnSm: true },
  { key: 'actions', label: t('common.actions'), align: 'right', cellClass: 'w-32' },
])
</script>

<template>
  <div class="px-4 py-8 sm:px-8 max-w-[1400px] mx-auto nf-stagger">
    <PageHeader :title="t('subnet.labelPlural')" :subtitle="subtitle">
      <template #help>
        <HelpTooltip :text="t('subnet.pageHelp')" placement="bottom" />
      </template>
      <template #actions>
        <Button v-if="isAdmin" variant="primary" @click="onNew">
          <Plus class="w-4 h-4" aria-hidden="true" />
          {{ t('subnet.new') }}
        </Button>
      </template>
    </PageHeader>

    <ViewsBar
      class="mb-3"
      :views="views"
      :active-id="activeViewId"
      :counts="counts"
      :chips="chips"
      :can-save="canSave"
      @select="selectView"
      @save="saveView"
      @remove-view="remove"
      @update-filter="updateFilter"
    />

    <div class="nf-toolbar">
      <div class="relative flex-1 min-w-56 max-w-sm">
        <Search
          class="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-subtle pointer-events-none z-10"
          aria-hidden="true"
        />
        <Input
          v-model="searchInput"
          type="search"
          :placeholder="t('subnet.searchPlaceholder')"
          :aria-label="t('subnet.searchPlaceholder')"
          class="pl-9 pr-9"
          autocomplete="off"
          spellcheck="false"
        />
        <button
          v-if="searchInput"
          type="button"
          class="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-6 h-6 rounded text-fg-muted hover:bg-surface-hover hover:text-fg transition-colors duration-150 ease-soft"
          :aria-label="t('common.reset')"
          @click="searchInput = ''"
        >
          <X class="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>

      <div class="ml-auto flex items-center gap-3">
        <span
          v-if="mode === 'list'"
          class="text-sm text-fg-muted tabular-nums whitespace-nowrap"
          aria-live="polite"
        >
          {{ t('common.resultCount', total) }}
        </span>
        <Segmented
          :model-value="mode"
          :options="modeOptions"
          :aria-label="t('subnet.labelPlural')"
          @update:model-value="switchMode"
        />
      </div>
    </div>

    <!-- Tree view. Read-only hierarchy; free blocks offer "create here". -->
    <div v-if="mode === 'tree'">
      <div class="nf-card overflow-hidden">
        <div v-if="treeLoading" class="divide-y divide-border/50">
          <div v-for="i in 6" :key="`sk-tree-${i}`" class="px-4 py-3.5" :aria-busy="true">
            <Skeleton :width="`${70 - i * 6}%`" height="0.875rem" rounded="sm" />
          </div>
        </div>
        <EmptyState
          v-else-if="rows.length === 0"
          :icon="Network"
          :title="
            treeError
              ? t('errors.unknown')
              : hasActiveFilters
                ? t('common.noMatch.title')
                : t('common.empty.title')
          "
          :description="
            treeError
              ? undefined
              : hasActiveFilters
                ? t('common.noMatch.description')
                : t('subnet.treeEmpty')
          "
        >
          <template v-if="!treeError" #action>
            <Button v-if="hasActiveFilters" variant="secondary" @click="clearFilters">
              <X class="w-4 h-4" aria-hidden="true" />
              {{ t('common.clearFilters') }}
            </Button>
            <Button v-else-if="isAdmin" variant="primary" @click="onNew">
              <Plus class="w-4 h-4" aria-hidden="true" />
              {{ t('subnet.new') }}
            </Button>
          </template>
        </EmptyState>
        <PrefixTreeTable
          v-else
          :rows="rows"
          :sites-by-id="sitesById"
          :vlans-by-id="vlansById"
          :can-create="isAdmin"
          @toggle="toggleNode"
          @open="openSubnet"
          @create-here="createHere"
        />
      </div>
      <UsageLegend class="mt-3" />
    </div>

    <DataTable
      v-else
      :columns="columns"
      :rows="items"
      :loading="loading"
      :error="loadError"
      :empty-title="hasActiveFilters ? t('common.noMatch.title') : t('common.empty.title')"
      :empty-description="hasActiveFilters ? t('common.noMatch.description') : t('subnet.empty')"
      clickable
      @row-click="onRowClick"
    >
      <template #empty-action>
        <Button v-if="hasActiveFilters" variant="secondary" @click="clearFilters">
          <X class="w-4 h-4" aria-hidden="true" />
          {{ t('common.clearFilters') }}
        </Button>
        <Button v-else-if="isAdmin" variant="primary" @click="onNew">
          <Plus class="w-4 h-4" aria-hidden="true" />
          {{ t('subnet.new') }}
        </Button>
      </template>
      <template #cell-site_id="{ row }">
        <span class="text-fg-muted">{{ sitesById.get(row.site_id)?.code ?? '—' }}</span>
      </template>
      <template #cell-vlan_id="{ row }">
        <VlanBadge
          v-if="row.vlan_id && vlansById.get(row.vlan_id)"
          :vlan="vlansById.get(row.vlan_id)!"
        />
        <Badge v-else tone="muted">—</Badge>
      </template>
      <!-- The CIDR is the thing you click: it carries the row's identity and
           picks up the accent on row hover so the target is unambiguous. -->
      <template #cell-cidr="{ row }">
        <span
          class="font-mono text-base font-medium text-fg group-hover/row:text-primary-600 dark:group-hover/row:text-primary-400 transition-colors duration-150 ease-soft"
        >
          {{ row.cidr }}
        </span>
      </template>
      <template #cell-free="{ row }">
        <span class="text-fg-muted">{{ Math.max(0, (row.usable ?? 0) - (row.used ?? 0)) }}</span>
      </template>
      <template #cell-description="{ row }">
        <span class="text-fg-muted">{{ row.description || '—' }}</span>
      </template>
      <template #cell-usage="{ row }">
        <UsageBar :used="row.used ?? 0" :total="row.usable ?? 0" variant="full" bar-class="w-20" />
      </template>
      <template #cell-actions="{ row }">
        <div class="flex justify-end gap-1">
          <Button
            variant="ghost"
            size="sm"
            :aria-label="t('common.edit')"
            :disabled="!isAdmin"
            @click.stop="onEdit(row)"
          >
            <Pencil class="w-4 h-4" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            :aria-label="t('common.delete')"
            :disabled="!isAdmin"
            @click.stop="deleteTarget = row"
          >
            <Trash2 class="w-4 h-4 text-danger" aria-hidden="true" />
          </Button>
        </div>
      </template>
      <template #footer>
        <Pagination
          v-if="total > pageSize"
          :page="page"
          :page-size="pageSize"
          :total="total"
          @update:page="(p) => (page = p)"
        />
      </template>
    </DataTable>

    <ConfirmDialog
      :open="!!deleteTarget"
      :title="t('common.confirmDelete.title', { label: deleteTarget?.cidr ?? '' })"
      :message="t('common.confirmDelete.message')"
      variant="danger"
      :loading="deleting"
      @confirm="confirmDelete"
      @cancel="deleteTarget = null"
    />
  </div>
</template>
