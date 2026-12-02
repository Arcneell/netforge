<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { Network, Pencil, Trash2, X as XIcon } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import type { TopologyEdgeData, TopologyNodeData } from '@/api'
import { useManagementIp } from '@/composables/useManagementIp'
import { useSpeedFormat } from './format'

/**
 * The selection details panel. Everything it shows arrives as props and its
 * edit/delete/select actions leave as events, so the view owns the data and
 * mutations. The one exception is the management IP button, which looks the
 * address up and opens the shared IP panel (see `useManagementIp`).
 */
const props = defineProps<{
  node: TopologyNodeData | null
  edge: TopologyEdgeData | null
  /** Every edge touching the selected node, with the far endpoint resolved. */
  neighbours: Array<{ edge: TopologyEdgeData; other: TopologyNodeData | null }>
  /** "SITE / ROOM" for the selected node, when placed. */
  locationLabel: string | null
  /** Labels of the selected edge's endpoints. */
  sourceLabel: string
  targetLabel: string
  isAdmin: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'select', id: string): void
  (e: 'open-entity', node: TopologyNodeData): void
  (e: 'edit-link', edge: TopologyEdgeData): void
  (e: 'delete-link', edge: TopologyEdgeData): void
}>()

const { t, n } = useI18n()
const formatSpeed = useSpeedFormat()
const { openManagementIp } = useManagementIp()

const hasSelection = computed(() => !!(props.node || props.edge))

// Escape closes the panel from anywhere on the page: in list mode focus sits
// on the row that was clicked, not inside the panel. A key press a dialog or
// dropdown already handled (or that happens inside a dialog) is left alone.
function onKeydown(ev: KeyboardEvent) {
  if (ev.key !== 'Escape' || ev.defaultPrevented || !hasSelection.value) return
  if ((ev.target as HTMLElement | null)?.closest?.('[role="dialog"]')) return
  emit('close')
}
onMounted(() => document.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))

/** Port utilisation: the number that decides if this switch can take another drop. */
const portUtilisation = computed(() => {
  if (!props.node?.ports_total) return null
  return Math.round(((props.node.ports_used ?? 0) / props.node.ports_total) * 100)
})
</script>

