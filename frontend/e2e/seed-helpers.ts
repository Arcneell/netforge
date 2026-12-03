import type { APIRequestContext } from '@playwright/test'

/**
 * Idempotent seed helpers — each spec calls these at start to guarantee the
 * entities it drives through the UI exist. Codex flagged on PR #7 that the
 * specs assumed leftover dev data; this module makes them DB-agnostic.
 *
 * All helpers POST through the real API using the storage state's session
 * cookie, so they exercise the same auth + validation path a UI write would.
 * 409 / overlap errors are swallowed: the helper succeeds either way because
 * the post-condition (entity exists) is what we care about.
 */

const E2E_SITE_CODE = 'E2E'
const E2E_SUBNET_CIDR = '10.250.0.0/24'
const E2E_PREFIX_CONTAINER_CIDR = '10.251.0.0/16'
const E2E_PREFIX_CHILD_CIDR = '10.251.1.0/24'
const E2E_VLAN_SUBNET_CIDR = '10.252.1.0/24'

// `createSwitch` below is intentionally non-idempotent (timestamped names,
// one fresh pair per topology run) — but nothing deleted them afterwards, so
// every local/CI run left orphan switches accumulating in the dev DB. Track
// what this module creates and let specs delete it in an `afterAll` rather
// than switching to a get-or-create (which would defeat the "fresh pair per
// run" guarantee `seedTopologyPair` relies on for the port-pair uniqueness
// constraint).
const createdSwitchIds: number[] = []
const createdDeviceIds: number[] = []
// The API allows 60 writes per 60s and one seed is ~10 of them, so a spec
// file that seeds per test would trip the limiter. Specs run on one worker
// and only read the fixture, so it is created once and reused until cleanup.
let topologyPair: Promise<{ a: Switch; b: Switch }> | null = null

/** Delete every switch this module created since the last cleanup. Call
 * from `test.afterAll` in specs that use `createSwitch` / `seedTopologyPair`
 * so repeated runs don't pile up orphan switches (and their auto-generated
 * ports) in the dev database. Best-effort: a 404 (already gone) is fine. */
export async function cleanupSeededSwitches(request: APIRequestContext): Promise<void> {
  topologyPair = null
  // Devices first: a port still pointing at one would block its deletion.
  for (const id of createdDeviceIds.splice(0, createdDeviceIds.length)) {
    const res = await request.delete(`/api/devices/${id}`)
    if (!res.ok() && res.status() !== 404) {
      throw new Error(`cleanupSeededSwitches failed for device ${id}: ${res.status()}`)
    }
  }
  const ids = createdSwitchIds.splice(0, createdSwitchIds.length)
  for (const id of ids) {
    const res = await request.delete(`/api/switches/${id}`)
    if (!res.ok() && res.status() !== 404) {
      throw new Error(
        `cleanupSeededSwitches failed for switch ${id}: ${res.status()} ${await res.text()}`,
      )
    }
  }
}

interface Site {
  id: number
  code: string
  name: string
}

interface Room {
  id: number
  site_id: number
  code: string
}

interface Subnet {
  id: number
  cidr: string
  site_id: number
  vlan_id?: number | null
}

interface Vlan {
  id: number
  vlan_id: number
  name: string
}

interface Switch {
  id: number
  name: string
  port_count: number
}

interface Port {
  id: number
  switch_id: number
  number: number
}

async function findByList<T extends { id: number }>(
  request: APIRequestContext,
  url: string,
  match: (item: T) => boolean,
): Promise<T | null> {
  const res = await request.get(url)
  if (!res.ok()) return null
  const body = (await res.json()) as { items: T[] }
  return body.items.find(match) ?? null
}

export async function ensureSite(
  request: APIRequestContext,
  code: string = E2E_SITE_CODE,
): Promise<Site> {
  const existing = await findByList<Site>(
    request,
    '/api/sites?page_size=200',
    (s) => s.code === code,
  )
  if (existing) return existing
  const res = await request.post('/api/sites', {
    data: { code, name: `E2E sandbox ${code}` },
  })
  if (!res.ok()) throw new Error(`ensureSite failed: ${res.status()} ${await res.text()}`)
  return res.json()
}

