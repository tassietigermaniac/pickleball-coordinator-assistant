import { test, expect } from '@playwright/test';
import { authHeaders, getAdminToken } from '../helpers/api';
import { loginAsAdmin } from '../helpers/auth';
import { ADMIN_USER } from '../helpers/config';

test.describe('Release smoke', () => {
  test('authenticated app shell and core staging endpoints are responsive', async ({ page, request }) => {
    const adminToken = await getAdminToken(request);

    const me = await request.get('/api/auth/me', {
      headers: authHeaders(adminToken),
    });
    expect(me.ok()).toBe(true);
    expect(await me.json()).toMatchObject({ username: ADMIN_USER });

    const clubs = await request.get('/api/clubs', {
      headers: authHeaders(adminToken),
    });
    expect(clubs.ok()).toBe(true);
    const clubRows = await clubs.json();
    expect(Array.isArray(clubRows)).toBe(true);
    expect(clubRows.length).toBeGreaterThan(0);
    const clubId = clubRows[0].id as number;

    for (const endpoint of ['/api/players', '/api/sessions', '/api/sessions/active/round-board']) {
      const response = await request.get(endpoint, {
        headers: authHeaders(adminToken, clubId),
      });
      expect(response.ok(), `${endpoint} failed: ${await response.text()}`).toBe(true);
    }

    await loginAsAdmin(page);
    await expect(page.getByRole('link', { name: /Games/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Live/ })).toBeVisible();
    await page.getByRole('link', { name: /Live/ }).click();
    await expect(page.getByText('Live session')).toBeVisible();
  });
});
