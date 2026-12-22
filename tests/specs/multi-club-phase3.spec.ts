import { test, expect, type APIRequestContext } from '@playwright/test';
import { ADMIN_PASSWORD, ADMIN_USER, BASE_URL } from '../helpers/config';

async function login(request: APIRequestContext, username: string, password: string) {
  const response = await request.post('/api/auth/login', {
    data: { username, password },
  });
  expect(response.ok()).toBe(true);
  const body = await response.json();
  return body.token as string;
}

function authHeaders(token: string, clubId?: number) {
  return {
    Authorization: `Bearer ${token}`,
    ...(clubId ? { 'X-Club-Id': String(clubId) } : {}),
  };
}

test.describe('multi-club Phase 3 frontend club selection', () => {
  test('non-admin startup honours their stored assigned club before loading data', async ({ request, page }) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const adminToken = await login(request, ADMIN_USER, ADMIN_PASSWORD);

    const clubAResponse = await request.post('/api/clubs', {
      headers: authHeaders(adminToken),
      data: { name: `MC Phase3 Primary ${suffix}` },
    });
    expect(clubAResponse.ok()).toBe(true);
    const clubAId = (await clubAResponse.json()).id as number;

    const clubBResponse = await request.post('/api/clubs', {
      headers: authHeaders(adminToken),
      data: { name: `MC Phase3 Secondary ${suffix}` },
    });
    expect(clubBResponse.ok()).toBe(true);
    const clubBId = (await clubBResponse.json()).id as number;

    const primaryPlayerName = `MC Phase3 Primary Player ${suffix}`;
    const primaryPlayerResponse = await request.post('/api/players', {
      headers: authHeaders(adminToken, clubAId),
      data: { name: primaryPlayerName, rating: 5 },
    });
    expect(primaryPlayerResponse.ok()).toBe(true);

    const secondaryPlayerName = `MC Phase3 Secondary Player ${suffix}`;
    const secondaryPlayerResponse = await request.post('/api/players', {
      headers: authHeaders(adminToken, clubBId),
      data: { name: secondaryPlayerName, rating: 6 },
    });
    expect(secondaryPlayerResponse.ok()).toBe(true);

    const username = `mc-phase3-coord-${suffix}`;
    const password = 'pass123';
    const coordinatorResponse = await request.post('/api/auth/users', {
      headers: authHeaders(adminToken),
      data: {
        username,
        password,
        role: 'coordinator',
        clubId: clubAId,
      },
    });
    expect(coordinatorResponse.ok()).toBe(true);
    const coordinatorUserId = (await coordinatorResponse.json()).id as number;

    const addSecondaryMembership = await request.post(`/api/auth/users/${coordinatorUserId}/clubs/${clubBId}`, {
      headers: authHeaders(adminToken),
      data: {},
    });
    expect(addSecondaryMembership.ok()).toBe(true);

    const coordinatorToken = await login(request, username, password);
    await page.addInitScript(({ token, selectedClubId }) => {
      localStorage.setItem('pb_auth_token', token);
      localStorage.setItem('pb_club_id', String(selectedClubId));
    }, { token: coordinatorToken, selectedClubId: clubBId });

    await page.goto(BASE_URL);
    await page.getByRole('link', { name: /Players/ }).click();
    await page.getByPlaceholder('Search players...').fill(secondaryPlayerName);

    await expect(page.getByText(secondaryPlayerName)).toBeVisible({ timeout: 10_000 });

    await page.getByPlaceholder('Search players...').fill(primaryPlayerName);
    await expect(page.getByText(primaryPlayerName)).not.toBeVisible({ timeout: 5_000 });
  });
});
