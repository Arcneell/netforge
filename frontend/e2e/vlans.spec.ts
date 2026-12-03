import { expect, test } from '@playwright/test'
import { ensureSite, ensureVlanMatrixData } from './seed-helpers'

/**
 * VLANs page on desktop: site matrix, orphan row, VLAN detail, list mode.
 * Read-only apart from the idempotent seed (VLANs 3901 "E2E-MATRIX" with
 * 10.252.1.0/24, 3902 "E2E-ORPHAN" without subnet). Every locator is scoped to
 * those rows: other specs' seeds may add VLANs of their own.
 *
 * Runs in English so the accessible names below are stable.
 */
test.use({ locale: 'en-US' })

const CIDR = '10.252.1.0/24'

test('VLAN matrix, orphan row, detail and list mode', async ({ page, request }) => {
  const { vlan, subnet } = await ensureVlanMatrixData(request)
  const site = await ensureSite(request)

  await page.goto('/vlans')
  const table = page.getByRole('table')
  await expect(table).toBeVisible()

  // The matrix is the default mode; the seed site has its own column.
  const headers = await table.getByRole('columnheader').allTextContents()
  const col = headers.findIndex((h) => h.trim() === site.code)
  expect(col).toBeGreaterThan(0)

  const matrixRow = table.getByRole('row').filter({ hasText: 'E2E-MATRIX' })
  await expect(matrixRow).toHaveCount(1)
  const cell = matrixRow.getByRole('cell').nth(col)
  await expect(cell.getByText(CIDR)).toBeVisible()
  await expect(cell.getByRole('link')).toHaveAttribute('href', `/subnets/${subnet.id}`)

  // Orphan VLAN: no subnet on any site, deletable.
  const orphanRow = table.getByRole('row').filter({ hasText: 'E2E-ORPHAN' })
  await expect(orphanRow.getByText(/No subnet on any site/)).toBeVisible()
  await expect(orphanRow.getByText(/delete\?/)).toBeVisible()

  // The VLAN column links to the detail page, which lists the prefix.
  await matrixRow.getByRole('link', { name: /E2E-MATRIX/ }).click()
  await expect(page).toHaveURL(new RegExp(`/vlans/${vlan.id}$`))
  await expect(page.getByRole('link', { name: CIDR })).toBeVisible()

  // List mode: one site for the E2E-MATRIX row.
  await page.goto('/vlans')
  await page.getByRole('button', { name: 'List', exact: true }).click()
  const listRow = page.getByRole('row').filter({ hasText: 'E2E-MATRIX' })
  await expect(listRow).toHaveCount(1)
  const headerTexts = await page.getByRole('columnheader').allTextContents()
  const sitesCol = headerTexts.findIndex((h) => h.trim() === 'Sites')
  expect(sitesCol).toBeGreaterThanOrEqual(0)
  await expect(listRow.getByRole('cell').nth(sitesCol)).toHaveText('1')
})
