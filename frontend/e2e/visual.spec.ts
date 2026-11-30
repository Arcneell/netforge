import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

/**
 * Visual regression harness — opt-in, never part of CI.
 *
 * Built to prove a styling-layer migration (e.g. Tailwind 3 -> 4) changes no
 * pixel: capture baselines on the old build, upgrade, re-run, expect zero
 * diffs. Baselines are OS/font-rendering specific, so they are git-ignored
 * (`e2e/visual.spec.ts-snapshots/`) and `playwright.config.ts` excludes every
 * `@visual` test from the normal run via `grepInvert`.
 *
 * Needs the same stack as the e2e suite (backend with AUTH_PROVIDER=dev +
 * Vite dev server) and a database with realistic data, e.g. the output of
 * `python scripts/build_demo_bundle.py` imported through `/api/imports/bulk`.
 * Keep the same database between the baseline and the comparison run.
 *
 *   # 1. baselines, on the build you are migrating FROM
 *   VISUAL=1 npx playwright test e2e/visual.spec.ts --update-snapshots
 *   # 2. after the migration: must report zero diffs
 *   VISUAL=1 npx playwright test e2e/visual.spec.ts
 *
 * (`VISUAL=1` lifts the config's `grepInvert: /@visual/` for that run.)
 *
 * Determinism: fixed viewport and locale, clock frozen, animations disabled,
 * reduced motion, theme written to localStorage before first paint.
 */

const THEMES = ['light', 'dark'] as const
const FIXED_TIME = new Date('2026-01-15T10:00:00Z')

test.use({
  viewport: { width: 1440, height: 900 },
  locale: 'en-US',
  timezoneId: 'UTC',
  reducedMotion: 'reduce',
})

interface Ids {
  subnetId: number
  ipId: number
  vlanId: number
  switchId: number
  portId: number
  deviceId: number
}

async function firstOf<T>(request: APIRequestContext, path: string): Promise<T> {
  const res = await request.get(path)
  expect(res.ok(), `${path} -> ${res.status()}`).toBeTruthy()
  const body = await res.json()
  const items: T[] = Array.isArray(body) ? body : body.items
  expect(items.length, `${path} returned no rows`).toBeGreaterThan(0)
  return items[0]
}

async function resolveIds(request: APIRequestContext): Promise<Ids> {
  const subnets = await (await request.get('/api/subnets?page_size=200')).json()
  const subnet = subnets.items.find((s: { cidr: string }) => s.cidr === '10.10.10.0/24')
  expect(subnet, 'demo subnet 10.10.10.0/24 missing — import the demo bundle').toBeTruthy()
  const ip = await firstOf<{ id: number }>(request, `/api/ips?subnet_id=${subnet.id}&page_size=1`)
  const vlan = await firstOf<{ id: number }>(request, '/api/vlans?page_size=1')
  const sw = await firstOf<{ id: number; name: string }>(request, '/api/switches?page_size=1')
  const port = await firstOf<{ id: number }>(request, `/api/switches/${sw.id}/ports?page_size=1`)
  const device = await firstOf<{ id: number }>(request, '/api/devices?page_size=1')
  return {
    subnetId: subnet.id,
    ipId: ip.id,
    vlanId: vlan.id,
    switchId: sw.id,
    portId: port.id,
    deviceId: device.id,
  }
}

async function prepare(page: Page, theme: (typeof THEMES)[number]) {
  await page.clock.setFixedTime(FIXED_TIME)
  await page.addInitScript((t) => {
    try {
      localStorage.setItem('netforge.theme', t)
    } catch {
      /* storage unavailable — the app falls back to the OS preference */
    }
  }, theme)
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle')
  await page.evaluate(() => document.fonts.ready)
  // Let post-network renders (Vue Flow layout, lazy chunks, form option lists
  // that fill in after their own fetch) flush: wait until the DOM stops
  // changing for three consecutive samples.
  let last = -1
  let stable = 0
  for (let i = 0; i < 40 && stable < 3; i++) {
    await page.waitForTimeout(150)
    const size = await page.evaluate(() => document.body.innerHTML.length)
    stable = size === last ? stable + 1 : 0
    last = size
  }
}

