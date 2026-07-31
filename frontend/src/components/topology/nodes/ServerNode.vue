<script setup lang="ts">
import { computed, inject } from 'vue'
import { Handle, Position } from '@vue-flow/core'
import { useI18n } from 'vue-i18n'
import { Server, TriangleAlert } from '@lucide/vue'
import { PLATE_SERVER, TOPOLOGY_GRAPH_API, type ServerNodeData } from '../types'

/**
 * A server plate.
 *
 * Servers are rack equipment, so they get a plate rather than the light card
 * an end device gets — and unlike printers and phones they never fold into
 * the "N devices" bundle, because "which switch and which port is this
 * server on" is a question people come to this page to answer.
 *
 * It reads as rack kit but not as a switch: the accent tab is a hollow rail
 * rather than a solid bar, there is no port meter, and the second line is
 * the uplink — room, switch, port — in the mono legend face.
 */
const props = defineProps<{ id: string; data: ServerNodeData }>()

const { t } = useI18n()
const api = inject(TOPOLOGY_GRAPH_API)!

const state = computed<'selected' | 'neighbour' | 'dim' | 'rest'>(() => {
  const f = api.focus.value
  if (!f) return 'rest'
  if (f.selectedId === props.id) return 'selected'
  if (f.neighbours.has(props.id)) return 'neighbour'
  if (f.dimmed.has(props.id)) return 'dim'
  return 'rest'
})

/** "sw-srv-01:Gi1/0/12" — the patch point, on its own line so it survives. */
const patchLabel = computed(() => {
  const { uplink } = props.data
  if (!uplink) return null
  const port = uplink.portLabel ? `:${uplink.portLabel}` : ''
  const extra = uplink.more > 0 ? ` +${uplink.more}` : ''
  return `${uplink.switchLabel}${port}${extra}`
})

const ariaLabel = computed(() =>
  [
    t('topology.kinds.server'),
    props.data.topo.label,
    patchLabel.value ?? t('topology.server.noUplink'),
    props.data.roomLabel,
  ]
    .filter(Boolean)
    .join(' '),
)
</script>

<template>
  <div
    role="button"
    tabindex="0"
    class="nf-plate nf-plate-lip nf-node nf-node-server relative flex items-center gap-2.5 rounded-md overflow-hidden outline-none focus-visible:shadow-ring"
    :class="[`is-${state}`, { 'is-unpatched': !data.uplink }]"
    :style="{ width: `${PLATE_SERVER.w}px`, height: `${PLATE_SERVER.h}px` }"
    :aria-label="ariaLabel"
    @keydown.enter.prevent="api.select(id)"
    @keydown.space.prevent="api.select(id)"
  >
    <!-- Hollow rail: rack kit, but not the switch that feeds it. -->
    <span class="nf-node-rail absolute inset-y-0 start-0 w-1" aria-hidden="true" />

    <span
      class="ms-3.5 flex-shrink-0 grid place-items-center w-8 h-8 rounded-md bg-plate-raised border border-plate-border"
      aria-hidden="true"
    >
      <Server class="w-4 h-4 text-plate-fg" :stroke-width="1.75" />
    </span>

    <div class="min-w-0 pe-3 flex-1">
      <p class="text-sm font-semibold text-plate-fg truncate leading-none">
        {{ data.topo.label }}
      </p>

      <!-- The two questions a server plate exists to answer, one line each so
           neither gets truncated away: what it is patched into, and where it
           lives. Plain mono for the patch point — it is a hostname and a port
           number, not a tracked-out caption. -->
      <p
        v-if="patchLabel"
        class="nf-detail font-mono text-2xs text-plate-fg truncate leading-tight mt-1"
        :title="patchLabel"
      >
        {{ patchLabel }}
      </p>
      <!-- A server nobody recorded a port for is a finding, not a blank. -->
      <p
        v-else
        class="nf-detail text-2xs text-warning truncate leading-tight mt-1 flex items-center gap-1"
      >
        <TriangleAlert class="w-3 h-3 flex-shrink-0" :stroke-width="2" aria-hidden="true" />
        {{ t('topology.server.noUplink') }}
      </p>

      <p
        v-if="data.roomLabel"
        class="nf-detail nf-legend !text-plate-fg-muted truncate leading-tight"
      >
        {{ data.roomLabel }}
      </p>
    </div>

    <Handle type="source" :position="Position.Right" class="nf-hidden-handle" />
    <Handle type="target" :position="Position.Left" class="nf-hidden-handle" />
  </div>
</template>
