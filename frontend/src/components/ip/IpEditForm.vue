<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ApiError, devicesApi, fetchAllPages, ipsApi, subnetsApi } from '@/api'
import type { Device, IpContext, IpCreate, IpStatus, IpUpdate, Subnet } from '@/api'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import PortPicker from '@/components/ip/PortPicker.vue'
import FormField from '@/components/ui/FormField.vue'
import Input from '@/components/ui/Input.vue'
import Segmented from '@/components/ui/Segmented.vue'
import Select from '@/components/ui/Select.vue'
import Textarea from '@/components/ui/Textarea.vue'
import { useApiErrorMessage } from '@/composables/useApiErrorMessage'
import { useIpPanel, type IpCreateRequest } from '@/composables/useIpPanel'
import { useToast } from '@/composables/useToast'
import { isValidMac, normalizeMac } from '@/utils/mac'

const props = defineProps<{
  mode: 'edit' | 'create'
  ctx?: IpContext | null
  request?: IpCreateRequest | null
}>()
const emit = defineEmits<{ (e: 'saved'): void }>()

const { t } = useI18n()
const { notify } = useApiErrorMessage()
const { success } = useToast()
const { openIp, close, notifyChanged } = useIpPanel()

const isEdit = computed(() => props.mode === 'edit')
const original = computed(() => props.ctx?.ip ?? null)
const currentPort = computed(() => props.ctx?.ports.find((p) => p.via === 'ip') ?? null)

const form = reactive({
  subnetId: ((isEdit.value ? original.value?.subnet_id : props.request?.subnetId) ?? null) as
    number | null,
  address: (isEdit.value ? original.value?.address : props.request?.address) ?? '',
  status: (original.value?.status ?? 'reserved') as IpStatus,
  hostname: original.value?.hostname ?? '',
  mac: original.value?.mac ?? '',
  deviceId: (original.value?.device_id ?? null) as number | null,
  description: original.value?.description ?? '',
  portId: (currentPort.value?.port_id ?? null) as number | null,
  move: false,
})
const originalPortId = currentPort.value?.port_id ?? null

const addressError = ref<string | null>(null)
const saving = ref(false)
const devices = ref<Device[]>([])
const subnets = ref<Subnet[]>([])
const moveOccupant = ref<string | null>(null)
const releaseOpen = ref(false)
const releasing = ref(false)

const addressLabel = computed(() => form.address || original.value?.address || '')

const macInvalid = computed(
  () => form.mac.trim() !== '' && !isValidMac(normalizeMac(form.mac.trim())),
)
const canSave = computed(
  () =>
    !saving.value &&
    !macInvalid.value &&
    (isEdit.value || (form.subnetId !== null && form.address.trim() !== '')),
)

const statusOptions = computed(() => [
  { value: 'assigned' as IpStatus, label: t('ip.status.assigned') },
  { value: 'reserved' as IpStatus, label: t('ip.status.reserved') },
  { value: 'dhcp' as IpStatus, label: t('ip.status.dhcp') },
])
const deviceOptions = computed(() => [
  { value: 0, label: t('common.none') },
  ...devices.value.map((d) => ({ value: d.id, label: d.name })),
])
const subnetOptions = computed(() => subnets.value.map((s) => ({ value: s.id, label: s.cidr })))
const subnetCidr = computed(() => subnets.value.find((s) => s.id === form.subnetId)?.cidr ?? '')

async function fillNextFree(): Promise<void> {
  if (isEdit.value || form.subnetId === null || form.address.trim() !== '') return
  addressError.value = null
  try {
    form.address = (await subnetsApi.nextFree(form.subnetId)).address
  } catch (e) {
    if (e instanceof ApiError && e.code === 'SUBNET_FULL') {
      addressError.value = t('ip.form.subnetFull')
    } else {
      notify(e)
    }
  }
}

async function onSubnet(id: number): Promise<void> {
  form.subnetId = id
  await fillNextFree()
}

onMounted(async () => {
  // Kick off next-free right away: it only needs the subnet id, not the lists.
  const free = fillNextFree()
  try {
    devices.value = await fetchAllPages((p) => devicesApi.list(p))
    if (!isEdit.value) subnets.value = await fetchAllPages((p) => subnetsApi.list(p))
  } catch (e) {
    notify(e)
  }
  await free
})

function normalizeMacField(): void {
  if (form.mac.trim()) form.mac = normalizeMac(form.mac.trim())
}

const nul = (s: string): string | null => s.trim() || null

async function submit(forceMove = false): Promise<void> {
  if (!canSave.value) return
  saving.value = true
  addressError.value = null
  const move = forceMove || form.move
  const mac = form.mac.trim() ? normalizeMac(form.mac.trim()) : null
  try {
    if (isEdit.value) {
      const o = original.value!
      const body: IpUpdate = {}
      if (form.status !== o.status) body.status = form.status
      if (nul(form.hostname) !== (o.hostname ?? null)) body.hostname = nul(form.hostname)
      if (mac !== (o.mac ?? null)) body.mac = mac
      if (form.deviceId !== (o.device_id ?? null)) body.device_id = form.deviceId
      if (nul(form.description) !== (o.description ?? null)) {
        body.description = nul(form.description)
      }
      if (form.portId !== originalPortId) {
        body.connected_port_id = form.portId
        if (move) body.move_port_occupant = true
      }
      await ipsApi.update(o.id, body)
      notifyChanged()
      success(t('common.success'))
      emit('saved')
    } else {
      const body: IpCreate = {
        subnet_id: form.subnetId!,
        address: form.address.trim(),
        status: form.status,
        hostname: nul(form.hostname),
        mac,
        device_id: form.deviceId,
        description: nul(form.description),
      }
      if (form.portId !== null) {
        body.connected_port_id = form.portId
        if (move) body.move_port_occupant = true
      }
      const created = await ipsApi.create(body)
      notifyChanged()
      success(t('common.success'))
      await openIp(created.id)
    }
  } catch (e) {
    if (e instanceof ApiError && e.code === 'PORT_OCCUPIED') {
      const occ = (e.details as { occupant?: { label?: string } } | undefined)?.occupant
      moveOccupant.value = occ?.label ?? ''
    } else if (e instanceof ApiError && e.code === 'DUPLICATE_IP') {
      addressError.value = t('ip.form.duplicate')
    } else if (e instanceof ApiError && e.code === 'IP_NOT_IN_SUBNET') {
      addressError.value = t('ip.form.notInSubnet')
    } else if (e instanceof ApiError && e.code === 'SUBNET_FULL') {
      addressError.value = t('ip.form.subnetFull')
    } else {
      notify(e)
    }
  } finally {
    saving.value = false
  }
}

