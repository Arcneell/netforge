import { computed, onMounted, ref, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { sitesApi } from '@/api'
import type { SiteOverview } from '@/api'
import type { FilterChip } from '@/components/views/ViewsBar.vue'

function positiveInt(raw: string | null): number | undefined {
  if (raw === null) return undefined
  const n = Number(raw)
  return Number.isInteger(n) && n > 0 ? n : undefined
}

/**
 * `?site=` / `?room=` filters of the inventory lists (switches, devices).
 * Junk values are ignored (never sent, no chip): an id must exist in the
 * loaded overview once it is there, and a room must belong to the selected
 * site. Before the overview loads, a well-formed id is trusted so the first
 * list request is not delayed.
 */
export function useSiteRoomFilter(
  filters: { site: Ref<string | null>; room: Ref<string | null> },
  setFilters: (patch: { site?: string | null; room?: string | null }) => void,
) {
  const { t } = useI18n()
  const sites = ref<SiteOverview[] | null>(null)

  onMounted(async () => {
    try {
      sites.value = await sitesApi.overview()
    } catch {
      // Options are a convenience: the list still works without them.
      sites.value = null
    }
  })

  const siteId = computed<number | undefined>(() => {
    const n = positiveInt(filters.site.value)
    if (n === undefined) return undefined
    return sites.value && !sites.value.some((s) => s.id === n) ? undefined : n
  })

  const roomId = computed<number | undefined>(() => {
    const n = positiveInt(filters.room.value)
    if (n === undefined) return undefined
    if (!sites.value) return n
    const pool =
      siteId.value === undefined
        ? sites.value.flatMap((s) => s.rooms)
        : (sites.value.find((s) => s.id === siteId.value)?.rooms ?? [])
    return pool.some((r) => r.id === n) ? n : undefined
  })

  const chips = computed<FilterChip[]>(() => {
    const list = sites.value ?? []
    const selectedSite = list.find((s) => s.id === siteId.value)
    const roomOptions = selectedSite
      ? selectedSite.rooms.map((r) => ({ value: String(r.id), label: r.code }))
      : list.flatMap((s) =>
          s.rooms.map((r) => ({ value: String(r.id), label: `${s.code} / ${r.code}` })),
        )
    const roomLabel = list
      .flatMap((s) => s.rooms.map((r) => ({ ...r, site: s.code })))
      .find((r) => r.id === roomId.value)
    return [
      {
        key: 'site',
        label: t('room.fields.site'),
        value: siteId.value !== undefined && selectedSite ? String(siteId.value) : null,
        valueLabel: selectedSite?.code ?? null,
        options: list.map((s) => ({ value: String(s.id), label: s.code })),
      },
      {
        key: 'room',
        label: t('room.label'),
        value: roomId.value !== undefined && roomLabel ? String(roomId.value) : null,
        valueLabel: roomLabel
          ? selectedSite
            ? roomLabel.code
            : `${roomLabel.site} / ${roomLabel.code}`
          : null,
        options: roomOptions,
      },
    ]
  })

  /** Chip change. Picking a site drops a room that is not in it. */
  function updateFilter(key: string, value: string | null) {
    if (key === 'site') {
      const next = sites.value?.find((s) => String(s.id) === value)
      const keepRoom =
        next !== undefined && positiveInt(filters.room.value) !== undefined
          ? next.rooms.some((r) => String(r.id) === filters.room.value)
          : false
      setFilters(keepRoom ? { site: value } : { site: value, room: null })
    } else if (key === 'room') {
      setFilters({ room: value })
    }
  }

  return { siteId, roomId, chips, updateFilter }
}