async function shot(page: Page, name: string, theme: string) {
  await settle(page)
  await expect.soft(page).toHaveScreenshot(`${name}-${theme}.png`, {
    animations: 'disabled',
    caret: 'hide',
    maxDiffPixelRatio: 0.01,
  })
}

let ids: Ids

test.beforeAll(async ({ playwright, baseURL }) => {
  const ctx = await playwright.request.newContext({
    baseURL,
    storageState: '.playwright-auth.json',
  })
  ids = await resolveIds(ctx)
  await ctx.dispose()
})

function routes(): [string, string][] {
  return [
    ['dashboard', '/'],
    ['subnets', '/subnets'],
    ['subnet-new', '/subnets/new'],
    ['subnet-detail', `/subnets/${ids.subnetId}`],
    ['subnet-edit', `/subnets/${ids.subnetId}/edit`],
    ['ip-new', `/subnets/${ids.subnetId}/ips/new`],
    ['ip-edit', `/ips/${ids.ipId}/edit`],
    ['vlans', '/vlans'],
    ['vlan-new', '/vlans/new'],
    ['vlan-edit', `/vlans/${ids.vlanId}/edit`],
    ['switches', '/switches'],
    ['switch-new', '/switches/new'],
    ['switch-detail', `/switches/${ids.switchId}`],
    ['switch-edit', `/switches/${ids.switchId}/edit`],
    ['port-edit', `/switches/${ids.switchId}/ports/${ids.portId}/edit`],
    ['devices', '/devices'],
    ['device-new', '/devices/new'],
    ['device-edit', `/devices/${ids.deviceId}/edit`],
    ['topology-graph', '/topology'],
    ['insights', '/assistant/insights'],
    ['ask', '/assistant/ask'],
    ['drafts', '/assistant/drafts'],
    ['import', '/data/import'],
    ['audit', '/data/audit'],
    ['snapshots', '/data/snapshots'],
    ['settings', '/settings'],
    ['forbidden', '/403'],
    ['not-found', '/this-route-does-not-exist'],
  ]
}

for (const theme of THEMES) {
  test.describe(`@visual ${theme}`, () => {
    // Playwright collects tests before beforeAll runs, so the route table is
    // resolved lazily inside a single test per theme.
    test(`@visual authenticated routes (${theme})`, async ({ page }) => {
      test.setTimeout(10 * 60_000)
      await prepare(page, theme)
      for (const [name, path] of routes()) {
        await page.goto(path)
        await shot(page, name, theme)
      }
    })

    test(`@visual topology list mode (${theme})`, async ({ page }) => {
      await prepare(page, theme)
      await page.goto('/topology')
      await page.getByRole('button', { name: /^List$/ }).click()
      await shot(page, 'topology-list', theme)
    })

    test(`@visual topology unfolded graph (${theme})`, async ({ page }) => {
      await prepare(page, theme)
      await page.goto('/topology')
      await expect(page.locator('.vue-flow__node-band').first()).toBeVisible()
      await page.getByRole('button', { name: /unfold every site/i }).click()
      await expect.poll(() => page.locator('.vue-flow__node-switch').count()).toBeGreaterThan(0)
      await shot(page, 'topology-unfolded', theme)
    })

    // Interaction states exercise utilities a static page never shows:
    // focus rings, dropdown / popover shadows, recessed inputs.
    test(`@visual focus and open-listbox states (${theme})`, async ({ page }) => {
      await prepare(page, theme)
      await page.goto('/subnets/new')
      await settle(page)
      await page.locator('input').first().focus()
      await shot(page, 'state-input-focus', theme)
      const combo = page.getByRole('combobox').first()
      if (await combo.count()) {
        await combo.click()
        await shot(page, 'state-listbox-open', theme)
      }
    })
  })
}

test.describe('@visual signed out', () => {
  test.use({ storageState: { cookies: [], origins: [] } })
  for (const theme of THEMES) {
    test(`@visual login (${theme})`, async ({ page }) => {
      await prepare(page, theme)
      await page.goto('/login')
      await shot(page, 'login', theme)
    })
  }
})
