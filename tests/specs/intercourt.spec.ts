import { test, expect, type Page } from '@playwright/test';
import { loginAsAdmin } from '../helpers/auth';
import { clearSessionPlayers } from '../helpers/sessionPlayers';

async function addPlayer(page: Page, name: string, rating = '5') {
  await page.getByRole('link', { name: /Players/ }).click();
  await page.getByPlaceholder('Player name').fill(name);
  await page.getByPlaceholder(/Rating/).fill(rating);
  await page.getByRole('button', { name: 'Add player', exact: true }).click();
  await expect(page.getByText(name, { exact: true })).toBeVisible();
}

async function setExistingPlayersUnavailable(page: Page) {
  await clearSessionPlayers(page);
}

async function fetchPlayersByPrefix(page: Page, prefix: string) {
  return page.evaluate(async (namePrefix) => {
    const token = localStorage.getItem('pb_auth_token');
    const clubId = localStorage.getItem('pb_club_id');
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (clubId) headers['X-Club-Id'] = clubId;

    const playersResponse = await fetch('/api/players', { headers });
    if (!playersResponse.ok) {
      throw new Error(`Failed to fetch players: ${playersResponse.status}`);
    }
    const players = await playersResponse.json();
    const matches = players.filter((p: { name: string }) => p.name.startsWith(namePrefix));

    return Promise.all(matches.map(async (p: { id: number; name: string; rating: number; wins: number; losses: number }) => {
      const historyResponse = await fetch(`/api/players/${p.id}/history`, { headers });
      if (!historyResponse.ok) {
        throw new Error(`Failed to fetch history for ${p.name}: ${historyResponse.status}`);
      }
      const history = await historyResponse.json();
      return {
        id: p.id,
        name: p.name,
        rating: p.rating,
        wins: p.wins,
        losses: p.losses,
        historyCount: history.length,
      };
    }));
  }, prefix);
}

async function overwritePlayerStats(page: Page, playerId: number, rating: number) {
  return page.evaluate(async ({ id, currentRating }) => {
    const token = localStorage.getItem('pb_auth_token');
    const clubId = localStorage.getItem('pb_club_id');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (clubId) headers['X-Club-Id'] = clubId;

    const response = await fetch(`/api/players/${id}/stats`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        rating: currentRating,
        wins: 1,
        losses: 0,
        pointsWon: 11,
        pointsLost: 4,
      }),
    });
    if (!response.ok) {
      throw new Error(`Failed to overwrite stats: ${response.status}`);
    }
  }, { id: playerId, currentRating: rating });
}

async function clearActiveSession(page: Page) {
  await page.evaluate(async () => {
    const token = localStorage.getItem('pb_auth_token');
    const clubId = localStorage.getItem('pb_club_id');
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (clubId) headers['X-Club-Id'] = clubId;

    const activeResponse = await fetch('/api/sessions/active', { headers });
    if (!activeResponse.ok) return;
    const active = await activeResponse.json();
    if (!active?.id) return;
    await fetch(`/api/sessions/${active.id}/join-active`, { method: 'PUT', headers });
    await fetch('/api/sessions/active', { method: 'DELETE', headers });
  });
}

