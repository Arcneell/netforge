<script setup lang="ts">
import { computed, inject } from 'vue'
import { Handle, Position } from '@vue-flow/core'
import { useI18n } from 'vue-i18n'
import { ChevronRight, Server } from '@lucide/vue'
import { deviceIcon } from './deviceIcons'
import { PLATE_DEVICE_GROUP, TOPOLOGY_GRAPH_API, type DeviceGroupNodeData } from '../types'

/**
 * The aggregation plate. One of these stands in for every device hanging off
 * a switch (or parked unattached in a room); activating it swaps the plate
 * for the real device nodes.
 *
 * This is the single most load-bearing element on the canvas: without it a
 * few hundred devices bury the backbone. So it is deliberately *not* a
 * plate — it is a dashed slot, reading as "there is more behind this",
 * which is also what makes the switches around it stand out.
 */
const props = defineProps<{ id: string; data: DeviceGroupNodeData }>()

const { t } = useI18n()
const api = inject(TOPOLOGY_GRAPH_API)!

/** Servers are one thing; a desk bundle shows its dominant type. */
const icon = computed(() => (props.data.rack ? Server : deviceIcon(props.data.deviceTypes[0])))

const state = computed<'selected' | 'neighbour' | 'dim' | 'rest'>(() => {
  const f = api.focus.value
  if (!f) return 'rest'
  if (f.selectedId === props.id) return 'selected'
  if (f.neighbours.has(props.id)) return 'neighbour'
  if (f.dimmed.has(props.id)) return 'dim'
  return 'rest'
})

const label = computed(() =>
  props.data.rack
    ? t('topology.group.servers', props.data.count)
    : t('topology.group.devices', props.data.count),
)
const toggleLabel = computed(() =>
  props.data.expanded ? t('topology.group.collapse') : t('topology.group.expand'),
)
const ariaLabel = computed(() =>
  [
    label.value,
    props.data.unassigned ? t('topology.group.unassigned') : props.data.anchorLabel,
    toggleLabel.value,
  ]
    .filter(Boolean)
    .join(' — '),
)
</script>

<template>
  <div
    role="button"
    tabindex="0"
    class="nf-node nf-node-slot relative flex items-center gap-2.5 rounded-md border border-dashed cursor-pointer outline-none focus-visible:shadow-ring"
    :class="[
      `is-${state}`,
      { 'is-open': data.expanded },
      data.rack
        ? 'nf-plate nf-plate-lip !border-dashed !border-plate-fg-muted/50'
        : 'border-border-strong bg-surface/70',
    ]"
    :style="{ width: `${PLATE_DEVICE_GROUP.w}px`, height: `${PLATE_DEVICE_GROUP.h}px` }"
    :aria-label="ariaLabel"
    :aria-expanded="data.expanded"
    @keydown.enter.prevent="api.toggleGroup(id)"
    @keydown.space.prevent="api.toggleGroup(id)"
  >
    <span
      class="ms-2.5 flex-shrink-0 grid place-items-center w-7 h-7 rounded-md"
      :class="data.rack ? 'bg-plate-raised border border-plate-border' : 'bg-muted'"
      aria-hidden="true"
    >
      <component
        :is="icon"
        class="w-3.5 h-3.5"
        :class="data.rack ? 'text-plate-fg' : 'text-fg-muted'"
        :stroke-width="1.9"
      />
    </span>

    <div class="min-w-0 flex-1">
      <p
        class="text-xs font-semibold truncate leading-tight tabular-nums"
        :class="data.rack ? 'text-plate-fg' : 'text-fg'"
      >
        {{ label }}
      </p>
      <!-- The anchor, not the state: an unattached bundle already shows it by
           having no cable running into it. -->
      <p
        class="nf-detail font-mono text-2xs truncate mt-0.5"
        :class="data.rack ? 'text-plate-fg-muted' : 'text-fg-muted'"
        :title="data.anchorLabel"
      >
        {{ data.anchorLabel }}
      </p>
    </div>

    <!-- Rotates to point at the members it opened, and stays the way back. -->
    <ChevronRight
      class="nf-node-chevron w-4 h-4 me-2 flex-shrink-0"
      :class="[
        data.rack ? 'text-plate-fg-muted' : 'text-fg-subtle',
        { 'rotate-90': data.expanded },
      ]"
      :stroke-width="2"
      aria-hidden="true"
    />

    <Handle type="source" :position="Position.Right" class="nf-hidden-handle" />
    <Handle type="target" :position="Position.Left" class="nf-hidden-handle" />
  </div>
</template>
