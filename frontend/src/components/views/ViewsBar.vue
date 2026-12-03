<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { X } from '@lucide/vue'
import { useBreakpoint } from '@/composables/useBreakpoint'
import type { SavedView } from '@/composables/useSavedViews'

/**
 * Saved views + filter chips row. Presentational: the page owns the filters
 * (URL query) and the persistence (`useSavedViews`); this only renders and
 * emits. Inactive chips are native selects so mobile gets native pickers.
 */
export interface FilterChip {
  key: string
  label: string
  value: string | null
  valueLabel: string | null
  options: { value: string; label: string }[]
}

const props = defineProps<{
  views: SavedView[]
  activeId: string | null
  counts?: Record<string, number>
  chips: FilterChip[]
  canSave: boolean
}>()

const emit = defineEmits<{
  select: [view: SavedView]
  save: [name: string]
  'remove-view': [id: string]
  'update-filter': [key: string, value: string | null]
}>()

const { t } = useI18n()
const { isMobile } = useBreakpoint()

const touch = computed(() => (isMobile.value ? 'min-h-11' : 'min-h-7'))
const control = computed(
  () =>
    `${touch.value} inline-flex items-center gap-1.5 px-2.5 rounded text-base md:text-sm whitespace-nowrap shrink-0`,
)

const activeUserView = computed(() =>
  props.views.find((v) => v.id === props.activeId && !v.builtIn),
)
const visibleChips = computed(() => props.chips.filter((c) => c.options.length > 0 || c.value))

const saving = ref(false)
const name = ref('')
const nameInput = useTemplateRef<HTMLInputElement>('nameInput')

async function openSave() {
  name.value = ''
  saving.value = true
  await nextTick()
  nameInput.value?.focus()
}

function cancel() {
  saving.value = false
  name.value = ''
}

function confirm() {
  const clean = name.value.trim()
  if (clean === '') return
  emit('save', clean)
  cancel()
}

function onSelect(chip: FilterChip, event: Event) {
  const el = event.target as HTMLSelectElement
  if (el.value === '') return
  emit('update-filter', chip.key, el.value)
  el.value = ''
}
</script>

<template>
  <div
    class="flex items-center gap-2 overflow-x-auto md:overflow-visible md:flex-wrap"
    role="group"
    :aria-label="t('views.ariaLabel')"
  >
    <button
      v-for="view in views"
      :key="view.id"
      type="button"
      :aria-pressed="view.id === activeId"
      :class="[
        control,
        'border font-medium transition-colors duration-150',
        view.id === activeId
          ? 'bg-plate text-plate-fg border-plate'
          : 'border-border-strong bg-surface text-fg-muted hover:text-fg',
      ]"
      @click="emit('select', view)"
    >
      {{ view.name }}
      <span
        v-if="typeof counts?.[view.id] === 'number'"
        :class="[
          'px-1 rounded-sm text-xs tabular-nums',
          view.id === activeId ? 'bg-plate-fg/15 text-plate-fg' : 'bg-muted text-fg-muted',
        ]"
      >
        {{ counts?.[view.id] }}
      </span>
    </button>

    <button
      v-if="activeUserView"
      type="button"
      :aria-label="t('views.deleteView', { name: activeUserView.name })"
      :class="[control, 'text-fg-muted hover:text-danger']"
      @click="emit('remove-view', activeUserView.id)"
    >
      <X class="w-3.5 h-3.5" :stroke-width="1.9" aria-hidden="true" />
    </button>

    <template v-if="canSave">
      <button
        v-if="!saving"
        type="button"
        :class="[control, 'border border-dashed border-border-strong text-fg-muted hover:text-fg']"
        @click="openSave"
      >
        + {{ t('views.save') }}
      </button>
      <span v-else class="inline-flex items-center gap-1.5 shrink-0">
        <input
          ref="nameInput"
          v-model="name"
          type="text"
          maxlength="40"
          class="nf-input"
          :class="touch"
          :aria-label="t('views.nameLabel')"
          @keydown.enter.prevent="confirm"
          @keydown.esc.prevent="cancel"
        />
        <button
          type="button"
          :class="[control, 'bg-plate text-plate-fg font-medium']"
          @click="confirm"
        >
          {{ t('views.saveConfirm') }}
        </button>
        <button type="button" :class="[control, 'text-fg-muted hover:text-fg']" @click="cancel">
          {{ t('common.cancel') }}
        </button>
      </span>
    </template>

    <template v-for="chip in visibleChips" :key="chip.key">
      <span v-if="chip.value" :class="[control, 'border border-primary-600 bg-muted text-fg pr-1']">
        {{ chip.label }} : {{ chip.valueLabel ?? chip.value }}
        <button
          type="button"
          class="inline-flex items-center justify-center rounded-sm text-fg-muted hover:text-fg"
          :class="isMobile ? 'min-h-11 min-w-11' : 'w-5 h-5'"
          :aria-label="t('views.removeFilter', { label: chip.label })"
          @click="emit('update-filter', chip.key, null)"
        >
          <X class="w-3.5 h-3.5" :stroke-width="1.9" aria-hidden="true" />
        </button>
      </span>
      <select
        v-else
        :aria-label="chip.label"
        :class="[control, 'border border-border-strong bg-surface text-fg-muted']"
        @change="onSelect(chip, $event)"
      >
        <option value="" selected>{{ chip.label }}</option>
        <option v-for="o in chip.options" :key="o.value" :value="o.value">{{ o.label }}</option>
      </select>
    </template>
  </div>
</template>