test.describe('Intercourt Battle', () => {
  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
    await clearActiveSession(page);
  });

  test('generates three matchups for one court and allows skipped 0-0 results', async ({ page }) => {
    const prefix = `Intercourt_${Date.now()}_${Math.round(Math.random() * 10000)}`;
    await setExistingPlayersUnavailable(page);
    for (let i = 1; i <= 4; i++) {
      await addPlayer(page, `${prefix}_${i}`, String(4 + i * 0.3));
    }

    await page.getByRole('link', { name: /Matchup/ }).click();
    await page.getByText('Intercourt', { exact: true }).click();
    await expect(page.getByText('Random', { exact: true })).toBeVisible();
    await expect(page.getByText('Skilled', { exact: true })).toBeVisible();
    await page.getByText('Skilled', { exact: true }).click();
    await page.getByPlaceholder('Automatic').fill('1');
    // Button text varies: 'Generate', 'Generate Again', or 'Regenerate' depending on planning state
    await page.getByText(/^(Generate|Regenerate)/).first().click();

    const noSessionPrompt = page.getByText('No active session', { exact: true });
    if (await noSessionPrompt.isVisible({ timeout: 1_000 }).catch(() => false)) {
      await page.getByText('Skip', { exact: true }).click();
    }

    await expect(page.getByText('Intercourt Battle')).toBeVisible({ timeout: 5_000 });
    await expect(page.getByText(/Skilled/).first()).toBeVisible();
    await expect(page.getByText('Court 1', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Matchup 1', { exact: true })).toBeVisible();
    await expect(page.getByText('Matchup 2', { exact: true })).toBeVisible();
    await expect(page.getByText('Matchup 3', { exact: true })).toBeVisible();

    await page.getByText(/Edit Matchup/).click();
    await expect(page.getByText('Editing Intercourt groups')).toBeVisible();
    await expect(page.getByText('Court 1 group')).toBeVisible();
    await page.getByText('Done', { exact: true }).click();
    await expect(page.getByText('Matchup 1', { exact: true })).toBeVisible();

    await page.getByRole('link', { name: /Record/ }).click();
    await expect(page.getByText(/1 Court.*3 Matchups/)).toBeVisible();
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('div')).some((el) => {
        const htmlEl = el as HTMLElement;
        return htmlEl.textContent?.trim() === 'Court 1' && htmlEl.offsetParent !== null;
      }),
    );
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('div')).some((el) => {
        const htmlEl = el as HTMLElement;
        return htmlEl.textContent?.trim() === 'Matchup 1' && htmlEl.offsetParent !== null;
      }),
    );
    await expect(page.getByText('Record Court 1 - Matchup 1', { exact: true })).toBeVisible();

    const scoreInputs = page.locator('input:visible');
    await scoreInputs.nth(0).fill('0');
    await scoreInputs.nth(1).fill('0');
    await page.getByText('Record Court 1 - Matchup 1', { exact: true }).click();
    await expect(page.getByText('Skipped', { exact: true })).toBeVisible();

    await scoreInputs.nth(2).fill('11');
    await scoreInputs.nth(3).fill('6');
    await page.getByText('Record Court 1 - Matchup 2', { exact: true }).click();
    await expect(page.getByText('✓ Recorded').first()).toBeVisible();

    await scoreInputs.nth(4).fill('0');
    await scoreInputs.nth(5).fill('0');
    await page.getByText('Record Court 1 - Matchup 3', { exact: true }).click();
    await expect(page.getByText('All Done')).toBeVisible();

    await page.getByRole('link', { name: /More/ }).click();
    await page.getByText('Match History', { exact: true }).click();
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('div')).some((el) => {
        const htmlEl = el as HTMLElement;
        return htmlEl.textContent?.trim() === 'Intercourt' && htmlEl.offsetParent !== null;
      }),
    );
  });

  test('counts every Intercourt matchup in player stats even on the same court', async ({ page }) => {
    const prefix = `IntercourtStats_${Date.now()}_${Math.round(Math.random() * 10000)}`;
    await setExistingPlayersUnavailable(page);
    for (let i = 1; i <= 4; i++) {
      await addPlayer(page, `${prefix}_${i}`, String(4 + i * 0.3));
    }

    await page.getByRole('link', { name: /Matchup/ }).click();
    await page.getByText('Intercourt', { exact: true }).click();
    await page.getByText('Ranked', { exact: true }).click();
    await page.getByPlaceholder('Automatic').fill('1');
    // Button text varies: 'Generate', 'Generate Again', or 'Regenerate' depending on planning state
    await page.getByText(/^(Generate|Regenerate)/).first().click();

    const noSessionPrompt = page.getByText('No active session', { exact: true });
    if (await noSessionPrompt.isVisible({ timeout: 1_000 }).catch(() => false)) {
      await page.getByText('Skip', { exact: true }).click();
    }

    await expect(page.getByText('Matchup 3', { exact: true })).toBeVisible({ timeout: 5_000 });

    await page.getByRole('link', { name: /Record/ }).click();
    await expect(page.getByText('Record Court 1 - Matchup 1', { exact: true })).toBeVisible();

    const scoreInputs = page.locator('input:visible');
    for (let i = 0; i < 3; i++) {
      await scoreInputs.nth(i * 2).fill('11');
      await scoreInputs.nth(i * 2 + 1).fill(String(i + 1));
      await page.getByText(`Record Court 1 - Matchup ${i + 1}`, { exact: true }).click();
    }
    await expect(page.getByText('All Done')).toBeVisible();

    const recordedPlayers = await fetchPlayersByPrefix(page, prefix);
    expect(recordedPlayers).toHaveLength(4);
    for (const player of recordedPlayers) {
      expect(player.wins + player.losses).toBe(3);
      expect(player.historyCount).toBe(3);
    }

    await overwritePlayerStats(page, recordedPlayers[0].id, recordedPlayers[0].rating);
    const reconciledPlayers = await fetchPlayersByPrefix(page, prefix);
    const reconciledPlayer = reconciledPlayers.find((p) => p.id === recordedPlayers[0].id);
    expect(reconciledPlayer).toBeTruthy();
    if (!reconciledPlayer) throw new Error('Expected reconciled player to be present');
    expect(reconciledPlayer.wins + reconciledPlayer.losses).toBe(3);
    expect(reconciledPlayer.historyCount).toBe(3);
  });
});
