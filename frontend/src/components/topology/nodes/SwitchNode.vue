<script setup lang="ts">
import { computed, inject } from 'vue'
import { Handle, Position } from '@vue-flow/core'
import { useI18n } from 'vue-i18n'
import { Router } from '@lucide/vue'
import {
  LARGE_SWITCH_PORTS,
  PLATE_SWITCH,
  PLATE_SWITCH_LARGE,
  TOPOLOGY_GRAPH_API,
  type SwitchNodeData,
} from '../types'
import { usageLevel } from '@/utils/usage'

/**
 * A switch reads as an engraved rack plate: the darkest surface in the theme
 * (same in light and dark, because recessed is recessed), an accent tab down
 * the mounting edge, the hostname as the hero, and the port fill as a thin
 * meter along the bottom lip — the one number that decides whether this
 * switch can take another drop.
 *
 * Being a real DOM node means the tokens do the theming; there is no canvas
 * colour table to keep in sync.
 */
const props = defineProps<{ id: string; data: SwitchNodeData }>()

const { t } = useI18n()
const api = inject(TOPOLOGY_GRAPH_API)!

// Distribution-grade switches get visual heft so density reads at a glance.
const plate = computed(() =>
  (props.data.topo.ports_total ?? 0) >= LARGE_SWITCH_PORTS ? PLATE_SWITCH_LARGE : PLATE_SWITCH,
)

const fill = computed(() => {
  const total = props.data.topo.ports_total
  if (!total) return null
  return Math.min(100, Math.round(((props.data.topo.ports_used ?? 0) / total) * 100))
})

/** Fill only turns warm where it is actually worth acting on. */
const meterClass = computed(() => {
  const level = usageLevel((fill.value ?? 0) / 100)
  if (level === 'danger') return 'bg-danger'
  if (level === 'warning') return 'bg-warning'
  return 'bg-primary-400'
})

const state = computed<'selected' | 'neighbour' | 'dim' | 'rest'>(() => {
  const f = api.focus.value
  if (!f) return 'rest'
  if (f.selectedId === props.id) return 'selected'
  if (f.neighbours.has(props.id)) return 'neighbour'
  if (f.dimmed.has(props.id)) return 'dim'
  return 'rest'
})

const caption = computed(() =>
  [props.data.roomLabel, props.data.topo.vendor].filter(Boolean).join(' · '),
)

const ariaLabel = computed(() => `${t('topology.kinds.switch')} ${props.data.topo.label}`)
</script>

<template>
  <div
    role="button"
    tabindex="0"
    class="nf-plate nf-plate-lip nf-node relative flex items-center gap-2.5 rounded-md overflow-hidden outline-clear focus-visible:shadow-ring"
    :class="[`is-${state}`, data.isolated ? 'is-isolated' : '']"
    :style="{ width: `${plate.w}px`, height: `${plate.h}px` }"
    :aria-label="ariaLabel"
    @keydown.enter.prevent="api.select(id)"
    @keydown.space.prevent="api.select(id)"
  >
    <!-- Mounting edge. -->
    <span class="nf-node-tab absolute inset-y-0 inset-s-0 w-1" aria-hidden="true" />

    <span
      class="ms-3.5 shrink-0 grid place-items-center w-8 h-8 rounded-md bg-plate-raised border border-plate-border"
      aria-hidden="true"
    >
      <Router class="w-4 h-4 text-plate-fg-muted" :stroke-width="1.75" />
    </span>

    <div class="min-w-0 pe-3 flex-1">
      <p class="text-sm font-semibold text-plate-fg truncate leading-tight">
        {{ data.topo.label }}
      </p>
      <p v-if="caption" class="nf-detail nf-legend text-plate-fg-muted! truncate mt-0.5">
        {{ caption }}
      </p>
    </div>

    <div v-if="fill !== null" class="nf-detail absolute inset-x-0 bottom-0" aria-hidden="true">
      <div class="flex justify-end px-2.5 pb-0.5">
        <span class="text-2xs font-mono tabular-nums text-plate-fg-muted">
          {{ data.topo.ports_used ?? 0 }}/{{ data.topo.ports_total }}
        </span>
      </div>
      <div class="h-[3px] bg-plate-raised">
        <div
          class="h-full transition-[width] duration-500 ease-panel"
          :class="meterClass"
          :style="{ width: `${fill}%` }"
        />
      </div>
    </div>

    <Handle type="source" :position="Position.Right" class="nf-hidden-handle" />
    <Handle type="target" :position="Position.Left" class="nf-hidden-handle" />
  </div>
</template>
