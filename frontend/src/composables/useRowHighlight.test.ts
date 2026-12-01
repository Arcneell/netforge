import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { effectScope } from 'vue'
import { useRowHighlight } from './useRowHighlight'

const route = { query: { highlight: '7' } as Record<string, unknown> }
const replace = vi.fn()

vi.mock('vue-router', () => ({
  useRoute: () => route,
  useRouter: () => ({ replace }),
}))

describe('useRowHighlight', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    document.body.innerHTML = '<table><tr data-row-id="7"></tr></table>'
    ;(Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = vi.fn()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('rings the row then clears it after the delay', async () => {
    const scope = effectScope()
    const api = scope.run(() => useRowHighlight())!
    await api.applyHighlight()
    expect(api.rowClass({ id: 7 })).toContain('ring-2')
    vi.advanceTimersByTime(2200)
    expect(api.rowClass({ id: 7 })).toBe('')
    scope.stop()
  })

  it('clears its timer when the scope is disposed (no ref write afterwards)', async () => {
    const scope = effectScope()
    const api = scope.run(() => useRowHighlight())!
    await api.applyHighlight()
    expect(api.rowClass({ id: 7 })).toContain('ring-2')
    scope.stop()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(5000)
    // Timer never fired, so the highlight was never reset by a late write.
    expect(api.rowClass({ id: 7 })).toContain('ring-2')
  })
})
