<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { ChevronDown, ChevronRight } from '@lucide/vue'
import Badge from '@/components/ui/Badge.vue'
import UsageBar from '@/components/UsageBar.vue'
import VlanBadge from '@/components/VlanBadge.vue'
import { useBreakpoint } from '@/composables/useBreakpoint'
import type { Site, Vlan } from '@/api'
import type { SubnetFreeBlock, SubnetTreeNode } from '@/api/endpoints/subnets'
import {
  prefixFree,
  prefixTags,
  prefixUsage,
  type PrefixRow,
  type PrefixTag,
} from '@/utils/prefixTree'
import { USAGE_DANGER } from '@/utils/usage'

const props = defineProps<{
  rows: PrefixRow[]
  sitesById: Map<number, Site>
  vlansById: Map<number, Vlan>
  canCreate: boolean
}>()

const emit = defineEmits<{
  toggle: [id: number]
  open: [id: number]
  'create-here': [block: SubnetFreeBlock, parent: SubnetTreeNode]
}>()

const { t, locale } = useI18n()
const { isMobile } = useBreakpoint()

const columns = ['prefix', 'site', 'vlan', 'usage', 'free', 'state', 'description'] as const

const INDENT_REM = 1.25
const MOBILE_INDENT_REM = 0.75

function fmt(n: number): string {
  return new Intl.NumberFormat(locale.value).format(n)
}

function vlanOf(n: SubnetTreeNode): Vlan | null {
  return n.vlan_id ? (props.vlansById.get(n.vlan_id) ?? null) : null
}

function siteCode(n: SubnetTreeNode): string {
  return props.sitesById.get(n.site_id)?.code ?? '—'
}

function nearlyFull(n: SubnetTreeNode): boolean {
  return prefixUsage(n).ratio >= USAGE_DANGER
}

function tagTone(tag: PrefixTag): 'danger' | 'warning' | 'neutral' {
  return tag.kind === 'nearlyFull'
    ? 'danger'
    : tag.kind === 'saturatedChildren'
      ? 'warning'
      : 'neutral'
}

function tagLabel(tag: PrefixTag): string {
  return tag.kind === 'saturatedChildren'
    ? t('prefix.tags.saturatedChildren', { n: tag.count ?? 0 }, tag.count ?? 0)
    : t(`prefix.tags.${tag.kind}`)
}

function freeText(row: Extract<PrefixRow, { kind: 'free' }>): string {
  const addresses = t('prefix.free.addresses', { n: fmt(row.block.size) })
  if (!row.fit) return addresses
  return `${addresses}, ${t('prefix.free.fit', { count: row.fit.count, prefix: row.fit.prefix })}`
}

function toggleLabel(row: Extract<PrefixRow, { kind: 'prefix' }>): string {
  return t(row.expanded ? 'prefix.collapse' : 'prefix.expand', { cidr: row.node.cidr })
}

function mobilePad(depth: number): string {
  return `${Math.min(depth, 3) * MOBILE_INDENT_REM + 0.75}rem`
}
</script>

