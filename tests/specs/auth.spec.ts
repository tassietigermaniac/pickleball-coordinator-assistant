import { test, expect } from '@playwright/test';
import { loginAsAdmin, logout } from '../helpers/auth';
import { authHeaders, createClub, createUser, getAdminToken, login, loginPageWithToken } from '../helpers/api';
import { BASE_URL } from '../helpers/config';

// Helper: clear auth so the login screen is shown
async function clearAuth(page: any) {
  await page.addInitScript(() => {
    localStorage.removeItem('pb_auth_token');
    localStorage.removeItem('pb_club_id');
  });
  await page.goto(BASE_URL);
}

test.describe('Authentication', () => {
  test('login page loads', async ({ page }) => {
    await clearAuth(page);
    await expect(page.getByRole('textbox', { name: 'Username' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Password' })).toBeVisible();
    await expect(page.getByText('Sign In', { exact: true })).toBeVisible();
  });

  test('invalid credentials shows error', async ({ page }) => {
    await clearAuth(page);
    // A throwaway username, never 'admin': repeated failures for one address and
    // username trigger a one-hour lockout, which would block the rest of the suite.
    await page.getByRole('textbox', { name: 'Username' }).fill(`nosuchuser_${Date.now()}_${Math.round(Math.random() * 100000)}`);
    await page.getByRole('textbox', { name: 'Password' }).fill('wrongpassword');
    await page.getByText('Sign In', { exact: true }).click();
    await expect(page.getByText('Invalid username or password.')).toBeVisible();
  });

  test('admin can log in and see tabs', async ({ page }) => {
    await loginAsAdmin(page);
    await expect(page.getByRole('link', { name: /Games/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Players/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Matchup/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Record/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Sessions/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /More/ })).toBeVisible();
    await page.getByRole('link', { name: /More/ }).click();
    await expect(page.getByText('Stats', { exact: true }).first()).toBeVisible();
  });

  test('sign out returns to login screen', async ({ page }) => {
    await loginAsAdmin(page);
    await logout(page);
    await expect(page.getByRole('textbox', { name: 'Username' })).toBeVisible({ timeout: 5_000 });
  });

  test('changing a password keeps the current browser signed in and revokes the other session', async ({ page, browser, request }) => {
    const adminToken = await getAdminToken(request);
    // Three question marks guarantee the payload uses the base64url alphabet.
    const username = `session_test_${Date.now()}_李???`;
    const currentPassword = 'PreviousPassword42';
    const newPassword = 'ReplacementPassword83';
    const clubId = await createClub(request, adminToken, `Auth ${username}`);
    const userId = await createUser(request, adminToken, { username, password: currentPassword, role: 'coordinator', clubId });
    const otherContext = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    try {
      const initialToken = await login(request, username, currentPassword);
      const tour = await request.put('/api/auth/tour-state', {
        headers: authHeaders(initialToken, clubId),
        data: { tourOffered: true, tourCompleted: true },
      });
      expect(tour.ok()).toBe(true);
      const token = await login(request, username, currentPassword);
      expect(token.split('.')[1]).toMatch(/[-_]/);
      const otherPage = await otherContext.newPage();
      await loginPageWithToken(page, token, clubId);
      await loginPageWithToken(otherPage, token, clubId);

      await page.getByRole('link', { name: /More/ }).click();
      await expect(page.getByText(username, { exact: true })).toBeVisible();
      await page.getByText('Account & Security', { exact: true }).click();
      await page.getByPlaceholder('Current password', { exact: true }).fill('incorrect');
      await page.getByPlaceholder('New password (min 6 chars)').fill(newPassword);
      await page.getByText('Save Password', { exact: true }).click();
      await expect(page.getByText('Current password is incorrect.')).toBeVisible();
      expect(await page.evaluate(() => localStorage.getItem('pb_auth_token'))).toBe(token);

      await page.getByPlaceholder('Current password', { exact: true }).fill(currentPassword);
      await page.getByText('Save Password', { exact: true }).click();
      await expect(page.getByText('Password changed successfully.')).toBeVisible();
      const replacement = await page.evaluate(() => localStorage.getItem('pb_auth_token'));
      expect(replacement).toBeTruthy();
      expect(replacement).not.toBe(token);

      await otherPage.reload();
      await expect(otherPage.getByRole('textbox', { name: 'Username' })).toBeVisible();
      await expect.poll(() => otherPage.evaluate(() => localStorage.getItem('pb_auth_token'))).toBeNull();
      await page.reload();
      await expect(page.getByRole('link', { name: /More/ })).toBeVisible();
      expect(await page.evaluate(() => localStorage.getItem('pb_auth_token'))).toBe(replacement);
    } finally {
      await otherContext.close();
      await request.delete(`/api/auth/users/${userId}`, { headers: authHeaders(adminToken) });
      await request.delete(`/api/clubs/${clubId}`, { headers: authHeaders(adminToken) });
    }
  });
});
