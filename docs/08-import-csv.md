# 08 — CSV import / export

CSV import is **the** preferred path to bootstrap Netforge from existing Excel files. One file per entity type. Separator `;` (Excel FR-compatible), encoding `UTF-8 BOM`.

## Common rules

- First line = headers, respect the case.
- Columns marked *required* must be filled in.
- Columns marked *reference* (e.g. `site_code`, `vlan_id`) perform a lookup on the existing entity — if not found, the import fails for that row.
- Import mode is configurable: **create_only**, **update_only**, **upsert** (key determined per entity, see tables).
- Dry-run available: the backend parses, validates, returns the report without writing.

## Formats

### Sites (`sites.csv`)

| Column | Required | Example | Comment |
|---------|-------------|---------|-------------|
| code | yes | `PAR` | Upsert key |
| name | yes | `Paris HQ` | |
| address | no | `12 rue X, 75001 Paris` | |

### Rooms (`rooms.csv`)

| Column | Required | Example | Comment |
|---------|-------------|---------|-------------|
| site_code | yes (ref) | `PAR` | Must exist |
| code | yes | `SALLE-SRV-01` | Upsert key together with `site_code` |
| description | no | `Rack A, U1-U42` | |

### VLANs (`vlans.csv`)

| Column | Required | Example | Comment |
|---------|-------------|---------|-------------|
| vlan_id | yes | `30` | Upsert key, 1-4094 |
| name | yes | `VLAN-VOIP` | |
| description | no | `Fanvil telephony` | |
| color | no | `#F97316` | Hex |

### VRFs (`vrfs.csv`)

| Column | Required | Example | Comment |
|---------|-------------|---------|-------------|
| name | yes | `tenant-a` | Upsert key |
| rd | yes (may be blank) | `65000:42` | Route distinguisher; unique when set. The column must be present (it is what tells a VRF file apart from other files) |
| description | no | `Tenant A routing space` | |

### Subnets (`subnets.csv`)

| Column | Required | Example | Comment |
|---------|-------------|---------|-------------|
| cidr | yes | `10.0.30.0/24` | Upsert key together with `vrf` (the same CIDR may exist in several VRFs) |
| gateway | no | `10.0.30.1` | Must be within the CIDR |
| vlan_id | no (ref) | `30` | VLAN number |
| site_code | yes (ref) | `PAR` | |
| description | no | `Floor 1 telephony` | |
| dhcp_enabled | no | `true` | bool |
| dhcp_range_start | no | `10.0.30.50` | |
| dhcp_range_end | no | `10.0.30.200` | |
| vrf | no (ref) | `tenant-a` | VRF **name**; blank = global scope. Import `vrfs.csv` first |
| parent_subnet | no (ref) | `10.0.0.0/16` | **CIDR** of the parent subnet, looked up in the row's own VRF. The parent must appear before its child and strictly contain it |

If the `vrf` / `parent_subnet` columns are absent (files exported before they existed) the subnet is matched by CIDR alone and its VRF and parent are left untouched. When the columns are present, a blank cell means "global VRF" / "no parent".

### IPs (`ips.csv`)

| Column | Required | Example | Comment |
|---------|-------------|---------|-------------|
| address | yes | `10.0.30.47` | Upsert key |
| status | yes | `assigned` | `reserved`, `assigned`, `dhcp` |
| hostname | no | `fanvil-accueil-01` | |
| mac | no | `aa:bb:cc:dd:ee:ff` | Accepted formats: `aa:bb:...`, `aa-bb-...`, `aabb.ccdd...` |
| device_name | no (ref) | `fanvil-accueil-01` | If provided, lookup on `devices.name`; created if missing and `auto_create_device=true` |
| description | no | `Fanvil X3U phone reception` | |
| subnet | no (ref) | `10.0.30.0/24` | CIDR of the exact subnet holding the IP. Written by the export |
| vrf | no (ref) | `tenant-a` | VRF **name** of that subnet; blank = global scope |

Note: `subnet_id` is never given as an id. When the `subnet` column is present the IP goes into the subnet with that exact (`vrf`, `cidr`) and the row fails if there is none. When it is absent (older files) the subnet is derived from the address: the most specific (longest prefix) subnet containing it, ties between VRFs going to the oldest subnet. Exports always write `subnet` and `vrf`, which is what keeps IPs in nested subnets and in CIDRs repeated across VRFs in the right place on a restore.

### Devices (`devices.csv`)

