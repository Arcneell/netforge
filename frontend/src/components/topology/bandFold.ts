import { watch, type Ref } from 'vue'

/**
 * Initial fold state for a fresh graph: a multi-site estate opens folded, a
 * single site opens onto its switches.
 */
export function initialCollapsed(bandIds: readonly string[]): ReadonlySet<string> {
  return bandIds.length > 1 ? new Set(bandIds) : new Set()
}

/**
 * Fold state after the payload changed but the filters did not (a saved
 * link, an accepted suggestion): keep what the user folded or unfolded for
 * bands that still exist, fold only bands that appeared.
 */
export function reconcileCollapsed(
  previous: ReadonlySet<string>,
  known: ReadonlySet<string>,
  bandIds: readonly string[],
): ReadonlySet<string> {
  const fold = bandIds.length > 1
  const next = new Set<string>()
  for (const id of bandIds) {
    if (known.has(id) ? previous.has(id) : fold) next.add(id)
  }
  return next
}

/**
 * Next fold state when the user clicks a band's fold toggle.
 *
 * `revealedBand` is a band the selection is showing open although it is
 * folded in `collapsed`. The user sees it open, so a click means "fold": the
 * stored state is already right, only the selection has to go.
 */
export function toggleBandState(
  collapsed: ReadonlySet<string>,
  id: string,
  revealedBand: string | null,
): { collapsed: ReadonlySet<string>; folds: boolean } {
  if (id === revealedBand) return { collapsed, folds: true }
  const next = new Set(collapsed)
  const folds = !next.has(id)
  if (folds) next.add(id)
  else next.delete(id)
  return { collapsed: next, folds }
}

/**
 * Keeps `collapsedBands` in step with the payload. Re-initialises when the
 * filter set changed (a different graph), reconciles otherwise.
 */
export function useBandFoldInit(
  graph: Ref<unknown>,
  bandIds: Ref<readonly string[]>,
  filterKey: Ref<string>,
  collapsedBands: Ref<ReadonlySet<string>>,
) {
  let seenGraph: unknown = null
  let seenKey: string | null = null
  let known: ReadonlySet<string> = new Set()
  watch(
    [bandIds, graph],
    () => {
      if (seenGraph === graph.value) return
      seenGraph = graph.value
      const ids = bandIds.value
      collapsedBands.value =
        seenKey === filterKey.value
          ? reconcileCollapsed(collapsedBands.value, known, ids)
          : initialCollapsed(ids)
      seenKey = filterKey.value
      known = new Set(ids)
    },
    { immediate: true },
  )
}
