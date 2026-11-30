<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import Select from '@/components/ui/Select.vue'
import type { Room, Site, Vlan } from '@/api'

/**
 * Compact inline filters for the control bar. Filters are server-side, so
 * each change is one request — the models are plain ids the view forwards to
 * `topologyApi.get`. No visible labels: the selects' first option names the
 * dimension ("All sites"), and aria-labels carry it for AT.
 */
const props = defineProps<{
  sites: Site[]
  rooms: Room[]
  vlans: Vlan[]
}>()

const site = defineModel<number>('site', { required: true })
const room = defineModel<number>('room', { required: true })
const vlan = defineModel<number>('vlan', { required: true })
const showDevices = defineModel<boolean>('showDevices', { required: true })

const { t } = useI18n()

const siteOptions = computed(() => [
  { value: 0, label: t('topology.filters.allSites') },
  ...props.sites.map((s) => ({ value: s.id, label: `${s.code} — ${s.name}` })),
])
const roomOptions = computed(() => [
  { value: 0, label: t('topology.filters.allRooms') },
  ...props.rooms
    .filter((r) => !site.value || r.site_id === site.value)
    .map((r) => ({ value: r.id, label: r.code })),
])
const vlanOptions = computed(() => [
  { value: 0, label: t('topology.filters.allVlans') },
  ...props.vlans.map((v) => ({ value: v.id, label: `${v.vlan_id} — ${v.name}` })),
])
</script>

<template>
  <div class="flex flex-wrap items-center gap-2">
    <Select
      v-model="site"
      class="w-40 sm:w-44"
      :options="siteOptions"
      :aria-label="t('site.label')"
    />
    <Select
      v-model="room"
      class="w-36 sm:w-40"
      :options="roomOptions"
      :aria-label="t('room.label')"
    />
    <Select
      v-model="vlan"
      class="w-36 sm:w-40"
      :options="vlanOptions"
      :aria-label="t('vlan.label')"
    />
    <label class="flex items-center gap-2 h-9 px-1 select-none cursor-pointer text-fg">
      <input
        v-model="showDevices"
        type="checkbox"
        class="h-4 w-4 rounded accent-primary-600 cursor-pointer"
      />
      <span class="text-sm whitespace-nowrap">{{ t('topology.filters.showDevices') }}</span>
    </label>
  </div>
</template>