| Column | Required | Example | Comment |
|---------|-------------|---------|-------------|
| name | yes | `srv-ad-01` | Upsert key |
| type | yes | `server` | enum |
| vendor | no | `Dell` | |
| model | no | `PowerEdge R640` | |
| serial | no | `7X8Y9Z0` | |
| site_code | no (ref) | `PAR` | |
| room_code | no (ref) | `SALLE-SRV-01` | |
| description | no | `Primary domain controller` | |

### Switches (`switches.csv`)

| Column | Required | Example | Comment |
|---------|-------------|---------|-------------|
| name | yes | `SW-SRV-01` | Upsert key |
| vendor | no | `Aruba` | |
| model | no | `2930F-48G` | |
| serial | no | `CN12AB3DEF` | |
| management_ip | no | `10.0.10.251` | |
| site_code | yes (ref) | `PAR` | |
| room_code | yes (ref) | `SALLE-SRV-01` | |
| rack_position | no | `U12` | |
| port_count | yes | `48` | On creation, generates N ports |
| firmware_version | no | `WC.16.10.0023` | |

**Important**: if a switch is **created**, ports 1..N are auto-generated empty. If the switch already exists (upsert), `port_count` cannot be reduced without explicit confirmation.

### Ports (`ports.csv`)

| Column | Required | Example | Comment |
|---------|-------------|---------|-------------|
| switch_name | yes (ref) | `SW-SRV-01` | |
| number | yes | `14` | Upsert key together with `switch_name` |
| label | no | `Accounting office 3` | |
| mode | no | `access` | `access`, `trunk`, `hybrid`, `disabled` — default `access` |
| native_vlan | no (ref) | `30` | VLAN number |
| trunk_vlans | no | `10,20,30` | Comma-separated list |
| admin_status | no | `up` | default `up` |
| device_name | no (ref) | `fanvil-accueil-01` | Connected device |
| connected_ip | no | `10.0.30.47` | IP seen on this port |
| notes | no | `Blue cable B14` | |

### Links (`links.csv`)

| Column | Required | Example | Comment |
|---------|-------------|---------|-------------|
| switch_a | yes (ref) | `SW-SRV-01` | |
| port_a | yes | `48` | |
| switch_b | yes (ref) | `SW-ETAGE-01` | |
| port_b | yes | `24` | |
| link_type | no | `fiber` | `copper`, `fiber`, `dac`, `virtual` — default `copper` |
| speed_mbps | no | `10000` | |
| description | no | `Floor 1 uplink` | |

### Cables (`cables.csv`)

| Column | Required | Example | Comment |
|---------|-------------|---------|-------------|
| label | yes (may be blank) | `PA-CR12-A03` | Matches a cable in stock (no endpoints), see below |
| switch_a | yes (ref, may be blank) | `SW-SRV-01` | |
| port_a | yes (may be blank) | `48` | |
| switch_b | yes (ref, may be blank) | `SW-ETAGE-01` | |
| port_b | yes (may be blank) | `24` | |
| length_m | no | `3` | 0-10000 |
| color | no | `blue` | |
| vendor | no | `Corning` | |
| part_number | no | `OS2-LC-LC` | |
| serial | no | `A1B2C3` | |
| installed_on | no | `2026-03-01` | ISO date |
| last_tested_on | no | `2026-09-15` | ISO date |
| notes | no | `Label faded` | |

A cable is attached to the link whose endpoints are given: the four endpoint columns are either all filled (the link must already exist, so import `links.csv` first; upsert key = that link) or all blank (cable in stock). A stock row without a `label` always creates a new cable. A stock row with a `label` is matched one-to-one, in id order, to the existing stock cables carrying that label (a cable already matched earlier in the same import is not matched again); rows left unmatched create new cables. So a restore into an empty database reproduces every stock cable, two stock cables sharing a label included, and re-importing a file does not duplicate labelled ones. Endpoints use the same natural keys as `links.csv`, never database ids.

## Behavior

### Spreadsheet formula guard

Exports neutralise spreadsheet formula injection: any text cell starting with `=`, `+`, `-`, `@`, a tab or a carriage return gets one leading `'` (so a device named `-core` is written `'-core`). The import removes exactly that one leading `'` from every cell, and only when the next character is one of those six, so an exported file re-imports to the original values (`'-core` becomes `-core`, while `'abc` stays `'abc`). A value that really starts with `'` followed by one of those characters cannot be told apart from a guarded one and loses its quote.

