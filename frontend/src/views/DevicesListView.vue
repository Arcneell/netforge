<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Plus, Pencil, Trash2, Search, X } from '@lucide/vue'
import PageHeader from '@/components/PageHeader.vue'
import DataTable, { type DataTableColumn } from '@/components/DataTable.vue'
import Pagination from '@/components/Pagination.vue'
import Button from '@/components/ui/Button.vue'
import Badge from '@/components/ui/Badge.vue'
import HelpTooltip from '@/components/ui/HelpTooltip.vue'
import Input from '@/components/ui/Input.vue'
import Select from '@/components/ui/Select.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import ViewsBar from '@/components/views/ViewsBar.vue'
import { devicesApi } from '@/api'
import type { Device, DeviceType } from '@/api'
import { useAuth } from '@/composables/useAuth'
import { useToast } from '@/composables/useToast'
import { useApiErrorMessage } from '@/composables/useApiErrorMessage'
import { useQueryFilters } from '@/composables/useQueryFilters'
import { useSiteRoomFilter } from '@/composables/useSiteRoomFilter'
import { useDebounce } from '@/composables/useDebounce'

const { t } = useI18n()
const { isAdmin } = useAuth()
const { success } = useToast()
const { notify } = useApiErrorMessage()
const router = useRouter()

const items = ref<Device[]>([])
const total = ref(0)
const { filters, page, setFilters } = useQueryFilters(['site', 'room', 'type', 'q'] as const)
const { siteId, roomId, chips, updateFilter } = useSiteRoomFilter(filters, setFilters)
const allView = computed(() => [
  { id: 'all', name: t('views.all'), query: {} as Record<string, string>, builtIn: true },
])
const pageSize = 50
const loading = ref(false)
const loadError = ref(false)

const DEVICE_TYPES = [
  'server',
  'desktop',
  'laptop',
  'printer',
  'phone',
  'ap',
  'camera',
  'ups',
  'other',
] as DeviceType[]

// Junk in the URL is ignored: `type` must be a known device type.
const typeFilter = computed<DeviceType | ''>(() => {
  const raw = filters.type.value
  return DEVICE_TYPES.find((tp) => tp === raw) ?? ''
})
const textFilter = computed(() => filters.q.value?.trim() ?? '')

// Search: the input is local, the URL only gets the debounced value.
const query = ref(filters.q.value ?? '')
const debouncedQuery = useDebounce(query, 300)
watch(debouncedQuery, (v) => {
  const next = v.trim() || null
  if (next !== filters.q.value) setFilters({ q: next })
})
watch(
  () => filters.q.value,
  (v) => {
    if ((v ?? '') !== query.value.trim()) {
      query.value = v ?? ''
      debouncedQuery.flush()
    }
  },
)

const deleteTarget = ref<Device | null>(null)
const deleting = ref(false)

// Sequence guard: a stale response from an earlier filter combination
// must NOT overwrite the fresh visible rows. Reproduces by toggling
// filters quickly on a slow backend.
let loadSeq = 0

