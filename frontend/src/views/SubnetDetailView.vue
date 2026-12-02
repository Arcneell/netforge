<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import {
  AlertTriangle,
  Download,
  Grid3x3,
  Layers,
  Pencil,
  Plus,
  Sparkles,
  Table as TableIcon,
} from '@lucide/vue'
import PageHeader from '@/components/PageHeader.vue'
import Breadcrumb, { type BreadcrumbItem } from '@/components/Breadcrumb.vue'
import Button from '@/components/ui/Button.vue'
import Badge from '@/components/ui/Badge.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import Segmented, { type SegmentedOption } from '@/components/ui/Segmented.vue'
import VlanBadge from '@/components/VlanBadge.vue'
import UsageBar from '@/components/UsageBar.vue'
import IpGrid from '@/components/IpGrid.vue'
import BulkIpDialog from '@/components/editors/BulkIpDialog.vue'
import DataTable, { type DataTableColumn } from '@/components/DataTable.vue'
import { useStoredRef } from '@/composables/useStoredRef'
import { useBreakpoint } from '@/composables/useBreakpoint'
import { useIpPanel } from '@/composables/useIpPanel'
import { ApiError, sitesApi, subnetsApi, vlansApi } from '@/api'
import type { Subnet, SubnetIpEntry, SubnetUtilization, Vlan } from '@/api'
import {
  collapseFreeRanges,
  countByTab,
  matchesIpFilter,
  type IpRow,
  type IpTab,
} from '@/utils/ipRows'
import { useAuth } from '@/composables/useAuth'
import { useToast } from '@/composables/useToast'
import { useApiErrorMessage } from '@/composables/useApiErrorMessage'

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const { isAdmin } = useAuth()
const { info } = useToast()
const { notify } = useApiErrorMessage()
const { isMobile } = useBreakpoint()
const { openIp, openCreate, version } = useIpPanel()

const subnet = ref<Subnet | null>(null)
const ips = ref<SubnetIpEntry[]>([])
const vlan = ref<Vlan | null>(null)
const siteName = ref<string | null>(null)
const parents = ref<Subnet[]>([])
const utilization = ref<SubnetUtilization | null>(null)
const loading = ref(true)
// Persist the view mode across reloads — admins flipping between grid and
// table once expect that choice to stick on the same machine.
const view = useStoredRef<'grid' | 'table'>('netforge.subnet.view', 'grid')

const bulkOpen = ref(false)
// True when `/ips` refused to enumerate the address space because the
// subnet is bigger than the server-side cap (`SUBNET_TOO_LARGE`). The
// status band still renders — we just hide the grid and surface an explicit
// explanation so the operator doesn't read "empty grid" as "empty subnet".
const tooLarge = ref(false)

const id = computed(() => Number(route.params.id))

// Sequence guard — `watch(id, load)` re-fires when the user navigates
// between adjacent subnet detail pages quickly. Without this token, the
// stale response from the previous subnet can overwrite the fresh view.
let detailLoadSeq = 0
// Subnet id whose page last loaded completely (see the catch in load()).
let loadedId: number | null = null

const MAX_PARENT_DEPTH = 8

// Parent chain for the breadcrumb: follow `parent_subnet_id` up to 8 levels,
// stop on a repeat. Best effort — a failure just shortens the trail.
async function loadParents(start: Subnet): Promise<Subnet[]> {
  const chain: Subnet[] = []
  const seen = new Set<number>([start.id])
  let next = start.parent_subnet_id ?? null
  while (next != null && chain.length < MAX_PARENT_DEPTH && !seen.has(next)) {
    seen.add(next)
    try {
      const parent = await subnetsApi.get(next)
      chain.unshift(parent)
      next = parent.parent_subnet_id ?? null
    } catch {
      break
    }
  }
  return chain
}

