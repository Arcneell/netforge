import { computed, ref, toValue, type ComputedRef, type MaybeRefOrGetter } from 'vue'
import { useAuth } from '@/composables/useAuth'

export interface SavedView {
  id: string
  name: string
  query: Record<string, string>
  builtIn: boolean
}

interface StoredView {
  id: string
  name: string
  query: Record<string, string>
}

const MAX_NAME = 40

export function viewStorageKey(userId: number | string, page: string): string {
  return `netforge.views.${userId}.${page}`
}

function isStoredView(raw: unknown): raw is StoredView {
  if (typeof raw !== 'object' || raw === null) return false
  const v = raw as Record<string, unknown>
  if (typeof v.id !== 'string' || typeof v.name !== 'string') return false
  if (typeof v.query !== 'object' || v.query === null || Array.isArray(v.query)) return false
  return Object.values(v.query).every((x) => typeof x === 'string')
}

function load(key: string): StoredView[] {
  try {
    const raw = localStorage.getItem(key)
    if (raw === null) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(isStoredView) : []
  } catch {
    return []
  }
}

function normalize(query: Record<string, string | null | undefined>): string {
  return JSON.stringify(
    Object.entries(query)
      .filter(([, v]) => v !== null && v !== undefined && v !== '')
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  )
}

/**
 * Per-user, per-page saved filter views kept in `localStorage` (device-local,
 * like `useStoredRef`). Built-in views come from the page and are never stored.
 * When storage is unavailable, views live in memory for the instance.
 */
export function useSavedViews(page: string, builtIns: MaybeRefOrGetter<SavedView[]>) {
  const { user } = useAuth()
  const key = viewStorageKey(user.value?.id ?? 'anon', page)
  const stored = ref<StoredView[]>(load(key))

  function persist() {
    try {
      localStorage.setItem(key, JSON.stringify(stored.value))
    } catch {
      // Quota / private mode: keep the in-memory list only.
    }
  }

  const views: ComputedRef<SavedView[]> = computed(() => [
    ...toValue(builtIns),
    ...stored.value.map((v) => ({ ...v, builtIn: false })),
  ])

  function save(name: string, query: Record<string, string>): SavedView | null {
    const clean = name.trim().slice(0, MAX_NAME).trim()
    if (clean === '') return null
    const lower = clean.toLowerCase()
    const existing = stored.value.find((v) => v.name.toLowerCase() === lower)
    let entry: StoredView
    if (existing) {
      entry = { id: existing.id, name: clean, query: { ...query } }
      stored.value = stored.value.map((v) => (v === existing ? entry : v))
    } else {
      const id = `user:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
      entry = { id, name: clean, query: { ...query } }
      stored.value = [...stored.value, entry]
    }
    persist()
    return { ...entry, builtIn: false }
  }

  function remove(id: string) {
    if (!stored.value.some((v) => v.id === id)) return
    stored.value = stored.value.filter((v) => v.id !== id)
    persist()
  }

  function activeId(query: Record<string, string | null | undefined>): string | null {
    const target = normalize(query)
    return views.value.find((v) => normalize(v.query) === target)?.id ?? null
  }

  return { views, save, remove, activeId }
}
