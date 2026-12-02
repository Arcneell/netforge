import { expect, test } from '@playwright/test'

/**
 * Mobile shell (< 768 px): bottom tab bar, "More" sheet, search dialog and the
 * header back button. Read-only — it only navigates, so it is safe against the
 * demo database. Runs in the `mobile` project (Pixel 7).
 */
test.use({ locale: 'en-US' })

test.describe('mobile shell', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/')
  })

  test('shows the bottom tab bar and hides the desktop sidebar', async ({ page }) => {
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Primary' })).toBeHidden()
  })

  test('tapping a tab navigates and marks it current', async ({ page }) => {
    const tabs = page.getByRole('navigation', { name: 'Main navigation' })
    await tabs.getByRole('link', { name: 'Prefixes' }).tap()
    await expect(page).toHaveURL(/\/subnets$/)
    await expect(tabs.getByRole('link', { name: 'Prefixes' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  test('IP addresses tab opens the global IP list', async ({ page }) => {
    const tabs = page.getByRole('navigation', { name: 'Main navigation' })
    await expect(tabs.getByRole('link')).toHaveText(['Prefixes', 'IP addresses', 'VLANs'])
    await tabs.getByRole('link', { name: 'IP addresses' }).tap()
    await expect(page).toHaveURL(/\/ips$/)
  })

  test('More sheet lists the remaining destinations and closes on navigate', async ({ page }) => {
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('button', { name: 'More' })
      .tap()
    const sheet = page.getByRole('dialog', { name: 'More' })
    await expect(sheet).toBeVisible()
    for (const name of ['Switches', 'Devices', 'Topology', 'Assistant', 'Data', 'Settings']) {
      await expect(sheet.getByRole('link', { name, exact: true })).toBeVisible()
    }
    await sheet.getByRole('link', { name: 'Switches', exact: true }).tap()
    await expect(page).toHaveURL(/\/switches$/)
    await expect(sheet).toBeHidden()
  })

  test('Search tab opens the search dialog and Esc closes it', async ({ page }) => {
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('button', { name: 'Search' })
      .tap()
    const dialog = page.getByRole('dialog', { name: 'Search' })
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })

  test('header back button returns to the previous page', async ({ page }) => {
    const tabs = page.getByRole('navigation', { name: 'Main navigation' })
    await tabs.getByRole('link', { name: 'Prefixes' }).tap()
    await expect(page).toHaveURL(/\/subnets$/)
    await tabs.getByRole('link', { name: 'VLANs' }).tap()
    await expect(page).toHaveURL(/\/vlans$/)
    await page.getByRole('button', { name: 'Back' }).tap()
    await expect(page).toHaveURL(/\/subnets$/)
  })
})