<template>
  <!-- Named so it is a distinct landmark from the app sidebar — screen
       readers list both, and "complementary" twice with no name is a
       coin toss for whoever is trying to reach the details panel. -->
  <!-- Positioning (floating panel, column, …) is the parent's business —
       this component only owns its card surface. -->
  <aside class="nf-card p-5" :aria-label="t('topology.inspector.region')">
    <div v-if="!hasSelection" class="text-center py-8">
      <Network class="w-5 h-5 text-fg-subtle mx-auto" :stroke-width="1.75" aria-hidden="true" />
      <p class="nf-legend mt-3">{{ t('topology.inspector.title') }}</p>
      <p class="text-sm text-fg-muted mt-2">{{ t('topology.inspector.hint') }}</p>
    </div>

    <template v-else>
      <div class="flex items-start justify-between gap-2">
        <!-- Only the title announces: the rest of the panel is reference
             data, re-reading it all on every selection is noise. -->
        <div class="min-w-0" aria-live="polite">
          <span class="nf-legend">
            {{ node ? t(`topology.kinds.${node.kind}`) : t(`topology.edgeKinds.${edge!.kind}`) }}
          </span>
          <p class="text-lg font-semibold text-fg mt-1 truncate">
            {{ node ? node.label : `${sourceLabel} ↔ ${targetLabel}` }}
          </p>
        </div>
        <Button variant="ghost" size="sm" :aria-label="t('common.close')" @click="emit('close')">
          <XIcon class="w-4 h-4" :stroke-width="1.9" aria-hidden="true" />
        </Button>
      </div>

      <template v-if="node">
        <dl class="mt-4 flex flex-col gap-2.5 text-sm">
          <div v-if="locationLabel" class="flex justify-between gap-3">
            <dt class="text-fg-muted">{{ t('topology.table.location') }}</dt>
            <dd class="text-fg text-end">{{ locationLabel }}</dd>
          </div>
          <div v-if="node.vendor" class="flex justify-between gap-3">
            <dt class="text-fg-muted">{{ t('switch.fields.vendor') }}</dt>
            <dd class="text-fg text-end">
              {{ node.vendor }}{{ node.model ? ` ${node.model}` : '' }}
            </dd>
          </div>
          <div v-if="node.management_ip" class="flex justify-between gap-3">
            <dt class="text-fg-muted">{{ t('switch.fields.managementIp') }}</dt>
            <dd class="text-end font-mono text-xs">
              <button
                type="button"
                data-test="management-ip"
                class="text-primary-700 hover:underline"
                @click="openManagementIp(node.management_ip!)"
              >
                {{ node.management_ip }}
              </button>
            </dd>
          </div>
          <div v-if="node.device_type" class="flex justify-between gap-3">
            <dt class="text-fg-muted">{{ t('device.fields.type') }}</dt>
            <dd class="text-fg text-end">{{ t(`device.types.${node.device_type}`) }}</dd>
          </div>
        </dl>

        <div v-if="portUtilisation !== null" class="mt-4">
          <div class="flex items-baseline justify-between">
            <span class="nf-legend">{{ t('topology.table.ports') }}</span>
            <span class="text-sm tabular-nums text-fg">
              {{ node.ports_used ?? 0 }} / {{ node.ports_total }}
            </span>
          </div>
          <div
            class="h-1.5 rounded-full bg-border mt-2 overflow-hidden"
            role="meter"
            :aria-valuenow="portUtilisation"
            :aria-valuemin="0"
            :aria-valuemax="100"
            :aria-label="t('topology.table.ports')"
          >
            <div
              class="h-full bg-primary-500 rounded-full transition-all duration-300"
              :style="{ width: `${portUtilisation}%` }"
            />
          </div>
        </div>

        <div class="mt-5">
          <span class="nf-legend">
            {{ t('topology.inspector.neighbours') }} ({{ n(neighbours.length) }})
          </span>
          <ul v-if="neighbours.length" class="mt-2 flex flex-col gap-1">
            <li v-for="hop in neighbours" :key="hop.edge.id">
              <button
                type="button"
                class="w-full text-start nf-interactive rounded-md px-2 py-1.5 flex items-center justify-between gap-2"
                :disabled="!hop.other"
                @click="hop.other && emit('select', hop.other.id)"
              >
                <span class="text-sm text-fg truncate">{{ hop.other?.label ?? '—' }}</span>
                <span class="text-xs font-mono text-fg-subtle shrink-0">
                  {{
                    hop.edge.link_type
                      ? t(`link.types.${hop.edge.link_type}`)
                      : t('topology.edgeKinds.attachment')
                  }}
                </span>
              </button>
            </li>
          </ul>
          <p v-else class="text-sm text-fg-muted mt-2">
            {{ t('topology.inspector.noNeighbours') }}
          </p>
        </div>

        <Button variant="secondary" class="w-full mt-5" @click="emit('open-entity', node)">
          {{ t('topology.inspector.open') }}
        </Button>
      </template>

      <template v-else-if="edge">
        <dl class="mt-4 flex flex-col gap-2.5 text-sm">
          <div class="flex justify-between gap-3">
            <dt class="text-fg-muted">{{ t('topology.table.media') }}</dt>
            <dd class="text-fg text-end">
              {{ edge.link_type ? t(`link.types.${edge.link_type}`) : '—' }}
            </dd>
          </div>
          <div class="flex justify-between gap-3">
            <dt class="text-fg-muted">{{ t('topology.table.speed') }}</dt>
            <dd class="text-fg text-end tabular-nums">{{ formatSpeed(edge.speed_mbps) }}</dd>
          </div>
          <div v-if="edge.port_a" class="flex justify-between gap-3">
            <dt class="text-fg-muted">{{ sourceLabel }}</dt>
            <dd class="text-fg text-end font-mono text-xs">
              {{ edge.port_a_label || `#${edge.port_a}` }}
            </dd>
          </div>
          <div v-if="edge.port_b" class="flex justify-between gap-3">
            <dt class="text-fg-muted">{{ targetLabel }}</dt>
            <dd class="text-fg text-end font-mono text-xs">
              {{ edge.port_b_label || `#${edge.port_b}` }}
            </dd>
          </div>
        </dl>

        <div v-if="isAdmin && edge.kind === 'link'" class="flex gap-2 mt-5">
          <Button variant="secondary" class="flex-1" @click="emit('edit-link', edge)">
            <Pencil class="w-3.5 h-3.5" :stroke-width="1.9" aria-hidden="true" />
            {{ t('common.edit') }}
          </Button>
          <Button variant="danger" class="flex-1" @click="emit('delete-link', edge)">
            <Trash2 class="w-3.5 h-3.5" :stroke-width="1.9" aria-hidden="true" />
            {{ t('common.delete') }}
          </Button>
        </div>
      </template>
    </template>
  </aside>
</template>
