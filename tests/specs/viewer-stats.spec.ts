import fs from 'fs';
import path from 'path';
import { test, expect, type APIRequestContext } from '@playwright/test';
import { BASE_URL, ADMIN_PASSWORD, AUTH_STATE } from '../helpers/config';

const ADMIN_USER = 'admin';

async function login(request: APIRequestContext, username: string, password: string) {
  const res = await request.post('/api/auth/login', { data: { username, password } });
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { token: string }).token;
}

async function getAdminToken(request: APIRequestContext) {
  // Read from the same auth state file global-setup created for this environment
  const authPath = path.join(__dirname, '..', AUTH_STATE);
  const stored = JSON.parse(fs.readFileSync(authPath, 'utf8'));
  const token = stored.origins?.[0]?.localStorage?.find(
    (item: { name: string }) => item.name === 'pb_auth_token',
  )?.value;
  if (token) {
    const probe = await request.get('/api/clubs', { headers: { Authorization: `Bearer ${token}` } });
    if (probe.ok()) return token as string;
  }
  // Only reached if the stored token is invalid (e.g., server restarted with new JWT_SECRET)
  return login(request, ADMIN_USER, ADMIN_PASSWORD);
}

function authHeaders(token: string, clubId?: number) {
  return {
    Authorization: `Bearer ${token}`,
    ...(clubId ? { 'X-Club-Id': String(clubId) } : {}),
  };
}

/** Navigate to the app as a specific user by injecting their JWT directly. */
async function loginAs(page: any, request: APIRequestContext, username: string, password: string, clubId: number) {
  const token = await login(request, username, password);
  await page.goto(BASE_URL);
  await page.evaluate(({ tok, club }: { tok: string; club: number }) => {
    localStorage.setItem('pb_auth_token', tok);
    localStorage.setItem('pb_club_id', String(club)); // set correct club so X-Club-Id header is right
  }, { tok: token, club: clubId });
  await page.reload();
  await page.getByRole('link', { name: /More/ }).waitFor({ timeout: 10_000 });
}

async function openStatsFromMore(page: any) {
  await page.getByRole('link', { name: /More/ }).click();
  await page.getByText('Stats', { exact: true }).first().click();
}

test.describe('Viewer personal stats', () => {
  test('viewer with no linked player sees empty state on Stats tab', async ({ request, page }) => {
    const adminToken = await getAdminToken(request);
    const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;

    // Create club
    const clubRes = await request.post('/api/clubs', {
      headers: authHeaders(adminToken),
      data: { name: `ViewerStats Test ${suffix}` },
    });
    expect(clubRes.ok()).toBe(true);
    const { id: clubId } = await clubRes.json() as { id: number };

    // Create viewer with no linked player
    const viewerUsername = `viewer_nolink_${suffix}`;
    const password = 'viewerpass123';
    const createRes = await request.post('/api/auth/users', {
      headers: authHeaders(adminToken),
      data: { username: viewerUsername, password, role: 'viewer', clubId },
    });
    expect(createRes.ok()).toBe(true);

    // Log in as viewer
    await loginAs(page, request, viewerUsername, password, clubId);
    await openStatsFromMore(page);

    // Should see empty state message
    await expect(page.getByText(/link your account to a player/i)).toBeVisible({ timeout: 5_000 });
  });

  test('viewer with linked player has linkedPlayerId in their auth token and GET /auth/me', async ({ request, page }) => {
    const adminToken = await getAdminToken(request);
    const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;

    // Create club
    const clubRes = await request.post('/api/clubs', {
      headers: authHeaders(adminToken),
      data: { name: `ViewerStats Linked ${suffix}` },
    });
    expect(clubRes.ok()).toBe(true);
    const { id: clubId } = await clubRes.json() as { id: number };

    // Create a player
    const playerRes = await request.post('/api/players', {
      headers: authHeaders(adminToken, clubId),
      data: { name: `LinkedPlayer_${suffix}`, rating: 6 },
    });
    expect(playerRes.ok()).toBe(true);
    const { id: playerId } = await playerRes.json() as { id: number };

    // Create viewer
    const viewerUsername = `viewer_linked_${suffix}`;
    const password = 'viewerpass123';
    const createRes = await request.post('/api/auth/users', {
      headers: authHeaders(adminToken),
      data: { username: viewerUsername, password, role: 'viewer', clubId },
    });
    expect(createRes.ok()).toBe(true);
    const { id: viewerUserId } = await createRes.json() as { id: number };

    // Link viewer to player
    const linkRes = await request.put(`/api/auth/users/${viewerUserId}`, {
      headers: authHeaders(adminToken),
      data: { linkedPlayerId: playerId },
    });
    expect(linkRes.ok()).toBe(true);

    // Log in as viewer — JWT issued after linking must include linkedPlayerId
    const viewerToken = await login(request, viewerUsername, password);
    const meRes = await request.get('/api/auth/me', {
      headers: authHeaders(viewerToken, clubId),
    });
    expect(meRes.ok()).toBe(true);
    const me = await meRes.json() as { linkedPlayerId: number | null };
    expect(me.linkedPlayerId).toBe(playerId);

    // Viewer can load their club's players (the linked player is there)
    const playersRes = await request.get('/api/players', {
      headers: authHeaders(viewerToken, clubId),
    });
    expect(playersRes.ok()).toBe(true);
    const players = await playersRes.json() as { id: number; name: string }[];
    const linked = players.find((p) => p.id === playerId);
    expect(linked).toBeDefined();
    expect(linked!.name).toBe(`LinkedPlayer_${suffix}`);

    // Stats tab shows the linked player's profile (not the empty state)
    await loginAs(page, request, viewerUsername, password, clubId);
    await openStatsFromMore(page);
    // The player name may appear in background tabs (e.g. Players list, hidden).
    // Use :visible to find only the Stats profile occurrence.
    await expect(page.locator(':visible', { hasText: `LinkedPlayer_${suffix}` }).first()).toBeVisible({ timeout: 5_000 });
  });
});
