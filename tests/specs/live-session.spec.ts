import fs from 'fs';
import path from 'path';
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { ADMIN_PASSWORD, ADMIN_USER, AUTH_STATE } from '../helpers/config';

async function login(request: APIRequestContext, username: string, password: string) {
  const response = await request.post('/api/auth/login', {
    data: { username, password },
  });
  expect(response.ok()).toBe(true);
  const payload = await response.json();
  return payload.token as string;
}

async function getAdminToken(request: APIRequestContext) {
  const authPath = path.join(__dirname, '..', AUTH_STATE);
  const stored = JSON.parse(fs.readFileSync(authPath, 'utf8'));
  const token = stored.origins?.[0]?.localStorage?.find((item: { name: string }) => item.name === 'pb_auth_token')?.value;
  if (token) {
    const probe = await request.get('/api/clubs', { headers: { Authorization: `Bearer ${token}` } });
    if (probe.ok()) return token as string;
  }
  return login(request, ADMIN_USER, ADMIN_PASSWORD);
}

function authHeaders(token: string, clubId?: number) {
  return {
    Authorization: `Bearer ${token}`,
    ...(clubId ? { 'X-Club-Id': String(clubId) } : {}),
  };
}

async function loginPageWithToken(page: Page, token: string, clubId: number) {
  await page.goto('/');
  await page.evaluate(({ storedToken, storedClubId }: { storedToken: string; storedClubId: number }) => {
    localStorage.setItem('pb_auth_token', storedToken);
    localStorage.setItem('pb_club_id', String(storedClubId));
  }, { storedToken: token, storedClubId: clubId });
  await page.reload();
  await page.getByRole('link', { name: /Live/ }).waitFor({ timeout: 10_000 });
}

async function createClubFixture(request: APIRequestContext, playerCount = 5) {
  const adminToken = await getAdminToken(request);
  const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;
  const clubResponse = await request.post('/api/clubs', {
    headers: authHeaders(adminToken),
    data: { name: `Live Round Test ${suffix}` },
  });
  expect(clubResponse.ok()).toBe(true);
  const { id: clubId } = await clubResponse.json();

  const playerIds: number[] = [];
  for (let i = 1; i <= playerCount; i += 1) {
    const playerResponse = await request.post('/api/players', {
      headers: authHeaders(adminToken, clubId),
      data: { name: `Live_${suffix}_${i}`, rating: 4 + i * 0.2 },
    });
    expect(playerResponse.ok()).toBe(true);
    playerIds.push((await playerResponse.json()).id);
  }

  const coordinator = `live_coord_${suffix}`;
  const viewerTeam2 = `live_viewer_team2_${suffix}`;
  const viewerSitout = `live_viewer_sitout_${suffix}`;
  const password = 'livepass';
  let coordinatorUserId = 0;

  for (const username of [coordinator, viewerTeam2, viewerSitout]) {
    const createUser = await request.post('/api/auth/users', {
      headers: authHeaders(adminToken),
      data: { username, password, role: username === coordinator ? 'coordinator' : 'viewer', clubId },
    });
    expect(createUser.ok()).toBe(true);
    const { id: userId } = await createUser.json();
    if (username === coordinator) {
      coordinatorUserId = userId;
    } else {
      const linkedPlayerId = username === viewerTeam2 ? playerIds[2] : playerIds[playerIds.length - 1];
      const updateUser = await request.put(`/api/auth/users/${userId}`, {
        headers: authHeaders(adminToken),
        data: { linkedPlayerId },
      });
      expect(updateUser.ok()).toBe(true);
    }
  }

  const coordinatorToken = await login(request, coordinator, password);
  const team2ViewerToken = await login(request, viewerTeam2, password);
  const sitoutViewerToken = await login(request, viewerSitout, password);
  const sessionResponse = await request.post('/api/sessions', {
    headers: authHeaders(coordinatorToken),
    data: { name: `Live Session ${suffix}` },
  });
  expect(sessionResponse.ok()).toBe(true);
  const { id: sessionId } = await sessionResponse.json();
  const activateResponse = await request.put(`/api/sessions/${sessionId}/activate`, {
    headers: authHeaders(coordinatorToken),
    data: {},
  });
  expect(activateResponse.ok()).toBe(true);

  return {
    adminToken,
    clubId,
    playerIds,
    coordinatorUserId,
    coordinatorToken,
    team2ViewerToken,
    sitoutViewerToken,
    sessionId,
  };
}

