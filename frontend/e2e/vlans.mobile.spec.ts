import { expect, test } from '@playwright/test'
import { ensureVlanMatrixData } from './seed-helpers'

/**
 * Mobile VLANs page (< 768 px): accordion list instead of the matrix table,
 * 44 px touch targets, no horizontal page scroll. Mutating only through the
 * idempotent seed (VLAN 3901 "E2E-MATRIX" with 10.252.1.0/24), left in place.
 * Runs in the `mobile` project (Pixel 7), in English.
 */
test.use({ locale: 'en-US' })

test('VLANs page works on a phone', async ({ page, request }) => {
  const { vlan } = await ensureVlanMatrixData(request)

  await page.goto('/')
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'VLANs' })
    .tap()
  await expect(page).toHaveURL(/\/vlans$/)

  const item = page.locator('li').filter({ hasText: 'E2E-MATRIX' }).first()
  const header = item.getByRole('button', { name: /E2E-MATRIX/ })
  await expect(header).toBeVisible()
  await expect(header).toHaveAttribute('aria-expanded', 'false')

  // Touch target and no horizontal page scroll.
  const box = await header.boundingBox()
  expect(box).not.toBeNull()
  expect(Math.round(box!.height)).toBeGreaterThanOrEqual(44)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  )

  // Tap expands the item and reveals its prefix.
  await header.tap()
  await expect(header).toHaveAttribute('aria-expanded', 'true')
  await expect(item.getByRole('link', { name: /10\.252\.1\.0\/24/ })).toBeVisible()

  await item.getByRole('link', { name: 'View VLAN' }).tap()
  await expect(page).toHaveURL(new RegExp(`/vlans/${vlan.id}$`))
})