async function load() {
  const seq = ++loadSeq
  loading.value = true
  loadError.value = false
  try {
    const res = await devicesApi.list({
      page: page.value,
      page_size: pageSize,
      q: textFilter.value || undefined,
      type: typeFilter.value || undefined,
      site_id: siteId.value,
      room_id: roomId.value,
    })
    if (seq !== loadSeq) return
    items.value = res.items
    total.value = res.total
  } catch (err) {
    if (seq !== loadSeq) return
    loadError.value = true
    notify(err)
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

onMounted(load)
watch([textFilter, typeFilter, siteId, roomId, page], load)

const hasActiveFilters = computed(
  () =>
    textFilter.value !== '' ||
    typeFilter.value !== '' ||
    siteId.value !== undefined ||
    roomId.value !== undefined,
)

function clearFilters() {
  query.value = ''
  debouncedQuery.flush()
  setFilters({ q: null, type: null, site: null, room: null })
}

const typeOptions = computed(() => [
  { value: '', label: t('common.all') },
  ...DEVICE_TYPES.map((tp) => ({ value: tp, label: t(`device.types.${tp}`) })),
])

// Create and edit are full pages, not modals — see components/FormPage.vue.
function onNew() {
  router.push({ name: 'device-new' })
}
function onEdit(d: Device) {
  router.push({ name: 'device-edit', params: { id: d.id } })
}
async function confirmDelete() {
  if (!deleteTarget.value) return
  deleting.value = true
  try {
    await devicesApi.delete(deleteTarget.value.id)
    success(t('common.success'))
    deleteTarget.value = null
    load()
  } catch (err) {
    notify(err)
  } finally {
    deleting.value = false
  }
}

// Wrap in computed so column labels follow the i18n locale (otherwise
// the header row stays in the language active when the view mounted).
const columns = computed<DataTableColumn[]>(() => [
  { key: 'name', label: t('device.fields.name') },
  { key: 'type', label: t('device.fields.type'), cellClass: 'w-28' },
  { key: 'vendor', label: t('device.fields.vendor'), hideOnSm: true },
  { key: 'model', label: t('device.fields.model'), hideOnSm: true },
  { key: 'serial', label: t('device.fields.serial'), hideOnSm: true, cellClass: 'font-mono' },
  { key: 'actions', label: t('common.actions'), align: 'right', cellClass: 'w-32' },
])
</script>

<template>
  <div class="px-4 py-8 sm:px-8 max-w-[1400px] mx-auto nf-stagger">
    <PageHeader :title="t('device.labelPlural')" :subtitle="t('device.subtitle')">
      <template #help>
        <HelpTooltip :text="t('device.pageHelp')" placement="bottom" />
      </template>
      <template #actions>
        <Button v-if="isAdmin" variant="primary" @click="onNew">
          <Plus class="w-4 h-4" aria-hidden="true" />
          {{ t('device.new') }}
        </Button>
      </template>
    </PageHeader>

    <ViewsBar
      class="mb-3"
      :views="allView"
      :active-id="hasActiveFilters ? null : 'all'"
      :chips="chips"
      :can-save="false"
      @select="clearFilters"
      @update-filter="updateFilter"
    />

    <!-- Same toolbar shape as the other list pages: search first, then the
         filters, then the result count pushed right. -->
    <div class="nf-toolbar">
      <div class="relative flex-1 min-w-56 max-w-sm">
        <Search
          class="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-subtle pointer-events-none z-10"
          aria-hidden="true"
        />
        <Input
          v-model="query"
          type="search"
          :placeholder="t('common.search')"
          :aria-label="t('common.search')"
          class="pl-9 pr-9"
          autocomplete="off"
          spellcheck="false"
        />
        <button
          v-if="query"
          type="button"
          class="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-6 h-6 max-md:min-h-11 max-md:min-w-11 rounded text-fg-muted hover:bg-surface-hover hover:text-fg transition-colors duration-150 ease-soft"
          :aria-label="t('common.reset')"
          @click="query = ''"
        >
          <X class="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>

      <div class="w-44">
        <Select
          :model-value="typeFilter"
          :options="typeOptions"
          :aria-label="t('device.fields.type')"
          @update:model-value="(v) => setFilters({ type: (v as string) || null })"
        />
      </div>

      <Button v-if="hasActiveFilters" variant="ghost" size="sm" @click="clearFilters">
        <X class="w-3.5 h-3.5" aria-hidden="true" />
        {{ t('common.clearFilters') }}
      </Button>

      <span class="ml-auto text-sm text-fg-muted tabular-nums whitespace-nowrap" aria-live="polite">
        {{ t('common.resultCount', total) }}
      </span>
    </div>

    <DataTable
      :columns="columns"
      :rows="items"
      :loading="loading"
      :error="loadError"
      :empty-title="hasActiveFilters ? t('common.noMatch.title') : t('common.empty.title')"
      :empty-description="
        hasActiveFilters ? t('common.noMatch.description') : t('device.emptyHint')
      "
    >
      <template #empty-action>
        <Button v-if="hasActiveFilters" variant="secondary" @click="clearFilters">
          <X class="w-4 h-4" aria-hidden="true" />
          {{ t('common.clearFilters') }}
        </Button>
        <Button v-else-if="isAdmin" variant="primary" @click="onNew">
          <Plus class="w-4 h-4" aria-hidden="true" />
          {{ t('device.new') }}
        </Button>
      </template>
      <template #cell-name="{ row }">
        <span class="font-medium text-fg">{{ row.name }}</span>
      </template>
      <template #cell-type="{ row }">
        <Badge tone="neutral">{{ t(`device.types.${row.type}`) }}</Badge>
      </template>
      <template #cell-vendor="{ row }">
        <span class="text-fg-muted">{{ row.vendor || '—' }}</span>
      </template>
      <template #cell-model="{ row }">
        <span class="text-fg-muted">{{ row.model || '—' }}</span>
      </template>
      <template #cell-serial="{ row }">
        <span class="text-fg-muted">{{ row.serial || '—' }}</span>
      </template>
      <template #cell-actions="{ row }">
        <div class="flex justify-end gap-1">
          <Button
            variant="ghost"
            size="sm"
            :aria-label="t('common.edit')"
            :disabled="!isAdmin"
            @click.stop="onEdit(row)"
          >
            <Pencil class="w-4 h-4" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            :aria-label="t('common.delete')"
            :disabled="!isAdmin"
            @click.stop="deleteTarget = row"
          >
            <Trash2 class="w-4 h-4 text-danger" aria-hidden="true" />
          </Button>
        </div>
      </template>
      <template #footer>
        <Pagination
          v-if="total > pageSize"
          :page="page"
          :page-size="pageSize"
          :total="total"
          @update:page="(p) => (page = p)"
        />
      </template>
    </DataTable>

    <ConfirmDialog
      :open="!!deleteTarget"
      :title="t('common.confirmDelete.title', { label: deleteTarget?.name ?? '' })"
      :message="t('common.confirmDelete.message')"
      variant="danger"
      :loading="deleting"
      @confirm="confirmDelete"
      @cancel="deleteTarget = null"
    />
  </div>
</template>