function roundPayload(playerIds: number[], autoGenerateNext = false, gameType: 'skill' | 'variety' = 'skill') {
  return {
    courts: [{
      courtNumber: 1,
      team1: [playerIds[0], playerIds[1]],
      team2: [playerIds[2], playerIds[3]],
    }],
    sittingOutIds: [playerIds[4]],
    gameType,
    isRanked: false,
    autoGenerateNext,
    generationSettings: {
      activePlayerIds: playerIds,
      sitOutCounts: {},
      courtCount: 1,
    },
  };
}

function twoCourtRoundPayload(playerIds: number[], gameType: 'skill' | 'variety' = 'skill', autoGenerateNext = false) {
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
    sittingOutIds: [playerIds[8]],
    gameType,
    isRanked: false,
    autoGenerateNext,
    generationSettings: {
      activePlayerIds: playerIds,
      sitOutCounts: {},
      courtCount: 2,
    },
  };
}

function ratingTwoCourtRoundPayload(playerIds: number[], ratingSitOutMode: 'auto' | 'manual') {
  return {
    ...twoCourtRoundPayload(playerIds),
    gameType: 'rating',
    autoGenerateNext: true,
    generationSettings: {
      activePlayerIds: playerIds,
      sitOutCounts: {},
      courtCount: 2,
      ratingSitOutMode,
    },
  };
}

async function submitTwoCourtScores(request: APIRequestContext, coordinatorToken: string, courts: { id: number }[]) {
  const first = await request.put(`/api/session-round-courts/${courts[0].id}/score`, {
    headers: authHeaders(coordinatorToken),
    data: { team1Score: 11, team2Score: 7 },
  });
  expect(first.ok()).toBe(true);
  expect((await first.json()).completed).toBe(false);

  const second = await request.put(`/api/session-round-courts/${courts[1].id}/score`, {
    headers: authHeaders(coordinatorToken),
    data: { team1Score: 6, team2Score: 11 },
  });
  expect(second.ok()).toBe(true);
  return second.json();
}

function expectRatingCourtsOrdered(courts: { team1: { rating: number }[]; team2: { rating: number }[] }[]) {
  for (let i = 0; i < courts.length - 1; i += 1) {
    const currentRatings = [...courts[i].team1, ...courts[i].team2].map((player) => player.rating);
    const nextRatings = [...courts[i + 1].team1, ...courts[i + 1].team2].map((player) => player.rating);
    expect(Math.min(...currentRatings)).toBeGreaterThanOrEqual(Math.max(...nextRatings));
  }
}

