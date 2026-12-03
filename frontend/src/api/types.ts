/**
 * Re-export of the generated OpenAPI schema under ergonomic, hand-curated names.
 *
 * The generator (`openapi-typescript`) produces awkward nested paths like
 * `components["schemas"]["SiteRead"]`. We alias them here so the rest of the
 * codebase can `import type { Site } from '@/api/types'` instead.
 *
 * Whenever the backend changes, run `npm run gen:types` and update this file
 * if any name moved.
 */
import type { components } from '@/api/schema'

type S = components['schemas']

// ---------------------------------------------------------------------------
// Pagination + errors
// ---------------------------------------------------------------------------

export interface Page<T> {
  items: T[]
  total: number
  page: number
  page_size: number
}

export interface PageParams {
  page?: number
  page_size?: number
}

interface CanonicalError {
  code: ApiErrorCode | string
  message: string
  details?: Record<string, unknown>
}

export interface ApiErrorBody {
  // FastAPI wraps every HTTPException's `detail` field in this key.
  // Our `http_error` helper sets the inner detail to `{error: {...}}` —
  // so the canonical envelope is two levels deep: `detail.error.code`.
  // Bare HTTPException calls (without our helper) put a plain string in
  // here instead.
  detail?: string | { error?: CanonicalError }
  // Reserved for routes that return a JSONResponse directly instead of
  // raising HTTPException (e.g. rate-limit middleware).
  error?: CanonicalError
}

export type ApiErrorCode =
  | 'NOT_FOUND'
  | 'SUBNET_OVERLAP'
  | 'DUPLICATE_CODE'
  | 'DUPLICATE_VLAN_ID'
  | 'VLAN_ID_OUT_OF_RANGE'
  | 'DUPLICATE_IP'
  | 'DUPLICATE_NAME'
  | 'DUPLICATE_PORT'
  | 'DUPLICATE_LINK'
  | 'INVALID_LINK'
  | 'INTEGRITY_VIOLATION'
  | 'NETWORK_ERROR'
  | 'RATE_LIMITED'
  | 'DRAFT_INVALID'
  | 'AI_APPLY_FAILED'
  | 'UNKNOWN'

// ---------------------------------------------------------------------------
// Sites
// ---------------------------------------------------------------------------
export type Site = S['SiteRead']
export type SiteCreate = S['SiteCreate']
export type SiteUpdate = S['SiteUpdate']
export type SiteOverview = S['SiteOverview']
export type RoomOverview = S['RoomOverview']

// ---------------------------------------------------------------------------
// Rooms
// ---------------------------------------------------------------------------
export type Room = S['RoomRead']
export type RoomCreate = S['RoomCreate']
export type RoomUpdate = S['RoomUpdate']

// ---------------------------------------------------------------------------
// VLANs
// ---------------------------------------------------------------------------
export type Vlan = S['VlanRead']
export type VlanCreate = S['VlanCreate']
export type VlanUpdate = S['VlanUpdate']
export type VlanMatrix = S['VlanMatrix']
export type VlanMatrixRow = S['VlanMatrixRow']
export type VlanMatrixCell = S['VlanMatrixCell']
export type VlanMatrixSubnet = S['VlanMatrixSubnet']
export type VlanMatrixSite = S['VlanMatrixSite']
export type VlanDetail = S['VlanDetail']
export type VlanDetailSite = S['VlanDetailSite']
export type VlanDetailSubnet = S['VlanDetailSubnet']
export type VlanPortRef = S['VlanPortRef']

// ---------------------------------------------------------------------------
// Subnets
// ---------------------------------------------------------------------------
export type Subnet = S['SubnetRead']
export type SubnetCreate = S['SubnetCreate']
export type SubnetUpdate = S['SubnetUpdate']
export type SubnetIpEntry = S['SubnetIpEntry']
export type SubnetIpsResponse = S['SubnetIpsResponse']
export type NextFreeIp = S['NextFreeIpResponse']
export type SubnetUtilization = S['SubnetUtilization']

// ---------------------------------------------------------------------------
// IPs
// ---------------------------------------------------------------------------
export type Ip = S['IpRead']
// `move_port_occupant` has a server default (false); keep it optional for callers.
export type IpCreate = Omit<S['IpCreate'], 'move_port_occupant'> & { move_port_occupant?: boolean }
export type IpUpdate = Omit<S['IpUpdate'], 'move_port_occupant'> & { move_port_occupant?: boolean }
export type IpStatus = S['IpStatus']
export type IpListItem = S['IpListItem']
export type IpContext = S['IpContext']
export type IpPortContext = S['IpPortContext']
export type PortRef = S['PortRef']
export type PortOccupancy = S['PortOccupancy']
export type PortOccupant = S['PortOccupant']

// ---------------------------------------------------------------------------
// Devices
// ---------------------------------------------------------------------------
export type Device = S['DeviceRead']
export type DeviceCreate = S['DeviceCreate']
export type DeviceUpdate = S['DeviceUpdate']
export type DeviceType = S['DeviceType']

// ---------------------------------------------------------------------------
// Switches
// ---------------------------------------------------------------------------
export type Switch = S['SwitchRead']
export type SwitchCreate = S['SwitchCreate']
export type SwitchUpdate = S['SwitchUpdate']

// ---------------------------------------------------------------------------
// Ports
// ---------------------------------------------------------------------------
export type Port = S['PortRead']
export type PortUpdate = S['PortUpdate']
export type PortMode = S['PortMode']
export type PortAdminStatus = S['PortAdminStatus']
export type TaggedVlanAdd = S['TaggedVlanAdd']

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------
export type Link = S['LinkRead']
export type LinkCreate = S['LinkCreate']
export type LinkType = S['LinkType']

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------
export type AuditLog = S['AuditLogRead']
export type AuditAction = S['AuditAction']

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------
// SearchResult / SearchResponse are exported directly from `endpoints/search`
// with a hand-typed superset of the auto-generated schema (it lists 8 entity
// types instead of the 4 frozen in the current openapi.json). Drop the
// `S['SearchResult']` re-export here so we don't ship two conflicting shapes.

// ---------------------------------------------------------------------------
// Topology
// ---------------------------------------------------------------------------
export type TopologyNode = S['TopologyNode']
export type TopologyEdge = S['TopologyEdge']
export type TopologyNodeData = S['TopologyNodeData']
export type TopologyEdgeData = S['TopologyEdgeData']
export type TopologyResponse = S['TopologyResponse']
export type TopologyStats = S['TopologyStats']
// The generator inlines these unions into the node/edge shapes rather than
// emitting them as named components, so they're derived rather than aliased.
export type TopologyNodeKind = TopologyNodeData['kind']
export type TopologyEdgeKind = TopologyEdgeData['kind']

// ---------------------------------------------------------------------------
// Imports
// ---------------------------------------------------------------------------
export type ImportReport = S['ImportReport']
export type ImportErrorRow = S['ImportErrorRow']
