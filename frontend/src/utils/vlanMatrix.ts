import type { RouteLocationRaw } from 'vue-router'
import type { VlanMatrix, VlanMatrixCell, VlanMatrixRow } from '@/api'
import { USAGE_DANGER, usageRatio } from '@/utils/usage'

export interface CellUsage {
  used: number
  usable: number
  ratio: number
}

/** Combined usage of every subnet a VLAN has on one site. */
export function cellUsage(cell: VlanMatrixCell): CellUsage {
  let used = 0
  let usable = 0
  for (const s of cell.subnets) {
    used += s.used
    usable += s.usable
  }
  return { used, usable, ratio: usageRatio(used, usable) }
}

/** The fullest site of a VLAN; null for a VLAN with no subnet at all. */
export function worstUsage(row: VlanMatrixRow): CellUsage | null {
  let worst: CellUsage | null = null
  for (const c of row.cells) {
    const u = cellUsage(c)
    if (!worst || u.ratio > worst.ratio) worst = u
  }
  return worst
}

export function isOrphan(row: VlanMatrixRow): boolean {
  return row.cells.length === 0
}

export function siteCount(row: VlanMatrixRow): number {
  return row.cells.length
}

export function subnetCount(row: VlanMatrixRow): number {
  return row.cells.reduce((n, c) => n + c.subnets.length, 0)
}

export function isWatchedVlan(row: VlanMatrixRow): boolean {
  const w = worstUsage(row)
  return w !== null && w.ratio >= USAGE_DANGER
}

export function matchesVlanText(row: VlanMatrixRow, q: string): boolean {
  const needle = q.trim().toLowerCase()
  if (!needle) return true
  return (
    String(row.vlan_id).startsWith(needle) ||
    row.name.toLowerCase().includes(needle) ||
    (row.description ?? '').toLowerCase().includes(needle)
  )
}

export function filterMatrix(
  m: VlanMatrix,
  f: { siteId?: number; q?: string; watch?: boolean },
): VlanMatrix {
  let sites = m.sites
  let vlans = m.vlans
  const site = f.siteId !== undefined ? m.sites.find((s) => s.id === f.siteId) : undefined
  if (site) {
    // Keep only that site's cell: counts, worst fill and watch all follow.
    sites = [site]
    vlans = vlans
      .map((v) => ({ ...v, cells: v.cells.filter((c) => c.site_id === site.id) }))
      .filter((v) => v.cells.length > 0)
  }
  if (f.watch) vlans = vlans.filter(isWatchedVlan)
  if (f.q) vlans = vlans.filter((v) => matchesVlanText(v, f.q ?? ''))
  return { sites, vlans }
}

type Translate = (key: string, named?: Record<string, unknown>, plural?: number) => string

/** "{n} prefix(es) and {n} port(s) use this VLAN", each count pluralised. */
export function deleteInUseText(t: Translate, subnets: number, ports: number): string {
  return t('vlan.deleteInUse', {
    subnets: t('vlan.inUsePrefixes', { n: subnets }, subnets),
    ports: t('vlan.inUsePorts', { n: ports }, ports),
  })
}

/** "{n} VLAN(s) on {k} site(s), {w} to watch". */
export function summaryText(t: Translate, n: number, sites: number, watch: number): string {
  return t('vlan.summary', { n, sites: t('vlan.sitesCount', { n: sites }, sites), watch }, n)
}

export function cellAt(row: VlanMatrixRow, siteId: number): VlanMatrixCell | null {
  return row.cells.find((c) => c.site_id === siteId) ?? null
}

export function cellLink(row: VlanMatrixRow, cell: VlanMatrixCell): RouteLocationRaw {
  if (cell.subnets.length === 1) return `/subnets/${cell.subnets[0]!.id}`
  return { name: 'subnets', query: { vlan: String(row.id), site: String(cell.site_id) } }
}
