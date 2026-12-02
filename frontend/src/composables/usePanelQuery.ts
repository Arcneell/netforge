import { computed, type ComputedRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'

/** Panel open/close state kept in a URL query param (e.g. `?ip=12`). */
export function usePanelQuery(param: string): {
  id: ComputedRef<number | null>
  open: (id: number) => Promise<void>
  close: () => Promise<void>
} {
  const route = useRoute()
  const router = useRouter()

  const id = computed<number | null>(() => {
    const raw = route.query[param]
    const value = Array.isArray(raw) ? raw[0] : raw
    if (typeof value !== 'string' || !/^\d+$/.test(value)) return null
    const n = Number(value)
    return Number.isSafeInteger(n) && n > 0 ? n : null
  })

  async function open(target: number): Promise<void> {
    await router.push({ query: { ...route.query, [param]: String(target) } })
  }

  async function close(): Promise<void> {
    const rest = { ...route.query }
    delete rest[param]
    await router.replace({ query: rest })
  }

  return { id, open, close }
}
