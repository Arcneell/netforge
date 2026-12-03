import { computed, watch, type Ref, type WritableComputedRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'

function first(raw: unknown): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw
  return typeof value === 'string' && value !== '' ? value : null
}

/**
 * Filters and page kept in the URL query, so a filtered list survives reload,
 * back / forward and sharing. Writes use `router.replace` and spread the
 * current query, so every other param (notably the panel's `?ip=`) is kept.
 * Changing a filter drops `page` (back to page 1). Writes are synchronous but
 * accumulate in a pending patch until the route query changes, so several
 * writes in one tick (or `setFilters`) all land instead of the last one only.
 */
export function useQueryFilters<K extends string>(
  keys: readonly K[],
): {
  filters: { [P in K]: Ref<string | null> }
  page: Ref<number>
  setFilters: (patch: Partial<Record<K, string | null>>) => void
} {
  const route = useRoute()
  const router = useRouter()

  let pending: Record<string, string | null> = {}
  watch(
    () => route.query,
    () => {
      pending = {}
    },
  )

  function write(patch: Record<string, string | null>) {
    pending = { ...pending, ...patch }
    const query = { ...route.query }
    for (const [key, value] of Object.entries(pending)) {
      if (value === null) delete query[key]
      else query[key] = value
    }
    void router.replace({ query })
  }

  function setFilters(patch: Partial<Record<K, string | null>>) {
    const next: Record<string, string | null> = { page: null }
    for (const key of keys) {
      if (!(key in patch)) continue
      const value = patch[key]
      next[key] = value === undefined || value === '' ? null : value
    }
    write(next)
  }

  const filters = {} as { [P in K]: WritableComputedRef<string | null> }
  for (const key of keys) {
    filters[key] = computed<string | null>({
      get: () => first(route.query[key]),
      set: (value) => write({ [key]: value === '' ? null : value, page: null }),
    })
  }

  const page = computed<number>({
    get: () => {
      const n = Number(first(route.query.page))
      return Number.isInteger(n) && n > 0 ? n : 1
    },
    set: (value) => write({ page: value > 1 ? String(value) : null }),
  })

  return { filters, page, setFilters }
}
