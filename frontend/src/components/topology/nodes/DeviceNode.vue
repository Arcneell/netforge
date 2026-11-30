<script setup lang="ts">
import { computed, inject } from 'vue'
import { Handle, Position } from '@vue-flow/core'
import { useI18n } from 'vue-i18n'
import { deviceIcon } from './deviceIcons'
import { PLATE_DEVICE, TOPOLOGY_GRAPH_API, type DeviceNodeData } from '../types'

/**
 * A device card — deliberately lighter than a switch plate. A switch is
 * infrastructure you engrave; a device is something plugged into it, so it
 * stays a card on the page surface and never competes for attention.
 */
const props = defineProps<{ id: string; data: DeviceNodeData }>()

const { t } = useI18n()
const api = inject(TOPOLOGY_GRAPH_API)!

const icon = computed(() => deviceIcon(props.data.topo.device_type))

const state = computed<'selected' | 'neighbour' | 'dim' | 'rest'>(() => {
  const f = api.focus.value
  if (!f) return 'rest'
  if (f.selectedId === props.id) return 'selected'
  if (f.neighbours.has(props.id)) return 'neighbour'
  if (f.dimmed.has(props.id)) return 'dim'
  return 'rest'
})

const ariaLabel = computed(() => `${t('topology.kinds.device')} ${props.data.topo.label}`)
</script>

<template>
  <div
    role="button"
    tabindex="0"
    class="nf-node relative flex items-center gap-2.5 rounded-md border border-border bg-surface shadow-xs cursor-pointer outline-none focus-visible:shadow-ring"
    :class="`is-${state}`"
    :style="{ width: `${PLATE_DEVICE.w}px`, height: `${PLATE_DEVICE.h}px` }"
    :aria-label="ariaLabel"
    @keydown.enter.prevent="api.select(id)"
    @keydown.space.prevent="api.select(id)"
  >
    <span
      class="ms-2.5 flex-shrink-0 grid place-items-center w-7 h-7 rounded-md bg-muted"
      aria-hidden="true"
    >
      <component :is="icon" class="w-3.5 h-3.5 text-fg-muted" :stroke-width="1.9" />
    </span>
    <div class="min-w-0 pe-2.5">
      <p class="text-xs font-medium text-fg truncate leading-tight">{{ data.topo.label }}</p>
      <p v-if="data.topo.device_type" class="nf-detail nf-legend truncate mt-0.5">
        {{ t(`device.types.${data.topo.device_type}`) }}
      </p>
    </div>
    <Handle type="source" :position="Position.Right" class="nf-hidden-handle" />
    <Handle type="target" :position="Position.Left" class="nf-hidden-handle" />
  </div>
</template>