/** Get-or-create the single room of an E2E site, so a switch can be placed. */
export async function ensureRoom(request: APIRequestContext, siteCode: string): Promise<Room> {
  const site = await ensureSite(request, siteCode)
  const existing = await findByList<Room>(
    request,
    `/api/rooms?site_id=${site.id}&page_size=200`,
    (rm) => rm.site_id === site.id && rm.code === 'R1',
  )
  if (existing) return existing
  const res = await request.post('/api/rooms', { data: { site_id: site.id, code: 'R1' } })
  if (!res.ok()) throw new Error(`ensureRoom failed: ${res.status()} ${await res.text()}`)
  return res.json()
}

export async function ensureSubnet(request: APIRequestContext): Promise<Subnet> {
  const site = await ensureSite(request)
  const existing = await findByList<Subnet>(
    request,
    '/api/subnets?page_size=200',
    (s) => s.cidr === E2E_SUBNET_CIDR,
  )
  if (existing) return existing
  const res = await request.post('/api/subnets', {
    data: {
      cidr: E2E_SUBNET_CIDR,
      site_id: site.id,
      description: 'E2E test subnet',
      dhcp_enabled: false,
    },
  })
  if (!res.ok()) throw new Error(`ensureSubnet failed: ${res.status()} ${await res.text()}`)
  return res.json()
}

async function getOrCreateSubnet(
  request: APIRequestContext,
  data: { cidr: string; site_id: number; description: string; parent_subnet_id?: number },
): Promise<Subnet> {
  const existing = await findByList<Subnet>(
    request,
    `/api/subnets?q=${encodeURIComponent(data.cidr)}&page_size=200`,
    (s) => s.cidr === data.cidr,
  )
  if (existing) return existing
  const res = await request.post('/api/subnets', { data: { ...data, dhcp_enabled: false } })
  if (!res.ok()) throw new Error(`create subnet failed: ${res.status()} ${await res.text()}`)
  return res.json()
}

/**
 * Prefix-tree fixture: container 10.251.0.0/16 holding one child
 * 10.251.1.0/24, so the first free block under the container is
 * 10.251.0.0/24. Idempotent; both are global-VRF on the E2E site.
 */
export async function ensurePrefixContainer(
  request: APIRequestContext,
): Promise<{ container: Subnet; child: Subnet }> {
  const site = await ensureSite(request)
  const container = await getOrCreateSubnet(request, {
    cidr: E2E_PREFIX_CONTAINER_CIDR,
    site_id: site.id,
    description: 'E2E prefix container',
  })
  const child = await getOrCreateSubnet(request, {
    cidr: E2E_PREFIX_CHILD_CIDR,
    site_id: site.id,
    description: 'E2E prefix child',
    parent_subnet_id: container.id,
  })
  return { container, child }
}

async function getOrCreateVlan(
  request: APIRequestContext,
  vlanId: number,
  name: string,
): Promise<Vlan> {
  // Walk every page: a busy instance can hold more than 200 VLANs.
  for (let page = 1; ; page++) {
    const res = await request.get(`/api/vlans?page_size=200&page=${page}`)
    if (!res.ok()) break
    const body = (await res.json()) as { items: Vlan[] }
    const found = body.items.find((v) => v.vlan_id === vlanId)
    if (found) return found
    if (body.items.length < 200) break
  }
  const res = await request.post('/api/vlans', { data: { vlan_id: vlanId, name } })
  if (!res.ok()) throw new Error(`create vlan failed: ${res.status()} ${await res.text()}`)
  return res.json()
}

/**
 * VLAN matrix fixture: VLAN 3901 "E2E-MATRIX" carrying subnet 10.252.1.0/24 on
 * the E2E site, and VLAN 3902 "E2E-ORPHAN" with no subnet and no port (shown as
 * an orphan row). Idempotent.
 */
