import { test, expect, type APIRequestContext } from '@playwright/test';
import { ADMIN_PASSWORD, ADMIN_USER, AUTH_STATE } from '../helpers/config';
import fs from 'fs';
import path from 'path';

async function getAdminToken(request: APIRequestContext) {
  const authPath = path.join(__dirname, '..', AUTH_STATE);
  const stored = JSON.parse(fs.readFileSync(authPath, 'utf8'));
  const token = stored.origins?.[0]?.localStorage?.find((item: { name: string }) => item.name === 'pb_auth_token')?.value;
  if (token) {
    const probe = await request.get('/api/clubs', { headers: { Authorization: `Bearer ${token}` } });
    if (probe.ok()) return token as string;
  }
  const r = await request.post('/api/auth/login', { data: { username: ADMIN_USER, password: ADMIN_PASSWORD } });
  expect(r.ok()).toBe(true);
  return (await r.json()).token as string;
}

function authHeaders(token: string, clubId?: number) {
  return {
    Authorization: `Bearer ${token}`,
    ...(clubId ? { 'X-Club-Id': String(clubId) } : {}),
  };
}

async function createFixture(request: APIRequestContext, playerCount = 10) {
  const adminToken = await getAdminToken(request);
  const suffix = `${Date.now()}_${Math.round(Math.random() * 9999)}`;
  const clubR = await request.post('/api/clubs', {
    headers: authHeaders(adminToken),
    data: { name: `IC_Live_${suffix}` },
  });
  expect(clubR.ok()).toBe(true);
  const { id: clubId } = await clubR.json();

  const playerIds: number[] = [];
  for (let i = 1; i <= playerCount; i++) {
    const pr = await request.post('/api/players', {
      headers: authHeaders(adminToken, clubId),
      data: { name: `IC_${suffix}_${i}`, rating: 5 },
    });
    expect(pr.ok()).toBe(true);
    playerIds.push((await pr.json()).id);
  }

  const coordName = `ic_coord_${suffix}`;
  const coordR = await request.post('/api/auth/users', {
    headers: authHeaders(adminToken),
    data: { username: coordName, password: 'pass123', role: 'coordinator', clubId },
  });
  expect(coordR.ok()).toBe(true);
  const coordLoginR = await request.post('/api/auth/login', { data: { username: coordName, password: 'pass123' } });
  expect(coordLoginR.ok()).toBe(true);
  const coordToken = (await coordLoginR.json()).token as string;

  const sessionR = await request.post('/api/sessions', {
    headers: authHeaders(coordToken, clubId),
    data: { name: `IC Live ${suffix}` },
  });
  expect(sessionR.ok()).toBe(true);
  const { id: sessionId } = await sessionR.json();
  await request.put(`/api/sessions/${sessionId}/activate`, { headers: authHeaders(coordToken, clubId) });

  return { clubId, playerIds, coordToken, sessionId, adminToken };
}

test('intercourt publish n=5 — 5 sub-matches per court', async ({ request }) => {
  const { clubId, playerIds, coordToken, sessionId } = await createFixture(request, 5);
  const publishR = await request.post(`/api/sessions/${sessionId}/rounds`, {
    headers: authHeaders(coordToken, clubId),
    data: {
      courts: [
        { courtNumber: 1, matchupNumber: 1, team1: [playerIds[0], playerIds[1]], team2: [playerIds[2], playerIds[3]] },
        { courtNumber: 1, matchupNumber: 2, team1: [playerIds[0], playerIds[2]], team2: [playerIds[3], playerIds[4]] },
        { courtNumber: 1, matchupNumber: 3, team1: [playerIds[0], playerIds[4]], team2: [playerIds[1], playerIds[2]] },
        { courtNumber: 1, matchupNumber: 4, team1: [playerIds[0], playerIds[3]], team2: [playerIds[1], playerIds[4]] },
        { courtNumber: 1, matchupNumber: 5, team1: [playerIds[1], playerIds[3]], team2: [playerIds[2], playerIds[4]] },
      ],
      sittingOutIds: [],
      gameType: 'intercourt',
      isRanked: true,
      autoGenerateNext: false,
      generationSettings: { activePlayerIds: playerIds, sitOutCounts: {}, courtCount: 1, intercourtGroupSize: 5, intercourtGroupingMode: 'random' },
    },
  });
  expect(publishR.ok(), `Publish failed: ${await publishR.text()}`).toBe(true);
  const payload = await publishR.json();
  expect(payload.round.gameType).toBe('intercourt');
  expect(payload.round.courts).toHaveLength(5);
  expect(payload.round.courts[0].matchupNumber).toBe(1);
  expect(payload.round.courts[4].matchupNumber).toBe(5);
});

