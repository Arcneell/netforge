<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronDown, ChevronRight } from '@lucide/vue'
import UsageBar from '@/components/UsageBar.vue'
import VlanBadge from '@/components/VlanBadge.vue'
import type { VlanMatrix, VlanMatrixRow } from '@/api'
import { USAGE_DANGER } from '@/utils/usage'
import { isOrphan, siteCount, worstUsage } from '@/utils/vlanMatrix'

const props = defineProps<{
  matrix: VlanMatrix
  canDelete: boolean
}>()

const emit = defineEmits<{
  'delete-vlan': [row: VlanMatrixRow]
}>()

const { t } = useI18n()

const open = ref<Set<number>>(new Set())

function toggle(id: number) {
  const next = new Set(open.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  open.value = next
}

function orphanText(row: VlanMatrixRow): string {
  const tail =
    row.port_count === 0
      ? t('vlan.matrix.orphanDelete')
      : t('vlan.matrix.orphanInUse', { n: row.port_count }, row.port_count)
  return `${t('vlan.matrix.orphan')} · ${tail}`
}

function siteCode(siteId: number): string {
  return props.matrix.sites.find((s) => s.id === siteId)?.code ?? '—'
}

function watched(row: VlanMatrixRow): boolean {
  return (worstUsage(row)?.ratio ?? 0) >= USAGE_DANGER
}
</script>

<template>
  <ul class="divide-y divide-border">
    <li v-for="row in matrix.vlans" :key="row.id" :class="watched(row) && 'bg-danger/5'">
      <button
        type="button"
        class="w-full min-h-11 px-3 py-2 flex items-center gap-2 text-left"
        :aria-expanded="open.has(row.id)"
        @click="toggle(row.id)"
      >
        <ChevronDown v-if="open.has(row.id)" class="w-4 h-4 text-fg-muted shrink-0" />
        <ChevronRight v-else class="w-4 h-4 text-fg-muted shrink-0" />
        <VlanBadge :vlan="row" class="shrink-0" />
        <template v-if="isOrphan(row)">
          <span class="ml-auto text-xs text-fg-muted truncate">{{ orphanText(row) }}</span>
        </template>
        <template v-else>
          <span class="ml-auto text-xs text-fg-muted shrink-0 tabular-nums">
            {{ t('vlan.sitesCount', { n: siteCount(row) }, siteCount(row)) }}
          </span>
          <UsageBar
            :used="worstUsage(row)!.used"
            :total="worstUsage(row)!.usable"
            bar-class="w-12"
            class="shrink-0"
          />
        </template>
      </button>

      <div v-if="open.has(row.id)" class="px-3 pb-3 pl-9 flex flex-col gap-2">
        <template v-if="isOrphan(row)">
          <p class="text-xs text-fg-muted">{{ orphanText(row) }}</p>
          <button
            v-if="row.port_count === 0 && canDelete"
            type="button"
            class="self-start min-h-11 px-3 text-sm font-medium text-danger"
            @click="emit('delete-vlan', row)"
          >
            {{ t('common.delete') }}
          </button>
        </template>
        <template v-else>
          <div v-for="cell in row.cells" :key="cell.site_id" class="flex flex-col">
            <span class="nf-legend">{{ siteCode(cell.site_id) }}</span>
            <RouterLink
              v-for="s in cell.subnets"
              :key="s.id"
              :to="`/subnets/${s.id}`"
              class="min-h-11 flex items-center justify-between gap-3"
            >
              <span class="font-mono text-base text-fg">{{ s.cidr }}</span>
              <UsageBar :used="s.used" :total="s.usable" bar-class="w-16" />
            </RouterLink>
          </div>
          <RouterLink
            :to="`/vlans/${row.id}`"
            class="min-h-11 inline-flex items-center text-sm font-medium text-primary-700 dark:text-primary-300"
          >
            {{ t('vlan.viewVlan') }}
          </RouterLink>
        </template>
      </div>
    </li>
  </ul>
</template>
