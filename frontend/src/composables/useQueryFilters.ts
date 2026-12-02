import { computed, type Ref, type WritableComputedRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'

function first(raw: unknown): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw
  return typeof value === 'string' && value !== '' ? value : null
}

/**
 * Filters and page kept in the URL query, so a filtered list survives reload,
 * back / forward and sharing. Writes use `router.replace` and spread the
 * current query, so every other param (notably the panel's `?ip=`) is kept.
 * Changing a filter drops `page` (back to page 1).
 */
export function useQueryFilters<K extends string>(
  keys: readonly K[],
): { filters: { [P in K]: Ref<string | null> }; page: Ref<number> } {
  const route = useRoute()
  const router = useRouter()

  function write(patch: Record<string, string | null>) {
    const query = { ...route.query }
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) delete query[key]
      else query[key] = value
    }
    void router.replace({ query })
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

  return { filters, page }
}
