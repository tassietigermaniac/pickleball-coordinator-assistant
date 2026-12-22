import fs from 'fs';
import path from 'path';
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { AUTH_STATE, BASE_URL, ADMIN_PASSWORD } from '../helpers/config';

const ADMIN_USER = 'admin';

async function login(request: APIRequestContext, username: string, password: string) {
  const res = await request.post('/api/auth/login', { data: { username, password } });
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { token: string }).token;
}

async function getAdminToken(request: APIRequestContext) {
  const authPath = path.join(__dirname, '..', AUTH_STATE);
  const stored = JSON.parse(fs.readFileSync(authPath, 'utf8'));
  const token = stored.origins?.[0]?.localStorage?.find(
    (item: { name: string }) => item.name === 'pb_auth_token',
  )?.value;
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

async function createPlayer(request: APIRequestContext, token: string, clubId: number, name: string, rating: number) {
  const res = await request.post('/api/players', {
    headers: authHeaders(token, clubId),
    data: { name, rating },
  });
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { id: number }).id;
}

async function recordMatch(
  request: APIRequestContext,
  token: string,
  clubId: number,
  team1: number[],
  team2: number[],
  team1Score: number,
  team2Score: number,
) {
  const team1Players = team1.map((playerId) => ({ playerId }));
  const team2Players = team2.map((playerId) => ({ playerId }));
  const res = await request.post('/api/matches', {
    headers: authHeaders(token, clubId),
    data: { team1: team1Players, team2: team2Players, team1Score, team2Score, isRanked: true },
  });
  if (!res.ok()) {
    throw new Error(`Failed to record stats-sort match (${res.status()}): ${await res.text()}`);
  }
}

async function leaderboardText(page: Page) {
  const bodyText = await page.locator('body').innerText();
  const start = bodyText.indexOf('Leaderboard');
  const end = bodyText.indexOf('Recent Matches');
  return bodyText.slice(start, end > start ? end : undefined);
}

async function expectBefore(page: Page, first: string, second: string) {
  await expect.poll(async () => {
    const text = await leaderboardText(page);
    return text.indexOf(first) >= 0 && text.indexOf(second) >= 0 && text.indexOf(first) < text.indexOf(second);
  }).toBe(true);
}

async function openStatsFromMore(page: Page) {
  await page.getByRole('link', { name: /More/ }).click();
  await page.getByText('Stats', { exact: true }).first().click();
}

test.describe('Stats leaderboard sorting', () => {
  test('coordinator stats list sorts by performance, activity, recency, and alphabetical order without a podium', async ({ request, page }) => {
    const adminToken = await getAdminToken(request);
    const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;
    const clubRes = await request.post('/api/clubs', {
      headers: authHeaders(adminToken),
      data: { name: `Stats Sort ${suffix}` },
    });
    expect(clubRes.ok()).toBe(true);
    const { id: clubId } = await clubRes.json() as { id: number };

    const ids: Record<string, number> = {};
    for (const [key, rating] of [
      ['Point', 9],
      ['Match', 8],
      ['Grind', 7],
      ['Helper', 3],
      ['HelperTwo', 3],
      ['FillOne', 3],
      ['FillTwo', 3],
      ['FillThree', 3],
      ['OppOne', 3],
      ['OppTwo', 3],
      ['OppThree', 3],
      ['OppFour', 3],
      ['OppFive', 3],
      ['OppSix', 3],
      ['OppSeven', 3],
      ['OppEight', 3],
      ['OppNine', 3],
      ['OppTen', 3],
    ] as const) {
      ids[key] = await createPlayer(request, adminToken, clubId, `StatsSort${key}_${suffix}`, rating);
    }

    const limitedPlayersRes = await request.get('/api/players?limit=3', {
      headers: authHeaders(adminToken, clubId),
    });
    expect(limitedPlayersRes.ok()).toBe(true);
    const limitedPlayers = await limitedPlayersRes.json() as { id: number }[];
    expect(limitedPlayers).toHaveLength(3);

    await recordMatch(request, adminToken, clubId, [ids.Point, ids.Helper], [ids.OppOne, ids.OppTwo], 11, 0);
    await recordMatch(request, adminToken, clubId, [ids.Match, ids.HelperTwo], [ids.OppThree, ids.OppFour], 11, 9);
    await recordMatch(request, adminToken, clubId, [ids.Grind, ids.FillOne], [ids.OppFive, ids.OppSix], 11, 9);
    await recordMatch(request, adminToken, clubId, [ids.Grind, ids.FillTwo], [ids.OppSeven, ids.OppEight], 9, 11);
    await recordMatch(request, adminToken, clubId, [ids.Grind, ids.FillThree], [ids.OppNine, ids.OppTen], 8, 11);

    const topMatchesPlayedRes = await request.get('/api/players?limit=1&sort=matchesPlayed', {
      headers: authHeaders(adminToken, clubId),
    });
    expect(topMatchesPlayedRes.ok()).toBe(true);
    const topMatchesPlayed = await topMatchesPlayedRes.json() as { name: string }[];
    expect(topMatchesPlayed[0]?.name).toBe(`StatsSortGrind_${suffix}`);

    const topRecentlyPlayedRes = await request.get('/api/players?limit=1&sort=recentlyPlayed', {
      headers: authHeaders(adminToken, clubId),
    });
    expect(topRecentlyPlayedRes.ok()).toBe(true);
    const topRecentlyPlayed = await topRecentlyPlayedRes.json() as { name: string }[];
    expect(topRecentlyPlayed[0]?.name).toBe(`StatsSortGrind_${suffix}`);

    await page.addInitScript(({ club }: { club: number }) => {
      localStorage.setItem('pb_club_id', String(club));
    }, { club: clubId });
    await page.goto(BASE_URL);
    await openStatsFromMore(page);

    await expect(page.getByText('Top performers')).toHaveCount(0);
    await expect(page.getByLabel('Sort leaderboard by Point Win %')).toBeVisible();
    await expectBefore(page, `StatsSortPoint_${suffix}`, `StatsSortGrind_${suffix}`);

    await page.getByLabel('Sort leaderboard by Matches Played').click();
    await expectBefore(page, `StatsSortGrind_${suffix}`, `StatsSortPoint_${suffix}`);

    await page.getByLabel('Sort leaderboard by Match Win %').click();
    await expectBefore(page, `StatsSortPoint_${suffix}`, `StatsSortGrind_${suffix}`);

    await page.getByLabel('Sort leaderboard by Recently Played').click();
    await expectBefore(page, `StatsSortGrind_${suffix}`, `StatsSortPoint_${suffix}`);

    await page.getByLabel('Sort leaderboard by Alphabetical').click();
    await expectBefore(page, `StatsSortFillOne_${suffix}`, `StatsSortGrind_${suffix}`);
  });
});
