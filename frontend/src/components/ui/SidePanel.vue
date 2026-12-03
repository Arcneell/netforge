<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, toRef, useId, watch } from 'vue'
import { X } from '@lucide/vue'

import { useBreakpoint } from '@/composables/useBreakpoint'
import { useFocusTrap } from '@/composables/useFocusTrap'
import { useScrollLock } from '@/composables/useScrollLock'
import { pushModal, popModal, isTopmostModal } from '@/composables/useModalStack'

const props = defineProps<{
  open: boolean
  title: string
  /** Small `.nf-legend` line above the title. */
  legend?: string
}>()

const emit = defineEmits<{ (e: 'close'): void }>()

const SWIPE_CLOSE_PX = 80

const { isMobile } = useBreakpoint()
const panelRef = ref<HTMLElement | null>(null)
const titleId = useId()
const stackId = Symbol('side-panel')
const open = toRef(props, 'open')

useScrollLock(open)
useFocusTrap(panelRef, open, () => isTopmostModal(stackId))

function onKey(e: KeyboardEvent) {
  if (!props.open || !isTopmostModal(stackId)) return
  if (e.key === 'Escape') {
    e.stopPropagation()
    emit('close')
  }
}

onMounted(() => window.addEventListener('keydown', onKey))
onUnmounted(() => {
  window.removeEventListener('keydown', onKey)
  popModal(stackId)
})

watch(
  open,
  (isOpen) => {
    if (isOpen) pushModal(stackId)
    else popModal(stackId)
  },
  { immediate: true },
)

// Swipe-down-to-close on the handle/header (bottom sheet only).
let startY: number | null = null
const dragY = ref(0)

function onTouchStart(e: TouchEvent) {
  if (!isMobile.value) return
  startY = e.touches[0]?.clientY ?? null
  dragY.value = 0
}

function onTouchMove(e: TouchEvent) {
  if (startY === null) return
  dragY.value = Math.max(0, (e.touches[0]?.clientY ?? startY) - startY)
}

function onTouchEnd() {
  if (startY === null) return
  const dy = dragY.value
  startY = null
  dragY.value = 0
  if (dy > SWIPE_CLOSE_PX) emit('close')
}

function onTouchCancel() {
  startY = null
  dragY.value = 0
}

const dragStyle = computed(() =>
  isMobile.value && dragY.value > 0 ? { transform: `translateY(${dragY.value}px)` } : undefined,
)
</script>

<template>
  <Teleport to="body">
    <Transition name="nf-panel">
      <div
        v-if="open"
        class="fixed inset-0 z-50"
        :data-presentation="isMobile ? 'sheet' : 'drawer'"
      >
        <div
          class="nf-panel-scrim absolute inset-0 bg-plate/70"
          data-testid="panel-scrim"
          @click="emit('close')"
        />
        <div
          ref="panelRef"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="titleId"
          tabindex="-1"
          :style="dragStyle"
          :class="[
            'nf-panel absolute flex flex-col bg-plate text-plate-fg shadow-xl focus:outline-clear',
            isMobile
              ? 'inset-x-0 bottom-0 w-full max-h-[90dvh] rounded-t-lg'
              : 'inset-y-0 right-0 h-full w-[min(400px,100vw)] border-l border-border',
          ]"
        >
          <div
            data-testid="panel-handle"
            class="shrink-0 touch-none"
            @touchstart.passive="onTouchStart"
            @touchmove.passive="onTouchMove"
            @touchend="onTouchEnd"
            @touchcancel="onTouchCancel"
          >
            <div v-if="isMobile" class="flex justify-center pt-2" aria-hidden="true">
              <span class="block h-1 w-10 rounded-sm bg-plate-fg/30" />
            </div>
            <header class="flex items-start justify-between gap-4 px-5 pt-4 pb-3">
              <div class="min-w-0">
                <p v-if="legend" class="nf-legend !text-plate-fg-muted">{{ legend }}</p>
                <h2 :id="titleId" class="text-lg font-semibold tracking-[-0.01em] truncate">
                  {{ title }}
                </h2>
              </div>
              <button
                type="button"
                data-testid="panel-close"
                class="-mr-1.5 inline-flex items-center justify-center w-11 h-11 md:w-8 md:h-8 rounded-md text-plate-fg-muted hover:text-plate-fg transition-colors duration-150 ease-soft"
                :aria-label="$t('common.close')"
                @click="emit('close')"
              >
                <X class="w-4 h-4" />
              </button>
            </header>
          </div>
          <div class="flex-1 overflow-y-auto px-5 pb-5">
            <slot />
          </div>
          <footer
            v-if="$slots.footer"
            class="shrink-0 px-5 py-3 max-md:pb-[calc(0.75rem+env(safe-area-inset-bottom))] border-t border-border flex gap-2 [&>*]:flex-1 md:[&>*]:flex-none md:justify-end"
          >
            <slot name="footer" />
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
@media (prefers-reduced-motion: no-preference) {
  .nf-panel-enter-active,
  .nf-panel-leave-active {
    transition: opacity 150ms ease-out;
  }
  .nf-panel-enter-active .nf-panel,
  .nf-panel-leave-active .nf-panel {
    transition: transform 180ms ease-out;
  }
  .nf-panel-enter-from,
  .nf-panel-leave-to {
    opacity: 0;
  }
  [data-presentation='drawer'].nf-panel-enter-from .nf-panel,
  [data-presentation='drawer'].nf-panel-leave-to .nf-panel {
    transform: translateX(100%);
  }
  [data-presentation='sheet'].nf-panel-enter-from .nf-panel,
  [data-presentation='sheet'].nf-panel-leave-to .nf-panel {
    transform: translateY(100%);
  }
}
</style>
