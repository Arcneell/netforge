<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import DataTable, { type DataTableColumn } from '@/components/DataTable.vue'
import Badge from '@/components/ui/Badge.vue'
import VlanBadge from '@/components/VlanBadge.vue'
import type { Port, PortOccupancy, Vlan } from '@/api'
import { useAuth } from '@/composables/useAuth'
import { useIpPanel } from '@/composables/useIpPanel'

const props = defineProps<{
  ports: Port[]
  vlans: Map<number, Vlan>
  loading?: boolean
  /** Occupancy of every port of the switch, merged here by `port_id`. */
  occupancy?: PortOccupancy[]
}>()

defineEmits<{ (e: 'select', port: Port): void }>()

const { t } = useI18n()
const { isAdmin } = useAuth()
const { openIp } = useIpPanel()

const occupantByPort = computed(
  () => new Map((props.occupancy ?? []).map((o) => [o.port_id, o.occupant ?? null])),
)

const columns = computed<DataTableColumn[]>(() => [
  { key: 'number', label: t('port.fields.number'), cellClass: 'w-14' },
  { key: 'label', label: t('port.fields.label') },
  { key: 'mode', label: t('port.fields.mode'), cellClass: 'w-24' },
  { key: 'native_vlan_id', label: t('port.fields.nativeVlan'), cellClass: 'w-40' },
  { key: 'occupant', label: t('port.fields.occupant') },
  {
    key: 'admin_status',
    label: t('port.fields.adminStatus'),
    cellClass: 'w-24',
    hideOnMobile: true,
  },
  { key: 'notes', label: t('port.fields.notes'), hideOnSm: true, hideOnMobile: true },
])

const modeBadge: Record<string, 'primary' | 'neutral' | 'warning' | 'muted'> = {
  access: 'neutral',
  trunk: 'primary',
  hybrid: 'warning',
  disabled: 'muted',
}
</script>

<template>
  <DataTable
    :columns="columns"
    :rows="ports"
    :loading="loading"
    :empty-title="t('port.labelPlural')"
    clickable
    @row-click="(p) => $emit('select', p)"
  >
    <!-- The port number is the row's identity: mono, tabular, slightly
         heavier than the rest so the column scans as a ruler. -->
    <template #cell-number="{ row }">
      <span class="font-mono tabular-nums font-medium text-fg">{{ row.number }}</span>
    </template>
    <template #cell-label="{ row }">
      <span v-if="row.label" class="font-mono text-sm text-fg">{{ row.label }}</span>
      <span v-else class="text-fg-subtle">—</span>
    </template>
    <template #cell-occupant="{ row }">
      <template v-if="occupantByPort.get(row.id)">
        <button
          v-if="occupantByPort.get(row.id)!.kind === 'ip'"
          type="button"
          class="font-mono text-sm text-primary-700 hover:underline"
          @click.stop="openIp(occupantByPort.get(row.id)!.id)"
        >
          {{ occupantByPort.get(row.id)!.label }}
        </button>
        <RouterLink
          v-else-if="isAdmin"
          :to="{ name: 'device-edit', params: { id: occupantByPort.get(row.id)!.id } }"
          class="text-sm text-primary-700 hover:underline"
          @click.stop
        >
          {{ occupantByPort.get(row.id)!.label }}
        </RouterLink>
        <span v-else class="text-sm text-fg">{{ occupantByPort.get(row.id)!.label }}</span>
      </template>
      <span v-else class="text-fg-subtle">—</span>
    </template>
    <template #cell-mode="{ row }">
      <Badge :tone="modeBadge[row.mode] ?? 'neutral'">
        {{ t(`port.modes.${row.mode}`) }}
      </Badge>
    </template>
    <template #cell-native_vlan_id="{ row }">
      <VlanBadge
        v-if="row.native_vlan_id && props.vlans.get(row.native_vlan_id)"
        :vlan="props.vlans.get(row.native_vlan_id)!"
      />
      <span v-else class="text-fg-subtle">—</span>
    </template>
    <template #cell-admin_status="{ row }">
      <Badge :tone="row.admin_status === 'up' ? 'success' : 'muted'">
        {{ t(`port.adminStatus.${row.admin_status}`) }}
      </Badge>
    </template>
    <template #cell-notes="{ row }">
      <span v-if="row.notes" class="block max-w-xs truncate text-fg-muted" :title="row.notes">
        {{ row.notes }}
      </span>
      <span v-else class="text-fg-subtle">—</span>
    </template>
  </DataTable>
</template>
