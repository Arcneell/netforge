<script setup lang="ts">
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const items = [
  { key: 'carved', swatch: 'bg-usage-carved' },
  { key: 'used', swatch: 'bg-primary-600' },
  { key: 'danger', swatch: 'bg-danger' },
  { key: 'free', swatch: 'bg-border' },
] as const
</script>

<template>
  <ul class="flex flex-wrap items-center gap-x-4 gap-y-1 nf-legend">
    <li v-for="i in items" :key="i.key" class="inline-flex items-center gap-1.5">
      <span :class="['inline-block h-1.5 w-4 rounded-full', i.swatch]" aria-hidden="true" />
      {{ t(`usage.legend.${i.key}`) }}
    </li>
  </ul>
</template>
