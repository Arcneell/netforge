import { expect, test, type Page } from '@playwright/test'
import { cleanupSeededSwitches, seedTopologyPair } from './seed-helpers'

// seedTopologyPair creates a fresh, timestamped pair of switches on every run
// (see seed-helpers.ts) — clean them up so repeated runs don't leave orphan
// switches (and their auto-generated ports) in the dev database.
test.afterAll(async ({ request }) => {
  await cleanupSeededSwitches(request)
})

/**
 * Topology view smoke tests.
 *
 * The graph is Vue Flow: every plate is a real DOM element with a role and an
 * aria-label, so the graph itself is assertable — no more canvas side
 * channels. The List view keeps its own coverage as the keyboard/AT parity
 * path: anything a test cannot reach there is also something a keyboard user
 * cannot reach.
 *
 * A multi-site estate — which the dev database is — opens with every site
 * folded to a summary strip, so tests that want plates unfold first.
 */

/** Unfold every site band, so the switch plates are on the canvas. */
async function unfoldSites(page: Page) {
  // The control only exists once the payload has produced bands, and it is
  // absent entirely on a single-site deployment.
  await expect(page.locator('.vue-flow__node-band').first()).toBeVisible()
  const unfold = page.getByRole('button', { name: /unfold every site|déplier tous les sites/i })
  if (await unfold.count()) await unfold.click()
  await expect.poll(async () => page.locator('.vue-flow__node-switch').count()).toBeGreaterThan(0)
}

/** Switch to the list and return the row for `name`, scrolled into view.
 *
 * A dev database holds a few hundred rows, so a seeded switch is far below the
 * fold — `toBeVisible()` on it fails for scroll position rather than for
 * anything the test cares about.
 */
async function listRow(page: Page, name: string) {
  await page.getByRole('button', { name: /^(List|Liste)$/ }).click()
  const row = page.getByText(name, { exact: true }).first()
  await row.scrollIntoViewIfNeeded()
  return row
}

test('graph view loads with a working toolbar and real data', async ({ page, request }) => {
  await seedTopologyPair(request)
  await page.goto('/topology')

  await expect(page.getByRole('heading', { name: /topology|topologie/i })).toBeVisible()

  // The empty-state copy is a sentinel — its presence means no data loaded.
  await expect(page.getByText(/nothing to map yet|rien à cartographier/i)).toBeHidden()

  // The toolbar mounts with the canvas.
  await expect(page.getByRole('button', { name: /fit to screen|ajuster/i })).toBeEnabled()
  await expect(page.getByRole('button', { name: /export png|exporter en png/i })).toBeEnabled()

  // The permanent legend is part of the redesign: media styles carry meaning,
  // so the key has to be on screen while scanning, not only on selection.
  await expect(page.getByText(/^(Legend|Légende)$/)).toBeVisible()
})

test('graph plates are real DOM: selecting a switch fills the inspector', async ({
  page,
  request,
}) => {
  const { a } = await seedTopologyPair(request)
  await page.goto('/topology')
  await unfoldSites(page)

  // The seeded switch renders as a focusable plate with an aria-label —
  // exactly what the old canvas could never offer Playwright or a keyboard.
  const plate = page.getByRole('button', { name: new RegExp(`^(Switch|Commutateur) ${a.name}$`) })
  await expect(plate).toBeVisible()
  await plate.click()

  const inspector = page.getByRole('complementary', {
    name: /selection details|détails de la sélection/i,
  })
  await expect(inspector).toContainText(a.name)
})

test('device group plates unfold and fold back', async ({ page, request }) => {
  await seedTopologyPair(request)
  await page.goto('/topology')
  await unfoldSites(page)

  // The dev database has attached devices, so at least one aggregation plate
  // ("N devices") must be on the canvas.
  const group = page.getByRole('button', { name: /(devices|équipements) —/ }).first()
  await expect(group).toBeVisible()
  const before = await page.locator('.vue-flow__node-device').count()

  await group.click()
  await expect
    .poll(async () => page.locator('.vue-flow__node-device').count())
    .toBeGreaterThan(before)

  // The plate stays put and folds them back — without it, unfolding was a
  // one-way door and the canvas only ever grew.
  await page
    .getByRole('button', { name: /(devices|équipements) —/ })
    .first()
    .click()
  await expect.poll(async () => page.locator('.vue-flow__node-device').count()).toBe(before)
})

