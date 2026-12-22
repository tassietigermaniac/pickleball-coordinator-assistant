import { test, expect, type APIRequestContext } from '@playwright/test';
import { ADMIN_PASSWORD, ADMIN_USER } from '../helpers/config';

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

test.describe('multi-club Phase 1 backend scoping', () => {
  test('validates non-admin club headers and falls back through user_clubs', async ({ request }) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const adminToken = await login(request, ADMIN_USER, ADMIN_PASSWORD);

    const clubAResponse = await request.post('/api/clubs', {
      headers: authHeaders(adminToken),
      data: { name: `MC Phase1 A ${suffix}` },
    });
    expect(clubAResponse.ok()).toBe(true);
    const clubAId = (await clubAResponse.json()).id as number;

    const clubBResponse = await request.post('/api/clubs', {
      headers: authHeaders(adminToken),
      data: { name: `MC Phase1 B ${suffix}` },
    });
    expect(clubBResponse.ok()).toBe(true);
    const clubBId = (await clubBResponse.json()).id as number;

    const playerResponse = await request.post('/api/players', {
      headers: authHeaders(adminToken, clubAId),
      data: { name: `MC Phase1 Player ${suffix}`, rating: 5 },
    });
    expect(playerResponse.ok()).toBe(true);

    const createCoordinator = await request.post('/api/auth/users', {
      headers: authHeaders(adminToken),
      data: {
        username: `mc-phase1-coord-${suffix}`,
        password: 'pass123',
        role: 'coordinator',
        clubId: clubAId,
      },
    });
    expect(createCoordinator.ok()).toBe(true);
    const coordinatorUserId = (await createCoordinator.json()).id as number;

    const coordinatorToken = await login(request, `mc-phase1-coord-${suffix}`, 'pass123');

    const validHeaderResponse = await request.get('/api/players', {
      headers: authHeaders(coordinatorToken, clubAId),
    });
    expect(validHeaderResponse.ok()).toBe(true);
    const validHeaderPlayers = await validHeaderResponse.json();
    expect(validHeaderPlayers.some((player: { name: string }) => player.name === `MC Phase1 Player ${suffix}`)).toBe(true);

    const invalidHeaderResponse = await request.get('/api/players', {
      headers: authHeaders(coordinatorToken, clubBId),
    });
    expect(invalidHeaderResponse.status()).toBe(403);

    const primaryFallbackResponse = await request.get('/api/players', {
      headers: authHeaders(coordinatorToken),
    });
    expect(primaryFallbackResponse.ok()).toBe(true);
    const primaryFallbackPlayers = await primaryFallbackResponse.json();
    expect(primaryFallbackPlayers.some((player: { name: string }) => player.name === `MC Phase1 Player ${suffix}`)).toBe(true);

    const createViewer = await request.post('/api/auth/users', {
      headers: authHeaders(adminToken),
      data: {
        username: `mc-phase1-viewer-${suffix}`,
        password: 'pass123',
        role: 'viewer',
        clubId: clubAId,
      },
    });
    expect(createViewer.ok()).toBe(true);
    const viewerUserId = (await createViewer.json()).id as number;

    const clearPrimary = await request.put(`/api/auth/users/${viewerUserId}`, {
      headers: authHeaders(adminToken),
      data: { clubId: null },
    });
    expect(clearPrimary.ok()).toBe(true);

    const viewerToken = await login(request, `mc-phase1-viewer-${suffix}`, 'pass123');
    const membershipFallbackResponse = await request.get('/api/players', {
      headers: authHeaders(viewerToken),
    });
    expect(membershipFallbackResponse.ok()).toBe(true);
    const membershipFallbackPlayers = await membershipFallbackResponse.json();
    expect(membershipFallbackPlayers.some((player: { name: string }) => player.name === `MC Phase1 Player ${suffix}`)).toBe(true);

    const addCoordinatorClubB = await request.put(`/api/auth/users/${coordinatorUserId}`, {
      headers: authHeaders(adminToken),
      data: { clubId: clubBId },
    });
    expect(addCoordinatorClubB.ok()).toBe(true);
    const restoreCoordinatorPrimaryA = await request.put(`/api/auth/users/${coordinatorUserId}`, {
      headers: authHeaders(adminToken),
      data: { clubId: clubAId },
    });
    expect(restoreCoordinatorPrimaryA.ok()).toBe(true);

    const createViewerInSelectedClub = await request.post('/api/auth/users', {
      headers: authHeaders(coordinatorToken, clubBId),
      data: {
        username: `mc-phase1-selected-viewer-${suffix}`,
        password: 'pass123',
      },
    });
    expect(createViewerInSelectedClub.ok()).toBe(true);
    const selectedViewerUserId = (await createViewerInSelectedClub.json()).id as number;

    const usersResponse = await request.get('/api/auth/users', {
      headers: authHeaders(adminToken),
    });
    expect(usersResponse.ok()).toBe(true);
    const users = await usersResponse.json();
    const selectedViewer = users.find((user: { id: number }) => user.id === selectedViewerUserId);
    expect(selectedViewer?.clubId).toBe(clubBId);

    const deletePrimaryClub = await request.delete(`/api/clubs/${clubAId}`, {
      headers: authHeaders(adminToken),
    });
    expect(deletePrimaryClub.ok()).toBe(true);

    const usersAfterDeleteResponse = await request.get('/api/auth/users', {
      headers: authHeaders(adminToken),
    });
    expect(usersAfterDeleteResponse.ok()).toBe(true);
    const usersAfterDelete = await usersAfterDeleteResponse.json();
    const coordinatorAfterDelete = usersAfterDelete.find((user: { id: number }) => user.id === coordinatorUserId);
    expect(coordinatorAfterDelete?.clubId).toBe(clubBId);
  });
});