### Upsert
- Upsert key (column or combination) is spelled out in each table.
- If the entity exists → update the provided columns (empty columns = untouched). A blank cell of an optional text column is "no value": it leaves an existing value as it is and is stored as NULL (never `""`) on creation.
- If it does not exist → create.

### Errors
- The backend parses the entire file and applies the mutations in a single **transaction**.
- On any error, **full rollback** and a detailed row-by-row report is returned.
- Report:
```json
{
  "parsed_rows": 124,
  "ok_rows": 120,
  "error_rows": [
    { "line": 17, "column": "vlan_id", "value": "999", "error": "VLAN 999 not found" },
    { "line": 23, "column": "address", "value": "10.0.99.5", "error": "No subnet contains this IP" }
  ],
  "applied": false  // true if dry_run=false and no error
}
```

### Recommended import order

For a from-scratch install, import in this order (dependencies):

1. `sites.csv`
2. `rooms.csv`
3. `vlans.csv`
4. `vrfs.csv` (before subnets, which reference VRFs by name)
5. `subnets.csv`
6. `devices.csv`
7. `switches.csv`
8. `ips.csv` (after devices for the `device_name` lookup)
9. `ports.csv` (after IPs because `connected_ip` resolves against `ips.address`)
10. `links.csv`
11. `cables.csv` (after links, which it resolves by endpoints)

## Bulk / auto-detect import

For a fresh install or a full restore, you don't have to upload each CSV one
by one. The Import view's **All at once** tab lets you drop every CSV (or a
single `.zip` archive) in one shot — the backend routes each file to the
right entity based on its header row, then applies them in the dependency
order above, all inside a single transaction.

### Auto-detect endpoint

`POST /api/imports/detect` — multipart `file=<csv>`. Inspects the first line
and returns the most likely entity:

```json
{
  "entity": "switches",
  "confidence": 0.95,
  "headers": ["name", "port_count", "vendor"],
  "matched_required": ["name", "port_count"],
  "missing_required": [],
  "unknown_headers": [],
  "candidates": { "sites": 0.0, "devices": 0.0, "switches": 0.95, ... }
}
```

`entity` is `null` when no entity has all its required columns; `missing_required`
then lists the columns the closest candidate would need.

### Bulk endpoint

`POST /api/imports/bulk` — multipart `files=<csv>` (repeated) and/or
`files=<zip>`. Each non-ZIP file goes through detection; ZIPs are unpacked
in-memory and their `.csv` members detected individually. Hard caps:

- ≤ 50 files per request
- ≤ 50 MiB total across all files
- ≤ 10 MiB per CSV
- ≤ 50 MiB uncompressed for a ZIP

Files that fail detection are reported per-file without starting the
transaction, so you can fix everything in one pass.

Response:

```json
{
  "files": [
    {
      "filename": "sites.csv",
      "detected_entity": "sites",
      "parsed_rows": 3,
      "ok_rows": 3,
      "error_rows": []
    },
    {
      "filename": "vlans.csv",
      "detected_entity": "vlans",
      "parsed_rows": 12,
      "ok_rows": 12,
      "error_rows": []
    }
  ],
  "total_parsed_rows": 15,
  "total_ok_rows": 15,
  "applied": true
}
```

`applied=true` means every file committed. Any error in any file rolls the
whole batch back (`applied=false`), and the offending file's `error_rows`
pinpoint the cause; files we never got to run are listed with empty results
so the UI can show them as skipped.

## Export

`GET /api/exports/{entity}` returns a file in the same format as the import. It enables clean round-trips (export → edit in Excel → re-import as upsert).

### Bulk export

`GET /api/exports/all` produces a ZIP archive containing every entity as its own CSV (`sites.csv`, `rooms.csv`, …, `links.csv`, `cables.csv`; VRFs, the subnet hierarchy and cables included). Filename: `netforge-export-YYYY-MM-DD.zip`.

The archive structure is **exactly** what `POST /api/imports/bulk` accepts — drop the ZIP back into the Import view to round-trip it (a fresh restore reapplies every entity in dependency order inside one transaction). It's the canonical logical backup, complementary to `pg_dump`:

- `pg_dump` is byte-perfect but binary-format and Postgres-version-coupled.
- `/api/exports/all` is human-readable CSV, editable in Excel, and survives a schema migration as long as the column names match the importer.

Available to any authenticated user; permissions are not narrowed on this route because read-only viewers can already download every entity individually.

The Import view has a **Download all (ZIP)** button in its header that triggers this endpoint.
