import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { ADMIN_PASSWORD, ADMIN_USER } from '../helpers/config';
import { gotoSessionPlayers } from '../helpers/sessionPlayers';

async function fixture(request: APIRequestContext, gameType = 'variety', manual = false) {
  const login = await request.post('/api/auth/login', { data: { username: ADMIN_USER, password: ADMIN_PASSWORD } });
  expect(login.ok()).toBe(true);
  const { token } = await login.json();
  const adminHeaders = { Authorization: `Bearer ${token}` };
  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const club = await request.post('/api/clubs', { headers: adminHeaders, data: { name: `Participation Test ${suffix}` } });
  expect(club.ok()).toBe(true);
  const { id: clubId } = await club.json();
  const headers = { ...adminHeaders, 'X-Club-Id': String(clubId) };
  const users: number[] = [];
  try {
    const ids: number[] = [];
    const names: string[] = [];
    for (let i = 0; i < 10; i++) {
      const name = `Roster_${suffix}_${i}`;
      const player = await request.post('/api/players', { headers, data: { name, rating: 5 } });
      expect(player.ok()).toBe(true);
      ids.push((await player.json()).id);
      names.push(name);
    }
    const created = await request.post('/api/sessions', { headers, data: { name: `Participation ${suffix}` } });
    expect(created.ok()).toBe(true);
    const { id: sessionId } = await created.json();
    expect((await request.put(`/api/sessions/${sessionId}/activate`, { headers, data: {} })).ok()).toBe(true);
    const payload = {
      courts: [0, 1].flatMap(i => (gameType === 'intercourt' ? [[0, 1, 2, 3], [0, 2, 1, 3], [0, 3, 1, 2]] : [[0, 1, 2, 3]])
        .map((order, index) => ({ courtNumber: i + 1, matchupNumber: index + 1, team1: order.slice(0, 2).map(n => ids[i * 4 + n]), team2: order.slice(2).map(n => ids[i * 4 + n]) }))),
      sittingOutIds: [ids[8]], gameType, isRanked: false, autoGenerateNext: true,
      generationSettings: { activePlayerIds: ids.slice(0, 9), courtCount: 2, sitOutCounts: { [ids[0]]: 3, [ids[8]]: 2 }, fixedPairIds: [[ids[0], ids[1]]], ratingSitOutMode: manual ? 'manual' : 'auto', intercourtGroupSize: 4 },
    };
    const published = await request.post(`/api/sessions/${sessionId}/rounds`, { headers, data: payload });
    expect(published.ok(), await published.text()).toBe(true);
    const { round } = await published.json();
    return {
      ids, names, headers, adminHeaders, clubId, token, users, sessionId, round, payload,
      async roster() { const res = await request.get(`/api/sessions/${sessionId}/players`, { headers }); expect(res.ok()).toBe(true); return res.json(); },
      async save(playerIds: number[]) { const res = await request.put(`/api/sessions/${sessionId}/players`, { headers, data: { playerIds } }); expect(res.ok(), await res.text()).toBe(true); },
      async board() { const res = await request.get('/api/sessions/active/round-board', { headers }); expect(res.ok()).toBe(true); return res.json(); },
      async finish(current: any) {
        for (const court of current.courts) if (court.status !== 'submitted') {
          const res = await request.put(`/api/session-round-courts/${court.id}/score`, { headers, data: { team1Score: 11, team2Score: 7 } });
          expect(res.ok(), await res.text()).toBe(true);
        }
      },
      async open(page: Page) {
        await page.goto('/');
        await page.evaluate(({ token, clubId }) => { localStorage.setItem('pb_auth_token', token); localStorage.setItem('pb_club_id', String(clubId)); }, { token, clubId });
        await page.reload();
        await gotoSessionPlayers(page);
        await expect(page.getByRole('checkbox', { name: `Include ${names[0]} in session`, exact: true })).toBeEnabled();
      },
      async cleanup() {
        for (const id of users) expect((await request.delete(`/api/auth/users/${id}`, { headers: adminHeaders })).ok()).toBe(true);
        expect((await request.delete(`/api/clubs/${clubId}`, { headers: adminHeaders })).ok()).toBe(true);
      },
    };
  } catch (err) {
    await request.delete(`/api/clubs/${clubId}`, { headers: adminHeaders });
    throw err;
  }
}

