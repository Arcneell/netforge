import type { SubnetFreeBlock, SubnetTreeNode } from '@/api/endpoints/subnets'
import { parseCidr } from '@/utils/cidr'
import { USAGE_DANGER, USAGE_WARNING, usageRatio } from '@/utils/usage'

export interface PrefixUsage {
  carved: number
  used: number
  total: number
  ratio: number
}

/** A prefix that groups others: synthetic supernet, has children, or covers carved space. */
export function isContainer(n: SubnetTreeNode): boolean {
  return !!n.synthetic || n.children.length > 0 || n.allocated > 0
}

export function prefixUsage(n: SubnetTreeNode): PrefixUsage {
  let carved: number
  let used: number
  let total: number
  if (n.synthetic) {
    carved = n.allocated
    used = 0
    total = n.size
  } else if (isContainer(n)) {
    carved = n.allocated
    used = n.used
    total = n.size
  } else {
    carved = 0
    used = n.used
    total = n.usable
  }
  return { carved, used, total, ratio: usageRatio(used, total, carved) }
}

export function prefixFree(n: SubnetTreeNode): number {
  const u = prefixUsage(n)
  return Math.max(0, u.total - u.carved - u.used)
}

export function saturatedChildren(n: SubnetTreeNode): number {
  return n.children.filter((c) => !c.synthetic && prefixUsage(c).ratio >= USAGE_DANGER).length
}

export type PrefixTag = {
  kind: 'nearlyFull' | 'saturatedChildren' | 'container' | 'active'
  count?: number
}

export function prefixTags(n: SubnetTreeNode): PrefixTag[] {
  const saturated = saturatedChildren(n)
  if (prefixUsage(n).ratio >= USAGE_DANGER) {
    const tags: PrefixTag[] = [{ kind: 'nearlyFull' }]
    if (saturated > 0) tags.push({ kind: 'saturatedChildren', count: saturated })
    return tags
  }
  if (saturated > 0) return [{ kind: 'saturatedChildren', count: saturated }]
  return isContainer(n) ? [{ kind: 'container' }] : [{ kind: 'active' }]
}

export type UsageFilter = 'watch' | 'warning' | 'empty'

export function parseUsageFilter(raw: string | null): UsageFilter | null {
  return raw === 'watch' || raw === 'warning' || raw === 'empty' ? raw : null
}

export function matchesUsage(n: SubnetTreeNode, f: UsageFilter): boolean {
  if (n.synthetic) return false
  const ratio = prefixUsage(n).ratio
  switch (f) {
    case 'watch':
      return ratio >= USAGE_DANGER || saturatedChildren(n) > 0
    case 'warning':
      return ratio >= USAGE_WARNING
    case 'empty':
      return !isContainer(n) && n.used === 0
  }
}

function countWhere(nodes: SubnetTreeNode[], pred: (n: SubnetTreeNode) => boolean): number {
  let count = 0
  for (const n of nodes) {
    if (!n.synthetic && pred(n)) count++
    count += countWhere(n.children, pred)
  }
  return count
}

export function countWatched(nodes: SubnetTreeNode[]): number {
  return countWhere(nodes, (n) => matchesUsage(n, 'watch'))
}

export function countReal(nodes: SubnetTreeNode[]): number {
  return countWhere(nodes, () => true)
}

/** Keeps matching nodes and their ancestors. Returns new objects; input untouched. */
export function filterTree(
  nodes: SubnetTreeNode[],
  keep: (n: SubnetTreeNode) => boolean,
): SubnetTreeNode[] {
  const out: SubnetTreeNode[] = []
  for (const n of nodes) {
    const children = filterTree(n.children, keep)
    if (keep(n) || children.length > 0) out.push({ ...n, children })
  }
  return out
}

export function expandableIds(nodes: SubnetTreeNode[]): Set<number> {
  const ids = new Set<number>()
  const walk = (list: SubnetTreeNode[]) => {
    for (const n of list) {
      if (n.children.length > 0 || n.free_blocks.length > 0) ids.add(n.id)
      walk(n.children)
    }
  }
  walk(nodes)
  return ids
}

export function defaultExpanded(nodes: SubnetTreeNode[]): Set<number> {
  return new Set(nodes.filter((n) => n.children.length > 0).map((n) => n.id))
}

function prefixLength(cidr: string): number {
  return parseCidr(cidr).prefix
}

export function freeBlockFit(
  block: SubnetFreeBlock,
  parent: SubnetTreeNode,
): { count: number; prefix: number } | null {
  if (parent.children.length === 0) return null
  const tally = new Map<number, number>()
  for (const c of parent.children) {
    const p = prefixLength(c.cidr)
    tally.set(p, (tally.get(p) ?? 0) + 1)
  }
  let prefix = -1
  let best = 0
  for (const [p, count] of tally) {
    if (count > best || (count === best && p > prefix)) {
      prefix = p
      best = count
    }
  }
  const blockPrefix = prefixLength(block.cidr)
  if (blockPrefix > prefix) return null
  return { count: 2 ** (prefix - blockPrefix), prefix }
}

export type PrefixRow =
  | {
      kind: 'prefix'
      key: string
      node: SubnetTreeNode
      depth: number
      expandable: boolean
      expanded: boolean
    }
  | {
      kind: 'free'
      key: string
      block: SubnetFreeBlock
      parent: SubnetTreeNode
      depth: number
      fit: { count: number; prefix: number } | null
    }
  | { kind: 'freeTruncated'; key: string; parent: SubnetTreeNode; depth: number }

function startOf(cidr: string): number {
  return parseCidr(cidr).networkInt
}

export function flattenPrefixTree(
  nodes: SubnetTreeNode[],
  expanded: ReadonlySet<number>,
  opts: { showFree: boolean },
): PrefixRow[] {
  const rows: PrefixRow[] = []

  const visit = (n: SubnetTreeNode, depth: number) => {
    const withFree = opts.showFree && !n.synthetic
    const expandable = n.children.length > 0 || (withFree && n.free_blocks.length > 0)
    const isOpen = expandable && expanded.has(n.id)
    rows.push({ kind: 'prefix', key: `p${n.id}`, node: n, depth, expandable, expanded: isOpen })
    if (!isOpen) return

    type Item = { start: number; child: SubnetTreeNode } | { start: number; block: SubnetFreeBlock }
    const items: Item[] = n.children.map((child) => ({ start: startOf(child.cidr), child }))
    if (withFree) {
      for (const block of n.free_blocks) items.push({ start: startOf(block.cidr), block })
    }
    items.sort((a, b) => a.start - b.start)
    for (const it of items) {
      if ('child' in it) visit(it.child, depth + 1)
      else {
        rows.push({
          kind: 'free',
          key: `f${n.id}-${it.block.cidr}`,
          block: it.block,
          parent: n,
          depth: depth + 1,
          fit: freeBlockFit(it.block, n),
        })
      }
    }
    if (withFree && n.free_blocks_truncated) {
      rows.push({ kind: 'freeTruncated', key: `t${n.id}`, parent: n, depth: depth + 1 })
    }
  }

  for (const n of nodes) visit(n, 0)
  return rows
}
