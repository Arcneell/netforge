<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Pencil, Tags, Trash2 } from '@lucide/vue'
import PageHeader from '@/components/PageHeader.vue'
import Breadcrumb, { type BreadcrumbItem } from '@/components/Breadcrumb.vue'
import Button from '@/components/ui/Button.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import VlanBadge from '@/components/VlanBadge.vue'
import UsageBar from '@/components/UsageBar.vue'
import EmptyState from '@/components/EmptyState.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import DataTable, { type DataTableColumn } from '@/components/DataTable.vue'
import { ApiError, vlansApi } from '@/api'
import type { VlanDetail, VlanDetailSubnet, VlanPortRef } from '@/api'
import { usageRatio } from '@/utils/usage'
import { deleteInUseText } from '@/utils/vlanMatrix'
import { useAuth } from '@/composables/useAuth'
import { useToast } from '@/composables/useToast'
import { useApiErrorMessage } from '@/composables/useApiErrorMessage'

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const { isAdmin } = useAuth()
const { success } = useToast()
const { notify } = useApiErrorMessage()

const data = ref<VlanDetail | null>(null)
const loading = ref(true)
const notFound = ref(false)
const confirmOpen = ref(false)
const deleting = ref(false)

const id = computed(() => Number(route.params.id))

// Sequence guard: quick navigation between two VLAN pages must not let the
// stale response overwrite the fresh one.
let loadSeq = 0