function participants(round: any): number[] {
  return [...new Set<number>([...round.courts.flatMap((c: any) => [...c.team1, ...c.team2].map(p => p.id)), ...round.sittingOut.map((p: any) => p.id)])].sort((a, b) => a - b);
}

for (const mode of ['skill', 'variety', 'development', 'rating', 'intercourt']) {
  test(`participation: ${mode} next round uses edited players and preserves history`, async ({ request }) => {
    const f = await fixture(request, mode);
    try {
      const first = f.round.courts[0];
      expect((await request.put(`/api/session-round-courts/${first.id}/score`, { headers: f.headers, data: { team1Score: 11, team2Score: 5 } })).ok()).toBe(true);
      const before = (await f.board()).round;
      const selected = f.ids.slice(1); // Remove an injured player and add the late arrival.
      await f.save(selected);
      const edited = (await f.board()).round;
      expect(edited.courts).toEqual(before.courts);
      expect(edited.sittingOut).toEqual(before.sittingOut);
      expect((await f.roster()).sitOutCounts).toEqual({ [f.ids[0]]: 3, [f.ids[8]]: 3 });
      await f.finish(edited);
      const next = (await f.board()).round;
      expect(next.roundNumber).toBe(2);
      expect(participants(next)).toEqual(selected.sort((a, b) => a - b));
      if (mode === 'variety') expect(next.fixedPairIds).toEqual([]);
      const counts = (await f.roster()).sitOutCounts;
      await f.save(f.ids); // Returning players retain their earlier sit-outs.
      expect((await f.roster()).sitOutCounts).toEqual(counts);
      expect(counts[f.ids[0]]).toBe(3);
      await f.finish(next);
      expect(participants((await f.board()).round)).toEqual(f.ids);
      await f.save(f.ids.slice(0, 4));
      await f.finish((await f.board()).round);
      expect(new Set((await f.board()).round.courts.map((c: any) => c.courtNumber)).size).toBe(1);
      await f.save(f.ids);
      await f.finish((await f.board()).round);
      const restored = (await f.board()).round;
      expect(participants(restored)).toEqual(f.ids);
      expect(new Set(restored.courts.map((c: any) => c.courtNumber)).size).toBe(2);
    } finally { await f.cleanup(); }
  });
}

test('participation: completed manual Rating round accepts roster changes and empty participation', async ({ request }) => {
  const f = await fixture(request, 'rating', true);
  try {
    await f.finish(f.round);
    await f.save(f.ids.slice(2));
    const board = await f.board();
    expect(board.ratingNext.activePlayers.map((p: any) => p.id).sort((a: number, b: number) => a - b)).toEqual(f.ids.slice(2));
    expect(board.ratingNext.requiredSitOutCount).toBe(0);
    const generated = await request.post(`/api/session-rounds/${f.round.id}/rating-next`, { headers: f.headers, data: { sitOutIds: [] } });
    expect(generated.ok(), await generated.text()).toBe(true);
    const next = (await f.board()).round;
    expect(participants(next)).toEqual(f.ids.slice(2));
    await f.save(f.ids.slice(0, 4));
    await f.finish(next);
    expect((await request.post(`/api/session-rounds/${next.id}/rating-next`, { headers: f.headers, data: { sitOutIds: [] } })).ok()).toBe(true);
    const reduced = (await f.board()).round;
    expect(reduced.courts).toHaveLength(1);
    await f.save(f.ids);
    await f.finish(reduced);
    expect((await f.board()).ratingNext.requiredSitOutCount).toBe(2);
    expect((await request.post(`/api/session-rounds/${reduced.id}/rating-next`, { headers: f.headers, data: { sitOutIds: f.ids.slice(8) } })).ok()).toBe(true);
    const restored = (await f.board()).round;
    expect(restored.courts).toHaveLength(2);
    await f.save([]);
    expect((await f.roster()).playerIds).toEqual([]);
    await f.finish(restored);
    expect((await f.board()).status).not.toBe('open');
  } finally { await f.cleanup(); }
});

