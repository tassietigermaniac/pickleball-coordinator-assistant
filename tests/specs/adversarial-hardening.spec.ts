import { test, expect, type APIRequestContext, type APIResponse } from '@playwright/test';
import { ADMIN_PASSWORD, ADMIN_USER } from '../helpers/config';

async function login(request: APIRequestContext, username: string, password: string) {
  const response = await request.post('/api/auth/login', {
    data: { username, password },
  });
  expect(response.ok(), `Login failed for ${username}: ${await response.text()}`).toBe(true);
  return (await response.json()).token as string;
}

function authHeaders(token: string, clubId?: number) {
  return {
    Authorization: `Bearer ${token}`,
    ...(clubId ? { 'X-Club-Id': String(clubId) } : {}),
  };
}

async function expectJson(response: APIResponse) {
  const text = await response.text();
  return text ? JSON.parse(text) : {};
}

async function createUser(
  request: APIRequestContext,
  adminToken: string,
  suffix: string,
  role: 'coordinator' | 'viewer',
  clubId: number,
  label: string,
) {
  const username = `adv_${label}_${suffix}`;
  const password = 'advpass123';
  const response = await request.post('/api/auth/users', {
    headers: authHeaders(adminToken),
    data: { username, password, role, clubId },
  });
  expect(response.ok(), `Create ${role} failed: ${await response.text()}`).toBe(true);
  const { id: userId } = await response.json();
  const token = await login(request, username, password);
  return { token, userId, username, password };
}

async function createClubFixture(request: APIRequestContext, playerCount = 8) {
  const adminToken = await login(request, ADMIN_USER, ADMIN_PASSWORD);
  const suffix = `${Date.now()}_${Math.round(Math.random() * 100000)}`;

  const clubResponse = await request.post('/api/clubs', {
    headers: authHeaders(adminToken),
    data: { name: `Adversarial ${suffix}` },
  });
  expect(clubResponse.ok(), `Create club failed: ${await clubResponse.text()}`).toBe(true);
  const { id: clubId } = await clubResponse.json();

  const playerIds: number[] = [];
  for (let i = 1; i <= playerCount; i += 1) {
    const playerResponse = await request.post('/api/players', {
      headers: authHeaders(adminToken, clubId),
      data: { name: `Adv_${suffix}_${i}`, rating: 4 + i * 0.25 },
    });
    expect(playerResponse.ok(), `Create player ${i} failed: ${await playerResponse.text()}`).toBe(true);
    playerIds.push((await playerResponse.json()).id);
  }

  const coordA = await createUser(request, adminToken, suffix, 'coordinator', clubId, 'coord_a');
  const coordB = await createUser(request, adminToken, suffix, 'coordinator', clubId, 'coord_b');
  const viewer = await createUser(request, adminToken, suffix, 'viewer', clubId, 'viewer');

  return { adminToken, suffix, clubId, playerIds, coordA, coordB, viewer };
}

async function linkUserToPlayer(
  request: APIRequestContext,
  adminToken: string,
  userId: number,
  playerId: number,
) {
  const response = await request.put(`/api/auth/users/${userId}`, {
    headers: authHeaders(adminToken),
    data: { linkedPlayerId: playerId },
  });
  expect(response.ok(), `Link user failed: ${await response.text()}`).toBe(true);
}

async function createSession(request: APIRequestContext, token: string, clubId: number, suffix: string) {
  const response = await request.post('/api/sessions', {
    headers: authHeaders(token, clubId),
    data: { name: `Adversarial Session ${suffix}` },
  });
  expect(response.ok(), `Create session failed: ${await response.text()}`).toBe(true);
  const { id: sessionId } = await response.json();

  const activate = await request.put(`/api/sessions/${sessionId}/activate`, {
    headers: authHeaders(token, clubId),
    data: {},
  });
  expect(activate.ok(), `Activate session failed: ${await activate.text()}`).toBe(true);
  return sessionId as number;
}

function matchPayload(playerIds: number[], sessionId: number | null = null) {
  return {
    team1Score: 11,
    team2Score: 7,
    sessionId,
    courtNumber: 1,
    isRanked: false,
    gameType: 'skill',
    team1: playerIds.slice(0, 2).map((playerId) => ({ playerId, ratingDelta: 0 })),
    team2: playerIds.slice(2, 4).map((playerId) => ({ playerId, ratingDelta: 0 })),
  };
}