<template>
  <!-- Mobile: stacked rows. -->
  <ul v-if="isMobile" class="divide-y divide-border">
    <template v-for="row in rows" :key="row.key">
      <li
        v-if="row.kind === 'prefix'"
        :class="[
          'py-2 pr-3 flex flex-col gap-1.5',
          !row.node.synthetic && 'cursor-pointer',
          !row.node.synthetic && nearlyFull(row.node) && 'bg-danger/5',
        ]"
        :style="{ paddingLeft: mobilePad(row.depth) }"
        @click="row.node.synthetic ? null : emit('open', row.node.id)"
      >
        <div class="flex items-center gap-2 min-w-0">
          <button
            v-if="row.expandable"
            type="button"
            class="min-h-11 min-w-11 -ml-2 flex items-center justify-center text-fg-muted shrink-0"
            :aria-label="toggleLabel(row)"
            :aria-expanded="row.expanded"
            @click.stop="emit('toggle', row.node.id)"
          >
            <ChevronDown v-if="row.expanded" class="w-4 h-4" />
            <ChevronRight v-else class="w-4 h-4" />
          </button>
          <span v-if="row.node.synthetic" class="font-mono text-base truncate italic text-fg-muted">
            {{ row.node.cidr }}
          </span>
          <RouterLink
            v-else
            :to="`/subnets/${row.node.id}`"
            class="font-mono text-base truncate font-medium text-fg min-h-11 inline-flex items-center"
            @click.stop
          >
            {{ row.node.cidr }}
          </RouterLink>
          <Badge v-if="row.node.synthetic" tone="neutral" class="shrink-0">
            {{ t('subnet.tree.autoGroup') }}
          </Badge>
          <VlanBadge
            v-else-if="vlanOf(row.node)"
            :vlan="vlanOf(row.node)!"
            compact
            class="shrink-0"
          />
          <Badge
            v-if="!row.node.synthetic"
            :tone="tagTone(prefixTags(row.node)[0]!)"
            class="ml-auto shrink-0"
          >
            {{ tagLabel(prefixTags(row.node)[0]!) }}
          </Badge>
        </div>
        <UsageBar
          :used="prefixUsage(row.node).used"
          :carved="prefixUsage(row.node).carved"
          :total="prefixUsage(row.node).total"
          bar-class="flex-1"
          class="w-full"
        />
        <div
          v-if="!row.node.synthetic"
          class="flex items-center gap-3 text-xs text-fg-muted min-w-0"
        >
          <span class="font-mono shrink-0">{{ siteCode(row.node) }}</span>
          <span class="truncate">{{ row.node.description }}</span>
          <span class="ml-auto shrink-0 tabular-nums">
            {{ t('prefix.freeCount', { n: fmt(prefixFree(row.node)) }) }}
          </span>
        </div>
      </li>

      <li
        v-else-if="row.kind === 'free'"
        class="py-2 pr-3 flex flex-col gap-1 bg-success/5"
        :style="{ paddingLeft: mobilePad(row.depth) }"
      >
        <div class="flex items-center gap-2">
          <span class="font-mono text-base text-fg">{{ row.block.cidr }}</span>
          <button
            v-if="canCreate"
            type="button"
            class="ml-auto min-h-11 px-3 text-sm font-medium text-primary-700 dark:text-primary-300"
            @click="emit('create-here', row.block, row.parent)"
          >
            {{ t('prefix.free.createHereShort') }}
          </button>
        </div>
        <span class="text-xs text-fg-muted">
          {{ t('prefix.free.label') }} ·
          {{ t('prefix.free.addresses', { n: fmt(row.block.size) }) }}
        </span>
      </li>

      <li
        v-else
        class="py-2 pr-3 text-xs text-fg-subtle"
        :style="{ paddingLeft: mobilePad(row.depth) }"
      >
        {{ t('prefix.free.truncated') }}
      </li>
    </template>
  </ul>

  <!-- Desktop: table. -->
  <table v-else class="w-full text-sm border-collapse">
    <thead>
      <tr class="border-b border-border-strong text-left">
        <th
          v-for="c in columns"
          :key="c"
          scope="col"
          :class="['nf-legend px-3 py-2', c === 'free' && 'text-right']"
        >
          {{ t(`prefix.columns.${c}`) }}
        </th>
      </tr>
    </thead>
    <tbody>
      <template v-for="row in rows" :key="row.key">
        <tr
          v-if="row.kind === 'prefix'"
          :class="[
            'border-b border-border transition-colors duration-150 ease-soft',
            row.node.synthetic
              ? 'cursor-default bg-muted/30'
              : ['cursor-pointer hover:bg-surface-hover', nearlyFull(row.node) && 'bg-danger/5'],
          ]"
          @click="row.node.synthetic ? null : emit('open', row.node.id)"
        >
          <td class="px-3 py-1.5">
            <div
              class="flex items-center gap-2 min-w-0"
              :style="{ paddingLeft: `${row.depth * INDENT_REM}rem` }"
            >
              <button
                v-if="row.expandable"
                type="button"
                class="w-5 h-5 flex items-center justify-center rounded bg-surface border border-border text-fg-muted hover:text-fg hover:border-border-strong shrink-0"
                :aria-label="toggleLabel(row)"
                :aria-expanded="row.expanded"
                @click.stop="emit('toggle', row.node.id)"
              >
                <ChevronDown v-if="row.expanded" class="w-3.5 h-3.5" />
                <ChevronRight v-else class="w-3.5 h-3.5" />
              </button>
              <span v-else class="w-5 shrink-0" aria-hidden="true" />
              <span
                v-if="row.node.synthetic"
                class="font-mono text-base italic text-fg-muted truncate"
              >
                {{ row.node.cidr }}
              </span>
              <RouterLink
                v-else
                :to="`/subnets/${row.node.id}`"
                class="font-mono text-base font-medium text-fg hover:underline truncate"
                @click.stop
              >
                {{ row.node.cidr }}
              </RouterLink>
              <Badge v-if="row.node.synthetic" tone="neutral" class="shrink-0">
                {{ t('subnet.tree.autoGroup') }}
              </Badge>
            </div>
          </td>
          <td class="px-3 py-1.5 font-mono text-xs text-fg-muted">
            {{ row.node.synthetic ? '—' : siteCode(row.node) }}
          </td>
          <td class="px-3 py-1.5">
            <VlanBadge v-if="!row.node.synthetic && vlanOf(row.node)" :vlan="vlanOf(row.node)!" />
            <span v-else class="text-fg-subtle">—</span>
          </td>
          <td class="px-3 py-1.5">
            <UsageBar
              :used="prefixUsage(row.node).used"
              :carved="prefixUsage(row.node).carved"
              :total="prefixUsage(row.node).total"
            />
          </td>
          <td
            :class="[
              'px-3 py-1.5 text-right tabular-nums',
              nearlyFull(row.node) ? 'text-danger font-medium' : 'text-fg-muted',
            ]"
          >
            {{ fmt(prefixFree(row.node)) }}
          </td>
          <td class="px-3 py-1.5">
            <span v-if="!row.node.synthetic" class="flex flex-wrap gap-1">
              <Badge v-for="tag in prefixTags(row.node)" :key="tag.kind" :tone="tagTone(tag)">
                {{ tagLabel(tag) }}
              </Badge>
            </span>
          </td>
          <td class="px-3 py-1.5 text-xs text-fg-subtle max-w-64 truncate">
            {{ row.node.synthetic ? '' : row.node.description }}
          </td>
        </tr>

        <tr v-else-if="row.kind === 'free'" class="border-b border-border bg-success/5">
          <td colspan="7" class="px-3 py-1.5">
            <div
              class="flex items-center gap-3 min-w-0"
              :style="{ paddingLeft: `${row.depth * INDENT_REM + 1.75}rem` }"
            >
              <span class="font-mono text-base text-fg shrink-0">{{ row.block.cidr }}</span>
              <span class="text-xs font-medium text-success shrink-0">
                {{ t('prefix.free.label') }}
              </span>
              <span class="text-xs text-fg-muted truncate">{{ freeText(row) }}</span>
              <button
                v-if="canCreate"
                type="button"
                class="ml-auto shrink-0 text-xs font-medium text-primary-700 dark:text-primary-300 hover:underline"
                @click="emit('create-here', row.block, row.parent)"
              >
                {{ t('prefix.free.createHere') }}
              </button>
            </div>
          </td>
        </tr>

        <tr v-else class="border-b border-border">
          <td
            colspan="7"
            class="px-3 py-1.5 text-xs text-fg-subtle"
            :style="{ paddingLeft: `${row.depth * INDENT_REM + 2.5}rem` }"
          >
            {{ t('prefix.free.truncated') }}
          </td>
        </tr>
      </template>
    </tbody>
  </table>
</template>
