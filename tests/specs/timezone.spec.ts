import { test, expect } from '@playwright/test';
import { loginAsAdmin } from '../helpers/auth';

test.use({ timezoneId: 'Australia/Sydney' });

test.describe('Browser timezone display', () => {
  test('SQLite timestamps are displayed in the browser timezone', async ({ page }) => {
    await page.route('**/api/matches/details**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            matchId: 9001,
            team1Score: 11,
            team2Score: 8,
            playedAt: '2026-04-28 00:30:00',
            sessionId: null,
            sessionName: null,
            courtNumber: null,
            isRanked: 0,
            gameType: 'skill',
            team1Players: [
              { playerId: 1, playerName: 'Time Zone A', ratingBefore: null, ratingDelta: 0 },
              { playerId: 2, playerName: 'Time Zone B', ratingBefore: null, ratingDelta: 0 },
            ],
            team2Players: [
              { playerId: 3, playerName: 'Time Zone C', ratingBefore: null, ratingDelta: 0 },
              { playerId: 4, playerName: 'Time Zone D', ratingBefore: null, ratingDelta: 0 },
            ],
          },
        ]),
      });
    });

    await loginAsAdmin(page);
    await page.getByRole('link', { name: /More/ }).click();
    await page.getByText('Match History', { exact: true }).click();

    const expectedSydneyDisplay = await page.evaluate(() => {
      const date = new Date('2026-04-28T00:30:00Z');
      return `${date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })} ${date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
    });

    await expect(page.getByText(expectedSydneyDisplay, { exact: true })).toBeVisible();
    await expect(page.getByText('Time Zone A')).toBeVisible();
  });
});