test('participation: Session players saves rapid edits, reloads and preserves published courts', async ({ request, page }) => {
  const f = await fixture(request);
  try {
    await f.open(page);
    const checkbox = (i: number) => page.getByRole('checkbox', { name: `Include ${f.names[i]} in session`, exact: true });
    await expect(checkbox(9)).not.toBeChecked();
    await checkbox(0).click();
    await checkbox(1).click();
    await checkbox(9).click();
    await expect.poll(async () => (await f.roster()).playerIds.sort((a: number, b: number) => a - b)).toEqual(f.ids.slice(2));
    expect((await f.board()).round.courts).toEqual(f.round.courts);
    await page.reload();
    await gotoSessionPlayers(page);
    await expect(checkbox(0)).not.toBeChecked();
    await expect(checkbox(9)).toBeChecked();
    await page.getByRole('link', { name: /Live/ }).click();
    await page.getByRole('button', { name: 'Next matchup without recording results' }).click();
    await expect(page.getByText('Round 2', { exact: true })).toBeVisible();
    expect(participants((await f.board()).round)).toEqual(f.ids.slice(2));
    expect((await f.roster()).sitOutCounts[f.ids[0]]).toBe(3);
  } finally { await f.cleanup(); }
});

test('participation: failed save blocks scoring until retry', async ({ request, page }) => {
  const f = await fixture(request);
  try {
    await f.open(page);
    await page.route(`**/api/sessions/${f.sessionId}/players`, route => route.request().method() === 'PUT' ? route.abort('failed') : route.continue());
    await page.getByRole('checkbox', { name: `Include ${f.names[0]} in session`, exact: true }).click();
    await expect(page.getByRole('button', { name: 'Retry saving session players' })).toBeVisible();
    await page.getByRole('link', { name: /Live/ }).click();
    await page.getByRole('button', { name: 'Next matchup without recording results' }).click();
    await expect(page.getByText('Player changes were not saved. Return to Session players (Games or Live › Manage players) and retry saving before continuing.')).toBeVisible();
    expect((await f.board()).round.submittedCourts).toBe(0);
    await page.unroute(`**/api/sessions/${f.sessionId}/players`);
    await gotoSessionPlayers(page);
    await page.getByRole('button', { name: 'Retry saving session players' }).click();
    await expect.poll(async () => (await f.roster()).playerIds.includes(f.ids[0])).toBe(false);
    await page.getByRole('link', { name: /Live/ }).click();
    await page.getByRole('button', { name: 'Next matchup without recording results' }).click();
    await expect(page.getByText('Round 2', { exact: true })).toBeVisible();
    expect(participants((await f.board()).round)).not.toContain(f.ids[0]);
  } finally { await f.cleanup(); }
});

test('participation: changed roster clears prebuilt queues and fewer than four players stops automatic rounds', async ({ request }) => {
  const f = await fixture(request);
  try {
    const queued = await request.post(`/api/sessions/${f.sessionId}/queued-rounds`, { headers: f.headers, data: f.payload });
    expect(queued.ok(), await queued.text()).toBe(true);
    const queue = async () => (await request.get(`/api/sessions/${f.sessionId}/queued-rounds`, { headers: f.headers })).json();
    await f.save(f.ids.slice(0, 9));
    expect((await queue()).filter((round: any) => round.status === 'queued')).toHaveLength(1);
    await f.save(f.ids.slice(0, 3));
    expect((await queue()).filter((round: any) => round.status === 'queued')).toHaveLength(0);
    await f.finish(f.round);
    const board = await f.board();
    expect(board.status).not.toBe('open');
    expect((await f.roster()).sitOutCounts[f.ids[0]]).toBe(3);
    expect((await f.roster()).sitOutCounts[f.ids[8]]).toBe(3);
  } finally { await f.cleanup(); }
});

test('participation: navigating to score waits for a delayed roster save', async ({ request, page }) => {
  const f = await fixture(request);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  try {
    await f.open(page);
    await page.route(`**/api/sessions/${f.sessionId}/players`, async route => {
      if (route.request().method() === 'PUT') { entered(); await gate; }
      await route.continue();
    });
    await page.getByRole('checkbox', { name: `Include ${f.names[0]} in session`, exact: true }).click();
    await started;
    await page.getByRole('link', { name: /Live/ }).click();
    await page.getByRole('button', { name: 'Next matchup without recording results' }).click();
    expect((await f.board()).round.submittedCourts).toBe(0);
    release();
    await expect(page.getByText('Round 2', { exact: true })).toBeVisible();
    expect(participants((await f.board()).round)).not.toContain(f.ids[0]);
  } finally { release(); await f.cleanup(); }
});