function confirmMoveOnSave(): void {
  moveOccupant.value = null
  form.move = true
  void submit(true)
}

async function release(): Promise<void> {
  if (!original.value || releasing.value) return
  releasing.value = true
  try {
    await ipsApi.delete(original.value.id)
    releaseOpen.value = false
    success(t('common.success'))
    // Close first: bumping the version while ?ip= still points at the deleted
    // row would trigger a reload that 404s.
    await close()
    notifyChanged()
  } catch (e) {
    notify(e)
  } finally {
    releasing.value = false
  }
}

defineExpose({
  canSave,
  saving,
  submit: () => submit(),
  askRelease: () => {
    releaseOpen.value = true
  },
})
</script>

<template>
  <form class="space-y-4 pt-2" data-testid="ip-edit-form" @submit.prevent="submit()">
    <template v-if="!isEdit">
      <FormField :label="t('ip.form.prefix')" required>
        <template #default="{ id }">
          <p v-if="request?.subnetId != null" :id="id" class="font-mono text-sm py-1.5">
            {{ subnetCidr }}
          </p>
          <Select
            v-else
            :id="id"
            :model-value="form.subnetId ?? 0"
            :options="subnetOptions"
            :placeholder="t('ip.form.selectPrefix')"
            @update:model-value="(v) => onSubnet(Number(v))"
          />
        </template>
      </FormField>
      <FormField :label="t('ip.fields.address')" :error="addressError" required>
        <template #default="{ id, invalid }">
          <Input
            :id="id"
            v-model="form.address"
            :invalid="invalid"
            class="font-mono max-md:text-base"
            autocomplete="off"
            placeholder="10.0.30.42"
          />
        </template>
      </FormField>
    </template>
    <p v-else-if="addressError" class="text-sm text-danger" role="alert">{{ addressError }}</p>

    <div class="space-y-1.5">
      <span class="text-base font-medium text-fg">{{ t('ip.fields.status') }}</span>
      <div class="[&_.nf-segmented-item]:min-h-11 md:[&_.nf-segmented-item]:min-h-7">
        <Segmented
          v-model="form.status"
          :options="statusOptions"
          :aria-label="t('ip.fields.status')"
        />
      </div>
    </div>

    <FormField :label="t('ip.panel.machine')">
      <template #default="{ id }">
        <Input
          :id="id"
          v-model="form.hostname"
          class="max-md:text-base"
          autocomplete="off"
          placeholder="srv-app-01"
        />
      </template>
    </FormField>

    <FormField
      :label="t('ip.fields.mac')"
      :error="macInvalid ? t('common.validation.invalidMac') : null"
    >
      <template #default="{ id, invalid }">
        <Input
          :id="id"
          v-model="form.mac"
          :invalid="invalid"
          class="font-mono max-md:text-base"
          autocomplete="off"
          placeholder="aa:bb:cc:dd:ee:ff"
          @blur="normalizeMacField"
        />
      </template>
    </FormField>

    <FormField :label="t('ip.fields.device')">
      <template #default="{ id }">
        <Select
          :id="id"
          :model-value="form.deviceId ?? 0"
          :options="deviceOptions"
          @update:model-value="(v) => (form.deviceId = Number(v) === 0 ? null : Number(v))"
        />
      </template>
    </FormField>

    <FormField :label="t('ip.fields.description')">
      <template #default="{ id }">
        <Textarea :id="id" v-model="form.description" :rows="2" class="max-md:text-base" />
      </template>
    </FormField>

    <div class="space-y-1.5">
      <span class="text-base font-medium text-fg">{{ t('ip.form.connectedTo') }}</span>
      <PortPicker
        v-model="form.portId"
        :ip-label="addressLabel"
        :initial-switch-id="currentPort?.switch_id ?? null"
        :self-ip-id="original?.id ?? null"
        @update:move="(v) => (form.move = v)"
      />
    </div>

    <ConfirmDialog
      :open="moveOccupant !== null"
      :title="t('ip.form.moveTitle', { occupant: moveOccupant ?? '', ip: addressLabel })"
      :confirm-label="t('ip.form.moveConfirm')"
      @confirm="confirmMoveOnSave"
      @cancel="moveOccupant = null"
    />
    <ConfirmDialog
      :open="releaseOpen"
      :title="t('ip.form.releaseTitle', { address: addressLabel })"
      :message="t('ip.form.releaseMessage')"
      :confirm-label="t('ip.form.release')"
      variant="danger"
      :loading="releasing"
      @confirm="release"
      @cancel="releaseOpen = false"
    />
  </form>
</template>
