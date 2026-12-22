import { test, expect, type Page } from '@playwright/test';
import { authHeaders, createClub, createPlayer, createUser, getAdminToken, login, loginPageWithToken } from '../helpers/api';

test.use({ viewport: { width: 390, height: 844 } });

const tab = (page: Page, name: RegExp) => page.getByRole('link', { name }).first().click();

test('a coordinator can run a whole session on a phone, with late arrivals, a walk-in and someone leaving', async ({ page, request }) => {
  test.setTimeout(90_000);
  const admin = await getAdminToken(request);
  const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;
  const clubId = await createClub(request, admin, `Session Day ${suffix}`);
  const names: string[] = [];
  const ids: number[] = [];
  for (let i = 1; i <= 11; i += 1) {
    names.push(`Day_${suffix}_P${String(i).padStart(2, '0')}`);
    ids.push(await createPlayer(request, admin, clubId, names[i - 1], 3 + i * 0.3));
  }
  const username = `day_${suffix}`;
  await createUser(request, admin, { username, password: 'sessiondaypass', role: 'coordinator', clubId });
  const token = await login(request, username, 'sessiondaypass');
  const headers = authHeaders(token, clubId);
  const board = async () => (await request.get('/api/sessions/active/round-board', { headers })).json();
  const onBoard = (round: any): number[] => [
    ...round.courts.flatMap((court: any) => [...court.team1, ...court.team2]),
    ...round.sittingOut,
  ].map((player: { id: number }) => player.id).sort((a, b) => a - b);
  const matches = async (sessionId: number) => (await request.get(`/api/sessions/${sessionId}/matches`, { headers })).json();
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const row = (name: string) => page.getByRole('checkbox', { name: `Include ${name} in session`, exact: true });

  // Set up: nine of the eleven club members are playing, two courts, ranked.
  await loginPageWithToken(page, token, clubId);
  await tab(page, /Games/);
  await page.getByLabel('Use guided setup to create games').click();
  await page.getByRole('button', { name: 'Clear all', exact: true }).click();
  for (const name of names.slice(0, 9)) await row(name).click();
  await expect(page.getByText('9 playing this session of 11')).toBeVisible();
  await page.getByText('Next', { exact: true }).click();
  await page.getByText('Mix partners and opponents').click();
  await page.getByText('Next', { exact: true }).click();
  await page.getByPlaceholder('Automatic').fill('2');
  await page.getByText('Ranked', { exact: true }).click();
  await page.getByText('Next', { exact: true }).click();
  await expect(page.getByText('Players: 9', { exact: true })).toBeVisible();
  await page.getByText('Generate Games', { exact: true }).click();
  await page.getByText('Publish Round for Player Scores').click();
  await expect(page.getByText('Round 1', { exact: true })).toBeVisible({ timeout: 10_000 });
  const first = await board();
  const sessionId = first.session.id as number;
  expect(onBoard(first.round)).toEqual(ids.slice(0, 9));

  // Score both courts; the next round follows by itself.
  for (const remaining of [2, 1]) {
    const submit = page.getByText('Submit Score', { exact: true });
    await expect(submit).toHaveCount(remaining);
    const inputs = page.getByRole('textbox').filter({ visible: true });
    const pending = (await inputs.count()) / 2 - remaining;
    await inputs.nth(pending * 2).fill('11');
    await inputs.nth(pending * 2 + 1).fill('7');
    await submit.first().click();
    if (remaining === 2) await expect(submit).toHaveCount(1);
  }
  await expect(page.getByText('Round 2', { exact: true })).toBeVisible({ timeout: 10_000 });
  expect(await matches(sessionId)).toHaveLength(2);

  // Mid-round: P01 leaves, P10 arrives late, and a walk-in is added.
  const second = await board();
  const walkIn = `Walkin_${suffix}`;
  await page.getByRole('button', { name: 'Manage players' }).click();
  await expect(page.getByText('9 playing this session of 11')).toBeVisible();
  await row(names[0]).click();
  await row(names[9]).click();
  await page.getByLabel('Find a player').fill(walkIn);
  await page.getByRole('button', { name: `+ Add new player "${walkIn}"` }).click();
  await page.getByRole('button', { name: 'Add and mark playing' }).click();
  await expect(page.getByText('10 playing this session of 12')).toBeVisible();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  const roster = await (await request.get('/api/players', { headers })).json();
  const walkInId = roster.find((player: { name: string }) => player.name === walkIn).id as number;
  const unchanged = await board();
  expect(unchanged.round.id).toBe(second.round.id);
  expect(onBoard(unchanged.round)).toEqual(ids.slice(0, 9));

  // Next matchup brings in the new line-up without recording any results.
  await page.getByRole('button', { name: 'Next matchup without recording results' }).click();
  await expect(page.getByText('Round 3', { exact: true })).toBeVisible({ timeout: 10_000 });
  const expected = [...ids.slice(1, 10), walkInId].sort((a, b) => a - b);
  const third = await board();
  expect(onBoard(third.round)).toEqual(expected);
  const restedLast = second.round.sittingOut.map((player: { id: number }) => player.id);
  for (const player of third.round.sittingOut) expect(restedLast).not.toContain(player.id);
  expect(await matches(sessionId)).toHaveLength(2);

  // The app is reopened; the session and its players are still there.
  await page.reload();
  await tab(page, /Live/);
  await expect(page.getByText('Round 3', { exact: true })).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Manage players' }).click();
  await expect(page.getByText('10 playing this session of 12')).toBeVisible();
  await page.getByRole('button', { name: 'Done', exact: true }).click();

  // The walk-in's rating is corrected on the Players tab; the session is untouched.
  await tab(page, /Players/);
  await page.getByPlaceholder('Search players...').fill(walkIn);
  await page.getByRole('button', { name: `Edit ${walkIn}` }).click();
  await page.locator('input').filter({ visible: true }).and(page.locator('input[value="5"], input[value="5.0"], input[value="5.00"]')).last().fill('6.5');
  await page.getByText('Save', { exact: true }).first().click();
  await expect(page.getByRole('button', { name: `Edit ${walkIn}` })).toBeVisible();
  const after = await (await request.get('/api/players', { headers })).json();
  expect(after.find((player: { id: number }) => player.id === walkInId).rating).toBe(6.5);
  expect(onBoard((await board()).round)).toEqual(expected);

  // Keep going to round 4 and check nothing overflows the phone screen.
  await tab(page, /Live/);
  await page.getByRole('button', { name: 'Next matchup without recording results' }).click();
  await expect(page.getByText('Round 4', { exact: true })).toBeVisible({ timeout: 10_000 });
  expect(onBoard((await board()).round)).toEqual(expected);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(pageErrors).toEqual([]);
});