test('participation: manual generation refreshes another coordinators roster changes', async ({ request, page }) => {
  const f = await fixture(request, 'skill');
  try {
    expect((await request.put(`/api/session-rounds/${f.round.id}/auto-generate`, { headers: f.headers, data: { autoGenerateNext: false } })).ok()).toBe(true);
    await f.finish(f.round);
    await f.open(page);
    await page.getByRole('link', { name: /Matchup/ }).click();
    await expect(page.getByText('9 players available', { exact: true })).toBeVisible();
    await f.save(f.ids.slice(2));
    await page.getByText('Generate', { exact: true }).click();
    await expect(page.getByText('8 players available', { exact: true })).toBeVisible();
    await expect(page.getByText('Matchups need regeneration', { exact: true })).toHaveCount(0);
    await page.getByText('Publish Round for Player Scores', { exact: true }).click();
    await expect(page.getByText('Round 2', { exact: true })).toBeVisible();
    expect(participants((await f.board()).round)).toEqual(f.ids.slice(2));
    expect((await f.roster()).sitOutCounts[f.ids[0]]).toBe(3);
  } finally { await f.cleanup(); }
});

test('adversity: malformed rosters are rejected atomically', async ({ request }) => {
  const f = await fixture(request);
  try {
    const before = await f.roster();
    for (const playerIds of [null, {}, 'players', [null], [true], [[f.ids[0]]], [{ id: f.ids[0] }], [-1], [0], [1.5], [Number.MAX_SAFE_INTEGER + 1], [f.ids[0], 99999999]]) {
      const res = await request.put(`/api/sessions/${f.sessionId}/players`, { headers: f.headers, data: { playerIds } });
      expect(res.status(), JSON.stringify(playerIds)).toBe(400);
      expect(await f.roster()).toEqual(before);
      expect((await f.board()).round.courts).toEqual(f.round.courts);
    }
    await f.save([f.ids[0], f.ids[0], ...f.ids.slice(1, 9)]);
    expect((await f.roster()).playerIds).toHaveLength(9);
  } finally { await f.cleanup(); }
});

test('adversity: viewers, unauthenticated requests and other clubs cannot edit participation', async ({ request }) => {
  const f = await fixture(request);
  const other = await fixture(request);
  try {
    const before = await f.roster();
    const created = await request.post('/api/auth/users', { headers: f.adminHeaders, data: { username: `roster_viewer_${f.clubId}`, password: 'roster-test-password', role: 'viewer', clubId: f.clubId } });
    expect(created.ok()).toBe(true);
    f.users.push((await created.json()).id);
    const login = await request.post('/api/auth/login', { data: { username: `roster_viewer_${f.clubId}`, password: 'roster-test-password' } });
    const viewer = (await login.json()).token;
    const path = `/api/sessions/${f.sessionId}/players`;
    expect((await request.put(path, { data: { playerIds: [] } })).status()).toBe(401);
    expect((await request.put(path, { headers: { ...f.headers, Authorization: `Bearer ${viewer}` }, data: { playerIds: [] } })).status()).toBe(403);
    expect((await request.put(path, { headers: other.headers, data: { playerIds: [] } })).status()).toBe(404);
    expect((await request.put(path, { headers: f.headers, data: { playerIds: [...f.ids, other.ids[0]] } })).status()).toBe(400);
    expect(await f.roster()).toEqual(before);
  } finally { await f.cleanup(); await other.cleanup(); }
});

test('adversity: repeated departures and returns preserve every sit-out across 24 rounds', async ({ request }) => {
  const f = await fixture(request);
  try {
    let round = f.round;
    const expectedCounts: Record<number, number> = { [f.ids[0]]: 3, [f.ids[8]]: 2 };
    for (let index = 0; index < 24; index++) {
      for (const player of round.sittingOut) expectedCounts[player.id] = (expectedCounts[player.id] ?? 0) + 1;
      const size = [4, 5, 7, 8, 9, 10][index % 6];
      const rotation = index % f.ids.length;
      const selected = [...f.ids.slice(rotation), ...f.ids.slice(0, rotation)].slice(0, size);
      await f.save(selected);
      expect((await f.roster()).sitOutCounts).toEqual(expectedCounts);
      await f.finish(round);
      round = (await f.board()).round;
      expect(round.roundNumber).toBe(index + 2);
      expect(participants(round)).toEqual(selected.sort((a, b) => a - b));
      const playingIds = round.courts.flatMap((court: any) => [...court.team1, ...court.team2].map(p => p.id));
      expect(new Set(playingIds).size).toBe(playingIds.length);
      expect(round.courts).toHaveLength(Math.min(2, Math.floor(size / 4)));
    }
  } finally { await f.cleanup(); }
});