test('a multi-site estate opens folded, one strip per site', async ({ page, request }) => {
  await seedTopologyPair(request)
  await page.goto('/topology')

  // Folded is the readable "everything" view: strips, not four hundred
  // plates. The seeded switches live inside one of them.
  await expect(page.locator('.vue-flow__node-band').first()).toBeVisible()
  await expect(page.locator('.vue-flow__node-switch')).toHaveCount(0)

  await unfoldSites(page)
  await expect.poll(async () => page.locator('.vue-flow__node-switch').count()).toBeGreaterThan(0)
})

test('a site strip unfolds by clicking it, and stays draggable', async ({ page, request }) => {
  await seedTopologyPair(request)
  await page.goto('/topology')
  const strip = page.locator('.vue-flow__node-band').first()
  await expect(strip).toBeVisible()

  // Sites are draggable, so the header has to keep working as a plain click —
  // a gesture that only ever moved the site would hide the fold entirely.
  await strip.locator('.nf-band-header').click()
  await expect.poll(async () => page.locator('.vue-flow__node-switch').count()).toBeGreaterThan(0)

  const before = await strip.boundingBox()
  await page.mouse.move(before!.x + 40, before!.y + 8)
  await page.mouse.down()
  await page.mouse.move(before!.x + 160, before!.y + 68, { steps: 10 })
  await page.mouse.up()
  await expect.poll(async () => (await strip.boundingBox())!.x).toBeGreaterThan(before!.x + 40)
})

test('servers bundle apart from desk devices and carry their patch point', async ({
  page,
  request,
}) => {
  const { a } = await seedTopologyPair(request)
  await page.goto('/topology')
  await unfoldSites(page)

  // A server bundle is its own plate — a count that mixed servers with
  // printers could never answer "where are my servers".
  const servers = page.getByRole('button', { name: /(servers?|serveurs?) —/ }).first()
  await expect(servers).toBeVisible()
  await servers.click()

  const plate = page.locator('.vue-flow__node-server').filter({ hasText: a.name }).first()
  await expect(plate).toBeVisible()
  // The plate names the switch it is patched into.
  await expect(plate).toContainText(a.name)
})

test('list view exposes the same graph as keyboard-reachable tables', async ({ page, request }) => {
  const { a, b } = await seedTopologyPair(request)
  await page.goto('/topology')

  const rowA = await listRow(page, a.name)
  await expect(rowA).toBeVisible()

  // Selecting a row drives the inspector — the same interaction the canvas
  // offers via tap, available here without a pointer.
  await rowA.click()
  // By name, not by tag: the app sidebar is an <aside> too, and an unnamed
  // `locator('aside')` picks that one.
  const inspector = page.getByRole('complementary', {
    name: /selection details|détails de la sélection/i,
  })
  await expect(inspector).toContainText(a.name)

  // The neighbour list is a graph edge rendered as a control: following it
  // moves the inspector to the other end of the seeded link.
  await inspector.getByRole('button', { name: new RegExp(b.name, 'i') }).click()
  await expect(inspector).toContainText(b.name)
})

test('turning devices off refetches without dropping switches', async ({ page, request }) => {
  const { a } = await seedTopologyPair(request)
  await page.goto('/topology')

  const devicesToggle = page.getByRole('checkbox')
  await expect(devicesToggle).toBeChecked()
  await devicesToggle.uncheck()

  // The switch-only view must still hold the seeded switch. A filter that
  // dropped switches along with devices is the regression worth catching.
  await expect(page.getByText(/nothing to map yet|rien à cartographier/i)).toBeHidden()
  await expect(await listRow(page, a.name)).toBeVisible()
})
