<script setup lang="ts">
import { useI18n } from 'vue-i18n'

/**
 * The key, as a status rail along the bottom edge.
 *
 * Line style and outline carry meaning, so the key has to stay on screen
 * while someone scans — but as a floating card it sat on top of the graph
 * and hid the very plates it was explaining. A full-width rail costs one
 * row of chrome and never covers anything.
 */
const { t } = useI18n()

const MEDIA_KINDS = ['copper', 'fiber', 'dac', 'virtual'] as const
</script>

<template>
  <div
    class="flex items-center gap-x-5 gap-y-1 flex-wrap px-4 sm:px-6 h-8 border-t border-border bg-surface/80 backdrop-blur-sm"
  >
    <span class="nf-legend">{{ t('topology.legend.title') }}</span>
    <span
      v-for="media in MEDIA_KINDS"
      :key="media"
      class="flex items-center gap-1.5 text-xs text-fg-muted"
    >
      <svg width="20" height="6" aria-hidden="true" class="flex-shrink-0">
        <line
          x1="0"
          y1="3"
          x2="20"
          y2="3"
          stroke="currentColor"
          :stroke-width="media === 'fiber' ? 3 : 1.5"
          :stroke-dasharray="media === 'dac' ? '5 3' : media === 'virtual' ? '2 3' : undefined"
        />
      </svg>
      {{ t(`link.types.${media}`) }}
    </span>

    <span class="flex items-center gap-1.5 text-xs text-fg-muted">
      <svg width="20" height="6" aria-hidden="true" class="flex-shrink-0">
        <line
          x1="0"
          y1="3"
          x2="20"
          y2="3"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-dasharray="7 5"
        />
      </svg>
      {{ t('topology.legend.crossSite') }}
    </span>

    <span class="flex items-center gap-1.5 text-xs text-fg-muted">
      <svg width="20" height="10" aria-hidden="true" class="flex-shrink-0">
        <rect
          x="0.75"
          y="1"
          width="18.5"
          height="8"
          rx="2"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-dasharray="3 2"
        />
      </svg>
      {{ t('topology.legend.isolated') }}
    </span>

    <!-- Servers carry a hollow rail where a switch carries a solid tab. -->
    <span class="flex items-center gap-1.5 text-xs text-fg-muted">
      <svg width="20" height="10" aria-hidden="true" class="flex-shrink-0">
        <rect x="0.5" y="1" width="19" height="8" rx="2" class="fill-plate" />
        <rect x="1.5" y="1.5" width="2" height="7" fill="none" class="stroke-primary-500" />
      </svg>
      {{ t('topology.legend.server') }}
    </span>
  </div>
</template>