export async function ensureVlanMatrixData(
  request: APIRequestContext,
): Promise<{ vlan: Vlan; orphan: Vlan; subnet: Subnet }> {
  const site = await ensureSite(request)
  const vlan = await getOrCreateVlan(request, 3901, 'E2E-MATRIX')
  const orphan = await getOrCreateVlan(request, 3902, 'E2E-ORPHAN')
  const existing = await findByList<Subnet>(
    request,
    `/api/subnets?q=${encodeURIComponent(E2E_VLAN_SUBNET_CIDR)}&page_size=200`,
    (s) => s.cidr === E2E_VLAN_SUBNET_CIDR,
  )
  if (existing) {
    if (existing.vlan_id === vlan.id) return { vlan, orphan, subnet: existing }
    const put = await request.put(`/api/subnets/${existing.id}`, { data: { vlan_id: vlan.id } })
    if (!put.ok()) throw new Error(`update subnet failed: ${put.status()} ${await put.text()}`)
    return { vlan, orphan, subnet: await put.json() }
  }
  const res = await request.post('/api/subnets', {
    data: {
      cidr: E2E_VLAN_SUBNET_CIDR,
      site_id: site.id,
      vlan_id: vlan.id,
      description: 'E2E VLAN matrix subnet',
      dhcp_enabled: false,
    },
  })
  if (!res.ok()) throw new Error(`create subnet failed: ${res.status()} ${await res.text()}`)
  return { vlan, orphan, subnet: await res.json() }
}

/** Best-effort delete of a subnet by CIDR; no-op when absent (or already gone). */
export async function deleteSubnetByCidr(request: APIRequestContext, cidr: string): Promise<void> {
  const existing = await findByList<Subnet>(
    request,
    `/api/subnets?q=${encodeURIComponent(cidr)}&page_size=200`,
    (s) => s.cidr === cidr,
  )
  if (!existing) return
  const res = await request.delete(`/api/subnets/${existing.id}`)
  if (!res.ok() && res.status() !== 404) {
    throw new Error(`deleteSubnetByCidr failed for ${cidr}: ${res.status()} ${await res.text()}`)
  }
}

/**
 * Create a fresh switch with a timestamped name. Not idempotent on purpose —
 * each topology run gets its own pair so the link constraint (unique
 * port-pair) is satisfied even when DB state accumulates.
 */
export async function createSwitch(
  request: APIRequestContext,
  name: string,
  portCount = 4,
  roomId?: number,
): Promise<Switch> {
  const res = await request.post('/api/switches', {
    data: { name, port_count: portCount, ...(roomId ? { room_id: roomId } : {}) },
  })
  if (!res.ok()) throw new Error(`createSwitch failed: ${res.status()} ${await res.text()}`)
  const created: Switch = await res.json()
  createdSwitchIds.push(created.id)
  return created
}

export async function getFirstPort(request: APIRequestContext, switchId: number): Promise<Port> {
  const res = await request.get(`/api/switches/${switchId}/ports?page_size=1`)
  if (!res.ok()) throw new Error(`getFirstPort failed: ${res.status()} ${await res.text()}`)
  const body = (await res.json()) as { items: Port[] }
  if (body.items.length === 0) throw new Error(`switch ${switchId} has no ports`)
  return body.items[0]
}

export async function ensureLink(
  request: APIRequestContext,
  portAId: number,
  portBId: number,
): Promise<void> {
  const res = await request.post('/api/links', {
    data: { port_a_id: portAId, port_b_id: portBId, link_type: 'copper' },
  })
  // 409/422 means the link already exists between these ports — fine, the
  // post-condition is met. Anything else is a real failure.
  if (!res.ok() && res.status() !== 409 && res.status() !== 422) {
    throw new Error(`ensureLink failed: ${res.status()} ${await res.text()}`)
  }
}

