import { expect, test } from '@playwright/test'
import { ensureRoom } from './seed-helpers'

/**
 * Mobile foundations (< 768 px): no horizontal page scroll, 16 px inputs
 * (no iOS focus zoom), modal actions reachable, full-screen search and 44 px
 * touch targets. Read-only apart from the idempotent site/room seed.
 * Runs in the `mobile` project (Pixel 7), in English.
 */
test.use({ locale: 'en-US' })

test.beforeAll(async ({ request }) => {
  await ensureRoom(request, 'E2E')
})

for (const path of ['/', '/sites', '/switches', '/devices']) {
  test(`no horizontal scroll on ${path}`, async ({ page }) => {
    await page.goto(path)
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible()
    await page.waitForLoadState('networkidle')
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
  })
}

test('search input is at least 16 px on /devices', async ({ page }) => {
  await page.goto('/devices')
  const input = page.getByRole('searchbox', { name: 'Search' })
  await expect(input).toBeVisible()
  const size = await input.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
  expect(size).toBeGreaterThanOrEqual(16)
})

test('site modal Save stays inside the viewport and primary button is 44 px', async ({ page }) => {
  await page.goto('/sites')
  // Short viewport so the modal is taller than the screen and must scroll.
  await page.setViewportSize({ width: 390, height: 360 })
  const newSite = page.getByRole('button', { name: 'New site' }).first()
  await expect(newSite).toBeVisible()
  const btnBox = await newSite.boundingBox()
  expect(btnBox).not.toBeNull()
  expect(Math.round(btnBox!.height)).toBeGreaterThanOrEqual(44)

  await newSite.tap()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('heading', { name: 'New site' })).toBeVisible()
  const scrolls = await dialog
    .getByTestId('modal-body')
    .evaluate((el) => el.scrollHeight > el.clientHeight)
  expect(scrolls).toBe(true)
  const save = dialog.getByRole('button', { name: 'Save' })
  await expect(save).toBeVisible()
  const box = await save.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.y + box!.height).toBeLessThanOrEqual(page.viewportSize()!.height)

  await dialog.getByRole('button', { name: 'Cancel' }).tap()
  await expect(dialog).toBeHidden()
})

test('tab bar search opens a full-screen search with a 44 px close button', async ({ page }) => {
  await page.goto('/')
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: 'Search' })
    .tap()
  const dialog = page.getByRole('dialog', { name: 'Search' })
  await expect(dialog).toBeVisible()
  const close = dialog.getByRole('button', { name: 'Close' })
  await expect(close).toBeVisible()
  const box = await close.boundingBox()
  expect(box).not.toBeNull()
  expect(Math.round(box!.height)).toBeGreaterThanOrEqual(44)
})
