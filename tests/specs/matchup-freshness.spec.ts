import { test, expect, type Page } from '@playwright/test';
import { loginAsAdmin } from '../helpers/auth';
import { clearSessionPlayers, gotoSessionPlayers } from '../helpers/sessionPlayers';

function matchupSummary(page: Page, label: string) {
  return page.getByText(new RegExp(`${label}.*court.*playing`, 'i'));
}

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

async function apiPost<T>(page: Page, path: string, data: unknown): Promise<T> {
  return page.evaluate(async ({ requestPath, body }) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const token = localStorage.getItem('pb_auth_token');
    const clubId = localStorage.getItem('pb_club_id');
    if (token) headers.Authorization = `Bearer ${token}`;
    if (clubId) headers['X-Club-Id'] = clubId;
    const response = await fetch(`/api${requestPath}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`POST ${requestPath} failed: ${response.status}`);
    return response.json();
  }, { requestPath: path, body: data }) as Promise<T>;
}

async function apiDelete(page: Page, path: string): Promise<void> {
  await page.evaluate(async (requestPath) => {
    const headers: Record<string, string> = {};
    const token = localStorage.getItem('pb_auth_token');
    const clubId = localStorage.getItem('pb_club_id');
    if (token) headers.Authorization = `Bearer ${token}`;
    if (clubId) headers['X-Club-Id'] = clubId;
    const response = await fetch(`/api${requestPath}`, { method: 'DELETE', headers });
    if (!response.ok) throw new Error(`DELETE ${requestPath} failed: ${response.status}`);
  }, path);
}

async function generateWithSession(page: Page, sessionName: string) {
  await page.getByRole('link', { name: /Matchup/ }).click();
  await page.getByText(/^(Generate|Generate Again|Regenerate)$/).click();
  const noSessionPrompt = page.getByText('No active session', { exact: true });
  if (await noSessionPrompt.isVisible({ timeout: 1_000 }).catch(() => false)) {
    await page.getByPlaceholder(/Session name/).fill(sessionName);
    await page.getByText('Create & Continue', { exact: true }).click();
  }
}

async function generateWithGuidedSetup(page: Page) {
  await page.getByRole('link', { name: /Games/ }).click();
  await page.getByText('Start with a guided setup', { exact: true }).click();
  await page.getByText('Next', { exact: true }).click();
  await page.getByText('Next', { exact: true }).click();
  await page.getByText('Next', { exact: true }).click();
  await page.getByText('Generate Games', { exact: true }).click();
}

test.describe('Matchup freshness', () => {
  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
  });

  test('clears the generated draft when matchup mode changes', async ({ page }) => {
    const prefix = `FreshnessMode_${Date.now()}_${Math.round(Math.random() * 10000)}`;
    await createFreshClub(page, `${prefix}_Club`);
    await setExistingPlayersUnavailable(page);
    for (let i = 1; i <= 4; i += 1) {
      await addPlayer(page, `${prefix}_${i}`, String(4 + i * 0.3));
    }

    await page.getByText('Skill', { exact: true }).click();
    await generateWithSession(page, `${prefix}_Session`);
    await expect(matchupSummary(page, 'Skill Balanced')).toBeVisible({ timeout: 5_000 });
    await expect(page.getByText('Edit Matchup', { exact: true })).toBeVisible();

    await page.getByText('Variety', { exact: true }).click();

    await expect(page.getByText('Matchups need regeneration', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Edit Matchup', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Generate', { exact: true })).toBeVisible();
    await expect(matchupSummary(page, 'Skill Balanced')).toHaveCount(0);
  });

  test('marks drafts stale on availability change without removing recorded matches', async ({ page }) => {
    const prefix = `FreshnessAvail_${Date.now()}_${Math.round(Math.random() * 10000)}`;
    await createFreshClub(page, `${prefix}_Club`);
    await setExistingPlayersUnavailable(page);
    for (let i = 1; i <= 4; i += 1) {
      await addPlayer(page, `${prefix}_${i}`, String(5 + i * 0.2));
    }

    await page.getByText('Skill', { exact: true }).click();
    await generateWithSession(page, `${prefix}_Session`);
    await expect(matchupSummary(page, 'Skill Balanced')).toBeVisible({ timeout: 5_000 });

    await page.getByRole('link', { name: /Record/ }).click();
    const scoreInputs = page.locator('input:visible');
    await scoreInputs.nth(0).fill('11');
    await scoreInputs.nth(1).fill('7');
    await page.getByText('Record Court 1', { exact: true }).click();
    await expect(page.getByText('All Done')).toBeVisible();

    const initialMatches = await apiGet<Array<{ id: number }>>(page, '/matches?limit=20');
    expect(initialMatches.length).toBeGreaterThan(0);

    await generateWithSession(page, `${prefix}_Session`);
    await expect(matchupSummary(page, 'Skill Balanced')).toBeVisible({ timeout: 5_000 });

    await gotoSessionPlayers(page);
    await page.getByRole('checkbox', { name: new RegExp(prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '_1') }).click();
    await page.getByRole('link', { name: /Matchup/ }).click();

    await expect(page.getByText('Matchups need regeneration', { exact: true })).toBeVisible();
    await expect(page.getByText('Edit Matchup', { exact: true })).toHaveCount(0);

    const finalMatches = await apiGet<Array<{ id: number }>>(page, '/matches?limit=20');
    expect(finalMatches.length).toBe(initialMatches.length);
  });

  test('clears the current draft if a generated player leaves the club', async ({ page }) => {
    const prefix = `FreshnessDelete_${Date.now()}_${Math.round(Math.random() * 10000)}`;
    await createFreshClub(page, `${prefix}_Club`);
    await setExistingPlayersUnavailable(page);
    for (let i = 1; i <= 4; i += 1) {
      await addPlayer(page, `${prefix}_${i}`, String(4.5 + i * 0.4));
    }

    await page.getByText('Skill', { exact: true }).click();
    await generateWithSession(page, `${prefix}_Session`);
    await expect(matchupSummary(page, 'Skill Balanced')).toBeVisible({ timeout: 5_000 });

    const players = await apiGet<Array<{ id: number; name: string }>>(page, '/players');
    const draftedPlayer = players.find((player) => player.name === `${prefix}_1`);
    expect(draftedPlayer).toBeTruthy();
    if (!draftedPlayer) throw new Error('Expected generated player to exist');

    await apiDelete(page, `/players/${draftedPlayer.id}`);
    await page.getByRole('link', { name: /Players/ }).click();
    await page.getByRole('link', { name: /Matchup/ }).click();

    await expect(page.getByText('Matchups need regeneration', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Edit Matchup', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Generate', { exact: true })).toBeVisible();
    await expect(matchupSummary(page, 'Skill Balanced')).toHaveCount(0);
  });

  test('guided setup generated games can be published to the Live tab', async ({ page }) => {
    const prefix = `FreshnessGuided_${Date.now()}_${Math.round(Math.random() * 10000)}`;
    await createFreshClub(page, `${prefix}_Club`);
    for (let i = 1; i <= 4; i += 1) {
      await addPlayer(page, `${prefix}_${i}`, String(4 + i * 0.3));
    }

    await generateWithGuidedSetup(page);
    await expect(matchupSummary(page, 'Skill Balanced')).toBeVisible({ timeout: 5_000 });
    await expect(page.getByText('Matchups need regeneration', { exact: true })).toHaveCount(0);

    await page.getByText('Publish Round for Player Scores', { exact: true }).click();
    await expect(page.getByText('Round published - now on Live screen', { exact: true })).toBeVisible({ timeout: 5_000 });
    await expect(page.getByText('Round 1', { exact: true })).toBeVisible();
    await expect(page.getByText('0 of 1 courts submitted', { exact: true })).toBeVisible();
  });

  test('can select a planned session from the no active session prompt and queue generated games', async ({ page }) => {
    const prefix = `FreshnessPlanned_${Date.now()}_${Math.round(Math.random() * 10000)}`;
    await createFreshClub(page, `${prefix}_Club`);
    await setExistingPlayersUnavailable(page);
    for (let i = 1; i <= 4; i += 1) {
      await addPlayer(page, `${prefix}_${i}`, String(4 + i * 0.3));
    }

    const past = await apiPost<{ id: number }>(page, '/sessions', {
      name: `${prefix}_Past`,
      scheduledAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    });
    const planned = await apiPost<{ id: number }>(page, '/sessions', {
      name: `${prefix}_Planned`,
      scheduledAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    });

    await page.getByRole('link', { name: /Matchup/ }).click();
    await page.getByText(/^(Generate|Generate Again|Regenerate)$/).first().click();

    await expect(matchupSummary(page, 'Skill Balanced')).toBeVisible({ timeout: 5_000 });
    await page.getByText('Add Round to Session Queue', { exact: true }).click();
    await expect(page.getByText('Round added to this session queue. Generate the next matchup when ready.', { exact: true })).toBeVisible();

    const pastQueued = await apiGet<Array<{ id: number; sessionId: number; status: string }>>(page, `/sessions/${past.id}/queued-rounds`);
    const queued = await apiGet<Array<{ id: number; sessionId: number; status: string }>>(page, `/sessions/${planned.id}/queued-rounds`);
    expect(pastQueued).toHaveLength(0);
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ sessionId: planned.id, status: 'queued' });
  });
});