test('intercourt viewer can load their physical court and only submit their own sub-matchups', async ({ request }) => {
  const { clubId, playerIds, coordToken, sessionId, adminToken } = await createFixture(request, 5);
  const suffix = `${Date.now()}_${Math.round(Math.random() * 9999)}`;
  const viewerName = `ic_viewer_${suffix}`;
  const password = 'pass123';

  const createViewer = await request.post('/api/auth/users', {
    headers: authHeaders(adminToken),
    data: { username: viewerName, password, role: 'viewer', clubId },
  });
  expect(createViewer.ok()).toBe(true);
  const { id: viewerUserId } = await createViewer.json();

  const linkViewer = await request.put(`/api/auth/users/${viewerUserId}`, {
    headers: authHeaders(adminToken),
    data: { linkedPlayerId: playerIds[0] },
  });
  expect(linkViewer.ok()).toBe(true);

  const viewerLogin = await request.post('/api/auth/login', {
    data: { username: viewerName, password },
  });
  expect(viewerLogin.ok()).toBe(true);
  const viewerToken = (await viewerLogin.json()).token as string;

  const publishR = await request.post(`/api/sessions/${sessionId}/rounds`, {
    headers: authHeaders(coordToken, clubId),
    data: {
      courts: [
        { courtNumber: 1, matchupNumber: 1, team1: [playerIds[0], playerIds[1]], team2: [playerIds[2], playerIds[3]] },
        { courtNumber: 1, matchupNumber: 2, team1: [playerIds[0], playerIds[2]], team2: [playerIds[3], playerIds[4]] },
        { courtNumber: 1, matchupNumber: 3, team1: [playerIds[0], playerIds[4]], team2: [playerIds[1], playerIds[2]] },
        { courtNumber: 1, matchupNumber: 4, team1: [playerIds[0], playerIds[3]], team2: [playerIds[1], playerIds[4]] },
        { courtNumber: 1, matchupNumber: 5, team1: [playerIds[1], playerIds[3]], team2: [playerIds[2], playerIds[4]] },
      ],
      sittingOutIds: [],
      gameType: 'intercourt',
      isRanked: true,
      autoGenerateNext: false,
      generationSettings: { activePlayerIds: playerIds, sitOutCounts: {}, courtCount: 1, intercourtGroupSize: 5, intercourtGroupingMode: 'random' },
    },
  });
  expect(publishR.ok(), `Publish failed: ${await publishR.text()}`).toBe(true);
  const round = (await publishR.json()).round;

  const myRound = await request.get('/api/sessions/active/my-round', {
    headers: authHeaders(viewerToken, clubId),
  });
  expect(myRound.ok()).toBe(true);
  const myRoundBody = await myRound.json();
  expect(myRoundBody.status).toBe('assigned');
  expect(myRoundBody.assignment.courtNumber).toBe(1);
  expect(myRoundBody.round.courts).toHaveLength(5);

  const allowedMatchup = round.courts.find((court: { team1: { id: number }[]; team2: { id: number }[] }) =>
    [...court.team1, ...court.team2].some((player) => player.id === playerIds[0]));
  expect(allowedMatchup).toBeTruthy();
  if (!allowedMatchup) throw new Error('Expected linked player to have an Intercourt matchup');

  const rejectedMatchup = round.courts.find((court: { team1: { id: number }[]; team2: { id: number }[] }) =>
    [...court.team1, ...court.team2].every((player) => player.id !== playerIds[0]));
  expect(rejectedMatchup).toBeTruthy();
  if (!rejectedMatchup) throw new Error('Expected at least one Intercourt matchup without the linked player');

  const scoreR = await request.put(`/api/session-round-courts/${allowedMatchup.id}/my-score`, {
    headers: authHeaders(viewerToken, clubId),
    data: { myScore: 11, opponentScore: 7 },
  });
  expect(scoreR.ok(), `Viewer score failed: ${await scoreR.text()}`).toBe(true);

  const rejectedR = await request.put(`/api/session-round-courts/${rejectedMatchup.id}/my-score`, {
    headers: authHeaders(viewerToken, clubId),
    data: { myScore: 11, opponentScore: 8 },
  });
  expect(rejectedR.status()).toBe(403);
});