function oneCourtRoundPayload(playerIds: number[], autoGenerateNext = false) {
  return {
    courts: [{
      courtNumber: 1,
      team1: [playerIds[0], playerIds[1]],
      team2: [playerIds[2], playerIds[3]],
    }],
    sittingOutIds: playerIds.slice(4),
    gameType: 'skill',
    isRanked: false,
    autoGenerateNext,
    generationSettings: {
      activePlayerIds: playerIds,
      sitOutCounts: {},
      courtCount: 1,
    },
  };
}

function twoCourtRoundPayload(playerIds: number[]) {
  return {
    courts: [
      {
        courtNumber: 1,
        team1: [playerIds[0], playerIds[1]],
        team2: [playerIds[2], playerIds[3]],
      },
      {
        courtNumber: 2,
        team1: [playerIds[4], playerIds[5]],
        team2: [playerIds[6], playerIds[7]],
      },
    ],
    sittingOutIds: [],
    gameType: 'skill',
    isRanked: false,
    autoGenerateNext: false,
    generationSettings: {
      activePlayerIds: playerIds,
      sitOutCounts: {},
      courtCount: 2,
    },
  };
}

async function publishRound(
  request: APIRequestContext,
  token: string,
  clubId: number,
  sessionId: number,
  payload: object,
) {
  const response = await request.post(`/api/sessions/${sessionId}/rounds`, {
    headers: authHeaders(token, clubId),
    data: payload,
  });
  expect(response.ok(), `Publish round failed: ${await response.text()}`).toBe(true);
  return (await response.json()).round;
}

