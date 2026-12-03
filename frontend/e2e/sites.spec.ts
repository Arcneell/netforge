import { expect, test } from '@playwright/test'
import {
  cleanupSeededSwitches,
  createSwitch,
  ensureRoom,
  ensureSite,
  ensureSubnet,
} from './seed-helpers'

/**
 * Sites page (desktop): the seed site card lists its room, the count links
 * land on the filtered lists, and the legacy Settings tab redirects here.
 * Seeds the E2E site, its room R1, a prefix and one switch placed in R1; the
 * switch is removed afterwards. Runs in English so accessible names are stable.
 */
test.use({ locale: 'en-US' })

test.afterAll(async ({ request }) => {
  await cleanupSeededSwitches(request)
})

test('Sites page lists the seed site and links to filtered lists', async ({ page, request }) => {
  const site = await ensureSite(request)
  await ensureSubnet(request)
  const room = await ensureRoom(request, 'E2E')
  await createSwitch(request, `E2E-SITES-${Date.now()}`, 4, room.id)

  await page.goto('/sites')
  const card = page
    .locator('article')
    .filter({ has: page.getByRole('heading', { name: 'E2E', exact: true }) })
  await expect(card).toBeVisible()

  // The room is listed on its site card.
  const roomRow = card.locator('li').filter({ hasText: room.code }).first()
  await expect(roomRow).toBeVisible()

  // Prefixes count link -> prefixes filtered by site.
  const prefixesLink = card.locator('dl > div').filter({ hasText: 'Prefixes' }).getByRole('link')
  await expect(prefixesLink).toBeVisible()
  await prefixesLink.click()
  await expect(page).toHaveURL((url) => {
    return url.pathname === '/subnets' && url.searchParams.get('site') === String(site.id)
  })

  // Room switches link -> switches filtered by room, Room chip shown.
  await page.goto('/sites')
  await card
    .locator('li')
    .filter({ hasText: room.code })
    .first()
    .getByRole('link', { name: /switches/i })
    .click()
  await expect(page).toHaveURL((url) => {
    return url.pathname === '/switches' && url.searchParams.get('room') === String(room.id)
  })
  await expect(page.getByText(new RegExp(`Room : .*${room.code}`))).toBeVisible()
})

test('legacy Settings sites tab redirects to /sites', async ({ page }) => {
  await page.goto('/settings?tab=sites')
  await expect(page).toHaveURL(/\/sites(\?|$)/)
})