test('intercourt score submission — 0-0 skip allowed', async ({ request }) => {
  const { clubId, playerIds, coordToken, sessionId } = await createFixture(request, 4);
  const publishR = await request.post(`/api/sessions/${sessionId}/rounds`, {
    headers: authHeaders(coordToken, clubId),
    data: {
      courts: [
        { courtNumber: 1, matchupNumber: 1, team1: [playerIds[0], playerIds[1]], team2: [playerIds[2], playerIds[3]] },
        { courtNumber: 1, matchupNumber: 2, team1: [playerIds[0], playerIds[2]], team2: [playerIds[1], playerIds[3]] },
        { courtNumber: 1, matchupNumber: 3, team1: [playerIds[0], playerIds[3]], team2: [playerIds[1], playerIds[2]] },
      ],
      sittingOutIds: [],
      gameType: 'intercourt',
      isRanked: true,
      autoGenerateNext: false,
      generationSettings: { activePlayerIds: playerIds, sitOutCounts: {}, courtCount: 1, intercourtGroupSize: 4, intercourtGroupingMode: 'random' },
    },
  });
  expect(publishR.ok()).toBe(true);
  const round = (await publishR.json()).round;
  const courtId = round.courts[0].id;

  const skipR = await request.put(`/api/session-round-courts/${courtId}/score`, {
    headers: authHeaders(coordToken, clubId),
    data: { team1Score: 0, team2Score: 0 },
  });
  expect(skipR.ok(), `0-0 skip failed: ${await skipR.text()}`).toBe(true);
  const skipPayload = await skipR.json();
  expect(skipPayload.ok).toBe(true);
});

test('intercourt equal non-zero score rejected', async ({ request }) => {
  const { clubId, playerIds, coordToken, sessionId } = await createFixture(request, 4);
  const publishR = await request.post(`/api/sessions/${sessionId}/rounds`, {
    headers: authHeaders(coordToken, clubId),
    data: {
      courts: [
        { courtNumber: 1, matchupNumber: 1, team1: [playerIds[0], playerIds[1]], team2: [playerIds[2], playerIds[3]] },
        { courtNumber: 1, matchupNumber: 2, team1: [playerIds[0], playerIds[2]], team2: [playerIds[1], playerIds[3]] },
        { courtNumber: 1, matchupNumber: 3, team1: [playerIds[0], playerIds[3]], team2: [playerIds[1], playerIds[2]] },
      ],
      sittingOutIds: [],
      gameType: 'intercourt',
      isRanked: true,
      autoGenerateNext: false,
      generationSettings: { activePlayerIds: playerIds, sitOutCounts: {}, courtCount: 1, intercourtGroupSize: 4, intercourtGroupingMode: 'random' },
    },
  });
  expect(publishR.ok()).toBe(true);
  const round = (await publishR.json()).round;
  const courtId = round.courts[0].id;

  const tieR = await request.put(`/api/session-round-courts/${courtId}/score`, {
    headers: authHeaders(coordToken, clubId),
    data: { team1Score: 5, team2Score: 5 },
  });
  expect(tieR.ok()).toBe(false);
  expect((await tieR.json()).error).toMatch(/equal/i);
});

