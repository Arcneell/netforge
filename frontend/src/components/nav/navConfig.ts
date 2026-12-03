import type { Component } from 'vue'
import {
  Building2,
  Database,
  Hash,
  LayoutGrid,
  Network,
  Tags,
  Router as RouterIcon,
  Server,
  Share2,
  Settings,
  Sparkles,
} from '@lucide/vue'

export interface NavItem {
  to: string
  icon: Component
  labelKey: string
  adminOnly?: boolean
  /** Shown in the mobile tab bar (max 3); everything else goes under "More". */
  mobilePrimary?: boolean
}

export interface NavGroup {
  /** Legend above the group, or null for the unnamed lead group. */
  legendKey: string | null
  items: NavItem[]
}

const MOBILE_PRIMARY_MAX = 3

// Grouped by domain: what you look up (IPAM), the hardware it lives on
// (Infrastructure), and the admin workspaces that act on both (Tools).
export const NAV_GROUPS: readonly NavGroup[] = [
  {
    legendKey: null,
    items: [{ to: '/', icon: LayoutGrid, labelKey: 'nav.dashboard' }],
  },
  {
    legendKey: 'nav.sections.ipam',
    items: [
      { to: '/subnets', icon: Network, labelKey: 'nav.prefixes', mobilePrimary: true },
      { to: '/ips', icon: Hash, labelKey: 'nav.ips', mobilePrimary: true },
      { to: '/vlans', icon: Tags, labelKey: 'nav.vlans', mobilePrimary: true },
    ],
  },
  {
    legendKey: 'nav.sections.infrastructure',
    items: [
      { to: '/sites', icon: Building2, labelKey: 'nav.sites' },
      { to: '/switches', icon: RouterIcon, labelKey: 'nav.switches' },
      { to: '/devices', icon: Server, labelKey: 'nav.devices' },
      { to: '/topology', icon: Share2, labelKey: 'nav.topology' },
    ],
  },
  {
    legendKey: 'nav.sections.tools',
    items: [
      { to: '/assistant', icon: Sparkles, labelKey: 'nav.assistant', adminOnly: true },
      { to: '/data', icon: Database, labelKey: 'nav.data', adminOnly: true },
      { to: '/settings', icon: Settings, labelKey: 'nav.settings', adminOnly: true },
    ],
  },
]

export function visibleNavGroups(isAdmin: boolean): NavGroup[] {
  return NAV_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((i) => !i.adminOnly || isAdmin),
  })).filter((g) => g.items.length > 0)
}

export function mobilePrimaryItems(isAdmin: boolean): NavItem[] {
  return visibleNavGroups(isAdmin)
    .flatMap((g) => g.items)
    .filter((i) => i.mobilePrimary)
    .slice(0, MOBILE_PRIMARY_MAX)
}

/** True when `path` belongs to a visible nav item that lives under "More" (not mobile-primary). */
export function isMoreActive(path: string, isAdmin: boolean): boolean {
  const primary = new Set(mobilePrimaryItems(isAdmin).map((i) => i.to))
  return visibleNavGroups(isAdmin)
    .flatMap((g) => g.items)
    .some(
      (i) =>
        !primary.has(i.to) &&
        (i.to === '/' ? path === '/' : path === i.to || path.startsWith(i.to + '/')),
    )
}
