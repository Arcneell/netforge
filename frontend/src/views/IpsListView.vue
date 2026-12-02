<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Plus, Search, X } from '@lucide/vue'
import PageHeader from '@/components/PageHeader.vue'
import DataTable, { type DataTableColumn } from '@/components/DataTable.vue'
import Pagination from '@/components/Pagination.vue'
import Button from '@/components/ui/Button.vue'
import Badge from '@/components/ui/Badge.vue'
import Input from '@/components/ui/Input.vue'
import Select from '@/components/ui/Select.vue'
import { fetchAllPages, ipsApi, sitesApi, subnetsApi, vlansApi } from '@/api'
import type { IpListItem, Site, Subnet, Vlan } from '@/api'
import { useAuth } from '@/composables/useAuth'
import { useBreakpoint } from '@/composables/useBreakpoint'
import { useDebounce } from '@/composables/useDebounce'
import { useIpPanel } from '@/composables/useIpPanel'
import { useQueryFilters } from '@/composables/useQueryFilters'
import { useApiErrorMessage } from '@/composables/useApiErrorMessage'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const { isAdmin } = useAuth()
const { isMobile } = useBreakpoint()
const { notify } = useApiErrorMessage()
const { openIp, openCreate, version } = useIpPanel()

const pageSize = 50
const STATUSES = ['assigned', 'reserved', 'dhcp'] as const
// Sentinel for "no filter": the dropdown always holds a concrete value.
const ALL = ''

const { filters, page } = useQueryFilters(['q', 'status', 'site', 'vlan', 'subnet'] as const)

const items = ref<IpListItem[]>([])
const total = ref(0)
const loading = ref(false)
const loadError = ref(false)

const sites = ref<Site[]>([])
const vlans = ref<Vlan[]>([])
const subnets = ref<Subnet[]>([])

