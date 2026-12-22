import { test, expect, type APIRequestContext } from '@playwright/test';
import { authHeaders, createClub, createPlayer, createUser, getAdminToken, login, loginPageWithToken } from '../helpers/api';

async function liveSession(request: APIRequestContext) {
  const admin = await getAdminToken(request);
  const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;
  const clubId = await createClub(request, admin, `Players Tab ${suffix}`);
  const ids: number[] = [];
  for (let i = 1; i <= 8; i += 1) ids.push(await createPlayer(request, admin, clubId, `Tab_${suffix}_${i}`, 4 + i * 0.1));
  const username = `tab_${suffix}`;
  await createUser(request, admin, { username, password: 'tabplayerspass', role: 'coordinator', clubId });
  const token = await login(request, username, 'tabplayerspass');
  const headers = authHeaders(token, clubId);
  const session = await (await request.post('/api/sessions', { headers, data: { name: `Tab session ${suffix}` } })).json();
  expect((await request.put(`/api/sessions/${session.id}/activate`, { headers, data: {} })).ok()).toBe(true);
  const publish = await request.post(`/api/sessions/${session.id}/rounds`, {
    headers,
    data: {
      courts: [{ courtNumber: 1, team1: [ids[0], ids[1]], team2: [ids[2], ids[3]] }],
      sittingOutIds: [ids[4]], gameType: 'variety', isRanked: false, autoGenerateNext: true,
      generationSettings: { activePlayerIds: ids.slice(0, 5), sitOutCounts: {}, courtCount: 1 },
    },
  });
  expect(publish.ok(), await publish.text()).toBe(true);
  const roster = async () => (await (await request.get(`/api/sessions/${session.id}/players`, { headers })).json()).playerIds.sort((a: number, b: number) => a - b) as number[];
  return { suffix, clubId, ids, token, headers, roster };
}

test('adding someone on the Players tab mid-session keeps the rest of the live session roster', async ({ page, request }) => {
  const f = await liveSession(request);
  expect(await f.roster()).toEqual(f.ids.slice(0, 5));

  // The app opens fresh, as on a second device, and goes straight to Players.
  await loginPageWithToken(page, f.token, f.clubId);
  await page.getByRole('link', { name: /Players/ }).click();
  const name = `TabNew_${f.suffix}`;
  await page.getByPlaceholder('Player name').fill(name);
  await page.getByPlaceholder(/Rating/).fill('5');
  await page.getByRole('button', { name: 'Add player', exact: true }).click();
  await expect(page.getByRole('button', { name: `Edit ${name}` })).toBeVisible();

  const players = await (await request.get('/api/players', { headers: f.headers })).json();
  const added = players.find((player: { name: string }) => player.name === name).id;
  await page.waitForTimeout(1000);
  const after = await f.roster();
  // Players 6 to 8 are club members who are not at this session.
  expect(after.filter((id) => id !== added)).toEqual(f.ids.slice(0, 5));
});
