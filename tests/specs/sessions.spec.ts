import fs from 'fs';
import path from 'path';
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { loginAsAdmin } from '../helpers/auth';
import { ADMIN_PASSWORD, AUTH_STATE } from '../helpers/config';

const newSessionButton = (page: Page) => page.getByText('+ New Session', { exact: true });
const sessionDeleteButtons = (page: Page) => page.getByTestId(/^delete-session-/);
const ADMIN_USER = 'admin';
const ADMIN_PASS = ADMIN_PASSWORD;

async function delay(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function login(request: APIRequestContext, username: string, password: string) {
  let lastStatus: number | null = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await request.post('/api/auth/login', {
      data: { username, password },
    });
    lastStatus = response.status();
    if (response.ok()) {
      const payload = await response.json();
      return payload.token as string;
    }
    if (response.status() !== 429 || attempt === 3) {
      expect(response.ok()).toBe(true);
    }
    await delay(1_200 * (attempt + 1));
  }
  throw new Error(`Failed to log in as ${username}. Last status: ${lastStatus ?? 'unknown'}`);
}

async function getAdminToken(request: APIRequestContext) {
  const authPath = path.join(__dirname, '..', AUTH_STATE);
  const stored = JSON.parse(fs.readFileSync(authPath, 'utf8'));
  const token = stored.origins?.[0]?.localStorage?.find((item: { name: string }) => item.name === 'pb_auth_token')?.value;
  if (token) {
    const probe = await request.get('/api/clubs', { headers: { Authorization: `Bearer ${token}` } });
    if (probe.ok()) return token as string;
  }
  return login(request, ADMIN_USER, ADMIN_PASS);
}

async function authHeaders(token: string, clubId?: number) {
  return {
    Authorization: `Bearer ${token}`,
    ...(clubId ? { 'X-Club-Id': String(clubId) } : {}),
  };
}

async function clickFirstSessionDelete(page: Page) {
  const deleteButton = page.getByTestId(/^delete-session-/).first();
  await expect(deleteButton).toBeVisible({ timeout: 5_000 });
  await deleteButton.click();
}

async function createPlannedSession(page: Page, name: string) {
  await newSessionButton(page).click();
  await page.getByPlaceholder('Session name').fill(name);
  await page.getByText('Create Planned Session', { exact: true }).click();
}

async function createFreshClub(page: Page, name: string) {
  await page.evaluate(async (clubName) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const token = localStorage.getItem('pb_auth_token');
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch('/api/clubs', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: clubName }),
    });
    if (!response.ok) throw new Error(`Failed to create club: ${response.status}`);
    const payload = await response.json();
    localStorage.setItem('pb_club_id', String(payload.id));
  }, name);
  await page.reload();
  await page.getByRole('link', { name: /Players/ }).waitFor({ timeout: 10_000 });
}