async function load() {
  const seq = ++detailLoadSeq
  loading.value = true
  tooLarge.value = false
  try {
    // Fetch the subnet + utilisation in parallel — the utilisation endpoint
    // works on any prefix length (two SELECTs, no address-space scan), so
    // we always have the headline fill rate even for /20 and larger blocks.
    // The IP enumeration (`/ips`) is bounded server-side; we let it fail
    // soft on huge subnets so the page still renders with the utilisation
    // bar and an explicit "too large" banner instead of a confusing empty
    // grid.
    const [s, util] = await Promise.all([
      subnetsApi.get(id.value),
      subnetsApi.utilization(id.value),
    ])
    if (seq !== detailLoadSeq) return
    subnet.value = s
    utilization.value = util
    vlan.value = s.vlan_id ? await vlansApi.get(s.vlan_id) : null
    if (seq !== detailLoadSeq) return
    const [site, chain] = await Promise.all([
      sitesApi.get(s.site_id).then(
        (x) => x.name,
        () => null,
      ),
      loadParents(s),
    ])
    if (seq !== detailLoadSeq) return
    siteName.value = site
    parents.value = chain
    try {
      const list = await subnetsApi.ips(id.value)
      if (seq !== detailLoadSeq) return
      ips.value = list.ips
    } catch (err) {
      // Only swallow the size cap — every other failure (network, auth,
      // 500) must surface to the user so an empty grid isn't mistaken for
      // a real empty subnet. SUBNET_TOO_LARGE is the deliberate server-side
      // refusal to materialise the whole address space for prefixes wider
      // than /20.
      if (err instanceof ApiError && err.code === 'SUBNET_TOO_LARGE') {
        ips.value = []
        tooLarge.value = true
      } else {
        throw err
      }
    }
    loadedId = id.value
  } catch (err) {
    if (seq !== detailLoadSeq) return
    notify(err)
    // A failed refresh (e.g. after a panel save) must not kick the user out of
    // a page that is already showing; only a subnet that never loaded leaves.
    if (!Object.is(loadedId, id.value)) router.replace('/subnets')
  } finally {
    if (seq === detailLoadSeq) loading.value = false
  }
}

onMounted(load)
watch(id, load)
// The IP panel bumps `version` after a create / update / release: refresh.
watch(version, load)

const stats = computed(() => {
  // Prefer the cheap server-side utilisation when available — it works on
  // any prefix length and matches the integrity check's accounting. Falls
  // back to the in-memory IPs list for the loading window before util
  // arrives (and as a last resort if the endpoint is unreachable).
  if (utilization.value) {
    const total = utilization.value.usable
    const used = total - utilization.value.free
    return { total, used, free: utilization.value.free }
  }
  const total = ips.value.length
  const used = ips.value.filter((i) => i.status !== 'free').length
  return { total, used, free: total - used }
})

const crumbs = computed<BreadcrumbItem[]>(() => [
  { label: t('subnet.labelPlural'), to: '/subnets' },
  ...parents.value.map((p) => ({ label: p.cidr, to: `/subnets/${p.id}` })),
  { label: subnet.value?.cidr ?? '' },
])

const subtitle = computed(() =>
  [subnet.value?.description, siteName.value].filter((x): x is string => !!x).join(' · '),
)

// Grid / table switch. Same control the switch detail page and the list
// pages use, so the toggle behaves identically wherever it appears.
const viewOptions = computed<SegmentedOption<'grid' | 'table'>[]>(() => [
  { value: 'grid', label: t('subnet.viewGrid'), icon: Grid3x3 },
  { value: 'table', label: t('subnet.viewTable'), icon: TableIcon },
])

function reserveAt(address: string | null) {
  if (!subnet.value) return
  void openCreate({ subnetId: subnet.value.id, address })
}

function editSubnet() {
  if (!subnet.value) return
  // `from` sends the user back here after saving rather than to the list.
  router.push({
    name: 'subnet-edit',
    params: { id: subnet.value.id },
    query: { from: route.fullPath },
  })
}

async function suggestNextFree() {
  if (!subnet.value) return
  try {
    const res = await subnetsApi.nextFree(subnet.value.id)
    info(t('subnet.nextFreeFound', { address: res.address }))
    // Admins flow straight into the IP panel with the suggestion
    // prefilled. Viewers get the toast and nothing else; the backend
    // endpoint is open to them too, but they have no write capability.
    if (isAdmin.value) reserveAt(res.address)
  } catch (err) {
    if (err instanceof ApiError && err.code === 'SUBNET_FULL') {
      info(t('subnet.nextFreeNone'))
      return
    }
    notify(err)
  }
}

