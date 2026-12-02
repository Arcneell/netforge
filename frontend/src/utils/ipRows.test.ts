import { describe, expect, it } from 'vitest'
import type { SubnetIpEntry } from '@/api/types'
import { collapseFreeRanges, countByTab, matchesIpFilter } from './ipRows'

const e = (address: string, status: string, over: Partial<SubnetIpEntry> = {}): SubnetIpEntry => ({
  address,
  status,
  ...over,
})

const sample = [
  ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => e(`10.10.21.${n}`, 'free')),
  e('10.10.21.10', 'assigned', { ip_id: 7, hostname: 'srv-app' }),
  e('10.10.21.11', 'free'),
]

describe('collapseFreeRanges', () => {
  it('merges consecutive free entries into one range row', () => {
    const rows = collapseFreeRanges(sample)
    expect(rows).toHaveLength(3)
    expect(rows[0]).toEqual({
      kind: 'free-range',
      id: 'free-10.10.21.2',
      first: '10.10.21.2',
      last: '10.10.21.9',
      count: 8,
    })
    expect(rows[1]).toMatchObject({ kind: 'ip', id: '10.10.21.10' })
    expect(rows[2]).toMatchObject({ kind: 'free-range', first: '10.10.21.11', count: 1 })
  })

  it('returns an empty list for no entries', () => {
    expect(collapseFreeRanges([])).toEqual([])
  })
})

describe('countByTab', () => {
  it('counts each status and the total', () => {
    const entries = [...sample, e('10.10.21.12', 'reserved'), e('10.10.21.13', 'dhcp')]
    expect(countByTab(entries)).toEqual({
      all: 12,
      assigned: 1,
      reserved: 1,
      dhcp: 1,
      free: 9,
    })
  })
})

describe('matchesIpFilter', () => {
  const entry = e('10.0.0.5', 'assigned', {
    hostname: 'Srv-App',
    mac: 'aa:bb:cc:dd:ee:ff',
    connected_port: {
      port_id: 1,
      port_number: 2,
      port_label: 'uplink-a',
      switch_id: 4,
      switch_name: 'sw-a',
    },
  })

  it('matches address, hostname and mac', () => {
    expect(matchesIpFilter(entry, '0.0.5')).toBe(true)
    expect(matchesIpFilter(entry, 'srv-app')).toBe(true)
    expect(matchesIpFilter(entry, 'DD:EE')).toBe(true)
  })

  it('matches switch name, port number and port label', () => {
    expect(matchesIpFilter(entry, 'sw-a')).toBe(true)
    expect(matchesIpFilter(entry, 'port 2')).toBe(true)
    expect(matchesIpFilter(entry, 'uplink')).toBe(true)
    expect(matchesIpFilter(entry, 'sw-b')).toBe(false)
  })

  it('matches everything on empty text', () => {
    expect(matchesIpFilter(entry, '  ')).toBe(true)
  })
})
