# 09 — Graph topology

## Goal

Let you **see** the network at a glance: switches, links, paths, sites. A visual diagnostic tool (where does traffic go, which switches are cascaded, which link is saturated) and a presentation tool (diagram for an audit, a mentor, a contractor).

The core design constraint is **readability under load**: a mid-size estate has a few dozen switches and a few hundred attached devices, and a graph that draws every one of them at once is unreadable. The page follows the pattern NetBird's dashboard uses for its control center: rich HTML nodes, aggregation plates with counts, and progressive disclosure.

## Engine: Vue Flow

[Vue Flow](https://vueflow.dev) (`@vue-flow/core`, the Vue port of the xyflow family), plus:

- `@vue-flow/background`: the dot-grid backdrop.
- `@dagrejs/dagre`: synchronous layered layout, run per site band.
- `html-to-image`: PNG export of the rendered DOM.

Why not Cytoscape.js anymore (the v1 engine):

- **Nodes are Vue components in the DOM.** Design tokens (CSS custom properties) apply directly, so both themes work with zero duplicated colour tables, and the theme flip costs nothing. Cytoscape painted to a canvas that could not read CSS vars, forcing a hand-mirrored hex palette.
- **Accessibility.** Every plate is a focusable `role="button"` with an `aria-label`; the old canvas was `aria-hidden` and pointer-only.
- **Testability.** Playwright asserts on the graph itself now, not on side channels.
- **Bundle.** The topology chunk dropped from ~565 kB to ~270 kB minified.

## What renders

| Element | Rendering |
| --- | --- |
| Site | A **band**, and the unit the page folds by. Folded it is a summary strip (name, switch/device/cable counts, port fill); unfolded it is the shelf its plates are mounted on |
| Room | **Not a container** — a caption on the plate, plus the room filter |
| Switch | Engraved rack plate (the darkest surface in both themes): accent tab on the mounting edge, hostname, `room · vendor`, port meter along the bottom lip. Wider plate at ≥ 48 ports; dashed border and a dead tab when isolated |
| Servers | Their **own** bundle per switch — a dark rack plate, never mixed with the desk devices. Unfolded, each server plate carries `switch:port` and its room, and warns when no port is recorded |
| Devices | Everything else, **folded by default** into one dashed "N devices" slot per switch. The slot stays on the canvas when unfolded — it is the members' header and the only way to fold them back |
| Cable (`link`) | Inside a band: dagre's routed polyline, threaded between the plates it passes. Width by `speed_mbps`, dash by `link_type` |
| Inter-site cable | Routed by the band-level layout pass, which also decides where the bands go — so the cable is short because its two sites were placed next to each other |
| Attachment | Thin, quiet drop line; anything folded away collapses into one counted bundle |
| LAG / parallel cables | Indexed perpendicular fan-out so N cables between the same pair stay countable |

Edge labels (`port ↔ port · speed`) appear on hover or selection only — labels on every edge are exactly the clutter the aggregation removes. Below ~0.55 zoom, secondary node text (vendor, port meter) is CSS-hidden so the far view reads as shapes.

Selecting a node dims everything outside its closed neighbourhood (its band stays lit for context) and sets a slow travelling stroke running along the cables that survive — the one animation on the canvas.

Focus passes **through** an unfolded group plate. The cable really runs switch → plate → device, so stopping the highlight at the plate broke the chain exactly where someone was trying to follow it: selecting a switch now lights the drops it feeds, and selecting a device lights its way back up to the port. Selecting from the List view auto-expands the group plate hiding a device.

## Folding

Two levels, and between them they are what keeps a large estate readable.

**Sites.** A deployment with more than one site opens with every band folded.
That is deliberately the landing view: a scannable column of site strips with
the inter-site cables running between them is the WAN topology, which is the
question a multi-site estate actually raises first. Unfold the one site you
came for; the toolbar folds or unfolds them all. Folding a band rewrites the
layout, so the canvas reframes itself once the new plates have been measured
(`refit`, not `fit` — fitting before measurement frames the old bounds and
leaves half the graph off-canvas).

**Servers.** Rack equipment (`RACK_DEVICE_TYPES`, currently `server`) bundles separately from printers, phones and access points, and renders as a plate rather than a light slot. "23 devices" cannot answer *where are my servers*, so the count is split at the source: the site strip carries a server tally of its own, and the bundle on a switch says "5 servers". Unfolding it gives one plate per server carrying the two things people come for — the switch and port it is patched into, and the room it sits in. A server with no recorded port says so, in the warning tone, rather than showing a blank.

**Devices.** Every bundle folds to one slot per switch. The slot stays put
when unfolded: it becomes the members' header, the chevron turns, and it is
the control that folds them back. An unfolded group with no visible handle
was a one-way door — the canvas only ever accumulated.

Selecting something that is currently folded away (from the List view, from a
neighbour link) unfolds exactly what it takes to show it, and nothing more.

## Layout

Two dagre passes, one nested in the other, both synchronous — so the whole thing stays an ordinary `computed`, and it never measures the DOM (plate dimensions are fixed in `types.ts` and the components render to them).

**Inside a band**, `rankdir: LR` per connected component. Ranks fall out as the real network tiers — core, then distribution, then access, then what hangs off them — which is what makes the picture read as a diagram. Chains get a row each; lone nodes (an unpatched switch, an unplugged bundle) wrap into a shelf underneath instead of each claiming a row.

**Across bands**, the same engine one level up and in the same direction: bands are the nodes, inter-site cables are the edges, `rankdir: LR`. Dagre puts connected sites near each other and routes each cable around the bands it would otherwise cross. The whole page then reads left to right at every scale — from the core site out to the edge ones, and inside each, from the core switch out to the drops. On a hub-and-spoke estate the folded view comes out as the WAN topology drawn as a tree, which is exactly the question a multi-site network raises first.

The opening frame is an honest `fitView` capped at 1:1.

### Rearranging by hand

Sites can be dragged, and the gesture is meant to feel like picking something up: the band **tilts** out of the plane, scales up and takes a heavy shadow — the tilt is what sells it, since scale alone is barely readable on a shelf the width of a site. Everything else steps back to half strength, the cables leaving it come up to full so you can see what travels with it, and on release it overshoots and settles through a short rotate/scale keyframe. That last part is the difference between a value changing and an object being put down. Under the hand the node itself has no transition — that would read as lag, not weight.

Layout changes are animated too: fold a site open and the others **glide** to their new places over 300 ms, so it reads as the same diagram rearranging rather than a different one appearing. SVG paths cannot be transitioned along with them, so the cables fade out for the length of the move and come back on the far side.

Plates inside a band cannot be dragged on their own: their cables are routed relative to the band, so the band moves as one piece and everything it holds stays true.

The header stays a plain click for folding. Re-run layout puts everything back. Positions are not persisted.

### Cable routing

No cable is a straight line between two plates. That was the last thing standing between this view and being readable: cables ran over the plates in between, and every cable off one switch left from the same pixel and travelled as one thick line until it diverged.

Every cable's path is a **dagre polyline**, from whichever pass owns it. Dagre inserts dummy nodes for every rank an edge spans and threads the cable between the real nodes, so the bend points *are* the routing — the two endpoints alone cannot describe it. Both passes run as multigraphs (`multigraph: true`), so a LAG stays N edges rather than collapsing to one. The layout translates the points into canvas space; the edge component smooths the polyline rather than redrawing it.

An inter-site cable keeps dagre's band-level route and is pulled in at each end to the plate that owns it — when the band is folded, the strip *is* that plate, so the route already lands right. Sites can be dragged, so the route is stored with the positions both bands had when it was computed, and the edge component **warps** it by how far each end has since moved, interpolated along the path. Both ends stay attached and the routed shape survives; recomputing a fresh curve every frame is what made the cables look like rubber bands.

Between two folded strips a cable *is* the topology being asked about, so it reads plainly (0.5). Once a site is unfolded the same cable is context running past its plates — a dozen at full strength drown the sites they connect, so those sit back at 0.2. **Hovering a site brings up every cable leaving it**, which is how "what is this site wired to" gets answered without clicking anything.

Inter-site cables flow continuously: the dash pattern travels along the path forever, the way NetBird's control centre draws a live link. At rest opacity it is a pulse rather than a distraction, and it is what makes a WAN run read as carrying something rather than being a drawn line.

Edges render **under** the plates (`zIndex: 0`). A cable passing behind a switch is occluded by it; drawn on top it reads as a cable *into* that switch, which is the exact confusion this is all about.

Because the paths are computed rather than derived from live node positions, **leaf plates are not draggable** — a dragged plate would leave its cables behind, and a graph that lies about what is connected is worse than one you cannot rearrange.

#### What was tried first

Hand-rolled routing, twice, and both were worse:

- *Straight plate-to-plate lines with lane offsets.* They crossed every band between their endpoints and each other, and the eye lost the thread the moment two of them touched.
- *Reserved gutters and channels* — bands packed into columns for a nice aspect ratio, cables sent down lanes between them. Nothing overlapped, and it was still unreadable: every cable came out a five-legged detour, and a dozen of them read as a lattice laid over the sites.

The fix was not better routing. It was letting the layout engine decide **where the bands go**, so the cables are short before anything has to route them.

### Why not nested site/room boxes

The first pass drew sites containing rooms containing switches. On a real estate that is thirty-odd nested rectangles scattered across the canvas with cables crossing all of them — structurally faithful and completely unreadable. Bands give the eye a reading order (down by site, across by tier) and leave the cables somewhere to go; the room survives where it is actually useful, on the plate and in the filter.

## Data flow

`GET /api/topology?site_id&room_id&vlan_id&include_devices` is unchanged from v1 — see [04-api.md](04-api.md). Filters stay server-side so the payload's `stats` always describe exactly what is on screen, truncation included. Aggregation, expansion, selection and focus dim are pure client state in `useTopologyGraph` — no refetch.

Component split (`frontend/src/components/topology/`):

```
useTopologyGraph.ts   transform + layout: payload + expand-state → positioned nodes/edges
types.ts              node/edge data unions, fixed plate dimensions
TopologyFlow.vue      <VueFlow> wrapper: rendering, viewport, PNG export
nodes/…, edges/…      SwitchNode, DeviceNode, DeviceGroupNode, BandNode, LinkEdge
TopologyFilters.vue   site / room / VLAN / devices / view-mode controls
TopologyLegend.vue    media-style key, as a status rail along the bottom edge
TopologyInspector.vue selection details, neighbours, link actions (events only)
TopologyListView.vue  the same payload as two accessible tables
```

`views/TopologyView.vue` owns data and mutations; everything under `components/topology/` is presentation over props and events. The transform is unit-tested (`useTopologyGraph.test.ts`): folding at both levels, band assignment and emission order, cross-band detection and lane assignment, auto-reveal, focus sets, parallel-edge indexing, determinism.

### Manual link management

Admins can create / edit / delete links directly from the topology view, no CSV round-trip required:

- A **+ New link** button in the toolbar opens a modal with two switch+port pickers; ports are fetched per-side when the user picks a switch. The modal POSTs to `/api/links/by-name`, so the user never has to know the numeric port id.
- Selecting an edge (graph or list) surfaces **Edit** / **Delete** actions in the inspector. Edit only mutates metadata (`link_type`, `speed_mbps`, `description`) — endpoints are immutable; to move a link, delete and recreate it. This mirrors the DB-level uniqueness constraint on `(port_a_id, port_b_id)`.
- Both buttons are gated on `useAuth().isAdmin`, but the backend is the source of truth: viewers calling the same endpoints get a 403.

## Special cases

### Orphan switch
A switch with no incident edge **in the current payload** gets a dashed outline (the legend explains it). Derived client-side, because "isolated" only means anything relative to the edges on screen — a VLAN filter can legitimately hide the cable that connects it.

### Multi-homed devices
A device attached to several switches lives in its first switch's group plate; collapsed edges from the other switches aggregate towards that same plate.

### LAG / LACP bundles
A LAG = N separate links between the same two switches; the edge component fans them out by index. No visual grouping yet (possible v2).

## PNG export

`html-to-image`'s `toPng` on the rendered wrapper, 2× pixel ratio, background from the `--color-bg` token; falls back to `skipFonts` if font embedding fails. Exports what is on screen.

## Performance

- Folding is the load-bearing choice. A multi-site estate renders one strip per site until you ask for more; inside a site, 500 devices collapse into at most one plate per switch.
- Unfolding is per-site and per-switch, never global unless you ask for it.
- Backend caps stay at 500 switches + 500 devices + 2 000 edges (`truncated: true` beyond).

### Pagination

The view loads the switch / room / site lists via `fetchAllPages`, which loops over the standard paginated endpoints until everything is in memory. This means deployments with > 200 switches in a single site are no longer silently truncated (the previous fixed `page_size=200` request was a hard ceiling). Cost is one extra round-trip per 200-row block — invisible up to a few thousand items.

## v2 evolutions

- Link colors based on saturation (requires SNMP polling).
- Path highlighting: click 2 switches, the path is highlighted.
- VLAN overlay: check a VLAN → display only the links carrying it.
- Traffic animation (real-time or simulated).
- elkjs (`layered`) as a drop-in for the per-band dagre pass if very dense meshes appear — the layout is isolated behind `layoutBand`/`packBands` for exactly that swap.