async function load() {
  const seq = ++loadSeq
  loading.value = true
  notFound.value = false
  if (!Number.isInteger(id.value) || id.value <= 0) {
    data.value = null
    notFound.value = true
    loading.value = false
    return
  }
  try {
    const res = await vlansApi.detail(id.value)
    if (seq !== loadSeq) return
    data.value = res
  } catch (err) {
    if (seq !== loadSeq) return
    data.value = null
    if (err instanceof ApiError && err.status === 404) notFound.value = true
    else notify(err)
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

onMounted(load)
watch(id, load)

const vlan = computed(() => data.value?.vlan ?? null)
const sites = computed(() => data.value?.sites ?? [])
const subnets = computed(() => data.value?.subnets ?? [])
const ports = computed(() => data.value?.ports ?? [])
const portsTotal = computed(() => data.value?.ports_total ?? 0)

// Worst fill: the fullest prefix carrying this VLAN.
const worstFill = computed<number | null>(() => {
  if (!subnets.value.length) return null
  // A cell is one site: sum its subnets before taking the ratio (as the matrix does).
  const bySite = new Map<number, { used: number; usable: number }>()
  for (const s of subnets.value) {
    const cell = bySite.get(s.site_id) ?? { used: 0, usable: 0 }
    cell.used += s.used
    cell.usable += s.usable
    bySite.set(s.site_id, cell)
  }
  const ratios = [...bySite.values()].map((c) => usageRatio(c.used, c.usable))
  return Math.round(Math.max(...ratios) * 100)
})

const crumbs = computed<BreadcrumbItem[]>(() => [
  { label: t('vlan.labelPlural'), to: '/vlans' },
  { label: vlan.value ? `${vlan.value.vlan_id} ${vlan.value.name}` : '' },
])

const subnetColumns = computed<DataTableColumn<VlanDetailSubnet>[]>(() => [
  { key: 'cidr', label: t('subnet.label') },
  { key: 'site_code', label: t('subnet.fields.site') },
  { key: 'usage', label: t('subnet.fields.usage') },
  { key: 'description', label: t('subnet.fields.description'), hideOnSm: true },
])

// DataTable rows need an `id`; a port reference carries `port_id`.
type PortRow = VlanPortRef & { id: number }
const portRows = computed<PortRow[]>(() => ports.value.map((p) => ({ ...p, id: p.port_id })))

const portColumns = computed<DataTableColumn<PortRow>[]>(() => [
  { key: 'switch_name', label: t('switch.label') },
  { key: 'port_number', label: t('port.label') },
  { key: 'mode', label: t('port.fields.mode') },
  { key: 'tagged', label: t('vlan.label') },
])

function editVlan() {
  if (!vlan.value) return
  router.push({
    name: 'vlan-edit',
    params: { id: vlan.value.id },
    query: { from: route.fullPath },
  })
}

const deleteMessage = computed(() => {
  const base = t('common.confirmDelete.message')
  if (!subnets.value.length && !portsTotal.value) return base
  const warn = deleteInUseText(t, subnets.value.length, portsTotal.value)
  return `${warn}\n${base}`
})

async function confirmDelete() {
  if (!vlan.value || deleting.value) return
  deleting.value = true
  try {
    await vlansApi.delete(vlan.value.id)
    success(t('common.success'))
    confirmOpen.value = false
    router.push({ name: 'vlans' })
  } catch (err) {
    notify(err)
  } finally {
    deleting.value = false
  }
}
</script>

<template>
  <div class="px-4 py-8 sm:px-8 max-w-[1400px] mx-auto nf-stagger">
    <div v-if="loading && !data" aria-busy="true">
      <div class="mb-3"><Skeleton width="14rem" height="0.75rem" /></div>
      <div class="mb-8"><Skeleton width="14rem" height="1.75rem" rounded="md" /></div>
      <div class="nf-card p-6"><Skeleton width="100%" height="14rem" rounded="md" /></div>
    </div>

    <template v-else-if="notFound">
      <Breadcrumb :items="[{ label: t('vlan.labelPlural'), to: '/vlans' }]" />
      <EmptyState :icon="Tags" :title="t('vlan.detail.notFound')" />
      <p class="mt-4 text-center">
        <RouterLink to="/vlans" class="text-primary-600 hover:underline">
          {{ t('vlan.labelPlural') }}
        </RouterLink>
      </p>
    </template>

    <template v-else-if="vlan">
      <Breadcrumb :items="crumbs" />
      <PageHeader
        :title="`VLAN ${vlan.vlan_id} — ${vlan.name}`"
        :subtitle="vlan.description || undefined"
      >
        <template #help>
          <VlanBadge :vlan="vlan" />
        </template>
        <template #actions>
          <Button v-if="isAdmin" variant="primary" class="min-h-11 md:min-h-0" @click="editVlan">
            <Pencil class="w-4 h-4" aria-hidden="true" />
            {{ t('common.edit') }}
          </Button>
          <Button
            v-if="isAdmin"
            variant="danger"
            class="min-h-11 md:min-h-0"
            @click="confirmOpen = true"
          >
            <Trash2 class="w-4 h-4" aria-hidden="true" />
            {{ t('common.delete') }}
          </Button>
        </template>
      </PageHeader>

      <section
        class="nf-chamfer nf-plate-lip bg-plate text-plate-fg px-5 py-4 mb-8"
        data-testid="vlan-band"
      >
        <dl class="grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-4">
          <div class="min-w-0">
            <dt class="nf-legend text-plate-fg-muted">{{ t('vlan.detail.sites') }}</dt>
            <dd class="mt-2 font-mono text-base tabular-nums">{{ sites.length }}</dd>
          </div>
          <div class="min-w-0">
            <dt class="nf-legend text-plate-fg-muted">{{ t('vlan.detail.prefixes') }}</dt>
            <dd class="mt-2 font-mono text-base tabular-nums">{{ subnets.length }}</dd>
          </div>
          <div class="min-w-0">
            <dt class="nf-legend text-plate-fg-muted">{{ t('vlan.detail.ports') }}</dt>
            <dd class="mt-2 font-mono text-base tabular-nums">{{ portsTotal }}</dd>
          </div>
          <div class="min-w-0">
            <dt class="nf-legend text-plate-fg-muted">{{ t('vlan.detail.worstFill') }}</dt>
            <dd class="mt-2 font-mono text-base tabular-nums">
              {{ worstFill === null ? '—' : `${worstFill}%` }}
            </dd>
          </div>
        </dl>
      </section>

      <section class="mb-8">
        <h2 class="nf-section-title mb-3">{{ t('vlan.detail.sites') }}</h2>
        <p v-if="!sites.length" class="text-base text-fg-muted">
          {{ t('vlan.detail.noSites') }}
        </p>
        <ul v-else class="nf-card divide-y divide-border">
          <li
            v-for="s in sites"
            :key="s.id"
            class="px-4 py-3 flex flex-wrap items-baseline gap-x-3 gap-y-1"
          >
            <span class="font-mono text-base text-fg">{{ s.code }}</span>
            <span class="text-base text-fg-muted">{{ s.name }}</span>
            <span class="ml-auto text-sm text-fg-subtle tabular-nums">
              {{ t('vlan.detail.siteCounts', { subnets: s.subnet_count, ports: s.port_count }) }}
            </span>
          </li>
        </ul>
      </section>

      <section class="mb-8">
        <h2 class="nf-section-title mb-3">{{ t('vlan.detail.prefixes') }}</h2>
        <p v-if="!subnets.length" class="text-base text-fg-muted">
          {{ t('vlan.detail.noSubnets') }}
        </p>
        <DataTable v-else :columns="subnetColumns" :rows="subnets">
          <template #cell-cidr="{ row }">
            <RouterLink
              :to="`/subnets/${row.id}`"
              class="font-mono text-base text-primary-600 hover:underline"
            >
              {{ row.cidr }}
            </RouterLink>
          </template>
          <template #cell-usage="{ row }">
            <UsageBar :used="row.used" :total="row.usable" />
          </template>
          <template #cell-description="{ row }">
            <span class="text-fg-muted">{{ row.description || '—' }}</span>
          </template>
        </DataTable>
      </section>

      <section>
        <h2 class="nf-section-title mb-3">{{ t('vlan.detail.ports') }}</h2>
        <p v-if="!ports.length" class="text-base text-fg-muted">{{ t('vlan.detail.noPorts') }}</p>
        <template v-else>
          <DataTable :columns="portColumns" :rows="portRows">
            <template #cell-switch_name="{ row }">
              <RouterLink
                :to="`/switches/${row.switch_id}`"
                class="text-base text-primary-600 hover:underline"
              >
                {{ row.switch_name }}
              </RouterLink>
            </template>
            <template #cell-port_number="{ row }">
              <span class="font-mono">{{ row.port_number }}</span>
              <span v-if="row.port_label" class="ml-2 text-fg-muted">{{ row.port_label }}</span>
            </template>
            <template #cell-mode="{ row }">
              {{ row.mode ? t(`port.modes.${row.mode}`) : '—' }}
            </template>
            <template #cell-tagged="{ row }">
              {{ row.tagged ? t('vlan.detail.tagged') : t('vlan.detail.native') }}
            </template>
          </DataTable>
          <p v-if="portsTotal > ports.length" class="mt-3 text-sm text-fg-subtle">
            {{ t('vlan.detail.portsTruncated', { shown: ports.length, total: portsTotal }) }}
          </p>
        </template>
      </section>

      <ConfirmDialog
        :open="confirmOpen"
        :title="t('common.confirmDelete.title', { label: vlan.name })"
        :message="deleteMessage"
        variant="danger"
        :loading="deleting"
        @confirm="confirmDelete"
        @cancel="confirmOpen = false"
      />
    </template>
  </div>
</template>
