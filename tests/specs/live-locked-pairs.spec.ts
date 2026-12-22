import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { ADMIN_PASSWORD, ADMIN_USER } from '../helpers/config';

type Pair = [number, number];

function expectPairsKept(round: any, pairs: Pair[]) {
  expect(round.fixedPairIds).toEqual(pairs);
  expect(round.sittingOut).toHaveLength(2);
  for (const pair of pairs) {
    const teammates = round.courts.some((court: any) => [court.team1, court.team2].some(team => pair.every(id => team.some((p: any) => p.id === id))));
    const restingTogether = pair.every(id => round.sittingOut.some((p: any) => p.id === id));
    expect(teammates || restingTogether, `Pair ${pair} was split in round ${round.roundNumber}`).toBe(true);
  }
}

test('Matchup and Live share pairs in both directions, including navigation during save and 18-player sit-outs', async ({ request, page }) => {
  test.setTimeout(60000);
  const f = await fixture(request, 18);
  let releaseSave = () => {};
  try {
    await f.finish(await f.board());
    await f.finish(await f.board());
    await f.open(page);
    await page.getByRole('link', { name: /Matchup/ }).click();
    await page.getByText('Variety', { exact: true }).click();
    await page.getByRole('button', { name: 'Edit next-round locked pairs' }).click();
    await expect(page.getByRole('button', { name: `Pair 1 player 1: ${f.playerNames[0]}`, exact: true })).toBeVisible();
    await expect(page.getByText('+ Add locked pair', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Add next-round pair' }).click();
    await page.getByRole('textbox', { name: 'Search live players' }).fill(f.playerNames[2]);
    await page.getByRole('button', { name: `Select ${f.playerNames[2]}`, exact: true }).click();
    await page.getByRole('button', { name: 'Pair 2 player 2: Choose player', exact: true }).click();
    await page.getByRole('textbox', { name: 'Search live players' }).fill(f.playerNames[4]);
    const before = await f.board();
    const gate = new Promise<void>(resolve => { releaseSave = resolve; });
    let saving = false;
    await page.route('**/api/session-rounds/*/locked-pairs', async route => { saving = true; await gate; await route.continue(); });
    await page.getByRole('button', { name: `Select ${f.playerNames[4]}`, exact: true }).click();
    await expect.poll(() => saving).toBe(true);
    await page.getByRole('link', { name: /Live/ }).click();
    await page.getByRole('button', { name: 'Next matchup without recording results' }).click();
    expect((await f.board()).courts).toEqual(before.courts);
    releaseSave();
    await expect(page.getByText('Round 4', { exact: true })).toBeVisible();
    const pairs: Pair[] = [...f.initialPairs, [f.playerIds[2], f.playerIds[4]]];
    expectPairsKept(await f.board(), pairs);
    await page.unroute('**/api/session-rounds/*/locked-pairs');
    await page.getByRole('button', { name: 'Edit next-round locked pairs' }).click();
    await expect(page.getByRole('button', { name: `Pair 2 player 2: ${f.playerNames[4]}`, exact: true })).toBeVisible();
    await page.getByRole('button', { name: `Pair 2 player 2: ${f.playerNames[4]}`, exact: true }).click();
    await page.getByRole('textbox', { name: 'Search live players' }).fill(f.playerNames[5]);
    await page.getByRole('button', { name: `Select ${f.playerNames[5]}`, exact: true }).click();
    await expect.poll(async () => (await f.board()).fixedPairIds).toEqual([...f.initialPairs, [f.playerIds[2], f.playerIds[5]]]);
    await expect(page.getByRole('button', { name: 'Done editing pairs' })).toBeEnabled();
    await page.getByRole('link', { name: /Matchup/ }).click();
    await expect(page.getByRole('button', { name: `Pair 2 player 2: ${f.playerNames[5]}`, exact: true })).toBeVisible();
    const changed: Pair[] = [...f.initialPairs, [f.playerIds[2], f.playerIds[5]]];
    for (let i = 0; i < 8; i++) {
      await f.finish(await f.board());
      expectPairsKept(await f.board(), changed);
    }
    // Returning to either screen refreshes even after several rounds advanced.
    await page.getByRole('link', { name: /Live/ }).click();
    await page.getByRole('link', { name: /Matchup/ }).click();
    await expect(page.getByRole('button', { name: 'Remove pair 2', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'Remove pair 2', exact: true }).click();
    await expect.poll(async () => (await f.board()).fixedPairIds).toEqual(f.initialPairs);
    await page.getByRole('link', { name: /Live/ }).click();
    await expect(page.getByRole('button', { name: 'Remove pair 2', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Remove pair 1', exact: true }).click();
    await expect.poll(async () => (await f.board()).fixedPairIds).toEqual([]);
    await page.getByRole('link', { name: /Matchup/ }).click();
    await expect(page.getByRole('button', { name: 'Remove pair 1', exact: true })).toHaveCount(0);
    await page.reload();
    await page.getByRole('link', { name: /Matchup/ }).click();
    await expect(page.getByText('No locked pairs saved')).toBeVisible();
  } finally { releaseSave(); await f.cleanup(); }
});

test('Matchup save failure remains blocked after navigating to Live, then recovers by retry', async ({ request, page }) => {
  const f = await fixture(request, 4);
  try {
    await f.open(page);
    await page.getByRole('link', { name: /Matchup/ }).click();
    await page.getByText('Variety', { exact: true }).click();
    await page.getByRole('button', { name: 'Edit next-round locked pairs' }).click();
    // Force the refresh failure too; Firefox can satisfy an offline GET from cache.
    await page.route('**/api/sessions/active/round-board', route => route.abort('failed'));
    await page.context().setOffline(true);
    await page.getByRole('button', { name: 'Remove pair 1', exact: true }).click();
    await expect(page.getByText(/^Not saved:/)).toBeVisible();
    await expect(page.getByText('Could not refresh saved pairs. Your edits are retained; check your connection and retry.')).toBeVisible();
    await page.context().setOffline(false);
    await page.unroute('**/api/sessions/active/round-board');
    await page.getByRole('link', { name: /Live/ }).click();
    await page.getByRole('button', { name: 'Next matchup without recording results' }).click();
    await expect(page.getByText('Locked pair changes were not saved. Retry or discard them on the screen where you edited them before submitting results.')).toBeVisible();
    expect((await f.board()).submittedCourts).toBe(0);
    await page.getByRole('link', { name: /Matchup/ }).click();
    await page.getByRole('button', { name: 'Retry saving pairs' }).click();
    await expect(page.getByText('Locked pairs saved for the next automatically generated round.')).toBeVisible();
    await page.getByRole('link', { name: /Live/ }).click();
    await page.getByRole('button', { name: 'Next matchup without recording results' }).click();
    await expect(page.getByText('Round 2', { exact: true })).toBeVisible();
    expect((await f.board()).fixedPairIds).toEqual([]);
  } finally { await page.context().setOffline(false); await f.cleanup(); }
});

async function fixture(request: APIRequestContext, playerCount = 8, gameType = 'variety') {
  const login = await request.post('/api/auth/login', { data: { username: ADMIN_USER, password: ADMIN_PASSWORD } });
  expect(login.ok()).toBe(true);
  const { token } = await login.json();
  const adminHeaders = { Authorization: `Bearer ${token}` };
  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const created = await request.post('/api/clubs', { headers: adminHeaders, data: { name: `Locked Pair Test ${suffix}` } });
  expect(created.ok()).toBe(true);
  const { id: clubId } = await created.json();
  const headers = { ...adminHeaders, 'X-Club-Id': String(clubId) };
  const playerIds: number[] = [];
  const playerNames: string[] = [];
  for (let i = 0; i < playerCount; i++) {
    const name = `Lock_${suffix}_${String(i + 1).padStart(2, '0')}`;
    const player = await request.post('/api/players', { headers, data: { name, rating: 5 } });
    expect(player.ok()).toBe(true);
    playerIds.push((await player.json()).id);
    playerNames.push(name);
  }
  const session = await request.post('/api/sessions', { headers, data: { name: `Locked Pair Session ${suffix}` } });
  expect(session.ok()).toBe(true);
  const { id: sessionId } = await session.json();
  expect((await request.put(`/api/sessions/${sessionId}/activate`, { headers, data: {} })).ok()).toBe(true);
  const courtCount = Math.floor(playerCount / 4);
  const initialPairs: Pair[] = [[playerIds[0], playerIds[1]]];
  const published = await request.post(`/api/sessions/${sessionId}/rounds`, { headers, data: {
    courts: Array.from({ length: courtCount }, (_, i) => ({ courtNumber: i + 1, team1: playerIds.slice(i * 4, i * 4 + 2), team2: playerIds.slice(i * 4 + 2, i * 4 + 4) })),
    sittingOutIds: playerIds.slice(courtCount * 4), gameType, isRanked: false, autoGenerateNext: true,
    generationSettings: { activePlayerIds: playerIds, courtCount, sitOutCounts: {}, fixedPairIds: initialPairs },
  } });
  expect(published.ok(), await published.text()).toBe(true);
  const { round } = await published.json();
  const users: number[] = [];
  return {
    token, headers, adminHeaders, clubId, playerIds, playerNames, sessionId, round, initialPairs, users,
    async board() { const res = await request.get('/api/sessions/active/round-board', { headers }); expect(res.ok()).toBe(true); return (await res.json()).round; },
    async save(roundId: number, fixedPairIds: unknown, expectedFixedPairIds: unknown = initialPairs, customHeaders = headers) {
      return request.put(`/api/session-rounds/${roundId}/locked-pairs`, { headers: customHeaders, data: { fixedPairIds, expectedFixedPairIds } });
    },
    async finish(current: typeof round) {
      for (const court of current.courts) if (court.status !== 'submitted') {
        const result = await request.put(`/api/session-round-courts/${court.id}/score`, { headers, data: { team1Score: 11, team2Score: 7 } });
        expect(result.ok(), await result.text()).toBe(true);
      }
    },
    async open(page: Page) {
      await page.goto('/');
      await page.evaluate(({ token, clubId }) => { localStorage.setItem('pb_auth_token', token); localStorage.setItem('pb_club_id', String(clubId)); }, { token, clubId });
      await page.reload();
      await page.getByRole('link', { name: /Live/ }).click();
      await expect(page.getByRole('button', { name: 'Edit next-round locked pairs' })).toBeVisible();
    },
    async cleanup() {
      for (const id of users) expect((await request.delete(`/api/auth/users/${id}`, { headers: adminHeaders })).ok()).toBe(true);
      expect((await request.delete(`/api/clubs/${clubId}`, { headers: adminHeaders })).ok()).toBe(true);
    },
  };
}

test('live pairs: add after a submitted score, inherit on generation, remove and clear', async ({ request }) => {
  const f = await fixture(request);
  try {
    const added: Pair = [f.playerIds[2], f.playerIds[4]];
    const pairs = [...f.initialPairs, added];
    expect((await request.put(`/api/session-round-courts/${f.round.courts[0].id}/score`, { headers: f.headers, data: { team1Score: 11, team2Score: 6 } })).ok()).toBe(true);
    const before = await f.board();
    expect((await f.save(f.round.id, pairs)).ok()).toBe(true);
    const saved = await f.board();
    expect(saved.courts).toEqual(before.courts);
    expect(saved.sittingOut).toEqual(before.sittingOut);
    expect(saved.fixedPairIds).toEqual(pairs);
    await f.finish(saved);
    const next = await f.board();
    expect(next.roundNumber).toBe(2);
    expect(next.fixedPairIds).toEqual(pairs);
    for (const pair of pairs) expect(next.courts.some((court: any) => [court.team1, court.team2].some(team => pair.every(id => team.some((p: any) => p.id === id))))).toBe(true);
    expect((await f.save(next.id, [added], pairs)).ok()).toBe(true);
    await f.finish(await f.board());
    const third = await f.board();
    expect(third.fixedPairIds).toEqual([added]);
    expect((await f.save(third.id, [], [added])).ok()).toBe(true);
    await f.finish(await f.board());
    expect((await f.board()).fixedPairIds).toEqual([]);
    const history = await request.get(`/api/sessions/${f.sessionId}/matches`, { headers: f.headers });
    expect(await history.json()).toHaveLength(6);
  } finally { await f.cleanup(); }
});

test('live pairs adversity: invalid inputs, inactive roster, viewer and cross-club access, stale editors', async ({ request }) => {
  const f = await fixture(request);
  try {
    const [a, b, c] = f.playerIds;
    for (const invalid of [null, {}, 'pairs', [[a]], [[a, a]], [[a, b, c]], [[a, b], [a, c]], [[String(a), b]], [[1.5, b]], [[-1, b]], [[Number.MAX_SAFE_INTEGER + 1, b]], [[99999999, b]]]) {
      expect((await f.save(f.round.id, invalid)).status()).toBe(400);
    }
    expect((await f.save(f.round.id, [], null)).status()).toBe(400);
    const extra = await request.post('/api/players', { headers: f.headers, data: { name: `Outside_round_${f.clubId}`, rating: 5 } });
    const extraId = (await extra.json()).id;
    expect((await f.save(f.round.id, [[a, extraId]])).status()).toBe(400);
    expect((await f.save(f.round.id, [], f.initialPairs, { ...f.headers, 'X-Club-Id': '99999999' })).status()).toBeGreaterThanOrEqual(400);
    const username = `lock_viewer_${f.clubId}`;
    const user = await request.post('/api/auth/users', { headers: f.adminHeaders, data: { username, password: 'lockedpairtestpass', role: 'viewer', clubId: f.clubId } });
    expect(user.ok()).toBe(true);
    f.users.push((await user.json()).id);
    const login = await request.post('/api/auth/login', { data: { username, password: 'lockedpairtestpass' } });
    const viewerToken = (await login.json()).token;
    expect((await f.save(f.round.id, [], f.initialPairs, { ...f.headers, Authorization: `Bearer ${viewerToken}` })).status()).toBe(403);
    expect((await f.board()).fixedPairIds).toEqual(f.initialPairs);
    // Two coordinators save from the same snapshot: exactly one may win.
    const responses = await Promise.all([f.save(f.round.id, [[a, c]]), f.save(f.round.id, [])]);
    expect(responses.map(r => r.status()).sort()).toEqual([200, 409]);
    const winner = await f.board();
    expect(winner.courts).toEqual(f.round.courts);
    // Canonical comparison ignores pair orientation.
    const reversed = winner.fixedPairIds.map((pair: Pair) => [...pair].reverse());
    expect((await f.save(f.round.id, [], reversed)).ok()).toBe(true);
  } finally { await f.cleanup(); }
});

test('live pairs adversity: final-score race never edits a completed or already-generated round', async ({ request }) => {
  const f = await fixture(request, 4);
  try {
    const pairs: Pair[] = [[f.playerIds[0], f.playerIds[2]]];
    const [save, score] = await Promise.all([
      f.save(f.round.id, pairs),
      request.put(`/api/session-round-courts/${f.round.courts[0].id}/score`, { headers: f.headers, data: { team1Score: 11, team2Score: 8 } }),
    ]);
    expect(score.ok()).toBe(true);
    expect([200, 409]).toContain(save.status());
    const next = await f.board();
    expect(next.roundNumber).toBe(2);
    expect(next.fixedPairIds).toEqual(save.ok() ? pairs : f.initialPairs);
    expect((await f.save(f.round.id, [], next.fixedPairIds)).status()).toBe(409);
    expect((await f.board()).courts).toEqual(next.courts);
  } finally { await f.cleanup(); }
});

test('live pairs adversity: reject cancelled rounds and non-variety modes', async ({ request }) => {
  const f = await fixture(request, 4, 'skill');
  try {
    expect((await f.save(f.round.id, [])).status()).toBe(400);
    expect((await request.post(`/api/session-rounds/${f.round.id}/cancel`, { headers: f.headers, data: {} })).ok()).toBe(true);
    expect((await f.save(f.round.id, [])).status()).toBe(409);
  } finally { await f.cleanup(); }
});

test('live pairs UI: auto-save without Save or Regenerate, after several rounds, then edit and clear', async ({ request, page }) => {
  const f = await fixture(request, 16);
  try {
    await f.finish(await f.board());
    await f.finish(await f.board());
    await f.open(page);
    await page.getByRole('button', { name: 'Edit next-round locked pairs' }).click();
    await page.getByRole('button', { name: 'Add next-round pair' }).click();
    await expect(page.getByRole('button', { name: 'Save pairs for next round' })).toHaveCount(0);
    expect((await f.board()).fixedPairIds).toEqual(f.initialPairs);
    await page.getByRole('textbox', { name: 'Search live players' }).fill('Lock_');
    await expect(page.getByRole('button', { name: /^Select Lock_/ })).toHaveCount(10);
    await expect(page.getByText('Showing 10 of 14 matches. Refine your search.')).toBeVisible();
    await page.getByRole('textbox', { name: 'Search live players' }).fill(f.playerNames[2]);
    await page.getByRole('button', { name: `Select ${f.playerNames[2]}`, exact: true }).click();
    await page.getByRole('button', { name: 'Pair 2 player 2: Choose player', exact: true }).click();
    await page.getByRole('textbox', { name: 'Search live players' }).fill(f.playerNames[4]);
    await page.getByRole('button', { name: `Select ${f.playerNames[4]}`, exact: true }).click();
    await expect(page.getByText('Locked pairs saved for the next automatically generated round.')).toBeVisible();
    await page.getByRole('button', { name: 'Next matchup without recording results' }).click();
    await expect(page.getByText('Round 4', { exact: true })).toBeVisible();
    const next = await f.board();
    const added: Pair = [f.playerIds[2], f.playerIds[4]];
    expect(next.fixedPairIds).toEqual([...f.initialPairs, added]);
    expect(next.courts.some((court: any) => [court.team1, court.team2].some(team => added.every(id => team.some((p: any) => p.id === id))))).toBe(true);
    await page.reload();
    await page.getByRole('link', { name: /Live/ }).click();
    await page.getByRole('button', { name: 'Edit next-round locked pairs' }).click();
    await expect(page.getByRole('button', { name: `Pair 2 player 1: ${f.playerNames[2]}`, exact: true })).toBeVisible();
    // Changing an existing partner also saves immediately.
    await page.getByRole('button', { name: `Pair 2 player 2: ${f.playerNames[4]}`, exact: true }).click();
    await page.getByRole('textbox', { name: 'Search live players' }).fill(f.playerNames[5]);
    await page.getByRole('button', { name: `Select ${f.playerNames[5]}`, exact: true }).click();
    await expect.poll(async () => (await f.board()).fixedPairIds).toEqual([...f.initialPairs, [f.playerIds[2], f.playerIds[5]]]);
    await page.getByRole('button', { name: 'Remove pair 2', exact: true }).click();
    await expect.poll(async () => (await f.board()).fixedPairIds).toEqual(f.initialPairs);
    await page.getByRole('button', { name: 'Remove pair 1', exact: true }).click();
    await expect.poll(async () => (await f.board()).fixedPairIds).toEqual([]);
    await page.getByRole('button', { name: 'Done editing pairs' }).click();
    await expect(page.getByText('No locked pairs saved')).toBeVisible();
    expect((await f.board()).fixedPairIds).toEqual([]);
  } finally { await f.cleanup(); }
});

test('live pairs UI adversity: preserve draft on conflict and prevent saving to an advanced round', async ({ request, page }) => {
  const f = await fixture(request, 4);
  try {
    await f.open(page);
    await page.getByRole('button', { name: 'Edit next-round locked pairs' }).click();
    expect((await f.save(f.round.id, [])).ok()).toBe(true);
    await page.getByRole('button', { name: 'Remove pair 1', exact: true }).click();
    await expect(page.getByText('Not saved: Locked pairs were changed elsewhere. Refresh and review them before saving again.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retry saving pairs' })).toBeVisible();
    await page.getByRole('button', { name: 'Reload current pairs' }).click();
    await expect(page.getByRole('button', { name: 'Remove pair 1', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Add next-round pair' }).click();
    await f.finish(await f.board());
    await expect(page.getByText('The round advanced while you were editing. Reload current pairs before making more changes.')).toBeVisible({ timeout: 12000 });
    await expect(page.getByRole('button', { name: 'Add next-round pair' })).toBeDisabled();
    await page.getByRole('button', { name: 'Reload current pairs' }).click();
    await expect(page.getByRole('button', { name: 'Add next-round pair' })).toBeEnabled();
  } finally { await f.cleanup(); }
});

test('live pairs UI adversity: offline auto-save shows failure, blocks results, then retries without regeneration', async ({ request, page }) => {
  const f = await fixture(request, 4);
  try {
    await f.open(page);
    await page.getByRole('button', { name: 'Edit next-round locked pairs' }).click();
    await page.getByRole('button', { name: `Pair 1 player 2: ${f.playerNames[1]}`, exact: true }).click();
    await page.getByRole('textbox', { name: 'Search live players' }).fill(f.playerNames[2]);
    await page.context().setOffline(true);
    await page.getByRole('button', { name: `Select ${f.playerNames[2]}`, exact: true }).click();
    await expect(page.getByText(/^Not saved:/)).toBeVisible();
    await expect(page.getByText('Locked pairs saved for the next automatically generated round.')).toHaveCount(0);
    await page.context().setOffline(false);
    await page.getByRole('button', { name: 'Next matchup without recording results' }).click();
    await expect(page.getByText('Round 1', { exact: true })).toBeVisible();
    expect((await f.board()).fixedPairIds).toEqual(f.initialPairs);
    expect((await f.board()).submittedCourts).toBe(0);
    await page.getByRole('button', { name: 'Retry saving pairs' }).click();
    await expect(page.getByText('Locked pairs saved for the next automatically generated round.')).toBeVisible();
    await page.getByRole('button', { name: 'Next matchup without recording results' }).click();
    await expect(page.getByText('Round 2', { exact: true })).toBeVisible();
    expect((await f.board()).fixedPairIds).toEqual([[f.playerIds[0], f.playerIds[2]]]);
  } finally { await page.context().setOffline(false); await f.cleanup(); }
});
