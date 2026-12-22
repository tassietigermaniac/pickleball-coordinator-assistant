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

async function createClub(request: APIRequestContext, adminToken: string, name: string) {
  const response = await request.post('/api/clubs', {
    headers: authHeaders(adminToken),
    data: { name },
  });
  expect(response.ok()).toBe(true);
  return (await response.json()).id as number;
}

test.describe('multi-club Phase 4 UI', () => {
  test('admin can add club access from the user edit panel', async ({ request, page }) => {
    test.setTimeout(60_000);
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const adminToken = await login(request, ADMIN_USER, ADMIN_PASSWORD);
    const clubAName = `MC Phase4 Admin A ${suffix}`;
    const clubBName = `MC Phase4 Admin B ${suffix}`;
    const clubAId = await createClub(request, adminToken, clubAName);
    const clubBId = await createClub(request, adminToken, clubBName);

    const username = `mc-phase4-admin-ui-${suffix}`;
    const createUser = await request.post('/api/auth/users', {
      headers: authHeaders(adminToken),
      data: {
        username,
        password: 'pass123',
        role: 'coordinator',
        clubId: clubAId,
      },
    });
    expect(createUser.ok()).toBe(true);
    const userId = (await createUser.json()).id as number;

    await page.addInitScript((token) => {
      localStorage.setItem('pb_auth_token', token);
      localStorage.setItem('pb_club_id', 'all');
    }, adminToken);
    await page.goto(BASE_URL);
    await page.getByRole('link', { name: /More/ }).click();
    await page.getByText('Manage Users').click();
    await expect(page.getByText(username)).toBeVisible({ timeout: 10_000 });

    await page.getByText('Edit').last().click();
    await expect(page.getByText('Club Access', { exact: true })).toBeVisible({ timeout: 5_000 });
    await page.getByPlaceholder('Search clubs to add').fill(clubBName);
    const userToken = await login(request, username, 'pass123');
    await page.getByText(`Add ${clubBName}`, { exact: true }).click();
    await expect.poll(async () => {
      const meResponse = await request.get('/api/auth/me', {
        headers: authHeaders(userToken, clubAId),
      });
      if (!meResponse.ok()) return null;
      const updated = await meResponse.json() as { id: number };
      if (updated.id !== userId) return null;
      const clubsResponse = await request.get('/api/auth/me/clubs', {
        headers: authHeaders(userToken, clubAId),
      });
      if (!clubsResponse.ok()) return null;
      const clubs = await clubsResponse.json() as { id: number }[];
      return clubs.map((club) => club.id).sort().join(',');
    }).toBe([clubAId, clubBId].sort().join(','));
  });

  test('superuser can link an admin account to a player from the user edit panel', async ({ request, page }) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const adminToken = await login(request, ADMIN_USER, ADMIN_PASSWORD);
    const clubName = `MC Phase4 Admin Player ${suffix}`;
    const clubId = await createClub(request, adminToken, clubName);
    const playerName = `MC Phase4 Riley ${suffix}`;
    const playerResponse = await request.post('/api/players', {
      headers: authHeaders(adminToken, clubId),
      data: { name: playerName, rating: 5 },
    });
    expect(playerResponse.ok()).toBe(true);
    const playerId = (await playerResponse.json()).id as number;

    const username = `mc-phase4-linked-admin-${suffix}`;
    const createUser = await request.post('/api/auth/users', {
      headers: authHeaders(adminToken),
      data: {
        username,
        password: 'pass123',
        role: 'admin',
        clubId,
      },
    });
    expect(createUser.ok()).toBe(true);
    const userId = (await createUser.json()).id as number;

    await page.addInitScript((token) => {
      localStorage.setItem('pb_auth_token', token);
      localStorage.setItem('pb_club_id', 'all');
    }, adminToken);
    await page.goto(BASE_URL);
    await page.getByRole('link', { name: /More/ }).click();
    await page.getByText('Manage Users').click();
    await expect(page.getByText(username)).toBeVisible({ timeout: 10_000 });

    await page.getByRole('button', { name: `Edit ${username}` }).click();
    await expect(page.getByText('Linked Player (optional)')).toBeVisible();
    await page.getByPlaceholder('Search players by name...').fill(playerName);
    await page.getByText(playerName, { exact: true }).click();
    await page.getByText('Save Changes').click();

    await expect.poll(async () => {
      const usersResponse = await request.get('/api/auth/users', {
        headers: authHeaders(adminToken),
      });
      if (!usersResponse.ok()) return null;
      const users = await usersResponse.json() as { id: number; linkedPlayerId: number | null }[];
      return users.find((user) => user.id === userId)?.linkedPlayerId ?? null;
    }).toBe(playerId);
  });

  test('non-admin can switch assigned clubs from More', async ({ request, page }) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const adminToken = await login(request, ADMIN_USER, ADMIN_PASSWORD);
    const clubAName = `MC Phase4 Switch A ${suffix}`;
    const clubBName = `MC Phase4 Switch B ${suffix}`;
    const clubAId = await createClub(request, adminToken, clubAName);
    const clubBId = await createClub(request, adminToken, clubBName);

    const primaryPlayerName = `MC Phase4 Switch Primary ${suffix}`;
    const primaryPlayer = await request.post('/api/players', {
      headers: authHeaders(adminToken, clubAId),
      data: { name: primaryPlayerName, rating: 5 },
    });
    expect(primaryPlayer.ok()).toBe(true);

    const secondaryPlayerName = `MC Phase4 Switch Secondary ${suffix}`;
    const secondaryPlayer = await request.post('/api/players', {
      headers: authHeaders(adminToken, clubBId),
      data: { name: secondaryPlayerName, rating: 6 },
    });
    expect(secondaryPlayer.ok()).toBe(true);

    const username = `mc-phase4-switch-${suffix}`;
    const password = 'pass123';
    const createUser = await request.post('/api/auth/users', {
      headers: authHeaders(adminToken),
      data: {
        username,
        password,
        role: 'coordinator',
        clubId: clubAId,
      },
    });
    expect(createUser.ok()).toBe(true);
    const userId = (await createUser.json()).id as number;

    const addClubB = await request.post(`/api/auth/users/${userId}/clubs/${clubBId}`, {
      headers: authHeaders(adminToken),
      data: {},
    });
    expect(addClubB.ok()).toBe(true);

    let coordinatorToken = await login(request, username, password);
    const markTourOffered = await request.put('/api/auth/tour-state', {
      headers: authHeaders(coordinatorToken, clubAId),
      data: { tourOffered: true, tourCompleted: false },
    });
    expect(markTourOffered.ok()).toBe(true);
    coordinatorToken = await login(request, username, password);
    await page.addInitScript(({ token, selectedClubId }) => {
      localStorage.setItem('pb_auth_token', token);
      localStorage.setItem('pb_club_id', String(selectedClubId));
    }, { token: coordinatorToken, selectedClubId: clubAId });

    await page.goto(BASE_URL);
    await page.getByRole('link', { name: /More/ }).click();
    await expect(page.getByText('Your Clubs')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(clubAName)).toBeVisible();
    await expect(page.getByText(clubBName)).toBeVisible();
    await page.getByRole('button', { name: `Switch to ${clubBName}` }).click();

    await page.getByRole('link', { name: /Players/ }).click();
    await page.getByPlaceholder('Search players...').fill(secondaryPlayerName);
    await expect(page.getByText(secondaryPlayerName)).toBeVisible({ timeout: 10_000 });

    await page.getByPlaceholder('Search players...').fill(primaryPlayerName);
    await expect(page.getByText(primaryPlayerName)).not.toBeVisible({ timeout: 5_000 });
  });
});
