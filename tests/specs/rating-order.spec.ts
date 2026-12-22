import { test, expect, type Page } from '@playwright/test';
import { loginAsAdmin } from '../helpers/auth';
import { clearSessionPlayers } from '../helpers/sessionPlayers';

async function addPlayer(page: Page, name: string, rating: string) {
  await page.getByRole('link', { name: /Players/ }).click();
  await page.getByPlaceholder('Player name').fill(name);
  await page.getByPlaceholder(/Rating/).fill(rating);
  await page.getByRole('button', { name: 'Add player', exact: true }).click();
  await expect(page.getByText(name, { exact: true })).toBeVisible();
}

async function setExistingPlayersUnavailable(page: Page) {
  await clearSessionPlayers(page);
}

async function apiGet<T>(page: Page, path: string): Promise<T> {
  return page.evaluate(async (requestPath) => {
    const headers: Record<string, string> = {};
    const token = localStorage.getItem('pb_auth_token');
    const clubId = localStorage.getItem('pb_club_id');
    if (token) headers.Authorization = `Bearer ${token}`;
    if (clubId) headers['X-Club-Id'] = clubId;
    const response = await fetch(`/api${requestPath}`, { headers });
    if (!response.ok) throw new Error(`GET ${requestPath} failed: ${response.status}`);
    return response.json();
  }, path) as Promise<T>;
}

async function createFreshClub(page: Page, name: string) {
  const clubId = await page.evaluate(async (clubName) => {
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
    return payload.id as number;
  }, name);
  await page.reload();
  await page.getByRole('link', { name: /Players/ }).waitFor({ timeout: 10_000 });
  return clubId;
}

test.describe('Rating Order mode', () => {
  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
  });

  test('requires manual sit-out selection before sorting courts by rating', async ({ page }) => {
    const prefix = `RatingOrder_${Date.now()}_${Math.round(Math.random() * 10000)}`;
    await createFreshClub(page, `${prefix}_Club`);
    const players = [
      { suffix: 'A', rating: '9.0' },
      { suffix: 'B', rating: '8.0' },
      { suffix: 'C', rating: '7.0' },
      { suffix: 'D', rating: '6.0' },
      { suffix: 'E', rating: '5.0' },
      { suffix: 'F', rating: '4.0' },
    ];

    await setExistingPlayersUnavailable(page);
    for (const player of players) {
      await addPlayer(page, `${prefix}_${player.suffix}`, player.rating);
    }

    await page.getByRole('link', { name: /Matchup/ }).click();
    await page.getByText('Rating', { exact: true }).click();
    await page.getByText('Generate', { exact: true }).click();

    const noSessionPrompt = page.getByText('No active session', { exact: true });
    if (await noSessionPrompt.isVisible({ timeout: 1_000 }).catch(() => false)) {
      await page.getByText('Skip', { exact: true }).click();
    }

    await expect(page.getByText('Choose 2 players to sit out')).toBeVisible();
    await page.getByLabel(`Rating order sit out ${prefix}_E`).click();
    await page.getByLabel(`Rating order sit out ${prefix}_F`).click();
    await page.getByText('Generate Rating Order', { exact: true }).click();

    await expect(page.getByText('Rating Order').first()).toBeVisible({ timeout: 5_000 });
    await expect(page.getByText(/1 court/).first()).toBeVisible();
    await expect(page.getByText(/2 sitting out/).first()).toBeVisible();
    for (const suffix of ['A', 'B', 'C', 'D']) {
      await expect(page.getByText(`${prefix}_${suffix}`).last()).toBeVisible();
    }
    await expect(page.getByText(`${prefix}_E`).last()).toBeVisible();
    await expect(page.getByText(`${prefix}_F`).last()).toBeVisible();

    const createdPlayers = await apiGet<{ id: number; name: string }[]>(page, '/players');
    const playerE = createdPlayers.find((p) => p.name === `${prefix}_E`);
    const playerF = createdPlayers.find((p) => p.name === `${prefix}_F`);
    expect(playerE).toBeTruthy();
    expect(playerF).toBeTruthy();
    if (!playerE || !playerF) throw new Error('Expected rating sit-out players to exist');

    await page.getByRole('link', { name: /Record/ }).click();
    await expect(page.getByText('Record Court 1', { exact: true })).toBeVisible();
    const scoreInputs = page.locator('input:visible');
    await scoreInputs.nth(0).fill('11');
    await scoreInputs.nth(1).fill('6');
    await page.getByText('Record Court 1', { exact: true }).click();

    await expect.poll(async () => {
      const state = await apiGet<{ sitOutCounts: Record<string, number> }>(page, '/planning-state');
      return {
        e: state.sitOutCounts[String(playerE.id)] ?? 0,
        f: state.sitOutCounts[String(playerF.id)] ?? 0,
      };
    }).toEqual({ e: 1, f: 1 });
  });
});