// Search: the input is local, the URL only gets the debounced value.
const searchInput = ref(filters.q.value ?? '')
const searchQuery = useDebounce(searchInput, 300)
watch(searchQuery, (v) => {
  const next = v.trim() || null
  if (next !== filters.q.value) filters.q.value = next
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

function toId(raw: string | null): number | undefined {
  const n = Number(raw)
  return raw !== null && Number.isInteger(n) && n > 0 ? n : undefined
}

const statusFilter = computed(() => STATUSES.find((s) => s === filters.status.value))
const siteId = computed(() => toId(filters.site.value))
const vlanId = computed(() => toId(filters.vlan.value))
const subnetId = computed(() => toId(filters.subnet.value))

// Sequence guard: a stale response must not overwrite a newer filter's rows.
let loadSeq = 0
async function load() {
  const seq = ++loadSeq
  loading.value = true
  loadError.value = false
  try {
    const res = await ipsApi.list({
      ...(siteId.value !== undefined && { site_id: siteId.value }),
      ...(vlanId.value !== undefined && { vlan_id: vlanId.value }),
      ...(subnetId.value !== undefined && { subnet_id: subnetId.value }),
      ...(statusFilter.value && { status: statusFilter.value }),
      ...(filters.q.value && { q: filters.q.value }),
      page: page.value,
      page_size: pageSize,
    })
    if (seq !== loadSeq) return
    items.value = res.items
    total.value = res.total
  } catch (err) {
    if (seq !== loadSeq) return
    loadError.value = true
    notify(err)
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

async function loadOptions() {
  // Filter dropdowns are best effort: a failure just leaves them empty.
  const [s, v, n] = await Promise.allSettled([
    fetchAllPages((p) => sitesApi.list(p)),
    fetchAllPages((p) => vlansApi.list(p)),
    fetchAllPages((p) => subnetsApi.list(p)),
  ])
  sites.value = s.status === 'fulfilled' ? s.value : []
  vlans.value = v.status === 'fulfilled' ? v.value : []
  subnets.value = n.status === 'fulfilled' ? n.value : []
}

onMounted(() => {
  void load()
  void loadOptions()
})
// Reload on any filter / page change (not on `?ip=`, which only opens the
// panel) and whenever the panel reports a create / update / release.
watch([statusFilter, siteId, vlanId, subnetId, () => filters.q.value, page, version], () => load())

const subnetOptionsSource = computed(() =>
  siteId.value === undefined
    ? subnets.value
    : subnets.value.filter((s) => s.site_id === siteId.value),
)

// Picking another site must not leave a prefix from a different site selected.
watch(siteId, () => {
  if (
    subnetId.value !== undefined &&
    !subnetOptionsSource.value.some((s) => s.id === subnetId.value)
  )
    filters.subnet.value = null
})

const statusOptions = computed(() => [
  { value: ALL, label: t('ip.page.allStatuses') },
  ...STATUSES.map((s) => ({ value: s as string, label: t(`ip.status.${s}`) })),
])
const siteOptions = computed(() => [
  { value: ALL, label: t('subnet.allSites') },
  ...sites.value.map((s) => ({ value: String(s.id), label: s.code })),
])
const vlanOptions = computed(() => [
  { value: ALL, label: t('subnet.allVlans') },
  ...vlans.value.map((v) => ({ value: String(v.id), label: `${v.vlan_id} — ${v.name}` })),
])
const subnetOptions = computed(() => [
  { value: ALL, label: t('ip.page.allPrefixes') },
  ...subnetOptionsSource.value.map((s) => ({ value: String(s.id), label: s.cidr })),
])

const hasActiveFilters = computed(
  () =>
    !!filters.q.value ||
    !!filters.status.value ||
    !!filters.site.value ||
    !!filters.vlan.value ||
    !!filters.subnet.value,
)

function clearFilters() {
  // One replace for every filter key, keeping the rest of the query (`ip`).
  const query = { ...route.query }
  for (const key of ['q', 'status', 'site', 'vlan', 'subnet', 'page']) delete query[key]
  void router.replace({ query })
}

function reserve() {
  void openCreate({ subnetId: subnetId.value ?? null, address: null })
}

const columns = computed<DataTableColumn<IpListItem>[]>(() => [
  { key: 'address', label: t('ip.fields.address'), cellClass: 'w-64' },
  { key: 'machine', label: t('ip.panel.machine') },
  { key: 'mac', label: t('ip.fields.mac'), cellClass: 'font-mono', hideOnSm: true },
  { key: 'port', label: t('ip.form.connectedTo') },
  { key: 'prefix', label: t('ip.page.prefix') },
])

const statusTone = { assigned: 'primary', dhcp: 'success', reserved: 'warning' } as const

function portLine(row: IpListItem): string {
  const p = row.connected_port
  return p ? t('ip.panel.portLine', { switch: p.switch_name, n: p.port_number }) : '—'
}
</script>

<template>
  <div class="px-4 py-8 sm:px-8 max-w-[1400px] mx-auto nf-stagger">
    <PageHeader :title="t('nav.ips')" :subtitle="t('ip.page.subtitle')">
      <template #actions>
        <Button v-if="isAdmin && !isMobile" variant="primary" @click="reserve">
          <Plus class="w-4 h-4" aria-hidden="true" />
          {{ t('ip.reserveAction') }}
        </Button>
      </template>
    </PageHeader>

    <div class="nf-toolbar">
      <div class="relative flex-1 min-w-56 max-w-sm">
        <Search
          class="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-subtle pointer-events-none z-10"
          aria-hidden="true"
        />
        <Input
          v-model="searchInput"
          type="search"
          :placeholder="t('ip.searchPlaceholder')"
          :aria-label="t('ip.searchPlaceholder')"
          class="pl-9"
          autocomplete="off"
          spellcheck="false"
        />
      </div>
      <div class="min-w-36">
        <Select
          :model-value="filters.status.value ?? ALL"
          :options="statusOptions"
          :aria-label="t('ip.fields.status')"
          @update:model-value="(v) => (filters.status.value = v || null)"
        />
      </div>
      <div v-if="sites.length > 0" class="min-w-36">
        <Select
          :model-value="filters.site.value ?? ALL"
          :options="siteOptions"
          :aria-label="t('subnet.fields.site')"
          @update:model-value="(v) => (filters.site.value = v || null)"
        />
      </div>
      <div v-if="vlans.length > 0" class="min-w-36">
        <Select
          :model-value="filters.vlan.value ?? ALL"
          :options="vlanOptions"
          :aria-label="t('subnet.fields.vlan')"
          @update:model-value="(v) => (filters.vlan.value = v || null)"
        />
      </div>
      <div v-if="subnets.length > 0" class="min-w-36">
        <Select
          :model-value="filters.subnet.value ?? ALL"
          :options="subnetOptions"
          :aria-label="t('ip.page.prefix')"
          @update:model-value="(v) => (filters.subnet.value = v || null)"
        />
      </div>
      <Button v-if="hasActiveFilters" variant="ghost" size="sm" @click="clearFilters">
        <X class="w-3.5 h-3.5" aria-hidden="true" />
        {{ t('common.clearFilters') }}
      </Button>
      <span class="ml-auto text-sm text-fg-muted tabular-nums whitespace-nowrap" aria-live="polite">
        {{ t('common.resultCount', total) }}
      </span>
    </div>

    <DataTable
      :columns="columns"
      :rows="items"
      :loading="loading"
      :error="loadError"
      :empty-title="hasActiveFilters ? t('common.noMatch.title') : t('common.empty.title')"
      :empty-description="hasActiveFilters ? t('common.noMatch.description') : t('ip.page.empty')"
      clickable
      @row-click="(row: IpListItem) => openIp(row.id)"
    >
      <template #empty-action>
        <Button v-if="hasActiveFilters" variant="secondary" @click="clearFilters">
          <X class="w-4 h-4" aria-hidden="true" />
          {{ t('common.clearFilters') }}
        </Button>
      </template>
      <template #cell-address="{ row }">
        <span class="inline-flex items-center gap-2">
          <span class="font-mono text-base text-fg">{{ row.address }}</span>
          <Badge :tone="statusTone[row.status]">{{ t(`ip.status.${row.status}`) }}</Badge>
        </span>
      </template>
      <template #cell-machine="{ row }">
        <span class="text-fg-muted">{{ row.hostname || '—' }}</span>
      </template>
      <template #cell-mac="{ row }">
        <span class="text-fg-muted">{{ row.mac || '—' }}</span>
      </template>
      <template #cell-port="{ row }">
        <span class="text-fg-muted">{{ portLine(row) }}</span>
      </template>
      <template #cell-prefix="{ row }">
        <RouterLink
          :to="`/subnets/${row.subnet_id}`"
          class="font-mono text-primary-600 dark:text-primary-400 hover:underline"
          @click.stop
        >
          {{ row.subnet_cidr }}
        </RouterLink>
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

    <!-- Mobile: floating reserve button above the tab bar (admins only). -->
    <Button
      v-if="isAdmin && isMobile"
      variant="primary"
      class="fixed right-4 z-20 min-h-11 shadow-lg bottom-[calc(var(--nf-tabbar-h)+1rem)]"
      data-testid="floating-reserve"
      @click="reserve"
    >
      <Plus class="w-4 h-4" aria-hidden="true" />
      {{ t('ip.reserveAction') }}
    </Button>
  </div>
</template>
