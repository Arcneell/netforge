<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Grid3x3, List, Plus, Pencil, RefreshCw, Search, Trash2, X } from '@lucide/vue'
import PageHeader from '@/components/PageHeader.vue'
import DataTable, { type DataTableColumn } from '@/components/DataTable.vue'
import EmptyState from '@/components/EmptyState.vue'
import Button from '@/components/ui/Button.vue'
import HelpTooltip from '@/components/ui/HelpTooltip.vue'
import Input from '@/components/ui/Input.vue'
import Segmented from '@/components/ui/Segmented.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import VlanBadge from '@/components/VlanBadge.vue'
import UsageBar from '@/components/UsageBar.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import VlanMatrixTable from '@/components/vlans/VlanMatrixTable.vue'
import VlanMobileList from '@/components/vlans/VlanMobileList.vue'
import ViewsBar, { type FilterChip } from '@/components/views/ViewsBar.vue'
import { vlansApi } from '@/api'
import type { VlanMatrix, VlanMatrixRow } from '@/api'
import { useAuth } from '@/composables/useAuth'
import { useBreakpoint } from '@/composables/useBreakpoint'
import { useDebounce } from '@/composables/useDebounce'
import { useQueryFilters } from '@/composables/useQueryFilters'
import { useSavedViews, type SavedView } from '@/composables/useSavedViews'
import { useStoredRef } from '@/composables/useStoredRef'
import { useToast } from '@/composables/useToast'
import { useApiErrorMessage } from '@/composables/useApiErrorMessage'
import {
  deleteInUseText,
  filterMatrix,
  isOrphan,
  isWatchedVlan,
  siteCount,
  subnetCount,
  summaryText,
  worstUsage,
} from '@/utils/vlanMatrix'

const { t } = useI18n()
const { isAdmin } = useAuth()
const { success } = useToast()
const { notify } = useApiErrorMessage()
const route = useRoute()
const router = useRouter()
const { isMobile } = useBreakpoint()

// Legacy deep link (`?highlight=<id>`, old search results): the VLAN now has
// its own page. Done before the matrix loads, which is then skipped.
let redirected = false
{
  const raw = route.query.highlight
  const id = Number(Array.isArray(raw) ? raw[0] : raw)
  if (Number.isInteger(id) && id > 0) {
    redirected = true
    void router.replace({ name: 'vlan-detail', params: { id } })
  }
}

const FILTER_KEYS = ['site', 'q', 'usage'] as const
type FilterKey = (typeof FILTER_KEYS)[number]
const { filters, setFilters } = useQueryFilters(FILTER_KEYS)

const matrix = ref<VlanMatrix | null>(null)
const loading = ref(false)
const loadError = ref(false)

// Junk in the URL is ignored (it may stay there): a site id must exist in the
// loaded matrix, `usage` only accepts `watch`.
const siteId = computed<number | undefined>(() => {
  const raw = filters.site.value
  if (raw === null || !matrix.value) return undefined
  const n = Number(raw)
  return Number.isInteger(n) && matrix.value.sites.some((s) => s.id === n) ? n : undefined
})
const watchOnly = computed(() => filters.usage.value === 'watch')
const text = computed(() => filters.q.value?.trim() ?? '')

const currentQuery = computed(() => {
  const q: Record<string, string> = {}
  if (siteId.value !== undefined) q.site = String(siteId.value)
  if (watchOnly.value) q.usage = 'watch'
  if (text.value) q.q = text.value
  return q
})
const hasActiveFilters = computed(() => Object.keys(currentQuery.value).length > 0)

const storedMode = useStoredRef<'matrix' | 'list'>('netforge.vlans.mode', 'matrix')
const mode = computed<'matrix' | 'list'>(() => (storedMode.value === 'list' ? 'list' : 'matrix'))
const modeOptions = computed(() => [
  { value: 'matrix' as const, label: t('vlan.modes.matrix'), icon: Grid3x3 },
  { value: 'list' as const, label: t('vlan.modes.list'), icon: List },
])

// Search: the input is local, the URL only gets the debounced value.
const searchInput = ref(filters.q.value ?? '')
const searchQuery = useDebounce(searchInput, 200)
watch(searchQuery, (v) => {
  const next = v.trim() || null
  if (next !== filters.q.value) setFilters({ q: next })
})
watch(
  () => filters.q.value,
  (v) => {
    if ((v ?? '') !== searchInput.value.trim()) {
      searchInput.value = v ?? ''
      searchQuery.flush()
    }
  },
)

