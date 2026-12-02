import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { useFocusTrap } from './useFocusTrap'

enableAutoUnmount(afterEach)

// jsdom has no layout: offsetParent is always null, so fake visibility.
const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent')
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
    configurable: true,
    get() {
      return document.body
    },
  })
})
afterEach(() => {
  if (original) Object.defineProperty(HTMLElement.prototype, 'offsetParent', original)
})

function mountTrap() {
  const active = ref(false)
  const Comp = defineComponent({
    setup() {
      const el = ref<HTMLElement | null>(null)
      useFocusTrap(el, active)
      return () =>
        h('div', [
          h('button', { id: 'opener' }, 'opener'),
          h('div', { ref: el, tabindex: -1 }, [
            h('button', { id: 'first' }, 'a'),
            h('button', { id: 'last' }, 'b'),
          ]),
        ])
    },
  })
  mount(Comp, { attachTo: document.body })
  return { active }
}

function tab(shiftKey = false) {
  const e = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, cancelable: true })
  window.dispatchEvent(e)
  return e
}

describe('useFocusTrap', () => {
  it('Tab on last goes to first, Shift+Tab on first goes to last', async () => {
    const { active } = mountTrap()
    active.value = true
    await nextTick()
    const first = document.getElementById('first')!
    const last = document.getElementById('last')!
    last.focus()
    expect(tab().defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(first)
    expect(tab(true).defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(last)
  })

  it('restores focus to the previously focused element on deactivate', async () => {
    const { active } = mountTrap()
    const opener = document.getElementById('opener')!
    opener.focus()
    active.value = true
    await nextTick()
    document.getElementById('last')!.focus()
    active.value = false
    await nextTick()
    await Promise.resolve()
    expect(document.activeElement).toBe(opener)
  })
})