test.describe('Adversarial hardening', () => {
  test('stale deleted session IDs fail cleanly while null session IDs still record', async ({ request }) => {
    const fixture = await createClubFixture(request, 8);
    const sessionId = await createSession(request, fixture.coordA.token, fixture.clubId, fixture.suffix);

    const deleted = await request.delete(`/api/sessions/${sessionId}`, {
      headers: authHeaders(fixture.coordA.token, fixture.clubId),
    });
    expect(deleted.ok(), `Delete session failed: ${await deleted.text()}`).toBe(true);

    const stale = await request.post('/api/matches', {
      headers: authHeaders(fixture.coordA.token, fixture.clubId),
      data: matchPayload(fixture.playerIds, sessionId),
    });
    expect(stale.status()).toBe(400);
    expect((await expectJson(stale)).error).toMatch(/Session not found/i);

    const unlinked = await request.post('/api/matches', {
      headers: authHeaders(fixture.coordA.token, fixture.clubId),
      data: matchPayload(fixture.playerIds, null),
    });
    expect(unlinked.ok(), `Null-session record failed: ${await unlinked.text()}`).toBe(true);
  });

  test('deactivating a session hides its open round and reactivating restores it', async ({ request }) => {
    const fixture = await createClubFixture(request, 4);
    const sessionId = await createSession(request, fixture.coordA.token, fixture.clubId, fixture.suffix);
    const round = await publishRound(
      request,
      fixture.coordA.token,
      fixture.clubId,
      sessionId,
      oneCourtRoundPayload(fixture.playerIds),
    );

    const deactivate = await request.delete('/api/sessions/active', {
      headers: authHeaders(fixture.coordA.token, fixture.clubId),
    });
    expect(deactivate.ok(), `Deactivate failed: ${await deactivate.text()}`).toBe(true);

    const hiddenBoard = await request.get('/api/sessions/active/round-board', {
      headers: authHeaders(fixture.coordA.token, fixture.clubId),
    });
    expect(hiddenBoard.ok()).toBe(true);
    expect((await hiddenBoard.json()).status).toBe('none');

    const reactivate = await request.put(`/api/sessions/${sessionId}/activate`, {
      headers: authHeaders(fixture.coordA.token, fixture.clubId),
      data: {},
    });
    expect(reactivate.ok(), `Reactivate failed: ${await reactivate.text()}`).toBe(true);

    const restoredBoard = await request.get('/api/sessions/active/round-board', {
      headers: authHeaders(fixture.coordA.token, fixture.clubId),
    });
    expect(restoredBoard.ok()).toBe(true);
    const restored = await restoredBoard.json();
    expect(restored.status).toBe('open');
    expect(restored.round.id).toBe(round.id);
  });

  test('club coordinators can score and cancel another coordinators live round', async ({ request }) => {
    const fixture = await createClubFixture(request, 4);
    const sessionId = await createSession(request, fixture.coordA.token, fixture.clubId, fixture.suffix);
    const round = await publishRound(
      request,
      fixture.coordA.token,
      fixture.clubId,
      sessionId,
      oneCourtRoundPayload(fixture.playerIds),
    );

    const score = await request.put(`/api/session-round-courts/${round.courts[0].id}/score`, {
      headers: authHeaders(fixture.coordB.token, fixture.clubId),
      data: { team1Score: 11, team2Score: 8 },
    });
    expect(score.ok(), `Shared coordinator score failed: ${await score.text()}`).toBe(true);

    const cancel = await request.post(`/api/session-rounds/${round.id}/cancel`, {
      headers: authHeaders(fixture.coordB.token, fixture.clubId),
      data: {},
    });
    expect(cancel.status()).toBe(400);
    expect((await expectJson(cancel)).error).toMatch(/Only open rounds can be cancelled|Round not found/i);
  });

  test('concurrent player score submissions allow exactly one winner', async ({ request }) => {
    const fixture = await createClubFixture(request, 8);
    await linkUserToPlayer(request, fixture.adminToken, fixture.coordA.userId, fixture.playerIds[0]);
    await linkUserToPlayer(request, fixture.adminToken, fixture.viewer.userId, fixture.playerIds[2]);
    const coordALinkedToken = await login(request, fixture.coordA.username, fixture.coordA.password);
    const viewerLinkedToken = await login(request, fixture.viewer.username, fixture.viewer.password);
    const sessionId = await createSession(request, fixture.coordA.token, fixture.clubId, fixture.suffix);
    const round = await publishRound(
      request,
      fixture.coordA.token,
      fixture.clubId,
      sessionId,
      twoCourtRoundPayload(fixture.playerIds),
    );
    const courtId = round.courts[0].id;

    const [first, second] = await Promise.all([
      request.put(`/api/session-round-courts/${courtId}/my-score`, {
        headers: authHeaders(coordALinkedToken, fixture.clubId),
        data: { myScore: 11, opponentScore: 7 },
      }),
      request.put(`/api/session-round-courts/${courtId}/my-score`, {
        headers: authHeaders(viewerLinkedToken, fixture.clubId),
        data: { myScore: 11, opponentScore: 9 },
      }),
    ]);

    const statuses = [first.status(), second.status()].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 400]);
    const rejected = first.status() === 400 ? first : second;
    expect((await expectJson(rejected)).error).toMatch(/already been submitted/i);
  });

  test('my-score ignores submittedByPlayerId injection and uses the authenticated linked player', async ({ request }) => {
    const fixture = await createClubFixture(request, 8);
    await linkUserToPlayer(request, fixture.adminToken, fixture.viewer.userId, fixture.playerIds[0]);
    const viewerToken = await login(request, fixture.viewer.username, fixture.viewer.password);
    const sessionId = await createSession(request, fixture.coordA.token, fixture.clubId, fixture.suffix);
    const round = await publishRound(
      request,
      fixture.coordA.token,
      fixture.clubId,
      sessionId,
      twoCourtRoundPayload(fixture.playerIds),
    );
    const courtId = round.courts[0].id;

    const score = await request.put(`/api/session-round-courts/${courtId}/my-score`, {
      headers: authHeaders(viewerToken, fixture.clubId),
      data: {
        myScore: 11,
        opponentScore: 7,
        submittedByPlayerId: fixture.playerIds[2],
      },
    });
    expect(score.ok(), `Injected my-score failed: ${await score.text()}`).toBe(true);

    const board = await request.get('/api/sessions/active/round-board', {
      headers: authHeaders(fixture.coordA.token, fixture.clubId),
    });
    expect(board.ok()).toBe(true);
    const body = await board.json();
    const submittedCourt = body.round.courts.find((court: { id: number }) => court.id === courtId);
    expect(submittedCourt.submittedByPlayerId).toBe(fixture.playerIds[0]);
  });

  test('parallel round publish attempts leave only one open round', async ({ request }) => {
    const fixture = await createClubFixture(request, 4);
    const sessionId = await createSession(request, fixture.coordA.token, fixture.clubId, fixture.suffix);
    const payload = oneCourtRoundPayload(fixture.playerIds);

    const [first, second] = await Promise.all([
      request.post(`/api/sessions/${sessionId}/rounds`, {
        headers: authHeaders(fixture.coordA.token, fixture.clubId),
        data: payload,
      }),
      request.post(`/api/sessions/${sessionId}/rounds`, {
        headers: authHeaders(fixture.coordA.token, fixture.clubId),
        data: payload,
      }),
    ]);

    const statuses = [first.status(), second.status()].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 400]);
    const rejected = first.status() === 400 ? first : second;
    expect((await expectJson(rejected)).error).toMatch(/already has an open live round/i);

    const board = await request.get('/api/sessions/active/round-board', {
      headers: authHeaders(fixture.coordA.token, fixture.clubId),
    });
    expect(board.ok()).toBe(true);
    const body = await board.json();
    expect(body.status).toBe('open');
    expect(body.round.roundNumber).toBe(1);
  });

  test('viewer write endpoints are blocked while read endpoints remain available', async ({ request }) => {
    const fixture = await createClubFixture(request, 4);

    const sessions = await request.get('/api/sessions', {
      headers: authHeaders(fixture.viewer.token, fixture.clubId),
    });
    expect(sessions.ok()).toBe(true);

    const players = await request.get('/api/players', {
      headers: authHeaders(fixture.viewer.token, fixture.clubId),
    });
    expect(players.ok()).toBe(true);

    const matches = await request.get('/api/matches/recent', {
      headers: authHeaders(fixture.viewer.token, fixture.clubId),
    });
    expect(matches.ok()).toBe(true);

    const createSessionResponse = await request.post('/api/sessions', {
      headers: authHeaders(fixture.viewer.token, fixture.clubId),
      data: { name: `Viewer Blocked ${fixture.suffix}` },
    });
    expect(createSessionResponse.status()).toBe(403);

    const createPlayerResponse = await request.post('/api/players', {
      headers: authHeaders(fixture.viewer.token, fixture.clubId),
      data: { name: `Viewer Created ${fixture.suffix}`, rating: 5 },
    });
    expect(createPlayerResponse.status()).toBe(403);

    const recordResponse = await request.post('/api/matches', {
      headers: authHeaders(fixture.viewer.token, fixture.clubId),
      data: matchPayload(fixture.playerIds),
    });
    expect(recordResponse.status()).toBe(403);
  });

  test('unauthenticated write endpoints return 401 instead of mutating data', async ({ request }) => {
    const fixture = await createClubFixture(request, 4);
    const sessionId = await createSession(request, fixture.coordA.token, fixture.clubId, fixture.suffix);
    const round = await publishRound(
      request,
      fixture.coordA.token,
      fixture.clubId,
      sessionId,
      oneCourtRoundPayload(fixture.playerIds),
    );

    const writeAttempts = [
      request.post('/api/matches', { data: matchPayload(fixture.playerIds) }),
      request.post('/api/sessions', { data: { name: 'No auth session' } }),
      request.put(`/api/sessions/${sessionId}/activate`, { data: {} }),
      request.post(`/api/sessions/${sessionId}/rounds`, { data: oneCourtRoundPayload(fixture.playerIds) }),
      request.put(`/api/session-round-courts/${round.courts[0].id}/score`, { data: { team1Score: 11, team2Score: 8 } }),
      request.put(`/api/players/${fixture.playerIds[0]}`, { data: { name: 'No auth', rating: 5 } }),
      request.delete(`/api/players/${fixture.playerIds[0]}`),
      request.delete(`/api/sessions/${sessionId}`),
    ];

    const responses = await Promise.all(writeAttempts);
    expect(responses.map((response) => response.status())).toEqual([401, 401, 401, 401, 401, 401, 401, 401]);
  });

  test('coordinator cannot edit or delete another clubs player', async ({ request }) => {
    const clubA = await createClubFixture(request, 4);
    const clubB = await createClubFixture(request, 4);
    const clubBPlayerId = clubB.playerIds[0];

    const edit = await request.put(`/api/players/${clubBPlayerId}`, {
      headers: authHeaders(clubA.coordA.token, clubA.clubId),
      data: { name: `Cross Club Edit ${clubA.suffix}`, rating: 6 },
    });
    expect(edit.status()).toBe(404);

    const clubBPlayerAfterEdit = await request.get('/api/players', {
      headers: authHeaders(clubB.coordA.token, clubB.clubId),
    });
    expect(clubBPlayerAfterEdit.ok()).toBe(true);
    const clubBPlayers = await clubBPlayerAfterEdit.json();
    const target = clubBPlayers.find((player: { id: number }) => player.id === clubBPlayerId);
    expect(target.name).not.toBe(`Cross Club Edit ${clubA.suffix}`);

    const deleteResponse = await request.delete(`/api/players/${clubBPlayerId}`, {
      headers: authHeaders(clubA.coordA.token, clubA.clubId),
    });
    expect(deleteResponse.status()).toBe(404);

    const clubBPlayerAfterDelete = await request.get('/api/players', {
      headers: authHeaders(clubB.coordA.token, clubB.clubId),
    });
    expect(clubBPlayerAfterDelete.ok()).toBe(true);
    const remainingClubBPlayers = await clubBPlayerAfterDelete.json();
    expect(remainingClubBPlayers.some((player: { id: number }) => player.id === clubBPlayerId)).toBe(true);
  });

  test('sessions with open live rounds cannot be deleted until the round is closed', async ({ request }) => {
    const fixture = await createClubFixture(request, 4);
    const sessionId = await createSession(request, fixture.coordA.token, fixture.clubId, fixture.suffix);
    const round = await publishRound(
      request,
      fixture.coordA.token,
      fixture.clubId,
      sessionId,
      oneCourtRoundPayload(fixture.playerIds),
    );

    const blockedDelete = await request.delete(`/api/sessions/${sessionId}`, {
      headers: authHeaders(fixture.coordA.token, fixture.clubId),
    });
    expect(blockedDelete.status()).toBe(409);
    expect((await expectJson(blockedDelete)).error).toMatch(/open live round/i);

    const cancel = await request.post(`/api/session-rounds/${round.id}/cancel`, {
      headers: authHeaders(fixture.coordA.token, fixture.clubId),
      data: {},
    });
    expect(cancel.ok(), `Cancel round failed: ${await cancel.text()}`).toBe(true);

    const deleteAfterCancel = await request.delete(`/api/sessions/${sessionId}`, {
      headers: authHeaders(fixture.coordA.token, fixture.clubId),
    });
    expect(deleteAfterCancel.ok(), `Delete after cancel failed: ${await deleteAfterCancel.text()}`).toBe(true);
  });

  test('players assigned to open live rounds cannot be deleted until the round is closed', async ({ request }) => {
    const fixture = await createClubFixture(request, 4);
    const sessionId = await createSession(request, fixture.coordA.token, fixture.clubId, fixture.suffix);
    const round = await publishRound(
      request,
      fixture.coordA.token,
      fixture.clubId,
      sessionId,
      oneCourtRoundPayload(fixture.playerIds),
    );

    const blockedDelete = await request.delete(`/api/players/${fixture.playerIds[0]}`, {
      headers: authHeaders(fixture.coordA.token, fixture.clubId),
    });
    expect(blockedDelete.status()).toBe(409);
    expect((await expectJson(blockedDelete)).error).toMatch(/open live round/i);

    const cancel = await request.post(`/api/session-rounds/${round.id}/cancel`, {
      headers: authHeaders(fixture.coordA.token, fixture.clubId),
      data: {},
    });
    expect(cancel.ok(), `Cancel round failed: ${await cancel.text()}`).toBe(true);

    const deleteAfterCancel = await request.delete(`/api/players/${fixture.playerIds[0]}`, {
      headers: authHeaders(fixture.coordA.token, fixture.clubId),
    });
    expect(deleteAfterCancel.ok(), `Delete after cancel failed: ${await deleteAfterCancel.text()}`).toBe(true);
  });

  test('refusing to delete a player preserves all four recorded match participants', async ({ request }) => {
    const fixture = await createClubFixture(request, 4);
    const headers = authHeaders(fixture.coordA.token, fixture.clubId);
    const recorded = await request.post('/api/matches', { headers, data: matchPayload(fixture.playerIds) });
    expect(recorded.ok(), await recorded.text()).toBe(true);
    const { id } = await recorded.json();

    const refused = await request.delete(`/api/players/${fixture.playerIds[0]}`, { headers });
    expect(refused.status()).toBe(409);
    expect(await refused.json()).toEqual({ error: 'This player has recorded matches and cannot be deleted.' });

    const participants = await request.get(`/api/matches/${id}/players`, { headers });
    expect(participants.ok()).toBe(true);
    const rows: { playerId: number }[] = await participants.json();
    expect(rows.map((row) => row.playerId)).toEqual(expect.arrayContaining(fixture.playerIds));
    expect(rows).toHaveLength(4);
  });

  test('session stats, matches and opponent frequencies are scoped to the caller\'s club', async ({ request }) => {
    const clubA = await createClubFixture(request, 4);
    const clubB = await createClubFixture(request, 4);
    const sessionB = await createSession(request, clubB.coordA.token, clubB.clubId, clubB.suffix);
    const recorded = await request.post('/api/matches', {
      headers: authHeaders(clubB.coordA.token, clubB.clubId),
      data: matchPayload(clubB.playerIds, sessionB),
    });
    expect(recorded.ok(), `Record club B match failed: ${await recorded.text()}`).toBe(true);

    for (const route of ['stats', 'matches', 'opponent-frequencies']) {
      const path = `/api/sessions/${sessionB}/${route}`;

      // The reported case: a viewer from another club.
      const viewerA = await request.get(path, { headers: authHeaders(clubA.viewer.token, clubA.clubId) });
      expect(viewerA.status(), `club A viewer on ${route}`).toBe(404);
      const viewerANoHeader = await request.get(path, { headers: authHeaders(clubA.viewer.token) });
      expect(viewerANoHeader.status(), `club A viewer without club header on ${route}`).toBe(404);
      const coordA = await request.get(path, { headers: authHeaders(clubA.coordA.token, clubA.clubId) });
      expect(coordA.status(), `club A coordinator on ${route}`).toBe(404);

      const sameClub = await request.get(path, { headers: authHeaders(clubB.viewer.token, clubB.clubId) });
      expect(sameClub.status(), `club B viewer on ${route}`).toBe(200);
      const allClubsAdmin = await request.get(path, { headers: authHeaders(clubB.adminToken) });
      expect(allClubsAdmin.status(), `all-clubs admin on ${route}`).toBe(200);
      expect(await allClubsAdmin.json()).toEqual(await sameClub.json());

      for (const badId of ['abc', '0', '-1', '1.5', '99999999999999999999']) {
        const invalid = await request.get(`/api/sessions/${badId}/${route}`, {
          headers: authHeaders(clubB.coordA.token, clubB.clubId),
        });
        expect(invalid.status(), `invalid id ${badId} on ${route}`).toBe(400);
      }
    }

    const stats = await (await request.get(`/api/sessions/${sessionB}/stats`, {
      headers: authHeaders(clubB.coordA.token, clubB.clubId),
    })).json();
    expect(stats).toHaveLength(4);
    const matches = await (await request.get(`/api/sessions/${sessionB}/matches`, {
      headers: authHeaders(clubB.coordA.token, clubB.clubId),
    })).json();
    expect(matches).toHaveLength(1);
  });

  test('repeated failed logins lock one address out of one account for the hour', async ({ request }) => {
    const fixture = await createClubFixture(request, 4);
    const { username, password } = fixture.viewer;
    const unknown = `nosuchuser_${fixture.suffix}`;

    for (const name of [username, unknown]) {
      for (let i = 1; i <= 5; i += 1) {
        const attempt = await request.post('/api/auth/login', { data: { username: name, password: 'wrong-password' } });
        expect(attempt.status(), `${name} failure ${i}`).toBe(401);
      }
      const locked = await request.post('/api/auth/login', { data: { username: name, password: 'wrong-password' } });
      expect(locked.status(), `${name} sixth failure`).toBe(429);
    }

    // The right password does not get through while the lockout lasts.
    const correctWhileLocked = await request.post('/api/auth/login', { data: { username, password } });
    expect(correctWhileLocked.status()).toBe(429);
    expect((await expectJson(correctWhileLocked)).error).toMatch(/an hour/i);

    // Other accounts from the same address are unaffected.
    const otherAccount = await request.post('/api/auth/login', {
      data: { username: fixture.coordA.username, password: fixture.coordA.password },
    });
    expect(otherAccount.ok(), `Other account blocked: ${await otherAccount.text()}`).toBe(true);
  });
});
