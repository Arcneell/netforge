/**
 * Shared viewport breakpoint refs backed by `window.matchMedia`.
 *
 * One `matchMedia` listener per query for the whole app (module scope), added
 * when the first consumer's scope starts using it and removed when the last
 * consumer's scope is disposed. Entries are dropped at that point, so no state
 * survives between unrelated consumers (or test files). Falls back to `false`
 * when `window.matchMedia` is unavailable. Outside an effect scope the result
 * is a non-reactive snapshot (no listener is kept).
 */
import { getCurrentScope, onScopeDispose, readonly, ref, type Ref } from 'vue'

// Tailwind `md` = 768px: below it the mobile shell is used.
const MOBILE_QUERY = '(max-width: 767.98px)'
const WIDE_QUERY = '(min-width: 1280px)'

interface Entry {
  matches: Ref<boolean>
  mql: MediaQueryList
  onChange: (e: MediaQueryListEvent) => void
  consumers: number
}

const entries = new Map<string, Entry>()

function acquire(query: string): Ref<boolean> {
  const existing = entries.get(query)
  if (existing) {
    existing.consumers += 1
    return existing.matches
  }
  const matches = ref(false)
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return matches
  }
  const mql = window.matchMedia(query)
  matches.value = mql.matches
  const onChange = (e: MediaQueryListEvent) => {
    matches.value = e.matches
  }
  mql.addEventListener('change', onChange)
  entries.set(query, { matches, mql, onChange, consumers: 1 })
  return matches
}

/**
 * TEST ONLY: removes every registered listener and clears the shared state, so
 * a test that forgot to unmount cannot leak a stale `matchMedia` into the next.
 */
export function __resetBreakpointForTests(): void {
  for (const entry of entries.values()) {
    entry.mql.removeEventListener('change', entry.onChange)
  }
  entries.clear()
}

function release(query: string): void {
  const entry = entries.get(query)
  if (!entry) return
  entry.consumers -= 1
  if (entry.consumers <= 0) {
    entry.mql.removeEventListener('change', entry.onChange)
    entries.delete(query)
  }
}

function use(query: string): Readonly<Ref<boolean>> {
  const matches = acquire(query)
  if (getCurrentScope()) {
    onScopeDispose(() => release(query))
  } else {
    // No scope to dispose with: don't hold a listener forever.
    release(query)
  }
  return readonly(matches)
}

export function useBreakpoint(): {
  isMobile: Readonly<Ref<boolean>>
  isWide: Readonly<Ref<boolean>>
} {
  return { isMobile: use(MOBILE_QUERY), isWide: use(WIDE_QUERY) }
}