test.describe('Sessions', () => {
  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
    await page.getByRole('link', { name: /Sessions/ }).click();
  });

  test('sessions tab loads', async ({ page }) => {
    await expect(newSessionButton(page)).toBeVisible();
  });

  test('create a session', async ({ page }) => {
    await createFreshClub(page, `Sessions UI ${Date.now()} ${Math.round(Math.random() * 10000)}`);
    await page.getByRole('link', { name: /Sessions/ }).click();

    const countBefore = await sessionDeleteButtons(page).count();
    await createPlannedSession(page, `Session ${Date.now()}`);
    await expect(sessionDeleteButtons(page)).toHaveCount(countBefore + 1, { timeout: 5_000 });
  });

  test('delete a session', async ({ page }) => {
    await createFreshClub(page, `Sessions Delete ${Date.now()} ${Math.round(Math.random() * 10000)}`);
    await page.getByRole('link', { name: /Sessions/ }).click();

    const countBefore = await sessionDeleteButtons(page).count();
    await createPlannedSession(page, `Delete Session ${Date.now()}`);
    await expect(sessionDeleteButtons(page)).toHaveCount(countBefore + 1, { timeout: 5_000 });

    await clickFirstSessionDelete(page);

    const confirmDelete = page.getByTestId(/^confirm-delete-session-/).first();
    await expect(confirmDelete).toBeVisible({ timeout: 5_000 });
    await confirmDelete.click();
    await expect(sessionDeleteButtons(page)).toHaveCount(countBefore, { timeout: 5_000 });
  });

  test('club coordinators can share active session result access', async ({ request }) => {
    const adminToken = await getAdminToken(request);
    const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;
    const clubResponse = await request.post('/api/clubs', {
      headers: await authHeaders(adminToken),
      data: { name: `Session Owner Test ${suffix}` },
    });
    expect(clubResponse.ok()).toBe(true);
    const { id: clubId } = await clubResponse.json();
    expect(clubId).toBeTruthy();

    const ownerUsername = `session_owner_${suffix}`;
    const otherUsername = `session_other_${suffix}`;
    const password = 'sessionpass';

    for (const username of [ownerUsername, otherUsername]) {
      const createResponse = await request.post('/api/auth/users', {
        headers: await authHeaders(adminToken),
        data: { username, password, role: 'coordinator', clubId },
      });
      expect(createResponse.ok()).toBe(true);
    }

    const playerIds: number[] = [];
    for (let i = 1; i <= 4; i++) {
      const playerResponse = await request.post('/api/players', {
        headers: await authHeaders(adminToken, clubId),
        data: { name: `SessionOwner_${suffix}_${i}`, rating: 5 + i * 0.1 },
      });
      expect(playerResponse.ok()).toBe(true);
      const player = await playerResponse.json();
      playerIds.push(player.id);
    }

    const ownerToken = await login(request, ownerUsername, password);
    const otherToken = await login(request, otherUsername, password);

    const sessionResponse = await request.post('/api/sessions', {
      headers: await authHeaders(ownerToken),
      data: { name: `Owned Session ${suffix}` },
    });
    expect(sessionResponse.ok()).toBe(true);
    const { id: sessionId } = await sessionResponse.json();

    const activateResponse = await request.put(`/api/sessions/${sessionId}/activate`, {
      headers: await authHeaders(ownerToken),
      data: {},
    });
    expect(activateResponse.ok()).toBe(true);

    const otherMatchResponse = await request.post('/api/matches', {
      headers: await authHeaders(otherToken),
      data: {
        team1Score: 11,
        team2Score: 6,
        sessionId,
        courtNumber: 1,
        isRanked: false,
        gameType: 'skill',
        team1: playerIds.slice(0, 2).map((playerId) => ({ playerId, ratingDelta: 0 })),
        team2: playerIds.slice(2, 4).map((playerId) => ({ playerId, ratingDelta: 0 })),
      },
    });
    expect(otherMatchResponse.ok(), `Other coordinator match failed: ${await otherMatchResponse.text()}`).toBe(true);
    const { id: otherMatchId } = await otherMatchResponse.json();

    const ownerMatchResponse = await request.post('/api/matches', {
      headers: await authHeaders(ownerToken),
      data: {
        team1Score: 11,
        team2Score: 6,
        sessionId,
        courtNumber: 1,
        isRanked: false,
        gameType: 'skill',
        team1: playerIds.slice(0, 2).map((playerId) => ({ playerId, ratingDelta: 0 })),
        team2: playerIds.slice(2, 4).map((playerId) => ({ playerId, ratingDelta: 0 })),
      },
    });
    expect(ownerMatchResponse.ok()).toBe(true);
    const { id: matchId } = await ownerMatchResponse.json();

    const otherDeleteResponse = await request.delete(`/api/matches/${matchId}`, {
      headers: await authHeaders(otherToken),
    });
    expect(otherDeleteResponse.ok(), `Other coordinator delete failed: ${await otherDeleteResponse.text()}`).toBe(true);

    const ownerDeleteResponse = await request.delete(`/api/matches/${otherMatchId}`, {
      headers: await authHeaders(ownerToken),
    });
    expect(ownerDeleteResponse.ok()).toBe(true);

    const deactivateResponse = await request.delete('/api/sessions/active', {
      headers: await authHeaders(ownerToken),
    });
    expect(deactivateResponse.ok()).toBe(true);
  });

  test('multiple coordinators can make the same session active independently', async ({ request }) => {
    const adminToken = await getAdminToken(request);
    const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;

    const clubRes = await request.post('/api/clubs', {
      headers: await authHeaders(adminToken),
      data: { name: `TakeOver Test ${suffix}` },
    });
    expect(clubRes.ok()).toBe(true);
    const { id: clubId } = await clubRes.json();

    const ownerUser = `takeover_owner_${suffix}`;
    const otherUser = `takeover_other_${suffix}`;
    const password = 'takeoverpass';

    for (const username of [ownerUser, otherUser]) {
      const r = await request.post('/api/auth/users', {
        headers: await authHeaders(adminToken),
        data: { username, password, role: 'coordinator', clubId },
      });
      expect(r.ok()).toBe(true);
    }

    const playerIds: number[] = [];
    for (let i = 1; i <= 4; i++) {
      const r = await request.post('/api/players', {
        headers: await authHeaders(adminToken, clubId),
        data: { name: `TOPlayer_${suffix}_${i}`, rating: 5 },
      });
      expect(r.ok()).toBe(true);
      playerIds.push((await r.json()).id);
    }

    const ownerToken = await login(request, ownerUser, password);
    const otherToken = await login(request, otherUser, password);

    // Owner creates and activates session
    const sessionRes = await request.post('/api/sessions', {
      headers: await authHeaders(ownerToken),
      data: { name: `TakeOver Session ${suffix}` },
    });
    expect(sessionRes.ok()).toBe(true);
    const { id: sessionId } = await sessionRes.json();

    const activateRes = await request.put(`/api/sessions/${sessionId}/activate`, {
      headers: await authHeaders(ownerToken),
      data: {},
    });
    expect(activateRes.ok()).toBe(true);

    const ownerActiveBefore = await request.get('/api/sessions/active', {
      headers: await authHeaders(ownerToken),
    });
    expect(ownerActiveBefore.ok()).toBe(true);
    expect((await ownerActiveBefore.json()).id).toBe(sessionId);

    const otherActiveBefore = await request.get('/api/sessions/active', {
      headers: await authHeaders(otherToken),
    });
    expect(otherActiveBefore.ok()).toBe(true);
    expect(await otherActiveBefore.json()).toBeNull();

    const sharedMatch = {
      team1Score: 11, team2Score: 6, sessionId, courtNumber: 1,
      isRanked: false, gameType: 'skill',
      team1: playerIds.slice(0, 2).map((playerId) => ({ playerId, ratingDelta: 0 })),
      team2: playerIds.slice(2, 4).map((playerId) => ({ playerId, ratingDelta: 0 })),
    };

    const otherActivate = await request.put(`/api/sessions/${sessionId}/activate`, {
      headers: await authHeaders(otherToken),
      data: {},
    });
    expect(otherActivate.ok(), `Other activate failed: ${await otherActivate.text()}`).toBe(true);

    const otherActiveAfter = await request.get('/api/sessions/active', {
      headers: await authHeaders(otherToken),
    });
    expect(otherActiveAfter.ok()).toBe(true);
    expect((await otherActiveAfter.json()).id).toBe(sessionId);

    const ownerActiveAfter = await request.get('/api/sessions/active', {
      headers: await authHeaders(ownerToken),
    });
    expect(ownerActiveAfter.ok()).toBe(true);
    expect((await ownerActiveAfter.json()).id).toBe(sessionId);

    const nowAllowedRes = await request.post('/api/matches', {
      headers: await authHeaders(otherToken),
      data: sharedMatch,
    });
    expect(nowAllowedRes.ok()).toBe(true);

    const ownerStillAllowed = await request.post('/api/matches', {
      headers: await authHeaders(ownerToken),
      data: sharedMatch,
    });
    expect(ownerStillAllowed.ok()).toBe(true);
  });

  test('coordinators can run different active sessions in the same club', async ({ request }) => {
    const adminToken = await getAdminToken(request);
    const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;

    const clubRes = await request.post('/api/clubs', {
      headers: await authHeaders(adminToken),
      data: { name: `Parallel Sessions ${suffix}` },
    });
    expect(clubRes.ok()).toBe(true);
    const { id: clubId } = await clubRes.json();

    const coordA = `parallel_a_${suffix}`;
    const coordB = `parallel_b_${suffix}`;
    const password = 'parallelpass';
    for (const username of [coordA, coordB]) {
      const userRes = await request.post('/api/auth/users', {
        headers: await authHeaders(adminToken),
        data: { username, password, role: 'coordinator', clubId },
      });
      expect(userRes.ok(), `Create ${username} failed: ${await userRes.text()}`).toBe(true);
    }

    const tokenA = await login(request, coordA, password);
    const tokenB = await login(request, coordB, password);

    const sessionARes = await request.post('/api/sessions', {
      headers: await authHeaders(tokenA),
      data: { name: `Advanced DUPR ${suffix}` },
    });
    expect(sessionARes.ok()).toBe(true);
    const { id: sessionAId } = await sessionARes.json();

    const sessionBRes = await request.post('/api/sessions', {
      headers: await authHeaders(tokenB),
      data: { name: `Intermediate Match Play ${suffix}` },
    });
    expect(sessionBRes.ok()).toBe(true);
    const { id: sessionBId } = await sessionBRes.json();

    const activateA = await request.put(`/api/sessions/${sessionAId}/activate`, {
      headers: await authHeaders(tokenA),
      data: {},
    });
    expect(activateA.ok(), `Activate A failed: ${await activateA.text()}`).toBe(true);

    const activateB = await request.put(`/api/sessions/${sessionBId}/activate`, {
      headers: await authHeaders(tokenB),
      data: {},
    });
    expect(activateB.ok(), `Activate B failed: ${await activateB.text()}`).toBe(true);

    const activeA = await request.get('/api/sessions/active', {
      headers: await authHeaders(tokenA),
    });
    expect(activeA.ok()).toBe(true);
    expect((await activeA.json()).id).toBe(sessionAId);

    const activeB = await request.get('/api/sessions/active', {
      headers: await authHeaders(tokenB),
    });
    expect(activeB.ok()).toBe(true);
    expect((await activeB.json()).id).toBe(sessionBId);
  });

  test('club coordinators can edit sessions created by another coordinator', async ({ request }) => {
    const adminToken = await getAdminToken(request);
    const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;

    const clubRes = await request.post('/api/clubs', {
      headers: await authHeaders(adminToken),
      data: { name: `Shared Editing ${suffix}` },
    });
    expect(clubRes.ok()).toBe(true);
    const { id: clubId } = await clubRes.json();

    const creator = `edit_creator_${suffix}`;
    const editor = `edit_editor_${suffix}`;
    const password = 'editpass';
    for (const username of [creator, editor]) {
      const userRes = await request.post('/api/auth/users', {
        headers: await authHeaders(adminToken),
        data: { username, password, role: 'coordinator', clubId },
      });
      expect(userRes.ok(), `Create ${username} failed: ${await userRes.text()}`).toBe(true);
    }

    const creatorToken = await login(request, creator, password);
    const editorToken = await login(request, editor, password);
    const sessionRes = await request.post('/api/sessions', {
      headers: await authHeaders(creatorToken),
      data: { name: `Creator Session ${suffix}` },
    });
    expect(sessionRes.ok()).toBe(true);
    const { id: sessionId } = await sessionRes.json();

    const renameRes = await request.put(`/api/sessions/${sessionId}/name`, {
      headers: await authHeaders(editorToken),
      data: { name: `Edited Session ${suffix}` },
    });
    expect(renameRes.ok(), `Rename failed: ${await renameRes.text()}`).toBe(true);

    const notesRes = await request.put(`/api/sessions/${sessionId}/notes`, {
      headers: await authHeaders(editorToken),
      data: { notes: 'Shared coordinator notes' },
    });
    expect(notesRes.ok(), `Notes failed: ${await notesRes.text()}`).toBe(true);

    const planningRes = await request.put(`/api/sessions/${sessionId}/planning`, {
      headers: await authHeaders(editorToken),
      data: {
        scheduledAt: '2026-05-22T08:30:00.000Z',
        opensportsUrl: null,
        duprMinimum: 3.2,
      },
    });
    expect(planningRes.ok(), `Planning update failed: ${await planningRes.text()}`).toBe(true);

    const sessionsRes = await request.get('/api/sessions', {
      headers: await authHeaders(editorToken),
    });
    expect(sessionsRes.ok()).toBe(true);
    const sessions = await sessionsRes.json();
    const edited = sessions.find((session: { id: number }) => session.id === sessionId);
    expect(edited).toMatchObject({
      id: sessionId,
      name: `Edited Session ${suffix}`,
      notes: 'Shared coordinator notes',
      duprMinimum: 3.2,
    });
    expect(edited.scheduledAt).toBe('2026-05-22T08:30:00.000Z');
  });

  test('coordinators can plan player rosters for a future session', async ({ request }) => {
    const adminToken = await getAdminToken(request);
    const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;

    const clubRes = await request.post('/api/clubs', {
      headers: await authHeaders(adminToken),
      data: { name: `Planned Roster ${suffix}` },
    });
    expect(clubRes.ok()).toBe(true);
    const { id: clubId } = await clubRes.json();

    const playerIds: number[] = [];
    for (let i = 1; i <= 3; i++) {
      const playerRes = await request.post('/api/players', {
        headers: await authHeaders(adminToken, clubId),
        data: { name: `PlannedRoster_${suffix}_${i}`, rating: 5 },
      });
      expect(playerRes.ok(), `Create player failed: ${await playerRes.text()}`).toBe(true);
      playerIds.push((await playerRes.json()).id);
    }

    const sessionRes = await request.post('/api/sessions', {
      headers: await authHeaders(adminToken, clubId),
      data: { name: `Roster Session ${suffix}` },
    });
    expect(sessionRes.ok(), `Create session failed: ${await sessionRes.text()}`).toBe(true);
    const { id: sessionId } = await sessionRes.json();

    const saveRoster = await request.put(`/api/sessions/${sessionId}/players`, {
      headers: await authHeaders(adminToken, clubId),
      data: { playerIds: [playerIds[0], playerIds[1], playerIds[1]] },
    });
    expect(saveRoster.ok(), `Save roster failed: ${await saveRoster.text()}`).toBe(true);
    expect(await saveRoster.json()).toMatchObject({ count: 2, playerIds: [playerIds[0], playerIds[1]] });

    const rosterRes = await request.get(`/api/sessions/${sessionId}/players`, {
      headers: await authHeaders(adminToken, clubId),
    });
    expect(rosterRes.ok(), `Get roster failed: ${await rosterRes.text()}`).toBe(true);
    const roster = await rosterRes.json();
    expect(roster.playerIds).toEqual([playerIds[0], playerIds[1]]);
    expect(roster.players.map((player: { name: string }) => player.name)).toEqual([
      `PlannedRoster_${suffix}_1`,
      `PlannedRoster_${suffix}_2`,
    ]);

    const sessionsRes = await request.get('/api/sessions', {
      headers: await authHeaders(adminToken, clubId),
    });
    expect(sessionsRes.ok()).toBe(true);
    const sessions = await sessionsRes.json();
    expect(sessions.find((session: { id: number }) => session.id === sessionId).selectedPlayerCount).toBe(2);

    const invalidRoster = await request.put(`/api/sessions/${sessionId}/players`, {
      headers: await authHeaders(adminToken, clubId),
      data: { playerIds: [`${playerIds[2]}abc`] },
    });
    expect(invalidRoster.status()).toBe(400);
  });

  test('join-active guards: viewer blocked, inactive session blocked, all-clubs admin blocked', async ({ request }) => {
    const adminToken = await getAdminToken(request);
    const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;

    // Setup: club, coordinator, viewer, one active + one inactive session
    const clubRes = await request.post('/api/clubs', {
      headers: await authHeaders(adminToken),
      data: { name: `TakeOver Guards Test ${suffix}` },
    });
    expect(clubRes.ok()).toBe(true);
    const { id: clubId } = await clubRes.json();

    const coordUsername = `to_guard_coord_${suffix}`;
    const viewerUsername = `to_guard_viewer_${suffix}`;
    const password = 'guardpass';

    for (const [username, role] of [[coordUsername, 'coordinator'], [viewerUsername, 'viewer']] as const) {
      const r = await request.post('/api/auth/users', {
        headers: await authHeaders(adminToken),
        data: { username, password, role, clubId },
      });
      expect(r.ok()).toBe(true);
    }

    const coordToken = await login(request, coordUsername, password);
    const viewerToken = await login(request, viewerUsername, password);

    // Create an inactive session (not activated)
    const inactiveSessionRes = await request.post('/api/sessions', {
      headers: await authHeaders(coordToken),
      data: { name: `Inactive Session ${suffix}` },
    });
    expect(inactiveSessionRes.ok()).toBe(true);
    const { id: inactiveSessionId } = await inactiveSessionRes.json();

    // Create and activate a session (for the viewer + all-clubs tests)
    const activeSessionRes = await request.post('/api/sessions', {
      headers: await authHeaders(coordToken),
      data: { name: `Active Session ${suffix}` },
    });
    expect(activeSessionRes.ok()).toBe(true);
    const { id: activeSessionId } = await activeSessionRes.json();
    const activateRes = await request.put(`/api/sessions/${activeSessionId}/activate`, {
      headers: await authHeaders(coordToken),
      data: {},
    });
    expect(activateRes.ok()).toBe(true);

    // Guard 1: viewer is blocked
    const viewerRes = await request.put(`/api/sessions/${activeSessionId}/join-active`, {
      headers: await authHeaders(viewerToken),
      data: {},
    });
    expect(viewerRes.status()).toBe(403);

    // Guard 2: inactive session → 400
    const inactiveRes = await request.put(`/api/sessions/${inactiveSessionId}/join-active`, {
      headers: await authHeaders(coordToken),
      data: {},
    });
    expect(inactiveRes.status()).toBe(400);
    const inactiveBody = await inactiveRes.json();
    expect(inactiveBody.error).toBe('Can only join an active session.');

    // Guard 3: admin in all-clubs mode (no X-Club-Id header) → 403
    const allClubsRes = await request.put(`/api/sessions/${activeSessionId}/join-active`, {
      headers: { Authorization: `Bearer ${adminToken}` }, // no X-Club-Id
      data: {},
    });
    expect(allClubsRes.status()).toBe(403);
  });

  test('ranked match stats are applied and reversed by the server transaction', async ({ request }) => {
    const adminToken = await getAdminToken(request);
    const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;
    const clubResponse = await request.post('/api/clubs', {
      headers: await authHeaders(adminToken),
      data: { name: `Transactional Match Test ${suffix}` },
    });
    expect(clubResponse.ok()).toBe(true);
    const { id: clubId } = await clubResponse.json();

    const playerIds: number[] = [];
    for (let i = 1; i <= 4; i++) {
      const playerResponse = await request.post('/api/players', {
        headers: await authHeaders(adminToken, clubId),
        data: { name: `Transactional_${suffix}_${i}`, rating: 5 },
      });
      expect(playerResponse.ok()).toBe(true);
      const player = await playerResponse.json();
      playerIds.push(player.id);
    }

    const matchResponse = await request.post('/api/matches', {
      headers: await authHeaders(adminToken, clubId),
      data: {
        team1Score: 11,
        team2Score: 6,
        sessionId: null,
        courtNumber: 1,
        isRanked: true,
        gameType: 'skill',
        team1: playerIds.slice(0, 2).map((playerId) => ({ playerId, ratingDelta: 99 })),
        team2: playerIds.slice(2, 4).map((playerId) => ({ playerId, ratingDelta: -99 })),
      },
    });
    expect(matchResponse.ok()).toBe(true);
    const { id: matchId } = await matchResponse.json();

    const matchPlayersResponse = await request.get(`/api/matches/${matchId}/players`, {
      headers: await authHeaders(adminToken, clubId),
    });
    expect(matchPlayersResponse.ok()).toBe(true);
    const matchPlayers = await matchPlayersResponse.json();
    expect(matchPlayers).toHaveLength(4);
    for (const matchPlayer of matchPlayers) {
      expect(matchPlayer.ratingBefore).toBeCloseTo(5, 2);
      expect(Math.abs(matchPlayer.ratingDelta)).toBeCloseTo(0.09, 2);
    }

    const playersAfterCreate = await request.get('/api/players', {
      headers: await authHeaders(adminToken, clubId),
    });
    expect(playersAfterCreate.ok()).toBe(true);
    const createdPlayers = await playersAfterCreate.json();
    const byIdAfterCreate = new Map(createdPlayers.map((player: { id: number }) => [player.id, player]));

    for (const playerId of playerIds.slice(0, 2)) {
      const player = byIdAfterCreate.get(playerId) as {
        rating: number;
        wins: number;
        losses: number;
        pointsWon: number;
        pointsLost: number;
      };
      expect(player.rating).toBeCloseTo(5.09, 2);
      expect(player.wins).toBe(1);
      expect(player.losses).toBe(0);
      expect(player.pointsWon).toBe(11);
      expect(player.pointsLost).toBe(6);
    }

    for (const playerId of playerIds.slice(2, 4)) {
      const player = byIdAfterCreate.get(playerId) as {
        rating: number;
        wins: number;
        losses: number;
        pointsWon: number;
        pointsLost: number;
      };
      expect(player.rating).toBeCloseTo(4.91, 2);
      expect(player.wins).toBe(0);
      expect(player.losses).toBe(1);
      expect(player.pointsWon).toBe(6);
      expect(player.pointsLost).toBe(11);
    }

    const updateResponse = await request.put(`/api/matches/${matchId}`, {
      headers: await authHeaders(adminToken, clubId),
      data: {
        team1Score: 6,
        team2Score: 11,
      },
    });
    expect(updateResponse.ok()).toBe(true);

    const playersAfterUpdate = await request.get('/api/players', {
      headers: await authHeaders(adminToken, clubId),
    });
    expect(playersAfterUpdate.ok()).toBe(true);
    const updatedPlayers = await playersAfterUpdate.json();
    const byIdAfterUpdate = new Map(updatedPlayers.map((player: { id: number }) => [player.id, player]));

    for (const playerId of playerIds.slice(0, 2)) {
      const player = byIdAfterUpdate.get(playerId) as {
        rating: number;
        wins: number;
        losses: number;
        pointsWon: number;
        pointsLost: number;
      };
      expect(player.rating).toBeCloseTo(4.91, 2);
      expect(player.wins).toBe(0);
      expect(player.losses).toBe(1);
      expect(player.pointsWon).toBe(6);
      expect(player.pointsLost).toBe(11);
    }

    for (const playerId of playerIds.slice(2, 4)) {
      const player = byIdAfterUpdate.get(playerId) as {
        rating: number;
        wins: number;
        losses: number;
        pointsWon: number;
        pointsLost: number;
      };
      expect(player.rating).toBeCloseTo(5.09, 2);
      expect(player.wins).toBe(1);
      expect(player.losses).toBe(0);
      expect(player.pointsWon).toBe(11);
      expect(player.pointsLost).toBe(6);
    }

    const deleteResponse = await request.delete(`/api/matches/${matchId}`, {
      headers: await authHeaders(adminToken, clubId),
    });
    expect(deleteResponse.ok()).toBe(true);

    const auditResponse = await request.get('/api/matches/audit?limit=10', {
      headers: await authHeaders(adminToken, clubId),
    });
    expect(auditResponse.ok()).toBe(true);
    const auditEvents = (await auditResponse.json()).filter((event: { matchId: number }) => event.matchId === matchId);
    expect(auditEvents.map((event: { action: string }) => event.action)).toEqual(['delete', 'edit', 'create']);
    expect(auditEvents[0].actorUsername).toBe('admin');
    expect(auditEvents[0].before.team1Score).toBe(6);
    expect(auditEvents[0].before.team2Score).toBe(11);
    expect(auditEvents[0].after).toBeNull();
    expect(auditEvents[1].before.team1Score).toBe(11);
    expect(auditEvents[1].before.team2Score).toBe(6);
    expect(auditEvents[1].after.team1Score).toBe(6);
    expect(auditEvents[1].after.team2Score).toBe(11);
    expect(auditEvents[2].before).toBeNull();
    expect(auditEvents[2].after.players).toHaveLength(4);
    expect(auditEvents[2].after.players[0].ratingBefore).toBeCloseTo(5, 2);

    const playersAfterDelete = await request.get('/api/players', {
      headers: await authHeaders(adminToken, clubId),
    });
    expect(playersAfterDelete.ok()).toBe(true);
    const deletedPlayers = await playersAfterDelete.json();
    const byIdAfterDelete = new Map(deletedPlayers.map((player: { id: number }) => [player.id, player]));

    for (const playerId of playerIds) {
      const player = byIdAfterDelete.get(playerId) as {
        rating: number;
        wins: number;
        losses: number;
        pointsWon: number;
        pointsLost: number;
      };
      expect(player.rating).toBeCloseTo(5, 2);
      expect(player.wins).toBe(0);
      expect(player.losses).toBe(0);
      expect(player.pointsWon).toBe(0);
      expect(player.pointsLost).toBe(0);
    }

    const healthResponse = await request.get('/api/admin/data-health', {
      headers: await authHeaders(adminToken, clubId),
    });
    expect(healthResponse.ok()).toBe(true);
    const healthReport = await healthResponse.json();
    expect(healthReport.errorCount).toBe(0);
  });
});