test('adversity: two open player editors do not restore someone removed by the other', async ({ request, page, context }) => {
  const f = await fixture(request);
  const second = await context.newPage();
  try {
    await f.open(page);
    await f.open(second);
    await page.getByRole('checkbox', { name: `Include ${f.names[0]} in session`, exact: true }).click();
    await expect.poll(async () => (await f.roster()).playerIds.includes(f.ids[0])).toBe(false);
    await second.getByRole('checkbox', { name: `Include ${f.names[1]} in session`, exact: true }).click();
    await expect.poll(async () => (await f.roster()).playerIds.sort((a: number, b: number) => a - b)).toEqual(f.ids.slice(2, 9));
    await f.finish((await f.board()).round);
    expect(participants((await f.board()).round)).toEqual(f.ids.slice(2, 9));
  } finally { await second.close(); await f.cleanup(); }
});

test('adversity: a new player added during a published session joins the next round', async ({ request, page }) => {
  const f = await fixture(request);
  let releaseSave = () => {};
  const saveGate = new Promise<void>(resolve => { releaseSave = resolve; });
  try {
    await f.open(page);
    await page.route(`**/api/sessions/${f.sessionId}/players`, async route => {
      if (route.request().method() === 'PUT') await saveGate;
      await route.continue();
    });
    const name = `Late_arrival_${f.clubId}`;
    const search = page.getByLabel('Find a player');
    await search.fill(name);
    await page.getByRole('button', { name: `+ Add new player "${name}"` }).click();
    await page.getByRole('button', { name: 'Add and mark playing' }).click();
    const check = page.getByRole('checkbox', { name: `Include ${name} in session`, exact: true });
    await expect(check).toBeChecked();
    // The list refreshes before roster persistence finishes. A second entry
    // must not be erased by the first add's late form reset.
    await expect(search).not.toBeEditable();
    releaseSave();
    await expect(search).toBeEditable();
    const secondName = `${name}_second`;
    await search.fill(secondName);
    await page.getByRole('button', { name: `+ Add new player "${secondName}"` }).click();
    await page.getByRole('button', { name: 'Add and mark playing' }).click();
    await expect.poll(async () => (await f.roster()).players.some((player: any) => player.name === secondName)).toBe(true);
    await expect.poll(async () => (await f.roster()).players.some((player: any) => player.name === name)).toBe(true);
    await f.finish((await f.board()).round);
    expect((await f.roster()).players.some((player: any) => player.name === name)).toBe(true);
  } finally { releaseSave(); await f.cleanup(); }
});

test('adversity: edits while inactive survive reactivation without losing sit-outs', async ({ request }) => {
  const f = await fixture(request);
  try {
    expect((await request.delete('/api/sessions/active', { headers: f.headers })).ok()).toBe(true);
    await f.save(f.ids.slice(1, 9));
    expect((await request.put(`/api/sessions/${f.sessionId}/activate`, { headers: f.headers })).ok()).toBe(true);
    expect((await f.roster()).playerIds).toEqual(f.ids.slice(1, 9));
    expect((await f.roster()).sitOutCounts[f.ids[0]]).toBe(3);
    await f.finish((await f.board()).round);
    expect(participants((await f.board()).round)).toEqual(f.ids.slice(1, 9));
  } finally { await f.cleanup(); }
});

test('adversity: roster and final score race never corrupts published courts or loses changes', async ({ request }) => {
  const f = await fixture(request);
  try {
    for (let iteration = 0; iteration < 8; iteration++) {
      const before = (await f.board()).round;
      const selected = iteration % 2 ? f.ids.slice(0, 9) : f.ids.slice(1, 10);
      await Promise.all([f.finish(before), f.save(selected)]);
      expect((await f.roster()).playerIds.sort((a: number, b: number) => a - b)).toEqual([...selected].sort((a, b) => a - b));
      const current = (await f.board()).round;
      expect(current.roundNumber).toBe(before.roundNumber + 1);
      expect(new Set(participants(current)).size).toBe(participants(current).length);
      await f.finish(current);
      expect(participants((await f.board()).round)).toEqual([...selected].sort((a, b) => a - b));
    }
  } finally { await f.cleanup(); }
});

