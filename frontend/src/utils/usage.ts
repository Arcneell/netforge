export const USAGE_WARNING = 0.8
export const USAGE_DANGER = 0.9

export type UsageLevel = 'ok' | 'warning' | 'danger'

/**
 * Share of `total` that is spoken for: `(carved + used) / total`, clamped to
 * [0, 1]. Returns 0 when `total` is not positive or any input is not finite.
 */
export function usageRatio(used: number, total: number, carved = 0): number {
  if (!Number.isFinite(used) || !Number.isFinite(total) || !Number.isFinite(carved)) return 0
  if (total <= 0) return 0
  return Math.min(1, Math.max(0, (carved + used) / total))
}

export function usageLevel(ratio: number): UsageLevel {
  if (ratio >= USAGE_DANGER) return 'danger'
  if (ratio >= USAGE_WARNING) return 'warning'
  return 'ok'
}
