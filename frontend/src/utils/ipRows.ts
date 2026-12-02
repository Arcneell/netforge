import type { SubnetIpEntry } from '@/api/types'

export type IpTab = 'all' | 'assigned' | 'reserved' | 'dhcp' | 'free'

export type IpRow =
  | { kind: 'ip'; id: string; entry: SubnetIpEntry }
  | { kind: 'free-range'; id: string; first: string; last: string; count: number }

/** Consecutive `free` entries become one range row; everything else stays a row. */
export function collapseFreeRanges(entries: SubnetIpEntry[]): IpRow[] {
  const rows: IpRow[] = []
  let run: SubnetIpEntry[] = []
  const flush = () => {
    if (!run.length) return
    const first = run[0]!.address
    rows.push({
      kind: 'free-range',
      id: `free-${first}`,
      first,
      last: run[run.length - 1]!.address,
      count: run.length,
    })
    run = []
  }
  for (const entry of entries) {
    if (entry.status === 'free') {
      run.push(entry)
      continue
    }
    flush()
    rows.push({ kind: 'ip', id: entry.address, entry })
  }
  flush()
  return rows
}

export function countByTab(entries: SubnetIpEntry[]): Record<IpTab, number> {
  const counts: Record<IpTab, number> = {
    all: entries.length,
    assigned: 0,
    reserved: 0,
    dhcp: 0,
    free: 0,
  }
  for (const entry of entries) {
    if (entry.status in counts && entry.status !== 'all') counts[entry.status as IpTab]++
  }
  return counts
}

/** Case-insensitive match on address, hostname, MAC, switch name and "port N" / port label. */
export function matchesIpFilter(entry: SubnetIpEntry, text: string): boolean {
  const needle = text.trim().toLowerCase()
  if (!needle) return true
  const port = entry.connected_port
  const haystack = [
    entry.address,
    entry.hostname,
    entry.mac,
    port?.switch_name,
    port ? `port ${port.port_number}` : null,
    port?.port_label,
  ]
  return haystack.some((v) => v?.toLowerCase().includes(needle))
}
