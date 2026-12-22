import { test, expect } from '@playwright/test';
import { loginAsAdmin } from '../helpers/auth';

test.describe('More screen', () => {
  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
    await page.getByRole('link', { name: /More/ }).click();
  });

  test('More menu shows expected items', async ({ page }) => {
    await expect(page.getByText(/Live self-assignment and personal stats need a user link|Player profile linked for Live and personal stats/)).toBeVisible();
    await expect(page.getByText('Account & Security')).toBeVisible();
    await expect(page.getByText('Match History')).toBeVisible();
    await expect(page.getByText('Match Audit')).toBeVisible();
    await expect(page.getByText('Data Health')).toBeVisible();
    await expect(page.getByText('Export Data')).toBeVisible();
    await expect(page.getByText('Manage Clubs')).toBeVisible();
    await expect(page.getByText('Reset All Data')).toBeVisible();
  });

  test('navigating to submenu and back works', async ({ page }) => {
    await page.getByText('Match History').click();
    await expect(page.getByText('← Back')).toBeVisible();
    // Clicking More tab resets to menu
    await page.getByRole('link', { name: /More/ }).click();
    await expect(page.getByText('Account & Security')).toBeVisible();
  });

  test('admin can open data health check', async ({ page }) => {
    await page.getByText('Data Health', { exact: true }).click();
    await expect(page.getByText(/Checked \d+ players, \d+ matches, \d+ sessions\./)).toBeVisible();
    await expect(page.getByText(/Last run/)).toBeVisible();
  });

  test('selected theme applies to nested More submenus', async ({ page }) => {
    await page.getByText('Appearance').click();
    await page.getByText('Midnight', { exact: true }).click();
    await page.getByText(/Back/).click();

    await page.getByText('Report a Bug').click();
    await expect(page.getByText('Submit a Bug Report')).toBeVisible();
    await expect(page.locator('textarea')).toHaveCSS('background-color', 'rgb(12, 26, 21)');
  });

  test('V2 theme options are available from Appearance', async ({ page }) => {
    await page.getByText('Appearance').click();
    await expect(page.getByText('Hot Court', { exact: true })).toBeVisible();
    await expect(page.getByText('Neon Night', { exact: true })).toBeVisible();

    await page.getByText('Hot Court', { exact: true }).click();
    await page.getByText(/Back/).click();
    await page.getByText('Report a Bug').click();
    await expect(page.getByText('Submit a Bug Report')).toBeVisible();
    await expect(page.locator('textarea')).toHaveCSS('background-color', 'rgb(255, 250, 240)');
  });

  test('bug report area is selected from a dropdown', async ({ page }) => {
    await page.getByText('Report a Bug').click();
    await expect(page.getByText('Submit a Bug Report')).toBeVisible();
    await expect(page.getByText('Record Result')).toBeHidden();

    await page.getByLabel('Choose bug report area').click();
    await expect(page.getByText('Record Result')).toBeVisible();
    await page.getByLabel('Bug report area option Stats').click();
    await expect(page.getByLabel('Choose bug report area')).toContainText('Stats');
    await expect(page.getByText('Record Result')).toBeHidden();
  });

  test('reset all data requires two confirmations', async ({ page }) => {
    await page.getByText('Reset All Data').click();
    // First confirm step
    await expect(page.getByText('Yes, Reset')).toBeVisible();
    await page.getByText('Yes, Reset').click();
    // Second confirm step
    await expect(page.getByText('Yes, Delete Everything')).toBeVisible();
    // Cancel instead of actually resetting
    await page.getByText('Cancel', { exact: true }).last().click();
    await expect(page.getByText('Reset All Data')).toBeVisible();
  });
});