function exportCsv() {
  if (!subnet.value) return
  // Streamed CSV — open in a new tab so the browser handles the download natively.
  window.open(`/api/exports/ips?subnet_id=${subnet.value.id}`, '_blank', 'noopener')
}

// One click handler for the grid and the table. A recorded IP opens the panel
// for everyone (read-only for viewers); an address with no record (free, or a
// DHCP pool address nobody registered) starts a reservation — admins only.
function onIpClick(entry: SubnetIpEntry) {
  if (entry.ip_id != null) {
    void openIp(entry.ip_id)
    return
  }
  if (isAdmin.value) reserveAt(entry.address)
}

function onRowClick(row: IpRow) {
  if (row.kind === 'ip') onIpClick(row.entry)
  else if (isAdmin.value) reserveAt(row.first)
}

// Tabs + text filter. Counts come from the full list so they stay stable
// while the text filter narrows the rows.
const tab = ref<IpTab>('all')
const ipSearch = ref('')
const tabOrder: IpTab[] = ['all', 'assigned', 'reserved', 'dhcp', 'free']
const counts = computed(() => countByTab(ips.value))
const tabLabel = (value: IpTab) => (value === 'all' ? t('ip.tabs.all') : t(`ip.status.${value}`))

const rows = computed<IpRow[]>(() => {
  const byTab = ips.value.filter((e) => tab.value === 'all' || e.status === tab.value)
  if (ipSearch.value.trim()) {
    // A text filter picks scattered addresses: ranges would be misleading.
    return byTab
      .filter((e) => matchesIpFilter(e, ipSearch.value))
      .map((entry) => ({ kind: 'ip' as const, id: entry.address, entry }))
  }
  return collapseFreeRanges(byTab)
})

// Wrap in computed so labels follow the i18n locale.
const ipColumns = computed<DataTableColumn<IpRow>[]>(() => [
  { key: 'address', label: t('ip.fields.address'), cellClass: 'w-64' },
  { key: 'machine', label: t('ip.panel.machine') },
  { key: 'mac', label: t('ip.fields.mac'), cellClass: 'font-mono', hideOnSm: true },
  { key: 'port', label: t('ip.form.connectedTo') },
])

type StatusKey = 'reserved' | 'assigned' | 'dhcp' | 'free'
const statusBadgeTone: Record<StatusKey, 'primary' | 'success' | 'warning' | 'muted'> = {
  assigned: 'primary',
  dhcp: 'success',
  reserved: 'warning',
  free: 'muted',
}
function statusKey(status: string): StatusKey {
  return (status in statusBadgeTone ? status : 'free') as StatusKey
}

function portLine(entry: SubnetIpEntry): string {
  const p = entry.connected_port
  if (!p) return '—'
  return t('ip.panel.portLine', { switch: p.switch_name, n: p.port_number })
}
</script>