test('adversity: concurrent coordinator edits and repeated requests merge only intended changes', async ({ request }) => {
  const f = await fixture(request);
  try {
    const coordinatorHeaders: Record<string, string>[] = [];
    for (let i = 0; i < 2; i++) {
      const username = `roster_coord_${f.clubId}_${i}`;
      const user = await request.post('/api/auth/users', { headers: f.adminHeaders, data: { username, password: 'roster-test-password', role: 'coordinator', clubId: f.clubId } });
      expect(user.ok()).toBe(true);
      f.users.push((await user.json()).id);
      const login = await request.post('/api/auth/login', { data: { username, password: 'roster-test-password' } });
      expect(login.ok()).toBe(true);
      coordinatorHeaders.push({ Authorization: `Bearer ${(await login.json()).token}`, 'X-Club-Id': String(f.clubId) });
    }
    const previousPlayerIds = f.ids.slice(0, 9);
    const edits = [previousPlayerIds.filter(id => id !== f.ids[0]), [...previousPlayerIds.filter(id => id !== f.ids[1]), f.ids[9]]];
    const responses = await Promise.all(edits.map((playerIds, i) => request.put(`/api/sessions/${f.sessionId}/players`, { headers: coordinatorHeaders[i], data: { playerIds, previousPlayerIds } })));
    for (const res of responses) expect(res.ok(), await res.text()).toBe(true);
    expect((await f.roster()).playerIds).toEqual(f.ids.slice(2));
    const retry = await request.put(`/api/sessions/${f.sessionId}/players`, { headers: coordinatorHeaders[0], data: { playerIds: edits[0], previousPlayerIds } });
    expect(retry.ok()).toBe(true);
    expect((await f.roster()).playerIds).toEqual(f.ids.slice(2));
    expect((await f.roster()).sitOutCounts).toEqual({ [f.ids[0]]: 3, [f.ids[8]]: 3 });
  } finally { await f.cleanup(); }
});

test('adversity: failed roster draft stays with its session when switching away and back', async ({ request, page }) => {
  const f = await fixture(request);
  try {
    await f.open(page);
    await page.route(`**/api/sessions/${f.sessionId}/players`, route => route.request().method() === 'PUT' ? route.abort('failed') : route.continue());
    const first = page.getByRole('checkbox', { name: `Include ${f.names[0]} in session`, exact: true });
    await first.click();
    await expect(page.getByRole('button', { name: 'Retry saving session players' })).toBeVisible();
    const second = await request.post('/api/sessions', { headers: f.headers, data: { name: `Other roster ${f.clubId}` } });
    const secondId = (await second.json()).id;
    expect((await request.put(`/api/sessions/${secondId}/activate`, { headers: f.headers })).ok()).toBe(true);
    expect((await request.post(`/api/sessions/${secondId}/rounds`, { headers: f.headers, data: f.payload })).ok()).toBe(true);
    await page.getByRole('link', { name: /Live/ }).click();
    await gotoSessionPlayers(page);
    await expect(first).toBeChecked();
    await expect(page.getByRole('button', { name: 'Retry saving session players' })).toHaveCount(0);
    expect((await request.put(`/api/sessions/${f.sessionId}/activate`, { headers: f.headers })).ok()).toBe(true);
    await page.getByRole('link', { name: /Live/ }).click();
    await gotoSessionPlayers(page);
    await expect(first).not.toBeChecked();
    await page.unroute(`**/api/sessions/${f.sessionId}/players`);
    await page.getByRole('button', { name: 'Retry saving session players' }).click();
    await expect.poll(async () => (await f.roster()).playerIds.includes(f.ids[0])).toBe(false);
    const secondRoster = await request.get(`/api/sessions/${secondId}/players`, { headers: f.headers });
    expect((await secondRoster.json()).playerIds).toContain(f.ids[0]);
  } finally { await f.cleanup(); }
});

test('adversity: cancelling a published round preserves roster edits and prior sit-outs', async ({ request }) => {
  const f = await fixture(request);
  try {
    await f.finish(f.round);
    const round = (await f.board()).round;
    const before = { ...(await f.roster()).sitOutCounts };
    for (const player of round.sittingOut) before[player.id]--;
    await f.save(f.ids.slice(1));
    expect((await request.post(`/api/session-rounds/${round.id}/cancel`, { headers: f.headers })).ok()).toBe(true);
    const roster = await f.roster();
    expect(roster.playerIds).toEqual(f.ids.slice(1));
    for (const [id, count] of Object.entries(before)) expect(roster.sitOutCounts[id] ?? 0).toBe(count);
  } finally { await f.cleanup(); }
});

