import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import SidePanel from './SidePanel.vue'
import { __resetBreakpointForTests } from '@/composables/useBreakpoint'
import { pushModal, popModal } from '@/composables/useModalStack'

const MOBILE = '(max-width: 767.98px)'

type Listener = (e: { matches: boolean }) => void

function stubMatchMedia(mobile: boolean) {
  const state = new Map<string, { matches: boolean; listeners: Set<Listener> }>()
  vi.stubGlobal(
    'matchMedia',
    vi.fn((q: string) => {
      if (!state.has(q)) {
        state.set(q, { matches: q === MOBILE ? mobile : false, listeners: new Set() })
      }
      const s = state.get(q)!
      return {
        get matches() {
          return s.matches
        },
        media: q,
        addEventListener: (_: string, l: Listener) => s.listeners.add(l),
        removeEventListener: (_: string, l: Listener) => s.listeners.delete(l),
      }
    }),
  )
  return {
    setMobile(matches: boolean) {
      const s = state.get(MOBILE)!
      s.matches = matches
      s.listeners.forEach((l) => l({ matches }))
    },
  }
}

enableAutoUnmount(afterEach)
afterEach(() => {
  __resetBreakpointForTests()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

function mountPanel(mobile = false, open = true) {
  const mq = stubMatchMedia(mobile)
  const w = mount(SidePanel, {
    props: { open, title: 'Panel title', legend: 'IP' },
    slots: { default: '<p id="body">hello</p>', footer: '<button>Save</button>' },
    attachTo: document.body,
    global: { mocks: { $t: (k: string) => k } },
  })
  return { w, mq }
}

function touch(el: Element, type: string, y: number) {
  const e = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(e, 'touches', {
    value: type === 'touchend' || type === 'touchcancel' ? [] : [{ clientY: y }],
  })
  Object.defineProperty(e, 'changedTouches', { value: [{ clientY: y }] })
  el.dispatchEvent(e)
}

describe('SidePanel', () => {
  it('footer pads for the bottom safe area on mobile', () => {
    mountPanel()
    const footer = document.body.querySelector('footer')!
    expect(footer.classList).toContain('max-md:pb-[calc(0.75rem+env(safe-area-inset-bottom))]')
  })

  it('renders nothing when closed', () => {
    mountPanel(false, false)
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
  })

  it('renders an accessible dialog with title when open', () => {
    mountPanel()
    const dlg = document.body.querySelector('[role="dialog"]')!
    expect(dlg.getAttribute('aria-modal')).toBe('true')
    const labelId = dlg.getAttribute('aria-labelledby')!
    expect(document.getElementById(labelId)!.textContent).toContain('Panel title')
  })

  it('Esc emits close', () => {
    const { w } = mountPanel()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('Esc does not emit close when another modal is on top', () => {
    const { w } = mountPanel()
    const other = Symbol('other')
    pushModal(other)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    popModal(other)
    expect(w.emitted('close')).toBeUndefined()
  })

  it('scrim click emits close', async () => {
    const { w } = mountPanel()
    document.body.querySelector<HTMLElement>('[data-testid="panel-scrim"]')!.click()
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('close button emits close', () => {
    const { w } = mountPanel()
    document.body.querySelector<HTMLElement>('[data-testid="panel-close"]')!.click()
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('uses drawer on desktop and sheet on mobile', () => {
    mountPanel(false)
    expect(document.body.querySelector('[data-presentation="drawer"]')).not.toBeNull()
    document.body.innerHTML = ''
    __resetBreakpointForTests()
    mountPanel(true)
    expect(document.body.querySelector('[data-presentation="sheet"]')).not.toBeNull()
  })

  it('keeps slot content mounted when the breakpoint flips while open', async () => {
    const { w, mq } = mountPanel(false)
    const before = document.getElementById('body')
    mq.setMobile(true)
    await nextTick()
    expect(document.body.querySelector('[data-presentation="sheet"]')).not.toBeNull()
    expect(document.getElementById('body')).toBe(before)
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull()
    expect(w.emitted('close')).toBeUndefined()
  })

  it('swipe down more than 80px on the handle closes, 40px does not', () => {
    const { w } = mountPanel(true)
    const handle = document.body.querySelector('[data-testid="panel-handle"]')!
    touch(handle, 'touchstart', 100)
    touch(handle, 'touchmove', 140)
    touch(handle, 'touchend', 140)
    expect(w.emitted('close')).toBeUndefined()
    touch(handle, 'touchstart', 100)
    touch(handle, 'touchmove', 200)
    touch(handle, 'touchend', 200)
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('touchcancel after a long drag does not close the sheet', () => {
    const { w } = mountPanel(true)
    const handle = document.body.querySelector('[data-testid="panel-handle"]')!
    touch(handle, 'touchstart', 100)
    touch(handle, 'touchmove', 200)
    touch(handle, 'touchcancel', 200)
    expect(w.emitted('close')).toBeUndefined()
  })

  it('locks body scroll while open', () => {
    mountPanel()
    expect(document.body.style.overflow).toBe('hidden')
  })
})
