import { expect, test } from '@playwright/test'
import { deleteSubnetByCidr, ensurePrefixContainer } from './seed-helpers'

/**
 * Prefixes page: "create a prefix here" from a free-space row.
 *
 * Seeds container 10.251.0.0/16 with child 10.251.1.0/24 (via API), so the
 * first free block is 10.251.0.0/24. The test then creates that block through
 * the form (prefilled from the free row), checks it replaces the free row, and
 * picks the "Watch list" view. The created /24 is deleted before and after, as
 * a leftover from a failed run would hide the free row.
 *
 * Runs in English so the accessible names below are stable.
 */
test.use({ locale: 'en-US' })

const CONTAINER = '10.251.0.0/16'
const BLOCK = '10.251.0.0/24'

test.beforeAll(async ({ request }) => {
  await deleteSubnetByCidr(request, BLOCK)
})

test.afterAll(async ({ request }) => {
  await deleteSubnetByCidr(request, BLOCK)
})

test('admin creates a prefix from a free-space row', async ({ page, request }) => {
  await ensurePrefixContainer(request)

  await page.goto('/subnets')
  const table = page.getByRole('table')

  // Roots are expanded by default: the container and its free block show.
  const containerRow = table.getByRole('row').filter({ hasText: CONTAINER })
  await expect(containerRow.getByText('Container', { exact: true })).toBeVisible()
  const freeRow = table
    .getByRole('row')
    .filter({ hasText: BLOCK })
    .filter({ hasText: 'Free space' })
  await expect(freeRow).toBeVisible()

  await freeRow.getByRole('button', { name: 'Create a prefix here' }).click()

  await expect(page).toHaveURL(/\/subnets\/new\?.*cidr=10\.251\.0\.0(%2F|\/)24/)
  await expect(page.getByLabel(/^CIDR/)).toHaveValue(BLOCK)

  await page.getByRole('button', { name: 'Save', exact: true }).click()

  // Back on the prefixes page (`from`): the new prefix replaces the free row.
  await expect(page).toHaveURL((u) => u.pathname === '/subnets')
  await expect(table).toBeVisible()
  const blockRows = table.getByRole('row').filter({ hasText: BLOCK })
  await expect(blockRows.filter({ hasNotText: 'Free space' })).toHaveCount(1)
  await expect(blockRows.filter({ hasText: 'Free space' })).toHaveCount(0)

  // Built-in "Watch list" view sets the usage filter.
  const watch = page.getByRole('button', { name: /^Watch list/ })
  await watch.click()
  await expect(page).toHaveURL(/[?&]usage=watch/)
  await expect(watch).toHaveAttribute('aria-pressed', 'true')
})
