import { expect, test } from '@playwright/test'
import { deleteIp, ensureSubnet } from './seed-helpers'

/**
 * Add an IP via the "next free" flow, in the IP side panel.
 *
 * Steps a real admin takes:
 *   1. Open the E2E sandbox subnet (seeded via API at start of test).
 *   2. Click "Next free IP" — the IP panel opens in create mode with the
 *      address prefilled.
 *   3. Pick "Assigned", fill the hostname, save.
 *   4. The panel switches to view mode on the new IP.
 *   5. Close it: the hostname is listed in the table view.
 *
 * Runs in English so the accessible names below are stable. The hostname is
 * timestamp-suffixed so the test is rerunnable against a long-lived database;
 * the IP it creates is deleted through the API afterwards.
 */
test.use({ locale: 'en-US' })

let createdIpId: number | null = null

test.afterAll(async ({ request }) => {
  if (createdIpId !== null) await deleteIp(request, createdIpId)
})

test('admin can add an IP via the subnet next-free flow', async ({ page, request }) => {
  const hostname = `e2e-host-${Date.now()}`
  const subnet = await ensureSubnet(request)

  await page.goto(`/subnets/${subnet.id}`)
  await expect(page).toHaveURL(new RegExp(`/subnets/${subnet.id}$`))

  await page.getByRole('button', { name: 'Next free IP' }).click()

  // Create mode: the panel is titled "New IP" and the address is prefilled.
  const dialog = page.getByRole('dialog', { name: 'New IP' })
  await expect(dialog).toBeVisible()
  const address = dialog.getByLabel(/^Address/)
  await expect(address).toHaveValue(/^10\.250\.0\.\d+$/)
  const ip = await address.inputValue()

  // Status defaults to "Reserved" — switch it to "Assigned".
  const assigned = dialog.getByRole('button', { name: 'Assigned', exact: true })
  await assigned.click()
  await expect(assigned).toHaveAttribute('aria-pressed', 'true')

  await dialog.getByLabel('Machine').fill(hostname)
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()

  // Saved: the panel reopens on the new row (title = address) in view mode.
  const view = page.getByRole('dialog', { name: ip })
  await expect(view).toBeVisible()
  await expect(view.getByText(hostname)).toBeVisible()
  await expect(view.getByRole('button', { name: 'Edit', exact: true })).toBeVisible()

  // Remember the id (`?ip=<id>`) so afterAll can delete it.
  await expect(page).toHaveURL(/[?&]ip=\d+/)
  createdIpId = Number(new URL(page.url()).searchParams.get('ip'))

  // Close the panel; the table view lists the hostname. Scope to the table:
  // the responsive layout also renders a (hidden) mobile card list.
  await view.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(view).toBeHidden()
  await page.getByRole('button', { name: 'Table view' }).click()
  await expect(page.getByRole('table').getByText(hostname)).toBeVisible()
})