test('intercourt publish rejects players reused across multiple physical courts', async ({ request }) => {
  const { clubId, playerIds, coordToken, sessionId } = await createFixture(request, 7);
  const publishR = await request.post(`/api/sessions/${sessionId}/rounds`, {
    headers: authHeaders(coordToken, clubId),
    data: {
      courts: [
        { courtNumber: 1, matchupNumber: 1, team1: [playerIds[0], playerIds[1]], team2: [playerIds[2], playerIds[3]] },
        { courtNumber: 1, matchupNumber: 2, team1: [playerIds[0], playerIds[2]], team2: [playerIds[1], playerIds[3]] },
        { courtNumber: 1, matchupNumber: 3, team1: [playerIds[0], playerIds[3]], team2: [playerIds[1], playerIds[2]] },
        { courtNumber: 2, matchupNumber: 1, team1: [playerIds[0], playerIds[4]], team2: [playerIds[5], playerIds[6]] },
        { courtNumber: 2, matchupNumber: 2, team1: [playerIds[0], playerIds[5]], team2: [playerIds[4], playerIds[6]] },
        { courtNumber: 2, matchupNumber: 3, team1: [playerIds[0], playerIds[6]], team2: [playerIds[4], playerIds[5]] },
      ],
      sittingOutIds: [],
      gameType: 'intercourt',
      isRanked: true,
      autoGenerateNext: false,
      generationSettings: { activePlayerIds: playerIds, sitOutCounts: {}, courtCount: 2, intercourtGroupSize: 4, intercourtGroupingMode: 'random' },
    },
  });
  expect(publishR.ok()).toBe(false);
  expect((await publishR.json()).error).toMatch(/one physical court/i);
});

test('intercourt publish rejects incomplete court schedules', async ({ request }) => {
  const { clubId, playerIds, coordToken, sessionId } = await createFixture(request, 5);
  const publishR = await request.post(`/api/sessions/${sessionId}/rounds`, {
    headers: authHeaders(coordToken, clubId),
    data: {
      courts: [
        { courtNumber: 1, matchupNumber: 1, team1: [playerIds[0], playerIds[1]], team2: [playerIds[2], playerIds[3]] },
        { courtNumber: 1, matchupNumber: 2, team1: [playerIds[0], playerIds[2]], team2: [playerIds[3], playerIds[4]] },
        { courtNumber: 1, matchupNumber: 3, team1: [playerIds[0], playerIds[4]], team2: [playerIds[1], playerIds[2]] },
        { courtNumber: 1, matchupNumber: 4, team1: [playerIds[0], playerIds[3]], team2: [playerIds[1], playerIds[4]] },
      ],
      sittingOutIds: [],
      gameType: 'intercourt',
      isRanked: true,
      autoGenerateNext: false,
      generationSettings: { activePlayerIds: playerIds, sitOutCounts: {}, courtCount: 1, intercourtGroupSize: 5, intercourtGroupingMode: 'random' },
    },
  });
  expect(publishR.ok()).toBe(false);
  expect((await publishR.json()).error).toMatch(/must include 5 sub-matchups/i);
});

test('intercourt auto-generate — generates next round after all sub-matches submitted', async ({ request }) => {
  const { clubId, playerIds, coordToken, sessionId } = await createFixture(request, 4);
  const publishR = await request.post(`/api/sessions/${sessionId}/rounds`, {
    headers: authHeaders(coordToken, clubId),
    data: {
      courts: [
        { courtNumber: 1, matchupNumber: 1, team1: [playerIds[0], playerIds[1]], team2: [playerIds[2], playerIds[3]] },
        { courtNumber: 1, matchupNumber: 2, team1: [playerIds[0], playerIds[2]], team2: [playerIds[1], playerIds[3]] },
        { courtNumber: 1, matchupNumber: 3, team1: [playerIds[0], playerIds[3]], team2: [playerIds[1], playerIds[2]] },
      ],
      sittingOutIds: [],
      gameType: 'intercourt',
      isRanked: true,
      autoGenerateNext: true,
      generationSettings: { activePlayerIds: playerIds, sitOutCounts: {}, courtCount: 1, intercourtGroupSize: 4, intercourtGroupingMode: 'random' },
    },
  });
  expect(publishR.ok()).toBe(true);
  const round = (await publishR.json()).round;

  for (const court of round.courts.slice(0, 2)) {
    const r = await request.put(`/api/session-round-courts/${court.id}/score`, {
      headers: authHeaders(coordToken, clubId),
      data: { team1Score: 11, team2Score: 7 },
    });
    expect(r.ok()).toBe(true);
    const p = await r.json();
    expect(p.completed).toBe(false);
  }

  const finalR = await request.put(`/api/session-round-courts/${round.courts[2].id}/score`, {
    headers: authHeaders(coordToken, clubId),
    data: { team1Score: 11, team2Score: 9 },
  });
  expect(finalR.ok()).toBe(true);
  const finalP = await finalR.json();
  expect(finalP.completed).toBe(true);
  expect(finalP.nextRoundId).not.toBeNull();
});
