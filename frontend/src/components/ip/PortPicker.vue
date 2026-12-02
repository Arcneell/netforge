<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { portsApi, switchesApi, fetchAllPages } from '@/api'
import type { PortOccupancy, Switch } from '@/api'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import Button from '@/components/ui/Button.vue'
import Select from '@/components/ui/Select.vue'
import { useApiErrorMessage } from '@/composables/useApiErrorMessage'

const props = withDefaults(
  defineProps<{
    modelValue: number | null
    /** Address shown in the "unplug X and plug <ip>" confirmation. */
    ipLabel: string
    /** Switch of the current port, so its ports are listed right away. */
    initialSwitchId?: number | null
    /** The IP being edited: its own port is not "occupied by someone else". */
    selfIpId?: number | null
  }>(),
  { initialSwitchId: null, selfIpId: null },
)

const emit = defineEmits<{
  (e: 'update:modelValue', v: number | null): void
  (e: 'update:move', v: boolean): void
}>()

const { t } = useI18n()
const { notify } = useApiErrorMessage()

const switches = ref<Switch[]>([])
const switchId = ref<number>(props.initialSwitchId ?? 0)
const occupancy = ref<PortOccupancy[]>([])
const pending = ref<PortOccupancy | null>(null)
let token = 0

function occupantOf(p: PortOccupancy) {
  const o = p.occupant
  if (!o) return null
  return o.kind === 'ip' && o.id === props.selfIpId ? null : o
}

const switchOptions = computed(() => [
  { value: 0, label: t('ip.form.selectSwitch') },
  ...switches.value.map((s) => ({ value: s.id, label: s.name })),
])

// Free ports first, then occupied ones; each group keeps port-number order.
const sorted = computed(() => {
  const byNumber = (a: PortOccupancy, b: PortOccupancy) => a.number - b.number
  const free = occupancy.value.filter((p) => !occupantOf(p)).sort(byNumber)
  const taken = occupancy.value.filter((p) => occupantOf(p)).sort(byNumber)
  return [...free, ...taken]
})

const portOptions = computed(() => [
  ...sorted.value.map((p) => {
    const o = occupantOf(p)
    return {
      value: p.port_id,
      label: o
        ? t('ip.form.portOccupied', { n: p.number, who: o.label })
        : t('ip.form.portFree', { n: p.number }),
    }
  }),
])

async function loadOccupancy(id: number): Promise<void> {
  const mine = ++token
  if (!id) {
    occupancy.value = []
    return
  }
  try {
    const rows = await portsApi.portOccupancy(id)
    if (mine === token) occupancy.value = rows
  } catch (e) {
    if (mine === token) notify(e)
  }
}

watch(switchId, (id) => {
  // The chosen port belongs to the previous switch: drop it (also covers a
  // pending move). The prefill from `initialSwitchId` never goes through here.
  emit('update:modelValue', null)
  emit('update:move', false)
  void loadOccupancy(id)
})

onMounted(async () => {
  try {
    switches.value = await fetchAllPages((p) => switchesApi.list(p))
  } catch (e) {
    notify(e)
  }
  if (switchId.value) void loadOccupancy(switchId.value)
})

function onPick(portId: number): void {
  const row = occupancy.value.find((p) => p.port_id === portId)
  if (!row) return
  if (occupantOf(row)) {
    pending.value = row
    return
  }
  emit('update:modelValue', portId)
  emit('update:move', false)
}

function confirmMove(): void {
  if (!pending.value) return
  emit('update:modelValue', pending.value.port_id)
  emit('update:move', true)
  pending.value = null
}

function unplug(): void {
  emit('update:modelValue', null)
  emit('update:move', false)
}
</script>

<template>
  <div class="space-y-2">
    <Select
      :model-value="switchId"
      :options="switchOptions"
      :aria-label="t('ip.form.switch')"
      @update:model-value="(v) => (switchId = Number(v))"
    />
    <Select
      v-if="switchId"
      :model-value="modelValue ?? 0"
      :options="portOptions"
      :placeholder="t('ip.form.selectPort')"
      :aria-label="t('ip.form.port')"
      @update:model-value="(v) => onPick(Number(v))"
    />
    <Button v-if="modelValue !== null" variant="secondary" size="sm" @click="unplug">
      {{ t('ip.form.unplug') }}
    </Button>

    <ConfirmDialog
      :open="pending !== null"
      :title="
        t('ip.form.moveTitle', { occupant: pending?.occupant?.label ?? '', ip: props.ipLabel })
      "
      :confirm-label="t('ip.form.moveConfirm')"
      @confirm="confirmMove"
      @cancel="pending = null"
    />
  </div>
</template>