/** Attach a fresh device to a switch port, so the switch gets a device group. */
async function attachDevice(
  request: APIRequestContext,
  name: string,
  roomId: number,
  port: Port,
  type: 'ap' | 'server' = 'ap',
): Promise<void> {
  const res = await request.post('/api/devices', { data: { name, type, room_id: roomId } })
  if (!res.ok()) throw new Error(`attachDevice failed: ${res.status()} ${await res.text()}`)
  const device: { id: number } = await res.json()
  createdDeviceIds.push(device.id)
  const put = await request.put(`/api/ports/${port.id}`, {
    data: { connected_device_id: device.id },
  })
  if (!put.ok()) throw new Error(`attachDevice port failed: ${put.status()} ${await put.text()}`)
}

/**
 * Topology fixture: two fresh switches with a link between port #1 of each,
 * placed in two different sites (so the estate is multi-site and opens
 * folded, as the specs expect) and two desk devices and one server attached to
 * switch A (so a device group plate and a server bundle exist). Names are timestamp-suffixed so concurrent /
 * repeat runs don't collide on the unique switch-name constraint. A fresh CI
 * database has none of this, so the specs must not rely on leftover dev data.
 */
export function seedTopologyPair(request: APIRequestContext): Promise<{ a: Switch; b: Switch }> {
  topologyPair ??= createTopologyPair(request).catch((err) => {
    topologyPair = null
    throw err
  })
  return topologyPair
}

async function createTopologyPair(request: APIRequestContext): Promise<{ a: Switch; b: Switch }> {
  const stamp = Date.now()
  const [roomA, roomB] = [
    await ensureRoom(request, E2E_SITE_CODE),
    await ensureRoom(request, E2E_SITE_CODE + '2'),
  ]
  const a = await createSwitch(request, `E2E-TOPO-A-${stamp}`, 4, roomA.id)
  const b = await createSwitch(request, `E2E-TOPO-B-${stamp}`, 4, roomB.id)
  const [pa, pb] = await Promise.all([getFirstPort(request, a.id), getFirstPort(request, b.id)])
  await ensureLink(request, pa.id, pb.id)
  const res = await request.get(`/api/switches/${a.id}/ports?page_size=4`)
  const ports = ((await res.json()) as { items: Port[] }).items
  // Two desk devices: the group plate reads "2 devices", the plural the
  // specs match on ("1 device" is a different label).
  await attachDevice(request, `E2E-AP1-${stamp}`, roomA.id, ports[1])
  await attachDevice(request, `E2E-AP2-${stamp}`, roomA.id, ports[2])
  await attachDevice(request, `E2E-SRV-${stamp}`, roomA.id, ports[3], 'server')
  return { a, b }
}

interface SeededIp {
  id: number
  address: string
  hostname: string | null
}

/**
 * Create a reserved IP in a subnet at its next free address, with a hostname
 * the caller made unique. Callers own the cleanup (`deleteIp`).
 */
export async function createIp(
  request: APIRequestContext,
  subnetId: number,
  hostname: string,
): Promise<SeededIp> {
  const free = await request.post(`/api/subnets/${subnetId}/next-free`)
  if (!free.ok()) throw new Error(`next-free failed: ${free.status()} ${await free.text()}`)
  const { address } = (await free.json()) as { address: string }
  const res = await request.post('/api/ips', {
    data: { subnet_id: subnetId, address, status: 'reserved', hostname },
  })
  if (!res.ok()) throw new Error(`createIp failed: ${res.status()} ${await res.text()}`)
  return res.json()
}

/** Best-effort delete of an IP created by a spec; a 404 (already gone) is fine. */
export async function deleteIp(request: APIRequestContext, id: number): Promise<void> {
  const res = await request.delete(`/api/ips/${id}`)
  if (!res.ok() && res.status() !== 404) {
    throw new Error(`deleteIp failed for ${id}: ${res.status()} ${await res.text()}`)
  }
}
