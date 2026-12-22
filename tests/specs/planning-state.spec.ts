import fs from 'fs';
import path from 'path';
import { test, expect, type APIRequestContext } from '@playwright/test';
import { ADMIN_PASSWORD, ADMIN_USER, AUTH_STATE } from '../helpers/config';

async function login(request: APIRequestContext, username: string, password: string) {
  const response = await request.post('/api/auth/login', {
    data: { username, password },
  });
  expect(response.ok()).toBe(true);
  const payload = await response.json();
  return payload.token as string;
}

async function getAdminToken(request: APIRequestContext) {
  const authPath = path.join(__dirname, '..', AUTH_STATE);
  const stored = JSON.parse(fs.readFileSync(authPath, 'utf8'));
  const token = stored.origins?.[0]?.localStorage?.find((item: { name: string }) => item.name === 'pb_auth_token')?.value;
  if (token) {
    const probe = await request.get('/api/clubs', { headers: { Authorization: `Bearer ${token}` } });
    if (probe.ok()) return token as string;
  }
  return login(request, ADMIN_USER, ADMIN_PASSWORD);
}

async function authHeaders(token: string, clubId?: number) {
  return {
    Authorization: `Bearer ${token}`,
    ...(clubId ? { 'X-Club-Id': String(clubId) } : {}),
  };
}

test.describe('Per-user planning state', () => {
  test('keeps active players and generated matchups independent per coordinator in one club', async ({ request }) => {
    const adminToken = await getAdminToken(request);
    const clubsResponse = await request.get('/api/clubs', {
      headers: await authHeaders(adminToken),
    });
    expect(clubsResponse.ok()).toBe(true);
    const clubs = await clubsResponse.json();
    const clubId = clubs[0]?.id;
    expect(clubId).toBeTruthy();

    const suffix = `${Date.now()}_${Math.round(Math.random() * 10000)}`;
    const coordinatorA = `planner_a_${suffix}`;
    const coordinatorB = `planner_b_${suffix}`;
    const password = 'plannerpass';

    for (const username of [coordinatorA, coordinatorB]) {
      const createResponse = await request.post('/api/auth/users', {
        headers: await authHeaders(adminToken),
        data: { username, password, role: 'coordinator', clubId },
      });
      expect(createResponse.ok()).toBe(true);
    }

    const playerIds: number[] = [];
    for (let i = 1; i <= 4; i++) {
      const playerResponse = await request.post('/api/players', {
        headers: await authHeaders(adminToken, clubId),
        data: { name: `Planning_${suffix}_${i}`, rating: 5 + i * 0.1 },
      });
      expect(playerResponse.ok()).toBe(true);
      const player = await playerResponse.json();
      playerIds.push(player.id);
    }

    const tokenA = await login(request, coordinatorA, password);
    const tokenB = await login(request, coordinatorB, password);

    const stateA = {
      unavailablePlayerIds: [playerIds[0]],
      generatedCourts: [{
        team1: [playerIds[0], playerIds[1]],
        team2: [playerIds[2], playerIds[3]],
        courtNumber: 1,
      }],
      generatedSittingOutIds: [],
      generatedConfig: {
        mode: 'skill',
        availablePlayerIds: [playerIds[3], playerIds[1], playerIds[0], playerIds[2]],
        courtCount: 1,
        developmentSkillGap: null,
        developmentBalanceMode: null,
        ratingSitOutMode: null,
        ratingManualSitOutIds: null,
        intercourtGroupingMode: null,
      },
      sitOutCounts: { [String(playerIds[3])]: 1 },
      sitOutsRecordedThisRound: false,
      matchupMode: 'skill',
      matchupIsRanked: true,
      kotcResults: null,
      kotcNumCourts: null,
      kotcPlayerCount: null,
    };

    const saveA = await request.put('/api/planning-state', {
      headers: await authHeaders(tokenA),
      data: stateA,
    });
    expect(saveA.ok()).toBe(true);

    const initialB = await request.get('/api/planning-state', {
      headers: await authHeaders(tokenB),
    });
    expect(initialB.ok()).toBe(true);
    const initialBState = await initialB.json();
    expect(initialBState.unavailablePlayerIds).toEqual([]);
    expect(initialBState.generatedCourts).toBeNull();

    const stateB = {
      ...stateA,
      unavailablePlayerIds: [playerIds[1], playerIds[2]],
      generatedCourts: [{
        team1: [playerIds[1], playerIds[2]],
        team2: [playerIds[0], playerIds[3]],
        courtNumber: 1,
      }],
      generatedSittingOutIds: [],
      generatedConfig: {
        mode: 'variety',
        availablePlayerIds: [playerIds[2], playerIds[1], playerIds[3], playerIds[0]],
        courtCount: 1,
        developmentSkillGap: null,
        developmentBalanceMode: null,
        ratingSitOutMode: null,
        ratingManualSitOutIds: null,
        intercourtGroupingMode: null,
      },
      matchupMode: 'variety',
      matchupIsRanked: false,
    };

    const saveB = await request.put('/api/planning-state', {
      headers: await authHeaders(tokenB),
      data: stateB,
    });
    expect(saveB.ok()).toBe(true);

    const reloadedA = await request.get('/api/planning-state', {
      headers: await authHeaders(tokenA),
    });
    const reloadedB = await request.get('/api/planning-state', {
      headers: await authHeaders(tokenB),
    });
    expect(reloadedA.ok()).toBe(true);
    expect(reloadedB.ok()).toBe(true);

    const finalA = await reloadedA.json();
    const finalB = await reloadedB.json();
    expect(finalA.unavailablePlayerIds).toEqual([playerIds[0]]);
    expect(finalA.generatedCourts[0].team1).toEqual([playerIds[0], playerIds[1]]);
    expect(finalA.generatedConfig.availablePlayerIds).toEqual([...playerIds].sort((a, b) => a - b));
    expect(finalA.matchupMode).toBe('skill');
    expect(finalA.matchupIsRanked).toBe(true);

    expect(finalB.unavailablePlayerIds).toEqual([playerIds[1], playerIds[2]]);
    expect(finalB.generatedCourts[0].team1).toEqual([playerIds[1], playerIds[2]]);
    expect(finalB.generatedConfig.mode).toBe('variety');
    expect(finalB.generatedConfig.availablePlayerIds).toEqual([...playerIds].sort((a, b) => a - b));
    expect(finalB.matchupMode).toBe('variety');
    expect(finalB.matchupIsRanked).toBe(false);
  });
});