// Sequence guard: a slow earlier response must not overwrite a newer one.
let loadSeq = 0
async function load() {
  const seq = ++loadSeq
  loading.value = true
  loadError.value = false
  try {
    const res = await vlansApi.matrix()
    if (seq !== loadSeq) return
    matrix.value = res
  } catch (err) {
    if (seq !== loadSeq) return
    loadError.value = true
    notify(err)
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}
onMounted(() => {
  if (!redirected) void load()
})

const displayed = computed<VlanMatrix>(() =>
  matrix.value
    ? filterMatrix(matrix.value, { siteId: siteId.value, q: text.value, watch: watchOnly.value })
    : { sites: [], vlans: [] },
)
const watchCount = computed(() => matrix.value?.vlans.filter(isWatchedVlan).length ?? 0)

const subtitle = computed(() => {
  if (!matrix.value) return t('vlan.subtitle')
  const n = matrix.value.vlans.length
  return summaryText(t, n, matrix.value.sites.length, watchCount.value)
})

// Saved views.
const builtIns = computed<SavedView[]>(() => [
  { id: 'all', name: t('views.all'), query: {} as Record<string, string>, builtIn: true },
  { id: 'watch', name: t('vlan.views.watch'), query: { usage: 'watch' }, builtIn: true },
])
const { views, save, remove, activeId } = useSavedViews('vlans', builtIns)
const activeViewId = computed(() => activeId(currentQuery.value))
const counts = computed(() => (matrix.value ? { watch: watchCount.value } : undefined))
const canSave = computed(() => hasActiveFilters.value && activeViewId.value === null)

function selectView(view: SavedView) {
  const patch: Record<FilterKey, string | null> = { site: null, q: null, usage: null }
  for (const key of FILTER_KEYS) patch[key] = view.query[key] ?? null
  setFilters(patch)
}
function saveView(name: string) {
  save(name, currentQuery.value)
}
function updateFilter(key: string, value: string | null) {
  if ((FILTER_KEYS as readonly string[]).includes(key)) setFilters({ [key]: value })
}
function clearFilters() {
  searchInput.value = ''
  searchQuery.flush()
  setFilters({ site: null, q: null, usage: null })
}

const chips = computed<FilterChip[]>(() => {
  const sites = matrix.value?.sites ?? []
  return [
    {
      key: 'site',
      label: t('vlan.chips.site'),
      value: siteId.value === undefined ? null : String(siteId.value),
      valueLabel: sites.find((s) => s.id === siteId.value)?.code ?? null,
      options: sites.map((s) => ({ value: String(s.id), label: s.code })),
    },
  ]
})

// Delete, from any entry point.
const deleteTarget = ref<VlanMatrixRow | null>(null)
const deleting = ref(false)
const deleteMessage = computed(() => {
  const base = t('common.confirmDelete.message')
  const row = deleteTarget.value
  if (!row) return base
  const subnets = subnetCount(row)
  if (!subnets && !row.port_count) return base
  return `${deleteInUseText(t, subnets, row.port_count)}\n${base}`
})

async function confirmDelete() {
  if (!deleteTarget.value || deleting.value) return
  deleting.value = true
  try {
    await vlansApi.delete(deleteTarget.value.id)
    success(t('common.success'))
    deleteTarget.value = null
    void load()
  } catch (err) {
    notify(err)
  } finally {
    deleting.value = false
  }
}

function onNew() {
  void router.push({ name: 'vlan-new' })
}
function onEdit(row: VlanMatrixRow) {
  void router.push({ name: 'vlan-edit', params: { id: row.id }, query: { from: route.fullPath } })
}
function onRowClick(row: VlanMatrixRow) {
  void router.push(`/vlans/${row.id}`)
}

const columns = computed<DataTableColumn[]>(() => [
  { key: 'vlan_id', label: t('vlan.fields.vlanId'), cellClass: 'w-32' },
  { key: 'name', label: t('vlan.fields.name') },
  { key: 'sites', label: t('vlan.columns.sites'), cellClass: 'tabular-nums' },
  { key: 'prefixes', label: t('vlan.columns.prefixes'), cellClass: 'tabular-nums' },
  { key: 'usage', label: t('vlan.columns.usage'), cellClass: 'w-40' },
  { key: 'description', label: t('vlan.fields.description'), hideOnSm: true },
  ...(isAdmin.value
    ? [{ key: 'actions', label: t('common.actions'), align: 'right', cellClass: 'w-32' } as const]
    : []),
])
</script>

<template>
  <div class="px-4 py-8 sm:px-8 max-w-[1400px] mx-auto nf-stagger">
    <PageHeader :title="t('vlan.labelPlural')" :subtitle="subtitle">
      <template #help>
        <HelpTooltip :text="t('vlan.help.vlanId')" placement="bottom" />
      </template>
      <template #actions>
        <Button v-if="isAdmin" variant="primary" @click="onNew">
          <Plus class="w-4 h-4" aria-hidden="true" />
          {{ t('vlan.new') }}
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
          :placeholder="t('vlan.searchPlaceholder')"
          :aria-label="t('vlan.searchPlaceholder')"
          class="pl-9 pr-9 text-base md:text-sm"
          autocomplete="off"
          spellcheck="false"
        />
        <button
          v-if="searchInput"
          type="button"
          class="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex items-center justify-center rounded text-fg-muted hover:bg-surface-hover hover:text-fg transition-colors duration-150 ease-soft"
          :class="isMobile ? 'min-h-11 min-w-11' : 'w-6 h-6'"
          :aria-label="t('common.reset')"
          @click="searchInput = ''"
        >
          <X class="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>

      <div class="ml-auto flex items-center gap-3">
        <span
          v-if="matrix"
          class="text-sm text-fg-muted tabular-nums whitespace-nowrap"
          aria-live="polite"
        >
          {{ t('common.resultCount', displayed.vlans.length) }}
        </span>
        <Segmented
          :model-value="mode"
          :options="modeOptions"
          :aria-label="t('vlan.labelPlural')"
          @update:model-value="(m) => (storedMode = m)"
        />
      </div>
    </div>

    <!-- Matrix mode. -->
    <div v-if="mode === 'matrix'" class="nf-card overflow-hidden">
      <div v-if="loading && !matrix" class="divide-y divide-border/50">
        <div v-for="i in 6" :key="`sk-${i}`" class="px-4 py-3.5" :aria-busy="true">
          <Skeleton :width="`${70 - i * 6}%`" height="0.875rem" rounded="sm" />
        </div>
      </div>
      <EmptyState
        v-else-if="loadError || displayed.vlans.length === 0"
        :icon="Grid3x3"
        :title="
          loadError
            ? t('errors.unknown')
            : hasActiveFilters
              ? t('common.noMatch.title')
              : t('common.empty.title')
        "
        :description="
          loadError
            ? undefined
            : hasActiveFilters
              ? t('common.noMatch.description')
              : t('vlan.empty')
        "
      >
        <template #action>
          <Button v-if="loadError" variant="secondary" @click="load">
            <RefreshCw class="w-4 h-4" aria-hidden="true" />
            {{ t('common.retry') }}
          </Button>
          <Button v-else-if="hasActiveFilters" variant="secondary" @click="clearFilters">
            <X class="w-4 h-4" aria-hidden="true" />
            {{ t('common.clearFilters') }}
          </Button>
          <Button v-else-if="isAdmin" variant="primary" @click="onNew">
            <Plus class="w-4 h-4" aria-hidden="true" />
            {{ t('vlan.new') }}
          </Button>
        </template>
      </EmptyState>
      <VlanMobileList
        v-else-if="isMobile"
        :matrix="displayed"
        :can-delete="isAdmin"
        @delete-vlan="(row) => (deleteTarget = row)"
      />
      <VlanMatrixTable
        v-else
        :matrix="displayed"
        :can-delete="isAdmin"
        @delete-vlan="(row) => (deleteTarget = row)"
      />
    </div>

    <!-- List mode. -->
    <DataTable
      v-else
      :columns="columns"
      :rows="displayed.vlans"
      :loading="loading && !matrix"
      :error="loadError"
      :empty-title="hasActiveFilters ? t('common.noMatch.title') : t('common.empty.title')"
      :empty-description="hasActiveFilters ? t('common.noMatch.description') : t('vlan.empty')"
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
          {{ t('vlan.new') }}
        </Button>
      </template>
      <template #cell-vlan_id="{ row }">
        <VlanBadge :vlan="row" compact />
      </template>
      <template #cell-name="{ row }">
        <RouterLink
          :to="`/vlans/${row.id}`"
          class="font-medium text-fg hover:underline"
          @click.stop
        >
          {{ row.name }}
        </RouterLink>
      </template>
      <template #cell-sites="{ row }">{{ siteCount(row) }}</template>
      <template #cell-prefixes="{ row }">{{ subnetCount(row) }}</template>
      <template #cell-usage="{ row }">
        <span v-if="isOrphan(row)" class="text-fg-subtle">—</span>
        <UsageBar
          v-else
          :used="worstUsage(row)!.used"
          :total="worstUsage(row)!.usable"
          variant="full"
          bar-class="w-20"
        />
      </template>
      <template #cell-description="{ row }">
        <span class="text-fg-muted">{{ row.description || '—' }}</span>
      </template>
      <template #cell-actions="{ row }">
        <div class="flex justify-end gap-1">
          <Button
            variant="ghost"
            size="sm"
            :class="isMobile ? 'min-h-11 min-w-11' : ''"
            :aria-label="t('common.edit')"
            @click.stop="onEdit(row)"
          >
            <Pencil class="w-4 h-4" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            :class="isMobile ? 'min-h-11 min-w-11' : ''"
            :aria-label="t('common.delete')"
            @click.stop="deleteTarget = row"
          >
            <Trash2 class="w-4 h-4 text-danger" aria-hidden="true" />
          </Button>
        </div>
      </template>
    </DataTable>

    <ConfirmDialog
      :open="!!deleteTarget"
      :title="t('common.confirmDelete.title', { label: deleteTarget?.name ?? '' })"
      :message="deleteMessage"
      variant="danger"
      :loading="deleting"
      @confirm="confirmDelete"
      @cancel="deleteTarget = null"
    />
  </div>
</template>
