<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Pencil, Trash2 } from '@lucide/vue'
import DataTable, { type DataTableColumn } from '@/components/DataTable.vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import type { TopologyEdgeData, TopologyNodeData } from '@/api'
import { useSpeedFormat } from './format'

/**
 * The list view: the same nodes and edges as two real tables. It is the
 * fully accessible path (every row is focusable) and also the faster one
 * for "which switch has a free port".
 */
const props = defineProps<{
  nodes: TopologyNodeData[]
  edges: TopologyEdgeData[]
  selectedId: string | null
  isAdmin: boolean
}>()

const emit = defineEmits<{
  (e: 'select', id: string): void
  (e: 'edit-link', edge: TopologyEdgeData): void
  (e: 'delete-link', edge: TopologyEdgeData): void
}>()

const { t, n } = useI18n()
const formatSpeed = useSpeedFormat()

const nodeById = computed(() => new Map(props.nodes.map((nd) => [nd.id, nd])))

/** Leaf nodes only — nobody wants the group boxes as table rows. */
const leafNodes = computed(() =>
  props.nodes.filter((nd) => nd.kind === 'switch' || nd.kind === 'device'),
)

const edgeCountByNode = computed(() => {
  const counts = new Map<string, number>()
  for (const ed of props.edges) {
    counts.set(ed.source, (counts.get(ed.source) ?? 0) + 1)
    counts.set(ed.target, (counts.get(ed.target) ?? 0) + 1)
  }
  return counts
})

/** "SITE / ROOM" — a bare room code is ambiguous across sites. */
function groupLabel(node: TopologyNodeData): string | null {
  if (!node.parent) return null
  const room = nodeById.value.get(node.parent)
  if (!room) return null
  const site = room.parent ? nodeById.value.get(room.parent) : null
  return site ? `${site.label} / ${room.label}` : room.label
}

function nodeLabelOf(id: string): string {
  return nodeById.value.get(id)?.label ?? id
}

const nodeColumns = computed<DataTableColumn<TopologyNodeData>[]>(() => [
  { key: 'label', label: t('topology.table.name') },
  { key: 'kind', label: t('topology.table.kind') },
  { key: 'group', label: t('topology.table.location'), hideOnSm: true },
  { key: 'ports', label: t('topology.table.ports'), hideOnSm: true },
  { key: 'links', label: t('topology.table.connections') },
])

const edgeColumns = computed<DataTableColumn<TopologyEdgeData>[]>(() => [
  { key: 'endpoints', label: t('topology.table.endpoints') },
  { key: 'kind', label: t('topology.table.kind') },
  { key: 'link_type', label: t('topology.table.media'), hideOnSm: true },
  { key: 'speed_mbps', label: t('topology.table.speed'), hideOnSm: true },
  { key: 'actions', label: '' },
])

function rowRing(id: string): string {
  return id === props.selectedId ? 'ring-2 ring-inset ring-primary-500' : ''
}
</script>

<template>
  <div class="flex flex-col gap-6 min-w-0">
    <section>
      <h2 class="nf-legend mb-2">
        {{ t('topology.table.nodesHeading') }} ({{ n(leafNodes.length) }})
      </h2>
      <DataTable
        :columns="nodeColumns"
        :rows="leafNodes"
        clickable
        :row-class="(row) => rowRing(row.id)"
        @row-click="(row) => emit('select', row.id)"
      >
        <template #cell-label="{ row }">
          <span class="font-medium text-fg">{{ row.label }}</span>
        </template>
        <template #cell-kind="{ row }">
          <Badge :tone="row.kind === 'switch' ? 'primary' : 'neutral'">
            {{ t(`topology.kinds.${row.kind}`) }}
          </Badge>
        </template>
        <template #cell-group="{ row }">
          <span class="text-fg-muted">
            {{ groupLabel(row) ?? t('topology.table.unplaced') }}
          </span>
        </template>
        <template #cell-ports="{ row }">
          <span v-if="row.ports_total" class="tabular-nums text-fg-muted">
            {{ row.ports_used ?? 0 }} / {{ row.ports_total }}
          </span>
          <span v-else class="text-fg-subtle">—</span>
        </template>
        <template #cell-links="{ row }">
          <span class="tabular-nums text-fg-muted">
            {{ edgeCountByNode.get(row.id) ?? 0 }}
          </span>
        </template>
      </DataTable>
    </section>

    <section>
      <h2 class="nf-legend mb-2">{{ t('topology.table.edgesHeading') }} ({{ n(edges.length) }})</h2>
      <DataTable
        :columns="edgeColumns"
        :rows="edges"
        clickable
        :row-class="(row) => rowRing(row.id)"
        @row-click="(row) => emit('select', row.id)"
      >
        <template #cell-endpoints="{ row }">
          <span class="text-fg">
            {{ nodeLabelOf(row.source) }}
            <span v-if="row.port_a" class="text-fg-subtle font-mono text-xs">
              :{{ row.port_a }}
            </span>
            <span class="text-fg-subtle mx-1" aria-hidden="true">↔</span>
            {{ nodeLabelOf(row.target) }}
            <span v-if="row.port_b" class="text-fg-subtle font-mono text-xs">
              :{{ row.port_b }}
            </span>
          </span>
        </template>
        <template #cell-kind="{ row }">
          <Badge :tone="row.kind === 'link' ? 'primary' : 'neutral'">
            {{ t(`topology.edgeKinds.${row.kind}`) }}
          </Badge>
        </template>
        <template #cell-link_type="{ row }">
          <span class="text-fg-muted">
            {{ row.link_type ? t(`link.types.${row.link_type}`) : '—' }}
          </span>
        </template>
        <template #cell-speed_mbps="{ row }">
          <span class="tabular-nums text-fg-muted">{{ formatSpeed(row.speed_mbps) }}</span>
        </template>
        <template #cell-actions="{ row }">
          <div v-if="isAdmin && row.kind === 'link'" class="flex justify-end gap-1">
            <Button
              variant="ghost"
              size="sm"
              :aria-label="t('common.edit')"
              @click.stop="emit('edit-link', row)"
            >
              <Pencil class="w-3.5 h-3.5" :stroke-width="1.9" aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              :aria-label="t('common.delete')"
              @click.stop="emit('delete-link', row)"
            >
              <Trash2 class="w-3.5 h-3.5" :stroke-width="1.9" aria-hidden="true" />
            </Button>
          </div>
        </template>
      </DataTable>
    </section>
  </div>
</template>
