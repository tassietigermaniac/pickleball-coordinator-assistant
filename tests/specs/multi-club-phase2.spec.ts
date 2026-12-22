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

test.describe('multi-club Phase 2 API endpoints', () => {
  test('lists, adds, and removes user club memberships safely', async ({ request }) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const adminToken = await login(request, ADMIN_USER, ADMIN_PASSWORD);

    const clubAResponse = await request.post('/api/clubs', {
      headers: authHeaders(adminToken),
      data: { name: `MC Phase2 A ${suffix}` },
    });
    expect(clubAResponse.ok()).toBe(true);
    const clubAId = (await clubAResponse.json()).id as number;

    const clubBResponse = await request.post('/api/clubs', {
      headers: authHeaders(adminToken),
      data: { name: `MC Phase2 B ${suffix}` },
    });
    expect(clubBResponse.ok()).toBe(true);
    const clubBId = (await clubBResponse.json()).id as number;

    const createViewer = await request.post('/api/auth/users', {
      headers: authHeaders(adminToken),
      data: {
        username: `mc-phase2-viewer-${suffix}`,
        password: 'pass123',
        role: 'viewer',
        clubId: clubAId,
      },
    });
    expect(createViewer.ok()).toBe(true);
    const viewerUserId = (await createViewer.json()).id as number;
    const viewerToken = await login(request, `mc-phase2-viewer-${suffix}`, 'pass123');

    const initialClubsResponse = await request.get('/api/auth/me/clubs', {
      headers: authHeaders(viewerToken),
    });
    expect(initialClubsResponse.ok()).toBe(true);
    expect(await initialClubsResponse.json()).toEqual([
      expect.objectContaining({ id: clubAId, name: `MC Phase2 A ${suffix}` }),
    ]);

    const addClubResponse = await request.post(`/api/auth/users/${viewerUserId}/clubs/${clubBId}`, {
      headers: authHeaders(adminToken),
      data: {},
    });
    expect(addClubResponse.ok()).toBe(true);
    const addedMemberships = await addClubResponse.json();
    expect(addedMemberships.clubIds.sort()).toEqual([clubAId, clubBId].sort());

    const usersResponse = await request.get('/api/auth/users', {
      headers: authHeaders(adminToken),
    });
    expect(usersResponse.ok()).toBe(true);
    const users = await usersResponse.json();
    const viewer = users.find((user: { id: number }) => user.id === viewerUserId);
    expect(viewer).toBeTruthy();
    expect(viewer.clubId).toBe(clubAId);
    expect(viewer.clubIds.sort()).toEqual([clubAId, clubBId].sort());
    expect(viewer.clubs).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: clubAId, name: `MC Phase2 A ${suffix}` }),
      expect.objectContaining({ id: clubBId, name: `MC Phase2 B ${suffix}` }),
    ]));

    const refreshedClubsResponse = await request.get('/api/auth/me/clubs', {
      headers: authHeaders(viewerToken),
    });
    expect(refreshedClubsResponse.ok()).toBe(true);
    const refreshedClubs = await refreshedClubsResponse.json();
    expect(refreshedClubs.map((club: { id: number }) => club.id).sort()).toEqual([clubAId, clubBId].sort());

    const removePrimaryResponse = await request.delete(`/api/auth/users/${viewerUserId}/clubs/${clubAId}`, {
      headers: authHeaders(adminToken),
    });
    expect(removePrimaryResponse.ok()).toBe(true);
    const afterRemovePrimary = await removePrimaryResponse.json();
    expect(afterRemovePrimary.clubs).toEqual([
      expect.objectContaining({ id: clubBId, name: `MC Phase2 B ${suffix}` }),
    ]);

    const usersAfterPrimaryRemoveResponse = await request.get('/api/auth/users', {
      headers: authHeaders(adminToken),
    });
    expect(usersAfterPrimaryRemoveResponse.ok()).toBe(true);
    const usersAfterPrimaryRemove = await usersAfterPrimaryRemoveResponse.json();
    const viewerAfterPrimaryRemove = usersAfterPrimaryRemove.find((user: { id: number }) => user.id === viewerUserId);
    expect(viewerAfterPrimaryRemove.clubId).toBe(clubBId);
    expect(viewerAfterPrimaryRemove.clubIds).toEqual([clubBId]);

    const removeLastResponse = await request.delete(`/api/auth/users/${viewerUserId}/clubs/${clubBId}`, {
      headers: authHeaders(adminToken),
    });
    expect(removeLastResponse.status()).toBe(400);

    const viewerRemainingClubsResponse = await request.get('/api/auth/me/clubs', {
      headers: authHeaders(viewerToken),
    });
    expect(viewerRemainingClubsResponse.ok()).toBe(true);
    expect(await viewerRemainingClubsResponse.json()).toEqual([
      expect.objectContaining({ id: clubBId, name: `MC Phase2 B ${suffix}` }),
    ]);
  });

  test('coordinator user listing uses selected club memberships', async ({ request }) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const adminToken = await login(request, ADMIN_USER, ADMIN_PASSWORD);

    const clubAResponse = await request.post('/api/clubs', {
      headers: authHeaders(adminToken),
      data: { name: `MC Phase2 Coordinator A ${suffix}` },
    });
    expect(clubAResponse.ok()).toBe(true);
    const clubAId = (await clubAResponse.json()).id as number;

    const clubBResponse = await request.post('/api/clubs', {
      headers: authHeaders(adminToken),
      data: { name: `MC Phase2 Coordinator B ${suffix}` },
    });
    expect(clubBResponse.ok()).toBe(true);
    const clubBId = (await clubBResponse.json()).id as number;

    const coordinatorResponse = await request.post('/api/auth/users', {
      headers: authHeaders(adminToken),
      data: {
        username: `mc-phase2-coordinator-${suffix}`,
        password: 'pass123',
        role: 'coordinator',
        clubId: clubAId,
      },
    });
    expect(coordinatorResponse.ok()).toBe(true);
    const coordinatorUserId = (await coordinatorResponse.json()).id as number;
    const coordinatorToken = await login(request, `mc-phase2-coordinator-${suffix}`, 'pass123');

    const addCoordinatorClubB = await request.post(`/api/auth/users/${coordinatorUserId}/clubs/${clubBId}`, {
      headers: authHeaders(adminToken),
      data: {},
    });
    expect(addCoordinatorClubB.ok()).toBe(true);

    const viewerResponse = await request.post('/api/auth/users', {
      headers: authHeaders(adminToken),
      data: {
        username: `mc-phase2-shared-viewer-${suffix}`,
        password: 'pass123',
        role: 'viewer',
        clubId: clubAId,
      },
    });
    expect(viewerResponse.ok()).toBe(true);
    const viewerUserId = (await viewerResponse.json()).id as number;

    const addViewerClubB = await request.post(`/api/auth/users/${viewerUserId}/clubs/${clubBId}`, {
      headers: authHeaders(adminToken),
      data: {},
    });
    expect(addViewerClubB.ok()).toBe(true);

    const removeViewerPrimary = await request.delete(`/api/auth/users/${viewerUserId}/clubs/${clubAId}`, {
      headers: authHeaders(adminToken),
    });
    expect(removeViewerPrimary.ok()).toBe(true);

    const coordinatorClubAUsers = await request.get('/api/auth/users', {
      headers: authHeaders(coordinatorToken, clubAId),
    });
    expect(coordinatorClubAUsers.ok()).toBe(true);
    const usersForClubA = await coordinatorClubAUsers.json();
    expect(usersForClubA.some((user: { id: number }) => user.id === viewerUserId)).toBe(false);

    const coordinatorClubBUsers = await request.get('/api/auth/users', {
      headers: authHeaders(coordinatorToken, clubBId),
    });
    expect(coordinatorClubBUsers.ok()).toBe(true);
    const usersForClubB = await coordinatorClubBUsers.json();
    const sharedViewer = usersForClubB.find((user: { id: number }) => user.id === viewerUserId);
    expect(sharedViewer).toBeTruthy();
    expect(sharedViewer.clubId).toBe(clubBId);
    expect(sharedViewer.clubIds).toEqual([clubBId]);
  });

  test('coordinator cannot edit a viewer outside their selected club by id', async ({ request }) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const adminToken = await login(request, ADMIN_USER, ADMIN_PASSWORD);

    const clubAResponse = await request.post('/api/clubs', {
      headers: authHeaders(adminToken),
      data: { name: `MC Phase2 Edit Guard A ${suffix}` },
    });
    expect(clubAResponse.ok()).toBe(true);
    const clubAId = (await clubAResponse.json()).id as number;

    const clubBResponse = await request.post('/api/clubs', {
      headers: authHeaders(adminToken),
      data: { name: `MC Phase2 Edit Guard B ${suffix}` },
    });
    expect(clubBResponse.ok()).toBe(true);
    const clubBId = (await clubBResponse.json()).id as number;

    const coordinatorResponse = await request.post('/api/auth/users', {
      headers: authHeaders(adminToken),
      data: {
        username: `mc-phase2-edit-coordinator-${suffix}`,
        password: 'pass123',
        role: 'coordinator',
        clubId: clubAId,
      },
    });
    expect(coordinatorResponse.ok()).toBe(true);
    const coordinatorToken = await login(request, `mc-phase2-edit-coordinator-${suffix}`, 'pass123');

    const viewerResponse = await request.post('/api/auth/users', {
      headers: authHeaders(adminToken),
      data: {
        username: `mc-phase2-edit-viewer-${suffix}`,
        password: 'pass123',
        role: 'viewer',
        clubId: clubBId,
      },
    });
    expect(viewerResponse.ok()).toBe(true);
    const viewerUserId = (await viewerResponse.json()).id as number;

    const crossClubEdit = await request.put(`/api/auth/users/${viewerUserId}`, {
      headers: authHeaders(coordinatorToken, clubAId),
      data: { username: `mc-phase2-edit-hacked-${suffix}` },
    });
    expect(crossClubEdit.status()).toBe(403);

    await login(request, `mc-phase2-edit-viewer-${suffix}`, 'pass123');
  });
});