test('adversity: cancel then manually republish does not count the cancelled sit-out twice', async ({ request, page }) => {
  const f = await fixture(request, 'skill');
  try {
    await f.open(page); // Loads the open round, including its current sit-out.
    expect((await request.post(`/api/session-rounds/${f.round.id}/cancel`, { headers: f.headers })).ok()).toBe(true);
    await f.save(f.ids.slice(0, 8));
    await page.getByRole('link', { name: /Matchup/ }).click();
    await expect(page.getByText('8 players available', { exact: true })).toBeVisible();
    await page.getByText('Generate', { exact: true }).click();
    await page.getByText('Publish Round for Player Scores', { exact: true }).click();
    await expect(page.getByText('Round 2', { exact: true })).toBeVisible();
    expect((await f.roster()).sitOutCounts).toEqual({ [f.ids[0]]: 3, [f.ids[8]]: 2 });
  } finally { await f.cleanup(); }
});

test('adversity: failed roster load disables edits and retry restores the correct selection', async ({ request, page }) => {
  const f = await fixture(request);
  try {
    await f.open(page);
    await page.getByRole('link', { name: /Live/ }).click();
    await page.route(`**/api/sessions/${f.sessionId}/players`, route => route.abort('failed'));
    await gotoSessionPlayers(page);
    await expect(page.getByRole('button', { name: 'Could not load session players. Retry loading players.' })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: `Include ${f.names[0]} in session`, exact: true })).toBeDisabled();
    expect((await f.roster()).playerIds).toEqual(f.ids.slice(0, 9));
    await f.save(f.ids.slice(1));
    await page.unroute(`**/api/sessions/${f.sessionId}/players`);
    await page.getByRole('button', { name: 'Could not load session players. Retry loading players.' }).click();
    await expect(page.getByRole('checkbox', { name: `Include ${f.names[0]} in session`, exact: true })).toBeEnabled();
    await expect(page.getByRole('checkbox', { name: `Include ${f.names[0]} in session`, exact: true })).not.toBeChecked();
    await expect(page.getByRole('checkbox', { name: `Include ${f.names[9]} in session`, exact: true })).toBeChecked();
  } finally { await f.cleanup(); }
});

test('adversity: a lost save response followed by undo does not leave the player selected', async ({ request, page }) => {
  const f = await fixture(request);
  try {
    await f.open(page);
    let loseResponse = true;
    await page.route(`**/api/sessions/${f.sessionId}/players`, async route => {
      if (route.request().method() === 'PUT' && loseResponse) {
        loseResponse = false;
        await route.fetch(); // The real server commits, but its acknowledgement is lost.
        await route.abort('failed');
      } else await route.continue();
    });
    const late = page.getByRole('checkbox', { name: `Include ${f.names[9]} in session`, exact: true });
    await late.click();
    await expect(page.getByRole('button', { name: 'Retry saving session players' })).toBeVisible();
    expect((await f.roster()).playerIds).toContain(f.ids[9]);
    await late.click();
    await expect.poll(async () => (await f.roster()).playerIds).toEqual(f.ids.slice(0, 9));
    await expect(late).not.toBeChecked();
  } finally { await f.cleanup(); }
});

test('adversity: mobile bulk deselect and rapid reselect preserve sit-outs', async ({ request, page }) => {
  const f = await fixture(request);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await f.open(page);
    await page.getByRole('button', { name: 'Select all', exact: true }).click();
    await page.getByRole('button', { name: 'Clear all', exact: true }).click();
    for (let i = 0; i < 4; i++) await page.getByRole('checkbox', { name: `Include ${f.names[i]} in session`, exact: true }).click();
    await expect.poll(async () => (await f.roster()).playerIds).toEqual(f.ids.slice(0, 4));
    expect((await f.roster()).sitOutCounts).toEqual({ [f.ids[0]]: 3, [f.ids[8]]: 3 });
    await f.finish((await f.board()).round);
    expect(participants((await f.board()).round)).toEqual(f.ids.slice(0, 4));
  } finally { await f.cleanup(); }
});
