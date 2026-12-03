import { describe, expect, it } from 'vitest'
import type { VlanMatrix, VlanMatrixCell, VlanMatrixRow } from '@/api'
import {
  cellAt,
  cellLink,
  cellUsage,
  filterMatrix,
  isOrphan,
  isWatchedVlan,
  matchesVlanText,
  siteCount,
  subnetCount,
  worstUsage,
} from './vlanMatrix'

const sub = (id: number, used: number, usable: number) => ({
  id,
  cidr: `10.0.${id}.0/24`,
  used,
  usable,
})
const cell = (site_id: number, ...subnets: ReturnType<typeof sub>[]): VlanMatrixCell => ({
  site_id,
  subnets,
})
const row = (over: Partial<VlanMatrixRow> & { id: number }): VlanMatrixRow => ({
  vlan_id: 210,
  name: 'USERS-IT',
  color: null,
  description: 'Desk network',
  port_count: 0,
  cells: [],
  ...over,
})

describe('vlanMatrix helpers', () => {
  it('cellUsage sums subnets', () => {
    const u = cellUsage(cell(1, sub(1, 230, 254), sub(2, 10, 126)))
    expect(u.used).toBe(240)
    expect(u.usable).toBe(380)
    expect(u.ratio).toBeCloseTo(0.6316, 3)
  })

  it('cellUsage ratio 0.5 for full + empty', () => {
    expect(cellUsage(cell(1, sub(1, 254, 254), sub(2, 0, 254))).ratio).toBe(0.5)
  })

  it('worstUsage picks max, null for orphan', () => {
    const r = row({ id: 1, cells: [cell(1, sub(1, 10, 254)), cell(2, sub(2, 240, 254))] })
    expect(worstUsage(r)?.used).toBe(240)
    expect(worstUsage(row({ id: 2 }))).toBeNull()
  })

  it('counts and orphan', () => {
    const r = row({ id: 1, cells: [cell(1, sub(1, 1, 2)), cell(2, sub(2, 1, 2), sub(3, 1, 2))] })
    expect(siteCount(r)).toBe(2)
    expect(subnetCount(r)).toBe(3)
    expect(isOrphan(r)).toBe(false)
    expect(isOrphan(row({ id: 2 }))).toBe(true)
  })

  it('isWatchedVlan at 0.92', () => {
    expect(isWatchedVlan(row({ id: 1, cells: [cell(1, sub(1, 92, 100))] }))).toBe(true)
    expect(isWatchedVlan(row({ id: 1, cells: [cell(1, sub(1, 50, 100))] }))).toBe(false)
    expect(isWatchedVlan(row({ id: 2 }))).toBe(false)
  })

  it('matchesVlanText', () => {
    const r = row({ id: 1 })
    expect(matchesVlanText(r, '21')).toBe(true)
    expect(matchesVlanText(r, 'it')).toBe(true)
    expect(matchesVlanText(r, '30')).toBe(false)
    expect(matchesVlanText(r, '  ')).toBe(true)
    expect(matchesVlanText(r, 'DESK')).toBe(true)
  })

  const matrix: VlanMatrix = {
    sites: [
      { id: 1, code: 'LON', name: 'London' },
      { id: 2, code: 'PAR', name: 'Paris' },
    ],
    vlans: [
      row({ id: 1, cells: [cell(1, sub(1, 1, 10)), cell(2, sub(2, 1, 10))] }),
      row({
        id: 2,
        vlan_id: 30,
        name: 'VOICE',
        description: null,
        cells: [cell(1, sub(3, 1, 10))],
      }),
      row({ id: 3, vlan_id: 99, name: 'ORPHAN', description: null }),
    ],
  }

  it('filterMatrix by site', () => {
    const m = filterMatrix(matrix, { siteId: 2 })
    expect(m.sites.map((s) => s.code)).toEqual(['PAR'])
    expect(m.vlans.map((v) => v.id)).toEqual([1])
  })

  it('filterMatrix unknown site keeps sites', () => {
    const m = filterMatrix(matrix, { siteId: 99 })
    expect(m.sites).toHaveLength(2)
    expect(m.vlans).toHaveLength(3)
  })

  it('filterMatrix text and watch', () => {
    expect(filterMatrix(matrix, { q: 'voice' }).vlans.map((v) => v.id)).toEqual([2])
    expect(filterMatrix(matrix, { watch: true }).vlans).toHaveLength(0)
  })

  it('cellAt and cellLink', () => {
    const r = matrix.vlans[0]!
    expect(cellAt(r, 2)?.site_id).toBe(2)
    expect(cellAt(r, 9)).toBeNull()
    expect(cellLink(matrix.vlans[1]!, matrix.vlans[1]!.cells[0]!)).toBe('/subnets/3')
    const two = row({ id: 3, cells: [cell(2, sub(7, 1, 2), sub(8, 1, 2))] })
    expect(cellLink(two, two.cells[0]!)).toEqual({
      name: 'subnets',
      query: { vlan: '3', site: '2' },
    })
  })
})
