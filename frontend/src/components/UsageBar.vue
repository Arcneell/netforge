<script setup lang="ts">
import { computed } from 'vue'
import { usageLevel, usageRatio } from '@/utils/usage'

/**
 * Capacity meter used everywhere a usage ratio is shown (subnet list/tree,
 * dashboard buckets, detail pages). Two stacked segments: `carved` (space
 * allocated to child prefixes) then `used` (addresses/ports in use).
 *
 * Colour follows the combined ratio: warning from 80 %, danger from 90 %
 * (both segments then share the alert colour); otherwise carved is teal-pale
 * and used is the accent.
 *
 * Degrades to an empty track when `total` is 0 (e.g. a /32 with no
 * recorded IP).
 */
const props = withDefaults(
  defineProps<{
    used: number
    total: number
    /** Space allocated to child prefixes; counted before `used`. */
    carved?: number
    /**
     * `compact` = bar + percentage (dense tables).
     * `full`    = bar + "x% n / N" on one line.
     * `block`   = figures on top, full-width bar underneath.
     */
    variant?: 'compact' | 'full' | 'block'
    /** Bar width override — Tailwind class. Defaults to a comfortable 4rem. */
    barClass?: string
  }>(),
  { carved: 0, variant: 'compact', barClass: 'w-16' },
)

const ratio = computed(() => usageRatio(props.used, props.total, props.carved))
const percent = computed(() => Math.round(ratio.value * 100))
const level = computed(() => usageLevel(ratio.value))

function share(n: number): number {
  return props.total > 0 && Number.isFinite(n) && Number.isFinite(props.total)
    ? Math.min(1, Math.max(0, n / props.total)) * 100
    : 0
}
const carvedPct = computed(() => share(props.carved))
// Never let the two segments overflow the track.
const usedPct = computed(() => Math.min(share(props.used), 100 - carvedPct.value))

const alert = computed(() =>
  level.value === 'danger' ? 'bg-danger' : level.value === 'warning' ? 'bg-warning' : null,
)
const carvedClass = computed(() => alert.value ?? 'bg-usage-carved')
const usedClass = computed(() => alert.value ?? 'bg-primary-600')

const seg = 'block h-full transition-[width] duration-200 ease-soft'
const figures = computed(() => `${props.used + props.carved} / ${props.total}`)
</script>

<template>
  <!-- Block: the figures lead, the bar restates them. -->
  <div v-if="variant === 'block'" class="w-full">
    <div class="flex items-baseline justify-between gap-3">
      <span class="text-base font-medium text-fg tabular-nums">{{ percent }}%</span>
      <span class="text-xs text-fg-muted tabular-nums">{{ figures }}</span>
    </div>
    <span
      class="mt-2 flex h-1.5 rounded-full bg-border overflow-hidden"
      role="meter"
      :aria-valuenow="percent"
      :aria-valuetext="figures"
      aria-valuemin="0"
      aria-valuemax="100"
    >
      <span data-segment="carved" :class="[seg, carvedClass]" :style="{ width: `${carvedPct}%` }" />
      <span data-segment="used" :class="[seg, usedClass]" :style="{ width: `${usedPct}%` }" />
    </span>
  </div>

  <span v-else class="inline-flex items-center gap-2.5" :title="figures">
    <span
      :class="['flex h-1.5 rounded-full bg-border overflow-hidden shrink-0', barClass]"
      role="meter"
      :aria-valuenow="percent"
      :aria-valuetext="figures"
      aria-valuemin="0"
      aria-valuemax="100"
    >
      <span data-segment="carved" :class="[seg, carvedClass]" :style="{ width: `${carvedPct}%` }" />
      <span data-segment="used" :class="[seg, usedClass]" :style="{ width: `${usedPct}%` }" />
    </span>
    <span v-if="variant === 'full'" class="text-xs text-fg-muted whitespace-nowrap tabular-nums">
      <span class="font-medium text-fg">{{ percent }}%</span>
      <span class="ml-1.5">{{ figures }}</span>
    </span>
    <span v-else class="text-xs text-fg-muted w-9 text-right tabular-nums">{{ percent }}%</span>
  </span>
</template>