<template>
  <div class="px-4 py-8 sm:px-8 max-w-[1400px] mx-auto nf-stagger">
    <div v-if="loading && !subnet" aria-busy="true">
      <div class="mb-3">
        <Skeleton width="14rem" height="0.75rem" />
      </div>
      <div class="mb-8">
        <Skeleton width="14rem" height="1.75rem" rounded="md" />
        <div class="mt-2">
          <Skeleton width="24rem" height="0.875rem" />
        </div>
      </div>
      <!-- Mirrors the status band below. -->
      <section class="nf-card overflow-hidden mb-6">
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-border">
          <div v-for="i in 4" :key="`sk-meta-${i}`" class="bg-surface px-5 py-4">
            <Skeleton width="5rem" height="0.625rem" />
            <div class="mt-2.5">
              <Skeleton width="80%" height="0.875rem" />
            </div>
          </div>
        </div>
      </section>
      <div class="nf-card p-6">
        <Skeleton width="100%" height="14rem" rounded="md" />
      </div>
    </div>

    <template v-else-if="subnet">
      <Breadcrumb :items="crumbs" />
      <PageHeader :title="subnet.cidr" :subtitle="subtitle || undefined">
        <template #help>
          <VlanBadge v-if="vlan" :vlan="vlan" />
        </template>
        <template #actions>
          <Button variant="secondary" @click="exportCsv">
            <Download class="w-4 h-4" aria-hidden="true" />
            {{ t('subnet.exportCsv') }}
          </Button>
          <!-- "Next free" is read-only to viewers — they get the toast but
               not the panel follow-up. Useful so a NOC operator can plan
               an assignment before pinging the admin. -->
          <Button variant="secondary" @click="suggestNextFree">
            <Sparkles class="w-4 h-4" aria-hidden="true" />
            {{ t('subnet.nextFree') }}
          </Button>
          <Button v-if="isAdmin" variant="secondary" @click="bulkOpen = true">
            <Layers class="w-4 h-4" aria-hidden="true" />
            {{ t('subnet.bulk.open') }}
          </Button>
          <Button v-if="isAdmin" variant="primary" @click="editSubnet">
            <Pencil class="w-4 h-4" aria-hidden="true" />
            {{ t('common.edit') }}
          </Button>
        </template>
      </PageHeader>

      <!-- Status band: an engraved plate, same chamfer and lip as the
           address-space band on the list page. Fill rate, what is left, the
           gateway and the DHCP pool at a glance. -->
      <section
        class="nf-chamfer nf-plate-lip bg-plate text-plate-fg px-5 py-4 mb-8"
        data-testid="status-band"
      >
        <dl class="grid grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-4">
          <div class="min-w-0">
            <dt class="nf-legend text-plate-fg-muted">{{ t('subnet.fields.used') }}</dt>
            <dd class="mt-2">
              <UsageBar :used="stats.used" :total="stats.total" variant="full" bar-class="w-24" />
            </dd>
          </div>
          <div class="min-w-0">
            <dt class="nf-legend text-plate-fg-muted">{{ t('subnet.fields.free') }}</dt>
            <dd class="mt-2 font-mono text-base tabular-nums">{{ stats.free }}</dd>
          </div>
          <div class="min-w-0">
            <dt class="nf-legend text-plate-fg-muted">{{ t('subnet.fields.gateway') }}</dt>
            <dd class="mt-2 font-mono text-base truncate">{{ subnet.gateway || '—' }}</dd>
          </div>
          <div class="min-w-0">
            <dt class="nf-legend text-plate-fg-muted">{{ t('subnet.fields.dhcp') }}</dt>
            <dd class="mt-2 text-base truncate">
              <span v-if="subnet.dhcp_enabled" class="font-mono">
                {{ subnet.dhcp_range_start }} – {{ subnet.dhcp_range_end }}
              </span>
              <span v-else class="text-plate-fg-muted">{{ t('subnet.dhcpDisabled') }}</span>
            </dd>
          </div>
        </dl>
      </section>

      <section>
        <!-- Tabs + filter apply to the table. The tooLarge branch keeps the
             tabs (without counts) so the page layout doesn't jump. -->
        <div
          v-if="view === 'table' || tooLarge"
          class="border-b border-border mb-4"
          data-testid="ip-tabs"
        >
          <div
            class="flex items-center gap-6 overflow-x-auto"
            role="tablist"
            :aria-label="t('ip.tabs.label')"
          >
            <button
              v-for="value in tabOrder"
              :id="`ip-tab-${value}`"
              :key="value"
              type="button"
              role="tab"
              :aria-selected="tab === value"
              :class="['nf-tab', tab === value ? 'nf-tab-active' : '']"
              @click="tab = value"
            >
              {{ tabLabel(value) }}
              <span v-if="!tooLarge" class="text-fg-subtle tabular-nums">{{ counts[value] }}</span>
            </button>
          </div>
        </div>

        <div v-if="!tooLarge" class="nf-toolbar justify-between">
          <div class="flex items-baseline gap-2 min-w-0">
            <h2 class="nf-section-title">{{ t('ip.labelPlural') }}</h2>
            <span class="text-sm text-fg-subtle tabular-nums">{{ ips.length }}</span>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <input
              v-if="view === 'table'"
              v-model="ipSearch"
              type="search"
              :placeholder="t('ip.searchPlaceholder')"
              :aria-label="t('ip.searchPlaceholder')"
              class="nf-input nf-input-control w-48"
              autocomplete="off"
              spellcheck="false"
            />
            <Segmented v-model="view" :options="viewOptions" :aria-label="t('ip.labelPlural')" />
          </div>
        </div>

        <!-- Subnet too large to enumerate. The band above still shows the
             fill rate (cheap COUNT, no scan), and the operator can use the
             export / next-free actions — but the grid / per-address table
             can't render the full address space. -->
        <div v-if="tooLarge" class="nf-card p-5 flex items-start gap-4" role="status">
          <span
            class="inline-flex items-center justify-center w-9 h-9 rounded-md shrink-0 bg-warning/10 border border-warning/30 text-warning"
            aria-hidden="true"
          >
            <AlertTriangle class="w-4 h-4" />
          </span>
          <div class="min-w-0 flex-1">
            <p class="text-base font-semibold text-fg">{{ t('subnet.tooLargeTitle') }}</p>
            <p class="mt-1 text-base text-fg-muted">
              {{ t('subnet.tooLargeBody', { cidr: subnet.cidr }) }}
            </p>
            <ul class="mt-3 text-sm text-fg-muted list-disc pl-5 space-y-1">
              <li>{{ t('subnet.tooLargeHint.splitChildren') }}</li>
              <li>{{ t('subnet.tooLargeHint.useExport') }}</li>
              <li>{{ t('subnet.tooLargeHint.useImport') }}</li>
            </ul>
          </div>
        </div>

        <!-- Grid view -->
        <div v-else-if="view === 'grid'" class="nf-card p-4 sm:p-5">
          <IpGrid :ips="ips" @select="onIpClick" />
        </div>

        <!-- Table view -->
        <DataTable
          v-else
          :columns="ipColumns"
          :rows="rows"
          :empty-title="t('ip.labelPlural')"
          clickable
          @row-click="onRowClick"
        >
          <template #cell-address="{ row }">
            <span v-if="row.kind === 'free-range'" class="font-mono text-base text-fg">
              {{ row.first }}
              <template v-if="row.count > 1">→ {{ row.last }}</template>
            </span>
            <span v-else class="inline-flex items-center gap-2">
              <span class="font-mono text-base text-fg">{{ row.entry.address }}</span>
              <Badge :tone="statusBadgeTone[statusKey(row.entry.status)]">
                {{ t(`ip.status.${statusKey(row.entry.status)}`) }}
              </Badge>
            </span>
          </template>
          <template #cell-machine="{ row }">
            <span v-if="row.kind === 'free-range'" class="inline-flex items-center gap-3">
              <span class="text-fg-subtle">
                {{ t('ip.range.free', { n: row.count }, row.count) }}
              </span>
              <Button
                v-if="isAdmin"
                size="sm"
                variant="secondary"
                @click.stop="reserveAt(row.first)"
              >
                {{ t('ip.range.reserve') }}
              </Button>
            </span>
            <span v-else class="text-fg-muted">{{ row.entry.hostname || '—' }}</span>
          </template>
          <template #cell-mac="{ row }">
            <span class="text-fg-muted">{{ row.kind === 'ip' ? row.entry.mac || '—' : '' }}</span>
          </template>
          <template #cell-port="{ row }">
            <span v-if="row.kind === 'ip'" class="text-fg-muted">{{ portLine(row.entry) }}</span>
          </template>
        </DataTable>
      </section>

      <!-- Mobile: floating reserve button above the tab bar (admins only). -->
      <Button
        v-if="isAdmin && isMobile"
        variant="primary"
        class="fixed right-4 z-20 min-h-11 shadow-lg bottom-[calc(var(--nf-tabbar-h)+1rem)]"
        data-testid="floating-reserve"
        @click="reserveAt(null)"
      >
        <Plus class="w-4 h-4" aria-hidden="true" />
        {{ t('ip.reserveAction') }}
      </Button>

      <BulkIpDialog :open="bulkOpen" :subnet="subnet" @close="bulkOpen = false" @applied="load" />
    </template>
  </div>
</template>
