import { expect, test } from '@playwright/test'
import { createIp, deleteIp, ensureSubnet } from './seed-helpers'

/**
 * Mobile IP update (< 768 px): open an IP from the subnet table as a bottom
 * sheet, edit its status to DHCP, then find it on the global IP page through
 * the tab bar. Mutating — it seeds one IP via the API and deletes it after.
 * Runs in the `mobile` project (Pixel 7), in English.
 */
test.use({ locale: 'en-US' })

let seededIpId: number | null = null

test.afterAll(async ({ request }) => {
  if (seededIpId !== null) await deleteIp(request, seededIpId)
})

test('admin updates an IP status from the bottom sheet', async ({ page, request }) => {
  const hostname = `e2e-mobile-${Date.now()}`
  const subnet = await ensureSubnet(request)
  const ip = await createIp(request, subnet.id, hostname)
  seededIpId = ip.id

  await page.goto(`/subnets/${subnet.id}`)
  // The grid is the default view; the stacked cards live in the table view.
  await page.getByRole('button', { name: 'Table view' }).tap()
  await page.locator('li[data-row-id]').filter({ hasText: hostname }).tap()

  // The panel is a bottom sheet titled with the address, with the network path.
  const sheet = page.getByRole('dialog', { name: ip.address })
  await expect(sheet).toBeVisible()
  await expect(sheet).toHaveAttribute('aria-modal', 'true')
  await expect(sheet.getByText('Network path')).toBeVisible()

  await sheet.getByRole('button', { name: 'Edit', exact: true }).tap()
  await sheet.getByRole('button', { name: 'DHCP', exact: true }).tap()
  await sheet.getByRole('button', { name: 'Save', exact: true }).tap()

  // Back in view mode, with the new status.
  await expect(sheet.getByRole('button', { name: 'Edit', exact: true })).toBeVisible()
  await expect(sheet.getByText('DHCP', { exact: true })).toBeVisible()

  // Close the sheet, then reach the IP in the global list via the tab bar.
  await sheet.getByRole('button', { name: 'Close', exact: true }).tap()
  await expect(sheet).toBeHidden()
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'IP addresses' })
    .tap()
  await expect(page).toHaveURL(/\/ips$/)
  await expect(page.locator('li[data-row-id]').filter({ hasText: hostname })).toBeVisible()
})
