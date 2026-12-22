import { test, expect } from '@playwright/test';
import { ADMIN_USER, ADMIN_PASSWORD } from '../helpers/config';
import { chooseClubInCard } from '../helpers/clubChooser';

test('Generate: 24 players on four Variety courts without an active session', async ({ request, page }) => {
  const auth = await request.post('/api/auth/login', { data: { username: ADMIN_USER, password: ADMIN_PASSWORD } });
  expect(auth.ok()).toBe(true);
  const { token } = await auth.json();
  const adminHeaders = { Authorization: `Bearer ${token}` };
  const clubName = `Generate Recovery ${Date.now()}`;
  const created = await request.post('/api/clubs', { headers: adminHeaders, data: { name: clubName } });
  expect(created.ok()).toBe(true);
  const { id: clubId } = await created.json();
  const headers = { ...adminHeaders, 'X-Club-Id': String(clubId) };
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    for (let i = 0; i < 24; i++) {
      const player = await request.post('/api/players', { headers, data: { name: `Generation Player ${i}`, rating: 5 } });
      expect(player.ok()).toBe(true);
    }
    await page.goto('/');
    await page.evaluate(({ token, clubId }) => {
      localStorage.setItem('pb_auth_token', token);
      localStorage.setItem('pb_club_id', String(clubId));
    }, { token, clubId });
    await page.reload();
    await page.getByRole('link', { name: /Matchup/ }).click();
    await page.getByText('Variety', { exact: true }).click();
    await page.getByPlaceholder('Automatic').fill('4');
    await expect(page.getByText('24 players available', { exact: true })).toBeVisible();
    await page.getByText(/^(Generate|Generate Again|Regenerate)$/).click();
    await expect(page.getByText('No active session', { exact: true })).toBeVisible();
    await page.getByText('Skip', { exact: true }).click();
    await expect(page.getByText(/Max Variety.*4 courts.*16 playing.*8 sitting out/)).toBeVisible();
    expect(errors).toEqual([]);
    await page.evaluate(() => localStorage.setItem('pb_club_id', 'all'));
    await page.reload();
    await page.getByRole('link', { name: /Matchup/ }).click();
    await expect(page.getByText('Which club are you running?', { exact: true }).filter({ visible: true })).toBeVisible();
    // The club can be picked right here, without leaving the Matchup screen.
    await chooseClubInCard(page, clubName);
    await expect(page.getByText('24 players available', { exact: true })).toBeVisible();
    await expect(page.getByText('Which club are you running?', { exact: true })).not.toBeVisible();
    await page.getByText('Variety', { exact: true }).click();
    await page.getByPlaceholder('Automatic').fill('4');
    await page.getByText(/^(Generate|Generate Again|Regenerate)$/).click();
    await page.getByText('Skip', { exact: true }).click();
    await expect(page.getByText(/Max Variety.*4 courts.*16 playing.*8 sitting out/)).toBeVisible();
  } finally {
    expect((await request.delete(`/api/clubs/${clubId}`, { headers: adminHeaders })).ok()).toBe(true);
  }
});
