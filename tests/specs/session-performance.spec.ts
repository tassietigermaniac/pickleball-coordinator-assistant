import { test, expect } from '@playwright/test';
import { ADMIN_USER, ADMIN_PASSWORD } from '../helpers/config';

test('session performance includes unranked games, ties and mixed ranked results', async ({ request, page }) => {
  const auth = await request.post('/api/auth/login', { data: { username: ADMIN_USER, password: ADMIN_PASSWORD } });
  expect(auth.ok()).toBe(true);
  const { token } = await auth.json();
  const adminHeaders = { Authorization: `Bearer ${token}` };
  const created = await request.post('/api/clubs', { headers: adminHeaders, data: { name: `Session Performance Test ${Date.now()}` } });
  expect(created.ok()).toBe(true);
  const { id: clubId } = await created.json();
  const headers = { ...adminHeaders, 'X-Club-Id': String(clubId) };
  try {
    const ids: number[] = [];
    for (let i = 0; i < 4; i++) {
      const response = await request.post('/api/players', { headers, data: { name: `Performance Player ${i}`, rating: 5 } });
      expect(response.ok()).toBe(true);
      ids.push((await response.json()).id);
    }
    const session = await request.post('/api/sessions', { headers, data: { name: 'Performance test session' } });
    expect(session.ok()).toBe(true);
    const { id: sessionId } = await session.json();
    const stats = async () => {
      const response = await request.get(`/api/sessions/${sessionId}/stats`, { headers });
      expect(response.ok()).toBe(true);
      return response.json();
    };
    expect(await stats()).toEqual([]);
    const record = async (a: number, b: number, ranked: boolean) => {
      const response = await request.post('/api/matches', { headers, data: {
        sessionId, courtNumber: 1, gameType: 'variety', isRanked: ranked,
        team1Score: a, team2Score: b,
        team1: ids.slice(0, 2).map(playerId => ({ playerId, ratingDelta: 99 })),
        team2: ids.slice(2).map(playerId => ({ playerId, ratingDelta: -99 })),
      } });
      expect(response.ok()).toBe(true);
      return (await response.json()).id;
    };
    const unrankedId = await record(11, 6, false);
    let result = await stats();
    expect(result).toHaveLength(4);
    expect(result.find((s: any) => s.playerId === ids[0])).toMatchObject({ wins: 1, losses: 0, pointsWon: 11, pointsLost: 6, totalRatingDelta: 0 });
    expect(result.find((s: any) => s.playerId === ids[2])).toMatchObject({ wins: 0, losses: 1, pointsWon: 6, pointsLost: 11, totalRatingDelta: 0 });
    const lifetime = await request.get('/api/players', { headers });
    for (const player of await lifetime.json()) expect(player).toMatchObject({ rating: 5, wins: 0, losses: 0, pointsWon: 0, pointsLost: 0 });

    await page.goto('/');
    await page.evaluate(({ token, clubId }) => {
      localStorage.setItem('pb_auth_token', token);
      localStorage.setItem('pb_club_id', String(clubId));
    }, { token, clubId });
    await page.reload();
    await page.getByRole('link', { name: /Sessions/ }).click();
    await page.getByText('Performance test session', { exact: true }).filter({ visible: true }).click();
    await expect(page.getByText('Player Performance', { exact: true })).toBeVisible();
    await expect(page.getByText('No matches recorded in this session yet.', { exact: true })).toHaveCount(0);
    const rows = page.getByTestId(/^session-stat-/);
    await expect(rows).toHaveCount(4);
    await expect(page.getByTestId(`session-stat-${ids[0]}`)).toHaveText(/Performance Player 0.*1.*0.*11.*6.*65%/);
    const order = async () => rows.evaluateAll(elements => elements.map(element => Number(element.getAttribute('data-testid')!.replace('session-stat-', ''))));
    for (const [label, first, second] of [
      ['Player', ids, [...ids].reverse()],
      ['Wins', ids, [ids[2], ids[3], ids[0], ids[1]]],
      ['Losses', [ids[2], ids[3], ids[0], ids[1]], ids],
      ['Points Won', ids, [ids[2], ids[3], ids[0], ids[1]]],
      ['Points Lost', [ids[2], ids[3], ids[0], ids[1]], ids],
      ['Pt Win %', ids, [ids[2], ids[3], ids[0], ids[1]]],
    ] as const) {
      await page.getByRole('button', { name: `Sort by ${label}`, exact: true }).click();
      expect(await order()).toEqual(first);
      await page.getByRole('button', { name: `Sort by ${label}`, exact: true }).click();
      expect(await order()).toEqual(second);
    }

    await record(9, 9, false);
    await record(6, 11, true);
    result = await stats();
    const first = result.find((s: any) => s.playerId === ids[0]);
    expect(first).toMatchObject({ wins: 1, losses: 1, pointsWon: 26, pointsLost: 26 });
    expect(first.totalRatingDelta).toBeCloseTo(-0.09, 2);
    expect((await request.put(`/api/matches/${unrankedId}`, { headers, data: { team1Score: 5, team2Score: 11 } })).ok()).toBe(true);
    expect((await stats()).find((s: any) => s.playerId === ids[0])).toMatchObject({ wins: 0, losses: 2, pointsWon: 20, pointsLost: 31 });
    expect((await request.delete(`/api/matches/${unrankedId}`, { headers })).ok()).toBe(true);
    expect((await stats()).find((s: any) => s.playerId === ids[0])).toMatchObject({ wins: 0, losses: 1, pointsWon: 15, pointsLost: 20 });
    await page.getByText('← Back to Sessions', { exact: true }).click();
    await page.getByTestId(`delete-session-${sessionId}`).click();
    await page.getByTestId(`cancel-delete-session-${sessionId}`).click();
    await expect(page.getByTestId(`delete-session-${sessionId}`)).toBeVisible();
    await page.route(`**/api/sessions/${sessionId}`, route => route.request().method() === 'DELETE'
      ? route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'Cancel or complete the open live round before deleting this session.' }) })
      : route.continue());
    await page.getByTestId(`delete-session-${sessionId}`).click();
    await page.getByTestId(`confirm-delete-session-${sessionId}`).click();
    await expect(page.getByText(/Cancel or complete the open live round before deleting this session/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Review open round', exact: true })).toBeVisible();
    await expect(page.getByTestId(`confirm-delete-session-${sessionId}`)).toBeVisible();
    await page.unroute(`**/api/sessions/${sessionId}`);
    await page.getByTestId(`confirm-delete-session-${sessionId}`).click();
    await expect(page.getByText('Deleted session "Performance test session".', { exact: true })).toBeVisible();
    await expect(page.getByTestId(`delete-session-${sessionId}`)).toHaveCount(0);
  } finally {
    expect((await request.delete(`/api/clubs/${clubId}`, { headers: adminHeaders })).ok()).toBe(true);
  }
});
