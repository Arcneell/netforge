import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { __resetBreakpointForTests, useBreakpoint } from './useBreakpoint'

type Listener = (e: { matches: boolean }) => void

function stubMatchMedia(initial: Record<string, boolean> = {}) {
  const state = new Map<string, { matches: boolean; listeners: Set<Listener> }>()
  const add = vi.fn((q: string, l: Listener) => state.get(q)!.listeners.add(l))
  const remove = vi.fn((q: string, l: Listener) => state.get(q)!.listeners.delete(l))
  vi.stubGlobal(
    'matchMedia',
    vi.fn((q: string) => {
      if (!state.has(q)) state.set(q, { matches: initial[q] ?? false, listeners: new Set() })
      const s = state.get(q)!
      return {
        get matches() {
          return s.matches
        },
        media: q,
        addEventListener: (_: string, l: Listener) => add(q, l),
        removeEventListener: (_: string, l: Listener) => remove(q, l),
      }
    }),
  )
  return {
    add,
    remove,
    set(q: string, matches: boolean) {
      const s = state.get(q)!
      s.matches = matches
      s.listeners.forEach((l) => l({ matches }))
    },
  }
}

const MOBILE = '(max-width: 767.98px)'
const WIDE = '(min-width: 1280px)'

function makeComp(out: { value?: ReturnType<typeof useBreakpoint> }) {
  return defineComponent({
    setup() {
      out.value = useBreakpoint()
      return () => h('div')
    },
  })
}

enableAutoUnmount(afterEach)

afterEach(() => {
  __resetBreakpointForTests()
  vi.unstubAllGlobals()
})

describe('useBreakpoint', () => {
  it('initial value follows matches', () => {
    stubMatchMedia({ [MOBILE]: true, [WIDE]: false })
    const out: { value?: ReturnType<typeof useBreakpoint> } = {}
    const w = mount(makeComp(out))
    expect(out.value!.isMobile.value).toBe(true)
    expect(out.value!.isWide.value).toBe(false)
    w.unmount()
  })

  it('flips on change events', () => {
    const mm = stubMatchMedia()
    const out: { value?: ReturnType<typeof useBreakpoint> } = {}
    const w = mount(makeComp(out))
    expect(out.value!.isMobile.value).toBe(false)
    mm.set(MOBILE, true)
    expect(out.value!.isMobile.value).toBe(true)
    mm.set(WIDE, true)
    expect(out.value!.isWide.value).toBe(true)
    w.unmount()
  })

  it('shares one listener per query and removes it after the last unmount', () => {
    const mm = stubMatchMedia()
    const a = mount(makeComp({}))
    const b = mount(makeComp({}))
    expect(mm.add).toHaveBeenCalledTimes(2) // one per query, not per consumer
    a.unmount()
    expect(mm.remove).not.toHaveBeenCalled()
    b.unmount()
    expect(mm.remove).toHaveBeenCalledTimes(2)
  })

  it('is false when matchMedia is missing', () => {
    vi.stubGlobal('matchMedia', undefined)
    const out: { value?: ReturnType<typeof useBreakpoint> } = {}
    const w = mount(makeComp(out))
    expect(out.value!.isMobile.value).toBe(false)
    expect(out.value!.isWide.value).toBe(false)
    w.unmount()
  })

  it('isolation: a test that never unmounts does not leak into the next (A)', () => {
    stubMatchMedia({ [MOBILE]: true })
    const out: { value?: ReturnType<typeof useBreakpoint> } = {}
    mount(makeComp(out)) // deliberately not unmounted
    expect(out.value!.isMobile.value).toBe(true)
  })

  it('isolation: next test sees its own stub (B)', () => {
    stubMatchMedia({ [MOBILE]: false })
    const out: { value?: ReturnType<typeof useBreakpoint> } = {}
    mount(makeComp(out))
    expect(out.value!.isMobile.value).toBe(false)
  })
})
