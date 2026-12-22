import { test, expect, type Page } from '@playwright/test';
import { loginAsAdmin } from '../helpers/auth';

type Planning = { generatedSittingOutIds: number[] | null; lastSitOutIds: number[] | null; sitOutsRecordedThisRound: boolean };

async function api<T>(page: Page, method: string, path: string, body?: unknown): Promise<T> {
  return page.evaluate(async ({ method, path, body }) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const token = localStorage.getItem('pb_auth_token');
    const clubId = localStorage.getItem('pb_club_id');
    if (token) headers.Authorization = `Bearer ${token}`;
    if (clubId) headers['X-Club-Id'] = clubId;
    const response = await fetch(`/api${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    if (!response.ok) throw new Error(`${method} ${path} failed: ${response.status}`);
    return response.json();
  }, { method, path, body }) as Promise<T>;
}

async function setup(page: Page, label: string, playerCount: number) {
  const prefix = `SitOut${label}_${Date.now()}_${Math.round(Math.random() * 10000)}`;
  const club = await api<{ id: number }>(page, 'POST', '/clubs', { name: `${prefix}_Club` });
  await page.evaluate((id) => localStorage.setItem('pb_club_id', String(id)), club.id);
  const ids: number[] = [];
  for (let i = 1; i <= playerCount; i += 1) {
    ids.push((await api<{ id: number }>(page, 'POST', '/players', { name: `${prefix}_${i}`, rating: 4 + i * 0.1 })).id);
  }
  const session = await api<{ id: number }>(page, 'POST', '/sessions', { name: `${prefix}_Session` });
  await api(page, 'PUT', `/sessions/${session.id}/activate`, {});
  return { ids, sessionId: session.id };
}

async function openMatchup(page: Page) {
  await page.reload();
  await page.getByRole('link', { name: /Matchup/ }).click();
  await expect(page.getByText(/players? available/)).toBeVisible();
}

async function generate(page: Page): Promise<number[]> {
  const saved = page.waitForResponse((response) => response.url().includes('/api/planning-state')
    && response.request().method() === 'PUT'
    && (JSON.parse(response.request().postData() ?? '{}').generatedCourts ?? null) !== null);
  await page.getByText(/^(Generate|Generate Again|Regenerate)$/).click();
  const state = JSON.parse((await saved).request().postData() ?? '{}') as Planning;
  return state.generatedSittingOutIds ?? [];
}

test.describe('Sit-out rotation', () => {
  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
  });

  test('every generator on the Matchup tab passes over last round\'s resters', async ({ page }) => {
    const { ids } = await setup(page, 'Modes', 10);
    const last = ids.slice(0, 2);
    await api(page, 'PUT', '/planning-state', {
      lastSitOutIds: last,
      sitOutCounts: Object.fromEntries(ids.slice(2).map((id) => [id, 5])),
    });
    await openMatchup(page);
    for (const mode of ['Skill', 'Variety', 'Dev Mix', 'Intercourt']) {
      await page.getByText(mode, { exact: true }).click();
      for (let i = 0; i < 6; i += 1) {
        const resting = await generate(page);
        expect(resting, mode).toHaveLength(2);
        expect(resting.filter((id) => last.includes(id)), mode).toEqual([]);
      }
    }
  });

  test('a queued round counts as the round before the next one generated', async ({ page }) => {
    const { sessionId } = await setup(page, 'Queue', 10);
    await openMatchup(page);
    await page.getByText('Skill', { exact: true }).click();
    let previous: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const resting = await generate(page);
      expect(resting).toHaveLength(2);
      expect(resting.filter((id) => previous.includes(id))).toEqual([]);
      await page.getByText('Add Round to Session Queue', { exact: true }).click();
      await expect(page.getByText(/Round added to this session queue/)).toBeVisible();
      previous = resting;
    }
    const roster = await api<{ lastSitOutIds: number[] }>(page, 'GET', `/sessions/${sessionId}/players`);
    expect([...roster.lastSitOutIds].sort()).toEqual([...previous].sort());
  });

  test('King of the Court rotates resters after results are recorded', async ({ page }) => {
    await setup(page, 'Kotc', 7);
    await openMatchup(page);
    await page.getByText('King', { exact: true }).click();
    await page.getByPlaceholder('Automatic').fill('1');
    const planning = () => api<Planning>(page, 'GET', '/planning-state');
    await page.getByText('Start', { exact: true }).click();
    await expect.poll(async () => (await planning()).generatedSittingOutIds?.length).toBe(3);
    let previous = (await planning()).generatedSittingOutIds ?? [];
    for (let round = 0; round < 3; round += 1) {
      await page.getByRole('link', { name: /Record/ }).click();
      const inputs = page.locator('input:visible');
      await inputs.nth(0).fill('11');
      await inputs.nth(1).fill('6');
      await page.getByText('Record Court 1', { exact: true }).click();
      await expect.poll(async () => (await planning()).sitOutsRecordedThisRound).toBe(true);
      await page.getByRole('link', { name: /Matchup/ }).click();
      await page.getByText(/Continue Round/).click();
      await expect.poll(async () => (await planning()).sitOutsRecordedThisRound).toBe(false);
      const state = await planning();
      expect(state.generatedSittingOutIds).toHaveLength(3);
      expect(state.generatedSittingOutIds?.filter((id) => previous.includes(id))).toEqual([]);
      previous = state.generatedSittingOutIds ?? [];
    }
  });
});
