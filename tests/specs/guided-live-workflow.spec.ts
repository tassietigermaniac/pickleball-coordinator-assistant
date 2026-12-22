import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import {
  authHeaders,
  createClub,
  createPlayer,
  createUser,
  getAdminToken,
  linkUserToPlayer,
  login,
  loginPageWithToken,
} from '../helpers/api';

type GuidedFixture = {
  adminToken: string;
  clubId: number;
  playerIds: number[];
  playerNames: string[];
  sessionName: string;
  viewerToken: string;
};

async function createGuidedFixture(request: APIRequestContext, playerCount = 4): Promise<GuidedFixture> {
  const adminToken = await getAdminToken(request);
  const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;
  const clubId = await createClub(request, adminToken, `Guided Live ${suffix}`);
  const playerIds: number[] = [];
  const playerNames: string[] = [];

  for (let i = 1; i <= playerCount; i += 1) {
    const name = `Guided_${suffix}_${i}`;
    playerNames.push(name);
    playerIds.push(await createPlayer(request, adminToken, clubId, name, 4 + i * 0.2));
  }

  const viewerUsername = `guided_viewer_${suffix}`;
  const password = 'guidedpass';
  const viewerUserId = await createUser(request, adminToken, {
    username: viewerUsername,
    password,
    role: 'viewer',
    clubId,
  });
  await linkUserToPlayer(request, adminToken, viewerUserId, playerIds[2]);
  const viewerToken = await login(request, viewerUsername, password);

  return {
    adminToken,
    clubId,
    playerIds,
    playerNames,
    sessionName: `Guided Session ${suffix}`,
    viewerToken,
  };
}

async function runGuidedSetupAndPublish(page: Page, request: APIRequestContext, fixture: GuidedFixture) {
  await loginPageWithToken(page, fixture.adminToken, fixture.clubId);

  await page.getByRole('link', { name: /Games/ }).click();
  await page.getByText('Start with a guided setup').click();
  await expect(page.getByText('Step 1 of 4')).toBeVisible();

  await page.getByRole('button', { name: 'Clear all', exact: true }).click();
  await expect(page.getByText(`0 playing this session of ${fixture.playerNames.length}`)).toBeVisible();
  for (const playerName of fixture.playerNames.slice(0, 4)) {
    await page.getByRole('checkbox', { name: new RegExp(playerName) }).click();
  }
  await expect(page.getByText(`4 playing this session of ${fixture.playerNames.length}`)).toBeVisible();

  await page.getByText('Next', { exact: true }).click();
  await expect(page.getByText('Step 2 of 4')).toBeVisible();
  await page.getByText('Fair games').click();

  await page.getByText('Next', { exact: true }).click();
  await expect(page.getByText('Step 3 of 4')).toBeVisible();
  await page.getByPlaceholder('Automatic').fill('1');
  await page.getByText('Social', { exact: true }).click();

  await page.getByText('Next', { exact: true }).click();
  await expect(page.getByText('Step 4 of 4')).toBeVisible();
  await page.getByText('Generate Games', { exact: true }).click();

  await expect(page.getByText('Publish Round for Player Scores')).toBeVisible({ timeout: 10_000 });
  await page.getByText('Publish Round for Player Scores').click();
  await expect(page.getByText('Round published - now on Live screen')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('Round 1')).toBeVisible();

  const board = await request.get('/api/sessions/active/round-board', {
    headers: authHeaders(fixture.adminToken, fixture.clubId),
  });
  expect(board.ok()).toBe(true);
  const boardBody = await board.json();
  expect(boardBody.status).toBe('open');
  expect(boardBody.round.courts).toHaveLength(1);
  expect(boardBody.round.courts[0]).toMatchObject({
    courtNumber: 1,
    status: 'pending',
  });
  return boardBody as {
    session: { id: number };
    round: { id: number; courts: { id: number; team1: { id: number }[]; team2: { id: number }[] }[] };
  };
}

test.describe('Guided setup to Live scoring', () => {
  test('checked-in guided setup publishes to Live and a linked viewer score records the match', async ({ page, request }) => {
    const fixture = await createGuidedFixture(request);
    const board = await runGuidedSetupAndPublish(page, request, fixture);
    const court = board.round.courts[0];

    const myRound = await request.get('/api/sessions/active/my-round', {
      headers: authHeaders(fixture.viewerToken, fixture.clubId),
    });
    expect(myRound.ok()).toBe(true);
    const myRoundBody = await myRound.json();
    expect(myRoundBody).toMatchObject({
      status: 'assigned',
      assignment: { id: court.id },
    });

    const linkedPlayerIsTeam2 = court.team2.some((player) => player.id === fixture.playerIds[2]);
    const viewerScore = await request.put(`/api/session-round-courts/${court.id}/my-score`, {
      headers: authHeaders(fixture.viewerToken, fixture.clubId),
      data: { myScore: 11, opponentScore: 8 },
    });
    expect(viewerScore.ok(), `Viewer score failed: ${await viewerScore.text()}`).toBe(true);
    expect(await viewerScore.json()).toMatchObject({ completed: true });

    const matches = await request.get(`/api/sessions/${board.session.id}/matches`, {
      headers: authHeaders(fixture.adminToken, fixture.clubId),
    });
    expect(matches.ok()).toBe(true);
    const matchRows = await matches.json();
    expect(matchRows).toHaveLength(1);
    expect(matchRows[0]).toMatchObject({
      team1Score: linkedPlayerIsTeam2 ? 8 : 11,
      team2Score: linkedPlayerIsTeam2 ? 11 : 8,
      isRanked: 0,
      gameType: 'skill',
    });
  });

  test('coordinator can score a guided-published Live round from the Live screen', async ({ page, request }) => {
    const fixture = await createGuidedFixture(request);
    const board = await runGuidedSetupAndPublish(page, request, fixture);

    const scoreInputs = page.getByRole('textbox');
    await expect(scoreInputs).toHaveCount(2);
    await scoreInputs.nth(0).fill('11');
    await scoreInputs.nth(1).fill('6');
    await page.getByText('Submit Score', { exact: true }).click();
    await expect(page.getByText('Round 2')).toBeVisible({ timeout: 10_000 });

    await expect.poll(async () => {
      const matches = await request.get(`/api/sessions/${board.session.id}/matches`, {
        headers: authHeaders(fixture.adminToken, fixture.clubId),
      });
      expect(matches.ok()).toBe(true);
      return matches.json();
    }).toHaveLength(1);
    const matches = await request.get(`/api/sessions/${board.session.id}/matches`, {
      headers: authHeaders(fixture.adminToken, fixture.clubId),
    });
    expect(matches.ok()).toBe(true);
    const matchRows = await matches.json();
    expect(matchRows).toHaveLength(1);
    expect(matchRows[0]).toMatchObject({
      team1Score: 11,
      team2Score: 6,
      isRanked: 0,
      gameType: 'skill',
    });
  });
});
