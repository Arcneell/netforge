<script setup lang="ts">
import { computed, inject } from 'vue'
import { useI18n } from 'vue-i18n'
import { Cable, ChevronDown, HardDrive, Router, Server } from '@lucide/vue'
import { usageLevel } from '@/utils/usage'
import { TOPOLOGY_GRAPH_API, type BandNodeData } from '../types'

/**
 * A site band — one shelf per site, and the unit the whole page folds by.
 *
 * Folded it is a summary strip: name, what is inside, how full the ports
 * are. On an estate with a dozen sites that is the readable "everything"
 * view — a scannable list of sites with the inter-site cables running
 * between them, instead of four hundred plates at once.
 *
 * Unfolded it is the surface its plates are mounted on, and only its header
 * is interactive.
 */
const props = defineProps<{ id: string; data: BandNodeData }>()

const { t, n } = useI18n()
const api = inject(TOPOLOGY_GRAPH_API)!

const dimmed = computed(() => {
  const f = api.focus.value
  return !!f && f.dimmed.has(props.id)
})

const title = computed(() => props.data.topo?.label ?? t('topology.band.unplaced'))

const fill = computed(() => {
  if (!props.data.portsTotal) return null
  return Math.min(100, Math.round((props.data.portsUsed / props.data.portsTotal) * 100))
})

const meterClass = computed(() => {
  const level = usageLevel((fill.value ?? 0) / 100)
  if (level === 'danger') return 'bg-danger'
  if (level === 'warning') return 'bg-warning'
  return 'bg-primary-500 dark:bg-primary-400'
})

/** Servers get their own count — they are what the strip is scanned for. */
const counts = computed(() =>
  [
    { icon: Router, value: props.data.switchCount, key: 'switches' },
    { icon: Server, value: props.data.serverCount, key: 'servers', accent: true },
    { icon: HardDrive, value: props.data.deviceCount, key: 'devices' },
    { icon: Cable, value: props.data.linkCount, key: 'links' },
  ].filter((c) => c.key !== 'servers' || c.value > 0),
)

const toggleLabel = computed(() =>
  props.data.collapsed ? t('topology.band.expand') : t('topology.band.collapse'),
)
</script>

<template>
  <div
    class="nf-band w-full h-full rounded-lg border border-border"
    :class="{
      'is-dim': dimmed,
      'is-unplaced': data.unplaced,
      'is-folded bg-surface': data.collapsed,
      'bg-surface/45': !data.collapsed,
    }"
    @mouseenter="api.setHoveredBand(id)"
    @mouseleave="api.setHoveredBand(null)"
  >
    <!-- The header is the whole control: nothing else in a band is clickable,
         so making the strip itself the button keeps the target big. -->
    <button
      type="button"
      class="nf-band-header w-full flex items-center gap-2.5 px-4 text-start outline-clear focus-visible:shadow-ring rounded-lg"
      :class="data.collapsed ? 'h-full py-3' : 'h-[34px] pt-2.5'"
      :aria-expanded="!data.collapsed"
      :aria-label="`${title} — ${toggleLabel}`"
      @click.stop="api.toggleBand(id)"
    >
      <ChevronDown
        class="nf-band-chevron w-4 h-4 shrink-0 text-fg-muted"
        :class="{ '-rotate-90': data.collapsed }"
        :stroke-width="2"
        aria-hidden="true"
      />

      <div class="min-w-0 flex-1">
        <div class="flex items-baseline gap-2.5">
          <span class="nf-display text-sm font-bold text-fg truncate">{{ title }}</span>
          <span v-if="!data.collapsed" class="nf-legend tabular-nums shrink-0">
            {{ t('topology.band.switches', { count: n(data.switchCount) }) }}
          </span>
        </div>

        <template v-if="data.collapsed">
          <div class="flex items-center gap-3 mt-1.5">
            <span
              v-for="count in counts"
              :key="count.key"
              class="flex items-center gap-1 text-xs tabular-nums"
              :class="count.accent ? 'text-fg font-semibold' : 'text-fg-muted'"
              :title="t(`topology.stats.${count.key}`)"
            >
              <component :is="count.icon" class="w-3 h-3" :stroke-width="2" aria-hidden="true" />
              {{ n(count.value) }}
            </span>
            <span v-if="fill !== null" class="nf-legend tabular-nums ms-auto">
              {{ n(data.portsUsed) }}/{{ n(data.portsTotal) }}
            </span>
          </div>
          <div v-if="fill !== null" class="h-[3px] rounded-full bg-muted mt-1.5 overflow-hidden">
            <div class="h-full rounded-full" :class="meterClass" :style="{ width: `${fill}%` }" />
          </div>
        </template>
      </div>
    </button>
  </div>
</template>
