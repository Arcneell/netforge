import { onMounted, onUnmounted, watch, type Ref } from 'vue'

// CSS selector for elements that participate in the tab order. Intentionally
// loose so we don't have to list every form control type.
const FOCUSABLE_SELECTOR =
  'a[href], area[href], input:not([disabled]):not([type="hidden"]), select:not([disabled]),' +
  ' textarea:not([disabled]), button:not([disabled]), iframe, object, embed,' +
  ' [tabindex]:not([tabindex="-1"]), [contenteditable="true"]'

/**
 * Keyboard focus trap for dialogs: remembers the previously focused element,
 * moves focus inside when `active` turns true, cycles Tab / Shift+Tab within
 * `container`, and restores focus to the opener when `active` turns false.
 *
 * `canHandle` lets stacked dialogs gate the Tab handling (only the topmost
 * one traps); it defaults to always true.
 */
export function useFocusTrap(
  container: Ref<HTMLElement | null>,
  active: Ref<boolean>,
  canHandle: () => boolean = () => true,
): void {
  let previouslyFocused: HTMLElement | null = null

  function focusables(): HTMLElement[] {
    const root = container.value
    if (!root) return []
    return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
      // Visible-only: `offsetParent` is null when the element (or a parent)
      // is `display: none`. `aria-hidden` regions are dropped too.
      (el) => el.offsetParent !== null && el.getAttribute('aria-hidden') !== 'true',
    )
  }

  function onKey(e: KeyboardEvent) {
    if (!active.value || e.key !== 'Tab' || !canHandle()) return
    const els = focusables()
    if (els.length === 0) {
      e.preventDefault()
      container.value?.focus()
      return
    }
    const first = els[0]
    const last = els[els.length - 1]
    const current = document.activeElement as HTMLElement | null
    if (e.shiftKey && (current === first || !container.value?.contains(current))) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && current === last) {
      e.preventDefault()
      first.focus()
    }
  }

  onMounted(() => window.addEventListener('keydown', onKey))
  onUnmounted(() => window.removeEventListener('keydown', onKey))

  watch(
    active,
    (isActive, prev) => {
      if (isActive) {
        previouslyFocused = document.activeElement as HTMLElement | null
        requestAnimationFrame(() => {
          // First focusable (so the user can type immediately), else the
          // container itself for pure-message dialogs.
          const els = focusables()
          if (els.length > 0) els[0].focus()
          else container.value?.focus()
        })
      } else if (prev) {
        // Only on a real active -> inactive transition.
        const target = previouslyFocused
        previouslyFocused = null
        queueMicrotask(() => target?.focus?.())
      }
    },
    { immediate: true },
  )
}