test.describe('Live session rounds', () => {
  test('coordinator live screen shows readiness, refresh, and next actions before publishing', async ({ request, page }) => {
    const fixture = await createClubFixture(request);
    await loginPageWithToken(page, fixture.coordinatorToken, fixture.clubId);
    await page.getByRole('link', { name: /Live/ }).click();

    await expect(page.getByText('Live readiness')).toBeVisible();
    await expect(page.getByText('No round is live yet')).toBeVisible();
    await expect(page.getByText('No linked player')).toBeVisible();
    await expect(page.getByText(/personal court will not appear here/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Refresh live status' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Go to Matchup to publish a live round' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open Sessions to choose an active session' })).toBeVisible();

    await page.getByRole('button', { name: 'Go to Matchup to publish a live round' }).click();
    await expect(page.getByText(/Generate/).first()).toBeVisible();
  });

  test('viewer on team2 submits my-score without reversing the canonical match result', async ({ request }) => {
    const fixture = await createClubFixture(request);
    const publish = await request.post(`/api/sessions/${fixture.sessionId}/rounds`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: roundPayload(fixture.playerIds),
    });
    expect(publish.ok()).toBe(true);
    const published = await publish.json();
    const courtId = published.round.courts[0].id;

    const myRound = await request.get('/api/sessions/active/my-round', {
      headers: authHeaders(fixture.team2ViewerToken),
    });
    expect(myRound.ok()).toBe(true);
    const myRoundBody = await myRound.json();
    expect(myRoundBody.status).toBe('assigned');
    expect(myRoundBody.assignment.id).toBe(courtId);

    const score = await request.put(`/api/session-round-courts/${courtId}/my-score`, {
      headers: authHeaders(fixture.team2ViewerToken),
      data: { myScore: 11, opponentScore: 7 },
    });
    expect(score.ok()).toBe(true);
    const scoreBody = await score.json();
    expect(scoreBody.completed).toBe(true);

    const matches = await request.get(`/api/sessions/${fixture.sessionId}/matches`, {
      headers: authHeaders(fixture.coordinatorToken),
    });
    expect(matches.ok()).toBe(true);
    const matchRows = await matches.json();
    expect(matchRows).toHaveLength(1);
    expect(matchRows[0].team1Score).toBe(7);
    expect(matchRows[0].team2Score).toBe(11);
  });

  test('score approval holds viewer scores until a coordinator approves them', async ({ request }) => {
    const fixture = await createClubFixture(request);
    const publish = await request.post(`/api/sessions/${fixture.sessionId}/rounds`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: {
        ...roundPayload(fixture.playerIds, true),
        scoreApprovalRequired: true,
      },
    });
    expect(publish.ok()).toBe(true);
    const published = await publish.json();
    expect(published.round.scoreApprovalRequired).toBe(1);
    const courtId = published.round.courts[0].id;

    const score = await request.put(`/api/session-round-courts/${courtId}/my-score`, {
      headers: authHeaders(fixture.team2ViewerToken),
      data: { myScore: 11, opponentScore: 7 },
    });
    expect(score.ok()).toBe(true);
    expect(await score.json()).toMatchObject({ completed: false, nextRoundId: null });

    const edit = await request.put(`/api/session-round-courts/${courtId}/my-score`, {
      headers: authHeaders(fixture.team2ViewerToken),
      data: { myScore: 11, opponentScore: 8 },
    });
    expect(edit.ok()).toBe(true);
    expect(await edit.json()).toMatchObject({ completed: false, nextRoundId: null });

    const pending = await request.get('/api/sessions/active/round-board', {
      headers: authHeaders(fixture.coordinatorToken),
    });
    expect(pending.ok()).toBe(true);
    const pendingBody = await pending.json();
    expect(pendingBody.round.courts[0]).toMatchObject({
      status: 'pending_approval',
      team1Score: 8,
      team2Score: 11,
    });

    const approval = await request.put(`/api/session-round-courts/${courtId}/score`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: { team1Score: 8, team2Score: 11 },
    });
    expect(approval.ok()).toBe(true);
    const approvalBody = await approval.json();
    expect(approvalBody.completed).toBe(true);
    expect(approvalBody.nextRoundId).toBeTruthy();
  });

  test('sit-out viewer cannot submit a score for someone elses court', async ({ request }) => {
    const fixture = await createClubFixture(request);
    const publish = await request.post(`/api/sessions/${fixture.sessionId}/rounds`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: roundPayload(fixture.playerIds),
    });
    expect(publish.ok()).toBe(true);
    const published = await publish.json();
    const courtId = published.round.courts[0].id;

    const myRound = await request.get('/api/sessions/active/my-round', {
      headers: authHeaders(fixture.sitoutViewerToken),
    });
    expect(myRound.ok()).toBe(true);
    expect((await myRound.json()).status).toBe('sitting_out');

    const rejected = await request.put(`/api/session-round-courts/${courtId}/my-score`, {
      headers: authHeaders(fixture.sitoutViewerToken),
      data: { myScore: 11, opponentScore: 5 },
    });
    expect(rejected.status()).toBe(403);
  });

  test('linked coordinator accounts can submit their own court score', async ({ request }) => {
    const fixture = await createClubFixture(request);
    const linkCoordinator = await request.put(`/api/auth/users/${fixture.coordinatorUserId}`, {
      headers: authHeaders(fixture.adminToken),
      data: { linkedPlayerId: fixture.playerIds[2] },
    });
    expect(linkCoordinator.ok()).toBe(true);

    const publish = await request.post(`/api/sessions/${fixture.sessionId}/rounds`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: roundPayload(fixture.playerIds),
    });
    expect(publish.ok()).toBe(true);
    const published = await publish.json();
    const courtId = published.round.courts[0].id;

    const accepted = await request.put(`/api/session-round-courts/${courtId}/my-score`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: { myScore: 11, opponentScore: 7 },
    });
    expect(accepted.ok()).toBe(true);
    const body = await accepted.json();
    expect(body.completed).toBe(true);

    const matches = await request.get(`/api/sessions/${fixture.sessionId}/matches`, {
      headers: authHeaders(fixture.coordinatorToken),
    });
    expect(matches.ok()).toBe(true);
    const matchRows = await matches.json();
    expect(matchRows[0]).toMatchObject({ team1Score: 7, team2Score: 11 });
  });

  test('linked admin accounts get their live court and can submit their own score', async ({ request }) => {
    const fixture = await createClubFixture(request);
    const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;
    const username = `live_admin_player_${suffix}`;
    const password = 'livepass';

    const createAdmin = await request.post('/api/auth/users', {
      headers: authHeaders(fixture.adminToken),
      data: { username, password, role: 'admin', clubId: fixture.clubId },
    });
    if (!createAdmin.ok()) throw new Error(`Create linked admin failed: ${await createAdmin.text()}`);
    const { id: adminUserId } = await createAdmin.json() as { id: number };

    const linkAdmin = await request.put(`/api/auth/users/${adminUserId}`, {
      headers: authHeaders(fixture.adminToken),
      data: { linkedPlayerId: fixture.playerIds[2] },
    });
    if (!linkAdmin.ok()) throw new Error(`Link admin failed: ${await linkAdmin.text()}`);

    const adminPlayerToken = await login(request, username, password);
    const publish = await request.post(`/api/sessions/${fixture.sessionId}/rounds`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: roundPayload(fixture.playerIds),
    });
    expect(publish.ok()).toBe(true);
    const published = await publish.json();
    const courtId = published.round.courts[0].id;

    const board = await request.get('/api/sessions/active/round-board', {
      headers: authHeaders(adminPlayerToken, fixture.clubId),
    });
    expect(board.ok()).toBe(true);
    const boardBody = await board.json();
    expect(boardBody.status).toBe('open');
    expect(boardBody.round.courts[0].team2.map((player: { id: number }) => player.id)).toContain(fixture.playerIds[2]);

    const myRound = await request.get('/api/sessions/active/my-round', {
      headers: authHeaders(adminPlayerToken, fixture.clubId),
    });
    expect(myRound.ok()).toBe(true);
    const myRoundBody = await myRound.json();
    expect(myRoundBody.status).toBe('assigned');
    expect(myRoundBody.assignment.id).toBe(courtId);

    const accepted = await request.put(`/api/session-round-courts/${courtId}/my-score`, {
      headers: authHeaders(adminPlayerToken, fixture.clubId),
      data: { myScore: 11, opponentScore: 7 },
    });
    if (!accepted.ok()) throw new Error(`Linked admin my-score failed: ${await accepted.text()}`);
    expect((await accepted.json()).completed).toBe(true);

    const matches = await request.get(`/api/sessions/${fixture.sessionId}/matches`, {
      headers: authHeaders(fixture.coordinatorToken),
    });
    expect(matches.ok()).toBe(true);
    const matchRows = await matches.json();
    expect(matchRows[0]).toMatchObject({ team1Score: 7, team2Score: 11 });
  });

  test('publish rejects a second open round for the same active session', async ({ request }) => {
    const fixture = await createClubFixture(request);
    const first = await request.post(`/api/sessions/${fixture.sessionId}/rounds`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: roundPayload(fixture.playerIds),
    });
    expect(first.ok()).toBe(true);

    const second = await request.post(`/api/sessions/${fixture.sessionId}/rounds`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: roundPayload(fixture.playerIds),
    });
    expect(second.status()).toBe(400);
  });

  test('publish rejects invalid game types instead of defaulting to skill', async ({ request }) => {
    const fixture = await createClubFixture(request);
    const publish = await request.post(`/api/sessions/${fixture.sessionId}/rounds`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: {
        ...roundPayload(fixture.playerIds),
        gameType: 'not-a-real-mode',
      },
    });
    expect(publish.status()).toBe(400);
    expect((await publish.json()).error).toContain('Invalid game type');
  });

  test('publish rejects live rounds for kotc mode', async ({ request }) => {
    const fixture = await createClubFixture(request);
    const publish = await request.post(`/api/sessions/${fixture.sessionId}/rounds`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: {
        ...roundPayload(fixture.playerIds),
        gameType: 'kotc',
      },
    });
    expect(publish.status()).toBe(400);
    expect((await publish.json()).error).toContain('Live rounds do not support kotc mode yet');
  });

  test('viewer match details do not include unrelated club names', async ({ request }) => {
    const fixture = await createClubFixture(request);
    const ownMatch = await request.post('/api/matches', {
      headers: authHeaders(fixture.adminToken, fixture.clubId),
      data: {
        team1Score: 7,
        team2Score: 11,
        team1: fixture.playerIds.slice(0, 2).map((playerId) => ({ playerId })),
        team2: fixture.playerIds.slice(2, 4).map((playerId) => ({ playerId })),
        isRanked: false,
        gameType: 'skill',
      },
    });
    expect(ownMatch.ok()).toBe(true);

    const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;
    const otherClub = await request.post('/api/clubs', {
      headers: authHeaders(fixture.adminToken),
      data: { name: `Foreign Names ${suffix}` },
    });
    expect(otherClub.ok()).toBe(true);
    const { id: otherClubId } = await otherClub.json();
    const otherPlayerIds: number[] = [];
    for (const name of [`Foreign Alpha ${suffix}`, `Foreign Bravo ${suffix}`, `Foreign Charlie ${suffix}`, `Foreign Delta ${suffix}`]) {
      const player = await request.post('/api/players', {
        headers: authHeaders(fixture.adminToken, otherClubId),
        data: { name, rating: 5 },
      });
      expect(player.ok()).toBe(true);
      otherPlayerIds.push((await player.json()).id);
    }
    const otherMatch = await request.post('/api/matches', {
      headers: authHeaders(fixture.adminToken, otherClubId),
      data: {
        team1Score: 11,
        team2Score: 6,
        team1: otherPlayerIds.slice(0, 2).map((playerId) => ({ playerId })),
        team2: otherPlayerIds.slice(2, 4).map((playerId) => ({ playerId })),
        isRanked: false,
        gameType: 'skill',
      },
    });
    expect(otherMatch.ok()).toBe(true);

    const details = await request.get('/api/matches/details?limit=20', {
      headers: authHeaders(fixture.team2ViewerToken),
    });
    expect(details.ok()).toBe(true);
    const detailsBody = await details.json();
    expect(detailsBody).toHaveLength(1);
    const bodyText = JSON.stringify(detailsBody);
    expect(bodyText).toContain('Live_');
    expect(bodyText).not.toContain('Foreign Alpha');
    expect(bodyText).not.toContain('Foreign Bravo');
    expect(bodyText).not.toContain('Foreign Charlie');
    expect(bodyText).not.toContain('Foreign Delta');
  });

  test('auto-generation toggle is accepted for skill rounds', async ({ request }) => {
    const fixture = await createClubFixture(request);
    const publish = await request.post(`/api/sessions/${fixture.sessionId}/rounds`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: roundPayload(fixture.playerIds),
    });
    expect(publish.ok()).toBe(true);
    const published = await publish.json();

    const toggle = await request.put(`/api/session-rounds/${published.round.id}/auto-generate`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: { autoGenerateNext: true },
    });
    expect(toggle.ok()).toBe(true);
    expect((await toggle.json()).autoGenerateNext).toBe(1);
  });

  test('auto-generation toggle is accepted for rating rounds', async ({ request }) => {
    const fixture = await createClubFixture(request);
    const publish = await request.post(`/api/sessions/${fixture.sessionId}/rounds`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: {
        ...roundPayload(fixture.playerIds),
        gameType: 'rating',
        generationSettings: {
          activePlayerIds: fixture.playerIds,
          sitOutCounts: {},
          courtCount: 1,
          ratingSitOutMode: 'auto',
        },
      },
    });
    expect(publish.ok()).toBe(true);
    const published = await publish.json();
    expect(published.round.autoGenerateNext).toBe(0);

    const toggle = await request.put(`/api/session-rounds/${published.round.id}/auto-generate`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: { autoGenerateNext: true },
    });
    expect(toggle.ok()).toBe(true);
    expect((await toggle.json()).autoGenerateNext).toBe(1);
  });

  test('rating auto sit-out mode creates the next ordered round with fair random sit-outs', async ({ request }) => {
    const fixture = await createClubFixture(request, 9);
    const publish = await request.post(`/api/sessions/${fixture.sessionId}/rounds`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: ratingTwoCourtRoundPayload(fixture.playerIds, 'auto'),
    });
    expect(publish.ok()).toBe(true);
    const published = await publish.json();
    expect(published.round.autoGenerateNext).toBe(1);

    const finalScore = await submitTwoCourtScores(request, fixture.coordinatorToken, published.round.courts);
    expect(finalScore.completed).toBe(true);
    expect(finalScore.nextRoundId).toBeTruthy();

    const board = await request.get('/api/sessions/active/round-board', {
      headers: authHeaders(fixture.coordinatorToken),
    });
    expect(board.ok()).toBe(true);
    const boardBody = await board.json();
    expect(boardBody.status).toBe('open');
    expect(boardBody.round.gameType).toBe('rating');
    expect(boardBody.round.roundNumber).toBe(2);
    expect(boardBody.round.sittingOut).toHaveLength(1);
    expect(boardBody.round.sittingOut[0].id).not.toBe(fixture.playerIds[8]);
    expectRatingCourtsOrdered(boardBody.round.courts);
  });

  test('rating manual mode exposes pending picker state and generates next round from explicit sit-outs', async ({ request }) => {
    const fixture = await createClubFixture(request, 9);
    const publish = await request.post(`/api/sessions/${fixture.sessionId}/rounds`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: ratingTwoCourtRoundPayload(fixture.playerIds, 'manual'),
    });
    expect(publish.ok()).toBe(true);
    const published = await publish.json();

    const finalScore = await submitTwoCourtScores(request, fixture.coordinatorToken, published.round.courts);
    expect(finalScore.completed).toBe(true);
    expect(finalScore.nextRoundId).toBeNull();

    const pending = await request.get('/api/sessions/active/round-board', {
      headers: authHeaders(fixture.coordinatorToken),
    });
    expect(pending.ok()).toBe(true);
    const pendingBody = await pending.json();
    expect(pendingBody.status).toBe('rating_manual_pending');
    expect(pendingBody.ratingNext.completedRoundId).toBe(published.round.id);
    expect(pendingBody.ratingNext.requiredSitOutCount).toBe(1);
    expect(pendingBody.ratingNext.activePlayers).toHaveLength(9);

    const invalid = await request.post(`/api/session-rounds/${published.round.id}/rating-next`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: { sitOutIds: [] },
    });
    expect(invalid.status()).toBe(400);

    const viewerRejected = await request.post(`/api/session-rounds/${published.round.id}/rating-next`, {
      headers: authHeaders(fixture.team2ViewerToken),
      data: { sitOutIds: [fixture.playerIds[0]] },
    });
    expect(viewerRejected.status()).toBe(403);

    const next = await request.post(`/api/session-rounds/${published.round.id}/rating-next`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: { sitOutIds: [fixture.playerIds[0]] },
    });
    expect(next.ok()).toBe(true);
    const nextBody = await next.json();
    expect(nextBody.status).toBe('open');
    expect(nextBody.round.gameType).toBe('rating');
    expect(nextBody.round.sittingOut.map((player: { id: number }) => player.id)).toEqual([fixture.playerIds[0]]);
    expectRatingCourtsOrdered(nextBody.round.courts);
  });

  test('development auto-generation creates the next open round', async ({ request }) => {
    const fixture = await createClubFixture(request);
    const publish = await request.post(`/api/sessions/${fixture.sessionId}/rounds`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: {
        ...roundPayload(fixture.playerIds, true),
        gameType: 'development',
        generationSettings: {
          activePlayerIds: fixture.playerIds,
          sitOutCounts: {},
          courtCount: 1,
          developmentSkillGap: 3,
          developmentBalanceMode: 'balanced',
        },
      },
    });
    expect(publish.ok()).toBe(true);
    const published = await publish.json();
    expect(published.round.autoGenerateNext).toBe(1);
    const courtId = published.round.courts[0].id;

    const score = await request.put(`/api/session-round-courts/${courtId}/my-score`, {
      headers: authHeaders(fixture.team2ViewerToken),
      data: { myScore: 11, opponentScore: 8 },
    });
    expect(score.ok()).toBe(true);
    const scoreBody = await score.json();
    expect(scoreBody.completed).toBe(true);
    expect(scoreBody.nextRoundId).toBeTruthy();

    const board = await request.get('/api/sessions/active/round-board', {
      headers: authHeaders(fixture.coordinatorToken),
    });
    expect(board.ok()).toBe(true);
    const boardBody = await board.json();
    expect(boardBody.status).toBe('open');
    expect(boardBody.round.roundNumber).toBe(2);
    expect(boardBody.round.gameType).toBe('development');
    expect(boardBody.round.autoGenerateNext).toBe(1);
    expect(boardBody.round.courts).toHaveLength(1);
    expect(boardBody.round.courts[0].status).toBe('pending');
  });

  test('coordinator can update a submitted court before round finalisation', async ({ request }) => {
    const fixture = await createClubFixture(request, 9);
    const publish = await request.post(`/api/sessions/${fixture.sessionId}/rounds`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: twoCourtRoundPayload(fixture.playerIds),
    });
    expect(publish.ok()).toBe(true);
    const published = await publish.json();
    const court1Id = published.round.courts[0].id;
    const court2Id = published.round.courts[1].id;

    const viewerScore = await request.put(`/api/session-round-courts/${court1Id}/my-score`, {
      headers: authHeaders(fixture.team2ViewerToken),
      data: { myScore: 11, opponentScore: 7 },
    });
    expect(viewerScore.ok()).toBe(true);
    expect((await viewerScore.json()).completed).toBe(false);

    const override = await request.put(`/api/session-round-courts/${court1Id}/score`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: { team1Score: 8, team2Score: 11 },
    });
    expect(override.ok()).toBe(true);
    expect((await override.json()).completed).toBe(false);

    const board = await request.get('/api/sessions/active/round-board', {
      headers: authHeaders(fixture.coordinatorToken),
    });
    expect(board.ok()).toBe(true);
    const boardBody = await board.json();
    const updatedCourt = boardBody.round.courts.find((court: { id: number }) => court.id === court1Id);
    expect(updatedCourt.status).toBe('submitted');
    expect(updatedCourt.team1Score).toBe(8);
    expect(updatedCourt.team2Score).toBe(11);

    const finalCourt = await request.put(`/api/session-round-courts/${court2Id}/score`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: { team1Score: 11, team2Score: 4 },
    });
    expect(finalCourt.ok()).toBe(true);
    expect((await finalCourt.json()).completed).toBe(true);

    const matches = await request.get(`/api/sessions/${fixture.sessionId}/matches`, {
      headers: authHeaders(fixture.coordinatorToken),
    });
    expect(matches.ok()).toBe(true);
    const matchRows = await matches.json();
    const court1Match = matchRows.find((match: { courtNumber: number }) => match.courtNumber === 1);
    expect(court1Match).toMatchObject({ team1Score: 8, team2Score: 11 });
  });

  test('viewer can update their submitted score before round finalisation', async ({ request }) => {
    const fixture = await createClubFixture(request, 9);
    const publish = await request.post(`/api/sessions/${fixture.sessionId}/rounds`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: twoCourtRoundPayload(fixture.playerIds),
    });
    expect(publish.ok()).toBe(true);
    const published = await publish.json();
    const court1Id = published.round.courts[0].id;
    const court2Id = published.round.courts[1].id;

    const firstScore = await request.put(`/api/session-round-courts/${court1Id}/my-score`, {
      headers: authHeaders(fixture.team2ViewerToken),
      data: { myScore: 11, opponentScore: 7 },
    });
    expect(firstScore.ok()).toBe(true);
    expect((await firstScore.json()).completed).toBe(false);

    const editedScore = await request.put(`/api/session-round-courts/${court1Id}/my-score`, {
      headers: authHeaders(fixture.team2ViewerToken),
      data: { myScore: 10, opponentScore: 6 },
    });
    expect(editedScore.ok()).toBe(true);
    expect((await editedScore.json()).completed).toBe(false);

    const board = await request.get('/api/sessions/active/round-board', {
      headers: authHeaders(fixture.coordinatorToken),
    });
    expect(board.ok()).toBe(true);
    const boardBody = await board.json();
    const updatedCourt = boardBody.round.courts.find((court: { id: number }) => court.id === court1Id);
    expect(updatedCourt).toMatchObject({
      status: 'submitted',
      team1Score: 6,
      team2Score: 10,
    });

    const finalCourt = await request.put(`/api/session-round-courts/${court2Id}/score`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: { team1Score: 11, team2Score: 4 },
    });
    expect(finalCourt.ok()).toBe(true);
    expect((await finalCourt.json()).completed).toBe(true);

    const matches = await request.get(`/api/sessions/${fixture.sessionId}/matches`, {
      headers: authHeaders(fixture.coordinatorToken),
    });
    expect(matches.ok()).toBe(true);
    const matchRows = await matches.json();
    const court1Match = matchRows.find((match: { courtNumber: number }) => match.courtNumber === 1);
    expect(court1Match).toMatchObject({ team1Score: 6, team2Score: 10 });
  });

  test('auto-generation creates the next open round after all courts submit', async ({ request }) => {
    const fixture = await createClubFixture(request);
    const publish = await request.post(`/api/sessions/${fixture.sessionId}/rounds`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: roundPayload(fixture.playerIds, true),
    });
    expect(publish.ok()).toBe(true);
    const published = await publish.json();
    const courtId = published.round.courts[0].id;

    const score = await request.put(`/api/session-round-courts/${courtId}/my-score`, {
      headers: authHeaders(fixture.team2ViewerToken),
      data: { myScore: 11, opponentScore: 8 },
    });
    expect(score.ok()).toBe(true);
    const scoreBody = await score.json();
    expect(scoreBody.completed).toBe(true);
    expect(scoreBody.nextRoundId).toBeTruthy();

    const board = await request.get('/api/sessions/active/round-board', {
      headers: authHeaders(fixture.coordinatorToken),
    });
    expect(board.ok()).toBe(true);
    const boardBody = await board.json();
    expect(boardBody.status).toBe('open');
    expect(boardBody.round.roundNumber).toBe(2);
    expect(boardBody.round.status).toBe('open');
    expect(boardBody.round.courts).toHaveLength(1);
    expect(boardBody.round.courts[0].status).toBe('pending');

    const matches = await request.get(`/api/sessions/${fixture.sessionId}/matches`, {
      headers: authHeaders(fixture.coordinatorToken),
    });
    expect(matches.ok()).toBe(true);
    expect(await matches.json()).toHaveLength(1);
  });

  test('variety live rounds accept 99-99 draws and auto-generate the next round', async ({ request }) => {
    const fixture = await createClubFixture(request);
    const publish = await request.post(`/api/sessions/${fixture.sessionId}/rounds`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: roundPayload(fixture.playerIds, true, 'variety'),
    });
    expect(publish.ok()).toBe(true);
    const published = await publish.json();
    const courtId = published.round.courts[0].id;

    const score = await request.put(`/api/session-round-courts/${courtId}/my-score`, {
      headers: authHeaders(fixture.team2ViewerToken),
      data: { myScore: 99, opponentScore: 99 },
    });
    expect(score.ok(), `Viewer draw failed: ${await score.text()}`).toBe(true);
    const scoreBody = await score.json();
    expect(scoreBody.completed).toBe(true);
    expect(scoreBody.nextRoundId).toBeTruthy();

    const matches = await request.get(`/api/sessions/${fixture.sessionId}/matches`, {
      headers: authHeaders(fixture.coordinatorToken),
    });
    expect(matches.ok()).toBe(true);
    const matchRows = await matches.json();
    expect(matchRows).toHaveLength(1);
    expect(matchRows[0]).toMatchObject({ team1Score: 99, team2Score: 99, gameType: 'variety' });
  });

  test('next matchup advances Live without recording results, and confirms before dropping scores', async ({ request, page }) => {
    const fixture = await createClubFixture(request, 9);
    const publish = await request.post(`/api/sessions/${fixture.sessionId}/rounds`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: twoCourtRoundPayload(fixture.playerIds, 'variety', true),
    });
    expect(publish.ok()).toBe(true);

    await loginPageWithToken(page, fixture.coordinatorToken, fixture.clubId);
    await page.getByRole('link', { name: /Live/ }).click();
    await page.getByRole('button', { name: 'Next matchup without recording results' }).click();
    await expect(page.getByText('Round 2')).toBeVisible({ timeout: 10_000 });

    const matches = await request.get(`/api/sessions/${fixture.sessionId}/matches`, {
      headers: authHeaders(fixture.coordinatorToken),
    });
    expect(matches.ok()).toBe(true);
    expect(await matches.json()).toHaveLength(0);

    const boardResponse = await request.get('/api/sessions/active/round-board', { headers: authHeaders(fixture.coordinatorToken) });
    const { round } = await boardResponse.json();
    expect(round.sittingOut.map((player: { id: number }) => player.id)).not.toContain(fixture.playerIds[8]);

    const score = await request.put(`/api/session-round-courts/${round.courts[0].id}/score`, {
      headers: authHeaders(fixture.coordinatorToken),
      data: { team1Score: 11, team2Score: 4 },
    });
    expect(score.ok()).toBe(true);
    await page.getByRole('button', { name: 'Refresh live status' }).click();
    await expect(page.getByText('1 of 2 courts submitted', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Next matchup without recording results' }).click();
    await expect(page.getByText(/1 court already has a score/)).toBeVisible();
    await page.getByRole('button', { name: 'Keep scoring this round' }).click();
    await expect(page.getByText(/1 court already has a score/)).toHaveCount(0);
    await expect(page.getByText('Round 2', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Next matchup without recording results' }).click();
    await page.getByRole('button', { name: 'Continue without recording scores' }).click();
    await expect(page.getByText('Round 3', { exact: true })).toBeVisible({ timeout: 10_000 });
    const after = await request.get(`/api/sessions/${fixture.sessionId}/matches`, { headers: authHeaders(fixture.coordinatorToken) });
    expect(await after.json()).toHaveLength(0);
  });
});
