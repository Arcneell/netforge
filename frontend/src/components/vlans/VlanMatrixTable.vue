<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import UsageBar from '@/components/UsageBar.vue'
import VlanBadge from '@/components/VlanBadge.vue'
import type { VlanMatrix, VlanMatrixRow } from '@/api'
import { USAGE_DANGER } from '@/utils/usage'
import { cellAt, cellLink, cellUsage, isOrphan } from '@/utils/vlanMatrix'

defineProps<{
  matrix: VlanMatrix
  canDelete: boolean
}>()

const emit = defineEmits<{
  'delete-vlan': [row: VlanMatrixRow]
}>()

const { t } = useI18n()

const stickyCell = 'sticky left-0 z-10 bg-surface'
</script>

<template>
  <div class="overflow-x-auto">
    <table class="w-full text-sm border-collapse">
      <thead>
        <tr class="border-b border-border-strong text-left">
          <th scope="col" :class="['nf-legend px-3 py-2', stickyCell]">
            {{ t('vlan.matrix.vlanColumn') }}
          </th>
          <th
            v-for="s in matrix.sites"
            :key="s.id"
            scope="col"
            class="nf-legend px-3 py-2"
            :title="s.name"
          >
            {{ s.code }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in matrix.vlans" :key="row.id" class="border-b border-border">
          <td :class="['px-3 py-1.5', stickyCell]">
            <RouterLink
              :to="`/vlans/${row.id}`"
              class="inline-flex items-center gap-2 min-h-11 hover:underline"
            >
              <VlanBadge :vlan="row" />
            </RouterLink>
          </td>

          <td
            v-if="isOrphan(row)"
            :colspan="matrix.sites.length"
            class="px-3 py-1.5 text-xs text-fg-muted"
          >
            <span class="inline-flex items-center gap-3">
              <span>
                {{ t('vlan.matrix.orphan') }} ·
                {{
                  row.port_count === 0
                    ? t('vlan.matrix.orphanDelete')
                    : t('vlan.matrix.orphanInUse', { n: row.port_count }, row.port_count)
                }}
              </span>
              <button
                v-if="row.port_count === 0 && canDelete"
                type="button"
                class="min-h-11 px-3 text-sm font-medium text-danger hover:underline"
                @click="emit('delete-vlan', row)"
              >
                {{ t('common.delete') }}
              </button>
            </span>
          </td>

          <template v-else>
            <td
              v-for="s in matrix.sites"
              :key="s.id"
              :class="[
                'px-3 py-1.5',
                cellAt(row, s.id) && cellUsage(cellAt(row, s.id)!).ratio >= USAGE_DANGER
                  ? 'bg-danger/5'
                  : null,
              ]"
            >
              <template v-if="cellAt(row, s.id)">
                <RouterLink
                  :to="cellLink(row, cellAt(row, s.id)!)"
                  class="flex flex-col gap-1 min-h-11 justify-center hover:underline"
                >
                  <span
                    v-if="cellAt(row, s.id)!.subnets.length === 1"
                    class="font-mono text-base text-fg"
                  >
                    {{ cellAt(row, s.id)!.subnets[0]!.cidr }}
                  </span>
                  <span v-else class="text-base text-fg">
                    {{
                      t(
                        'vlan.matrix.subnets',
                        { n: cellAt(row, s.id)!.subnets.length },
                        cellAt(row, s.id)!.subnets.length,
                      )
                    }}
                  </span>
                  <UsageBar
                    :used="cellUsage(cellAt(row, s.id)!).used"
                    :total="cellUsage(cellAt(row, s.id)!).usable"
                  />
                </RouterLink>
              </template>
              <span v-else class="text-fg-subtle">—</span>
            </td>
          </template>
        </tr>
      </tbody>
    </table>
  </div>
</template>
