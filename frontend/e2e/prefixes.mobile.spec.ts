import { expect, test } from '@playwright/test'
import { ensurePrefixContainer } from './seed-helpers'

/**
 * Mobile prefixes page (< 768 px): stacked rows, touch-sized "Create here"
 * button, scrollable views bar. Mutating only through the idempotent seed of
 * container 10.251.0.0/16 (child 10.251.1.0/24), left in place. Runs in the
 * `mobile` project (Pixel 7), in English.
 */
test.use({ locale: 'en-US' })

test('prefixes page works on a phone', async ({ page, request }) => {
  await ensurePrefixContainer(request)

  await page.goto('/')
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Prefixes' })
    .tap()
  await expect(page).toHaveURL(/\/subnets/)

  // Stacked row with its usage bar (no table on mobile).
  const containerRow = page.locator('li').filter({ hasText: '10.251.0.0/16' }).first()
  await expect(containerRow).toBeVisible()
  await expect(containerRow.getByText('Container', { exact: true })).toBeVisible()

  // Free row: the "Create here" button is a 44 px touch target.
  const freeRow = page.locator('li').filter({ hasText: 'Free space' }).first()
  const createHere = freeRow.getByRole('button', { name: 'Create here' })
  await expect(createHere).toBeVisible()
  const box = await createHere.boundingBox()
  expect(box).not.toBeNull()
  expect(Math.round(box!.height)).toBeGreaterThanOrEqual(44)

  // Views bar: the Site chip is reachable and "Watch list" applies its filter.
  await expect(page.getByRole('combobox', { name: 'Site' })).toBeVisible()
  const watch = page.getByRole('button', { name: /^Watch list/ })
  await watch.scrollIntoViewIfNeeded()
  await watch.tap()
  await expect(page).toHaveURL(/[?&]usage=watch/)
})
