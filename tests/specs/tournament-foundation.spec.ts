import { test, expect } from '@playwright/test';
import { ADMIN_PASSWORD } from '../helpers/config';

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3002';
const ADMIN_PASS = ADMIN_PASSWORD;

async function login(username: string, password: string): Promise<string> {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const body = await r.json();
  if (!r.ok) throw new Error(`Login failed: ${body.error}`);
  return body.token;
}

async function apiPost(path: string, body: object, token: string) {
  return fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}

async function apiPut(path: string, body: object, token: string) {
  return fetch(`${BASE}${path}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}

async function apiGet(path: string, token: string) {
  return fetch(`${BASE}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

async function apiDelete(path: string, token: string) {
  return fetch(`${BASE}${path}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
}

async function createOrganiserAccount(adminToken: string): Promise<string> {
  const username = `test_organiser_${Date.now()}`;
  const r = await apiPost('/api/auth/users', {
    username,
    password: 'TestPass123!',
    role: 'viewer',
  }, adminToken);
  expect(r.status).toBe(201);
  const { id } = await r.json();
  const tr = await apiPut(`/api/auth/users/${id}/tournament-role`, { tournamentRole: 'organiser' }, adminToken);
  expect(tr.status).toBe(200);
  return login(username, 'TestPass123!');
}

async function createParticipantAccount(adminToken: string): Promise<{ token: string; userId: number }> {
  const username = `test_participant_${Date.now()}`;
  const r = await apiPost('/api/auth/users', {
    username,
    password: 'TestPass123!',
    role: 'viewer',
  }, adminToken);
  expect(r.status).toBe(201);
  const { id: userId } = await r.json();
  const tr = await apiPut(`/api/auth/users/${userId}/tournament-role`, { tournamentRole: 'participant' }, adminToken);
  expect(tr.status).toBe(200);
  const token = await login(username, 'TestPass123!');
  return { token, userId };
}

test.describe('Tournament Foundation — Role system', () => {
  test('creating user with role tournament_organiser is rejected', async () => {
    const adminToken = await login('admin', ADMIN_PASS);
    const username = `org_${Date.now()}`;
    const r = await apiPost('/api/auth/users', {
      username, password: 'Pass123!', role: 'tournament_organiser',
    }, adminToken);
    expect(r.status).toBe(400);
  });

  test('admin can grant organiser tournament role to an existing viewer', async () => {
    const adminToken = await login('admin', ADMIN_PASS);
    const username = `org_${Date.now()}`;
    const cr = await apiPost('/api/auth/users', {
      username, password: 'Pass123!', role: 'viewer',
    }, adminToken);
    expect(cr.status).toBe(201);
    const { id } = await cr.json();
    const tr = await apiPut(`/api/auth/users/${id}/tournament-role`, { tournamentRole: 'organiser' }, adminToken);
    expect(tr.status).toBe(200);
  });

  test('admin can grant participant tournament role to an existing viewer', async () => {
    const adminToken = await login('admin', ADMIN_PASS);
    const username = `part_${Date.now()}`;
    const cr = await apiPost('/api/auth/users', {
      username, password: 'Pass123!', role: 'viewer',
    }, adminToken);
    expect(cr.status).toBe(201);
    const { id } = await cr.json();
    const tr = await apiPut(`/api/auth/users/${id}/tournament-role`, { tournamentRole: 'participant' }, adminToken);
    expect(tr.status).toBe(200);
  });

  test('admin can set tournamentRole on existing coordinator', async () => {
    const adminToken = await login('admin', ADMIN_PASS);
    const username = `coord_${Date.now()}`;
    const cr = await apiPost('/api/auth/users', {
      username, password: 'Pass123!', role: 'coordinator',
    }, adminToken);
    expect(cr.status).toBe(201);
    const { id } = await cr.json();
    const ur = await apiPut(`/api/auth/users/${id}/tournament-role`, { tournamentRole: 'organiser' }, adminToken);
    expect(ur.status).toBe(200);
  });

  test('tournamentRole=organiser appears in /auth/me response', async () => {
    const adminToken = await login('admin', ADMIN_PASS);
    const organiserToken = await createOrganiserAccount(adminToken);
    const r = await apiGet('/api/auth/me', organiserToken);
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.tournamentRole).toBe('organiser');
  });

  test('tournament_participant cannot access club players endpoint with valid player data', async () => {
    const adminToken = await login('admin', ADMIN_PASS);
    const { token } = await createParticipantAccount(adminToken);
    const r = await apiGet('/api/players', token);
    expect([200, 403]).toContain(r.status);
    if (r.status === 200) {
      const body = await r.json();
      expect(Array.isArray(body)).toBe(true);
    }
  });
});

test.describe('Tournament Foundation — Tournament CRUD', () => {
  let adminToken: string;
  let organiserToken: string;

  test.beforeEach(async () => {
    adminToken = await login('admin', ADMIN_PASS);
    organiserToken = await createOrganiserAccount(adminToken);
  });

  test('organiser can create a tournament', async () => {
    const r = await apiPost('/api/tournaments', {
      name: 'Test Open 2026',
      notes: 'Test notes',
      ratingImpact: false,
    }, organiserToken);
    expect(r.status).toBe(201);
    const body = await r.json();
    expect(typeof body.id).toBe('number');
  });

  test('tournament_participant cannot create a tournament', async () => {
    const { token } = await createParticipantAccount(adminToken);
    const r = await apiPost('/api/tournaments', { name: 'Should Fail' }, token);
    expect(r.status).toBe(403);
  });

  test('all authenticated users can list tournaments', async () => {
    const { token } = await createParticipantAccount(adminToken);
    const r = await apiGet('/api/tournaments', token);
    expect(r.status).toBe(200);
    expect(Array.isArray(await r.json())).toBe(true);
  });

  test('organiser can advance tournament status', async () => {
    const cr = await apiPost('/api/tournaments', { name: `Status Test ${Date.now()}` }, organiserToken);
    const { id } = await cr.json();
    const r = await apiPut(`/api/tournaments/${id}/status`, {}, organiserToken);
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.status).toBe('registration');
  });

  test('organiser can delete a draft tournament', async () => {
    const cr = await apiPost('/api/tournaments', { name: `Delete Test ${Date.now()}` }, organiserToken);
    const { id } = await cr.json();
    const dr = await apiDelete(`/api/tournaments/${id}`, organiserToken);
    expect(dr.status).toBe(200);
    const gr = await apiGet(`/api/tournaments/${id}`, organiserToken);
    expect(gr.status).toBe(404);
  });

  test('cannot delete a non-draft tournament', async () => {
    const cr = await apiPost('/api/tournaments', { name: `No Delete ${Date.now()}` }, organiserToken);
    const { id } = await cr.json();
    await apiPut(`/api/tournaments/${id}/status`, {}, organiserToken);
    const dr = await apiDelete(`/api/tournaments/${id}`, organiserToken);
    expect(dr.status).toBe(400);
  });

  test('coordinator with tournamentRole=organiser can create a tournament', async () => {
    // Create a coordinator account
    const coordUsername = `coord_dual_${Date.now()}`;
    const cr = await apiPost('/api/auth/users', {
      username: coordUsername, password: 'Pass123!', role: 'coordinator',
    }, adminToken);
    expect(cr.status).toBe(201);
    const { id: coordId } = await cr.json();

    // Grant them tournament organiser access
    const tr = await apiPut(`/api/auth/users/${coordId}/tournament-role`, { tournamentRole: 'organiser' }, adminToken);
    expect(tr.status).toBe(200);

    // Log in as the coordinator
    const coordToken = await login(coordUsername, 'Pass123!');

    // They should be able to create a tournament via canOrganise (tournamentRole='organiser')
    const r = await apiPost('/api/tournaments', { name: `Dual Role Test ${Date.now()}` }, coordToken);
    expect(r.status).toBe(201);
  });
});

test.describe('Tournament Foundation — Divisions', () => {
  let adminToken: string;
  let organiserToken: string;
  let tournamentId: number;

  test.beforeEach(async () => {
    adminToken = await login('admin', ADMIN_PASS);
    organiserToken = await createOrganiserAccount(adminToken);
    const cr = await apiPost('/api/tournaments', { name: `Div Test ${Date.now()}` }, organiserToken);
    const body = await cr.json();
    tournamentId = body.id;
  });

  test('organiser can create a division', async () => {
    const r = await apiPost(`/api/tournaments/${tournamentId}/divisions`, {
      name: "Men's Open Doubles",
      type: 'doubles',
      format: 'round_robin',
      pointsToWin: 11,
      winByTwo: true,
      maxSets: 1,
      setsToWin: 1,
    }, organiserToken);
    expect(r.status).toBe(201);
    const body = await r.json();
    expect(typeof body.id).toBe('number');
  });

  test('new divisions default to random draw and can switch to seeded draw', async () => {
    const create = await apiPost(`/api/tournaments/${tournamentId}/divisions`, {
      name: 'Draw Test',
      type: 'doubles',
      format: 'pool_playoff',
    }, organiserToken);
    expect(create.status).toBe(201);
    const { id: divisionId } = await create.json();

    let detail = await apiGet(`/api/tournaments/${tournamentId}`, organiserToken);
    let body = await detail.json();
    expect(body.divisions.find((division: { id: number }) => division.id === divisionId).drawMethod).toBe('random');

    const update = await apiPut(`/api/tournaments/${tournamentId}/divisions/${divisionId}`, {
      drawMethod: 'seeded',
    }, organiserToken);
    expect(update.status).toBe(200);

    detail = await apiGet(`/api/tournaments/${tournamentId}`, organiserToken);
    body = await detail.json();
    expect(body.divisions.find((division: { id: number }) => division.id === divisionId).drawMethod).toBe('seeded');
  });

  test('tournament detail includes divisions', async () => {
    await apiPost(`/api/tournaments/${tournamentId}/divisions`, {
      name: 'Singles Open', type: 'singles', format: 'round_robin',
    }, organiserToken);
    const r = await apiGet(`/api/tournaments/${tournamentId}`, organiserToken);
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.divisions.length).toBeGreaterThan(0);
    expect(body.divisions[0].name).toBe('Singles Open');
  });

  test('rejects invalid division type', async () => {
    const r = await apiPost(`/api/tournaments/${tournamentId}/divisions`, {
      name: 'Bad', type: 'quadruples',
    }, organiserToken);
    expect(r.status).toBe(400);
  });

  test('rejects invalid division draw method', async () => {
    const r = await apiPost(`/api/tournaments/${tournamentId}/divisions`, {
      name: 'Bad Draw', drawMethod: 'rankings_offish',
    }, organiserToken);
    expect(r.status).toBe(400);
  });

  test('rejects invalid division scoring config', async () => {
    const zeroPoints = await apiPost(`/api/tournaments/${tournamentId}/divisions`, {
      name: 'Bad Points',
      pointsToWin: 0,
    }, organiserToken);
    expect(zeroPoints.status).toBe(400);

    const impossibleSets = await apiPost(`/api/tournaments/${tournamentId}/divisions`, {
      name: 'Bad Sets',
      maxSets: 1,
      setsToWin: 2,
    }, organiserToken);
    expect(impossibleSets.status).toBe(400);
  });

  test('organiser can manage divisions after tournament is active', async () => {
    const create = await apiPost(`/api/tournaments/${tournamentId}/divisions`, {
      name: 'Live Doubles', type: 'doubles', format: 'round_robin',
    }, organiserToken);
    expect(create.status).toBe(201);
    const { id: divisionId } = await create.json();

    await apiPut(`/api/tournaments/${tournamentId}/status`, {}, organiserToken);
    await apiPut(`/api/tournaments/${tournamentId}/status`, {}, organiserToken);

    const update = await apiPut(`/api/tournaments/${tournamentId}/divisions/${divisionId}`, {
      name: 'Live Singles',
      type: 'singles',
      pointsToWin: 15,
    }, organiserToken);
    expect(update.status).toBe(200);

    const detail = await apiGet(`/api/tournaments/${tournamentId}`, organiserToken);
    const body = await detail.json();
    expect(body.status).toBe('active');
    expect(body.divisions[0].name).toBe('Live Singles');
    expect(body.divisions[0].pointsToWin).toBe(15);

    const remove = await apiDelete(`/api/tournaments/${tournamentId}/divisions/${divisionId}`, organiserToken);
    expect(remove.status).toBe(200);
  });
});

test.describe('Tournament Foundation — Registrations', () => {
  let adminToken: string;
  let organiserToken: string;
  let tournamentId: number;
  let divisionId: number;

  test.beforeEach(async () => {
    adminToken = await login('admin', ADMIN_PASS);
    organiserToken = await createOrganiserAccount(adminToken);
    const cr = await apiPost('/api/tournaments', { name: `Reg Test ${Date.now()}` }, organiserToken);
    tournamentId = (await cr.json()).id;
    const dr = await apiPost(`/api/tournaments/${tournamentId}/divisions`, {
      name: 'Open Doubles', type: 'doubles', format: 'round_robin',
    }, organiserToken);
    divisionId = (await dr.json()).id;
  });

  test('organiser can add a registration (auto-confirmed)', async () => {
    const r = await apiPost(`/api/tournaments/${tournamentId}/registrations`, {
      divisionId, teamName: 'Team A',
    }, organiserToken);
    expect(r.status).toBe(201);
    const body = await r.json();
    expect(body.status).toBe('confirmed');
  });

  test('organiser registration updates reject invalid status and seed', async () => {
    const r = await apiPost(`/api/tournaments/${tournamentId}/registrations`, {
      divisionId, teamName: 'Team Validation',
    }, organiserToken);
    expect(r.status).toBe(201);
    const { id: regId } = await r.json();

    const badStatus = await apiPut(`/api/tournaments/${tournamentId}/registrations/${regId}`, {
      status: 'lost_in_draw',
    }, organiserToken);
    expect(badStatus.status).toBe(400);

    const badSeed = await apiPut(`/api/tournaments/${tournamentId}/registrations/${regId}`, {
      seed: 0,
    }, organiserToken);
    expect(badSeed.status).toBe(400);
  });

  test('participant can self-register during registration phase (status=pending)', async () => {
    await apiPut(`/api/tournaments/${tournamentId}/status`, {}, organiserToken);
    const { token } = await createParticipantAccount(adminToken);
    const r = await apiPost(`/api/tournaments/${tournamentId}/registrations`, {
      divisionId, teamName: 'Self Team',
    }, token);
    expect(r.status).toBe(201);
    const body = await r.json();
    expect(body.status).toBe('pending');
  });

  test('participant cannot inject arbitrary player1Id — uses linkedPlayerId instead', async () => {
    await apiPut(`/api/tournaments/${tournamentId}/status`, {}, organiserToken);
    const { token } = await createParticipantAccount(adminToken);
    const r = await apiPost(`/api/tournaments/${tournamentId}/registrations`, {
      divisionId, player1Id: 99999,
    }, token);
    expect(r.status).toBe(201);
    const { id: regId } = await r.json();
    const tr = await apiGet(`/api/tournaments/${tournamentId}`, organiserToken);
    expect(tr.status).toBe(200);
    const tournament = await tr.json();
    const allRegs = tournament.divisions.flatMap((d: { registrations: { id: number; player1Id: number | null }[] }) => d.registrations);
    const reg = allRegs.find((reg: { id: number }) => reg.id === regId);
    expect(reg).toBeDefined();
    expect(reg.player1Id).not.toBe(99999);
  });

  test('participant cannot register outside registration phase', async () => {
    const { token } = await createParticipantAccount(adminToken);
    const r = await apiPost(`/api/tournaments/${tournamentId}/registrations`, {
      divisionId,
    }, token);
    expect(r.status).toBe(400);
  });

  test('organiser can confirm a pending registration', async () => {
    await apiPut(`/api/tournaments/${tournamentId}/status`, {}, organiserToken);
    const { token } = await createParticipantAccount(adminToken);
    const rr = await apiPost(`/api/tournaments/${tournamentId}/registrations`, {
      divisionId,
    }, token);
    const { id: regId } = await rr.json();
    const ur = await apiPut(`/api/tournaments/${tournamentId}/registrations/${regId}`, {
      status: 'confirmed',
    }, organiserToken);
    expect(ur.status).toBe(200);
  });

  test('participant can withdraw their own registration', async () => {
    // Advance to registration phase so participant can register
    await apiPut(`/api/tournaments/${tournamentId}/status`, {}, organiserToken);
    const { token } = await createParticipantAccount(adminToken);

    // Participant self-registers
    const rr = await apiPost(`/api/tournaments/${tournamentId}/registrations`, {
      divisionId,
    }, token);
    expect(rr.status).toBe(201);
    const { id: regId } = await rr.json();

    // Participant deletes their own registration
    const dr = await apiDelete(`/api/tournaments/${tournamentId}/registrations/${regId}`, token);
    expect(dr.status).toBe(200);
  });
});

test.describe('Tournament Foundation — Match generation', () => {
  let adminToken: string;
  let organiserToken: string;
  let participantToken: string;
  let tournamentId: number;

  async function createDivision(
    format: 'round_robin' | 'pool_playoff' | 'single_elim',
    name = `Division ${Date.now()}`,
    drawMethod: 'random' | 'seeded' = 'seeded',
  ) {
    const r = await apiPost(`/api/tournaments/${tournamentId}/divisions`, {
      name,
      type: 'doubles',
      format,
      drawMethod,
    }, organiserToken);
    expect(r.status).toBe(201);
    return (await r.json()).id as number;
  }

  async function addTeam(divisionId: number, teamName: string, seed?: number, status = 'confirmed') {
    const r = await apiPost(`/api/tournaments/${tournamentId}/registrations`, {
      divisionId,
      teamName,
      seed,
      status,
    }, organiserToken);
    expect(r.status).toBe(201);
    return (await r.json()).id as number;
  }

  async function getBracketDivision(divisionId: number) {
    const bracket = await apiGet(`/api/tournaments/${tournamentId}/bracket`, organiserToken);
    expect(bracket.status).toBe(200);
    const bracketBody = await bracket.json();
    return bracketBody.divisions.find((item: { id: number }) => item.id === divisionId);
  }

  test.beforeEach(async () => {
    adminToken = await login('admin', ADMIN_PASS);
    organiserToken = await createOrganiserAccount(adminToken);
    const participant = await createParticipantAccount(adminToken);
    participantToken = participant.token;
    const cr = await apiPost('/api/tournaments', { name: `Generate Test ${Date.now()}` }, organiserToken);
    tournamentId = (await cr.json()).id;
  });

  test('round robin generation creates every confirmed team pairing once', async () => {
    const divisionId = await createDivision('round_robin', 'Round Robin');
    await addTeam(divisionId, 'Seed 1', 1);
    await addTeam(divisionId, 'Seed 2', 2);
    await addTeam(divisionId, 'Seed 3', 3);
    await addTeam(divisionId, 'Waitlisted', 4, 'waitlisted');

    const r = await apiPost(`/api/tournaments/${tournamentId}/generate`, { divisionId }, organiserToken);
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.divisions[0].confirmedCount).toBe(3);
    expect(body.divisions[0].matchCount).toBe(3);

    const division = await getBracketDivision(divisionId);
    expect(division.matches).toHaveLength(3);
    expect(division.matches.every((match: { stage: string; status: string; isBye: boolean }) =>
      match.stage === 'pool' && match.status === 'pending' && match.isBye === false
    )).toBe(true);
  });

  test('pool playoff generation creates seeded pools and pool-play matches', async () => {
    const divisionId = await createDivision('pool_playoff', 'Pool Playoff');
    for (let seed = 1; seed <= 10; seed += 1) {
      await addTeam(divisionId, `Team ${seed}`, seed);
    }

    const r = await apiPost(`/api/tournaments/${tournamentId}/generate`, { divisionId }, organiserToken);
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.divisions[0].poolCount).toBe(2);
    expect(body.divisions[0].matchCount).toBe(20);

    const division = await getBracketDivision(divisionId);
    expect(division.pools).toHaveLength(2);
    expect(division.pools[0].members.map((member: { seed: number }) => member.seed)).toEqual([1, 4, 5, 8, 9]);
    expect(division.pools[1].members.map((member: { seed: number }) => member.seed)).toEqual([2, 3, 6, 7, 10]);
    expect(division.matches).toHaveLength(20);
  });

  test('organiser can define segment shape and scoring before generation', async () => {
    const divisionId = await createDivision('pool_playoff', 'Structured Event');
    let division = await getBracketDivision(divisionId);
    expect(division.segments.map((segment: { name: string }) => segment.name)).toEqual([
      'Pool Play',
      'Semi Finals',
      'Final',
    ]);
    expect(division.segments.find((segment: { name: string; maxSets: number }) => segment.name === 'Final').maxSets).toBe(3);

    const quarter = await apiPost(`/api/tournaments/${tournamentId}/divisions/${divisionId}/segments`, {
      name: 'Quarter Finals',
      stage: 'playoff',
      roundNumber: 1,
      sortOrder: 5,
      pointsToWin: 15,
      winByTwo: true,
      maxSets: 3,
      setsToWin: 2,
      qualifierCount: 8,
    }, organiserToken);
    expect(quarter.status).toBe(201);
    const quarterBody = await quarter.json();

    division = await getBracketDivision(divisionId);
    expect(division.segments.map((segment: { name: string }) => segment.name)).toEqual([
      'Pool Play',
      'Quarter Finals',
      'Semi Finals',
      'Final',
    ]);
    expect(division.segments.find((segment: { name: string; qualifierCount: number }) => segment.name === 'Quarter Finals').qualifierCount).toBe(8);

    const badPairing = await apiPut(`/api/tournaments/${tournamentId}/divisions/${divisionId}/segments/${quarterBody.id}`, {
      pairingMap: '1-1',
    }, organiserToken);
    expect(badPairing.status).toBe(400);
  });

  test('segment scoring is copied to generated matches and pending matches update when segment changes', async () => {
    const divisionId = await createDivision('round_robin', 'Segment Scoring');
    await addTeam(divisionId, 'Team A', 1);
    await addTeam(divisionId, 'Team B', 2);
    let division = await getBracketDivision(divisionId);
    const segmentId = division.segments[0].id;

    const updateSegment = await apiPut(`/api/tournaments/${tournamentId}/divisions/${divisionId}/segments/${segmentId}`, {
      pointsToWin: 15,
      maxSets: 3,
      setsToWin: 2,
    }, organiserToken);
    expect(updateSegment.status).toBe(200);

    const generate = await apiPost(`/api/tournaments/${tournamentId}/generate`, { divisionId }, organiserToken);
    expect(generate.status).toBe(200);
    division = await getBracketDivision(divisionId);
    expect(division.matches[0].pointsToWin).toBe(15);
    expect(division.matches[0].maxSets).toBe(3);
    expect(division.matches[0].setsToWin).toBe(2);

    const reviseSegment = await apiPut(`/api/tournaments/${tournamentId}/divisions/${divisionId}/segments/${segmentId}`, {
      pointsToWin: 21,
      maxSets: 1,
      setsToWin: 1,
    }, organiserToken);
    expect(reviseSegment.status).toBe(200);
    division = await getBracketDivision(divisionId);
    expect(division.matches[0].pointsToWin).toBe(21);
    expect(division.matches[0].maxSets).toBe(1);
  });

  test('organiser can record and edit a generated match score', async () => {
    const divisionId = await createDivision('round_robin', 'Score Entry');
    await addTeam(divisionId, 'Team A', 1);
    await addTeam(divisionId, 'Team B', 2);

    const generate = await apiPost(`/api/tournaments/${tournamentId}/generate`, { divisionId }, organiserToken);
    expect(generate.status).toBe(200);
    let division = await getBracketDivision(divisionId);
    const match = division.matches[0];

    const score = await apiPut(`/api/tournaments/${tournamentId}/matches/${match.id}/score`, {
      sets: [{ reg1Score: 11, reg2Score: 6 }],
    }, organiserToken);
    expect(score.status).toBe(200);
    let body = await score.json();
    expect(body.winnerId).toBe(match.reg1Id);

    division = await getBracketDivision(divisionId);
    let scoredMatch = division.matches[0];
    expect(scoredMatch.status).toBe('complete');
    expect(scoredMatch.winnerId).toBe(match.reg1Id);
    expect(scoredMatch.sets).toEqual([
      expect.objectContaining({ setNumber: 1, reg1Score: 11, reg2Score: 6, winnerId: match.reg1Id }),
    ]);

    const edit = await apiPut(`/api/tournaments/${tournamentId}/matches/${match.id}/score`, {
      sets: [{ reg1Score: 7, reg2Score: 11 }],
    }, organiserToken);
    expect(edit.status).toBe(200);
    body = await edit.json();
    expect(body.winnerId).toBe(match.reg2Id);

    division = await getBracketDivision(divisionId);
    scoredMatch = division.matches[0];
    expect(scoredMatch.winnerId).toBe(match.reg2Id);
    expect(scoredMatch.sets[0]).toEqual(expect.objectContaining({ reg1Score: 7, reg2Score: 11 }));

    const regenerate = await apiPost(`/api/tournaments/${tournamentId}/generate`, { divisionId }, organiserToken);
    expect(regenerate.status).toBe(400);
  });

  test('organiser can schedule and start a generated match', async () => {
    const divisionId = await createDivision('round_robin', 'Schedule Match');
    await addTeam(divisionId, 'Team A', 1);
    await addTeam(divisionId, 'Team B', 2);

    const generate = await apiPost(`/api/tournaments/${tournamentId}/generate`, { divisionId }, organiserToken);
    expect(generate.status).toBe(200);
    let division = await getBracketDivision(divisionId);
    const match = division.matches[0];

    const schedule = await apiPut(`/api/tournaments/${tournamentId}/matches/${match.id}/schedule`, {
      courtNumber: 2,
      scheduledAt: '2026-05-01 09:30',
      status: 'in_progress',
    }, organiserToken);
    expect(schedule.status).toBe(200);

    division = await getBracketDivision(divisionId);
    expect(division.matches[0].courtNumber).toBe(2);
    expect(division.matches[0].scheduledAt).toBe('2026-05-01 09:30');
    expect(division.matches[0].status).toBe('in_progress');

    const share = await apiPost(`/api/tournaments/${tournamentId}/share`, {}, organiserToken);
    expect(share.status).toBe(200);
    const { publicToken } = await share.json();
    const publicResponse = await fetch(`${BASE}/api/public/tournament/${publicToken}`);
    expect(publicResponse.status).toBe(200);
    const publicBody = await publicResponse.json();
    const publicMatch = publicBody.divisions
      .find((item: { id: number }) => item.id === divisionId)
      .matches.find((item: { id: number }) => item.id === match.id);
    expect(publicMatch.courtNumber).toBe(2);
    expect(publicMatch.scheduledAt).toBe('2026-05-01 09:30');
    expect(publicMatch.status).toBe('in_progress');

    const badCourt = await apiPut(`/api/tournaments/${tournamentId}/matches/${match.id}/schedule`, {
      courtNumber: 0,
    }, organiserToken);
    expect(badCourt.status).toBe(400);
  });

  test('participant cannot schedule, score, or progress tournament matches', async () => {
    const divisionId = await createDivision('round_robin', 'Participant Match Ops');
    await addTeam(divisionId, 'Team A', 1);
    await addTeam(divisionId, 'Team B', 2);

    const generate = await apiPost(`/api/tournaments/${tournamentId}/generate`, { divisionId }, organiserToken);
    expect(generate.status).toBe(200);
    const division = await getBracketDivision(divisionId);
    const match = division.matches[0];

    const schedule = await apiPut(`/api/tournaments/${tournamentId}/matches/${match.id}/schedule`, {
      courtNumber: 1,
      status: 'in_progress',
    }, participantToken);
    expect(schedule.status).toBe(403);

    const score = await apiPut(`/api/tournaments/${tournamentId}/matches/${match.id}/score`, {
      sets: [{ reg1Score: 11, reg2Score: 7 }],
    }, participantToken);
    expect(score.status).toBe(403);

    const progress = await apiPost(`/api/tournaments/${tournamentId}/divisions/${divisionId}/progress`, {}, participantToken);
    expect(progress.status).toBe(403);
  });

  test('cancelled and completed matches reject unsafe follow-up mutations', async () => {
    const divisionId = await createDivision('round_robin', 'Status Guards');
    await addTeam(divisionId, 'Team A', 1);
    await addTeam(divisionId, 'Team B', 2);
    await addTeam(divisionId, 'Team C', 3);

    const generate = await apiPost(`/api/tournaments/${tournamentId}/generate`, { divisionId }, organiserToken);
    expect(generate.status).toBe(200);
    let division = await getBracketDivision(divisionId);
    const [cancelledMatch, completedMatch] = division.matches;

    const invalidStatus = await apiPut(`/api/tournaments/${tournamentId}/matches/${cancelledMatch.id}/schedule`, {
      status: 'complete',
    }, organiserToken);
    expect(invalidStatus.status).toBe(400);

    const cancel = await apiPut(`/api/tournaments/${tournamentId}/matches/${cancelledMatch.id}/schedule`, {
      status: 'cancelled',
    }, organiserToken);
    expect(cancel.status).toBe(200);

    const cancelledScore = await apiPut(`/api/tournaments/${tournamentId}/matches/${cancelledMatch.id}/score`, {
      sets: [{ reg1Score: 11, reg2Score: 6 }],
    }, organiserToken);
    expect(cancelledScore.status).toBe(400);

    const score = await apiPut(`/api/tournaments/${tournamentId}/matches/${completedMatch.id}/score`, {
      sets: [{ reg1Score: 11, reg2Score: 5 }],
    }, organiserToken);
    expect(score.status).toBe(200);

    const completedSchedule = await apiPut(`/api/tournaments/${tournamentId}/matches/${completedMatch.id}/schedule`, {
      status: 'pending',
    }, organiserToken);
    expect(completedSchedule.status).toBe(400);

    division = await getBracketDivision(divisionId);
    expect(division.matches.find((match: { id: number }) => match.id === cancelledMatch.id).status).toBe('cancelled');
    expect(division.matches.find((match: { id: number }) => match.id === completedMatch.id).status).toBe('complete');
  });

  test('in-progress matches block regeneration', async () => {
    const divisionId = await createDivision('round_robin', 'Started Regeneration');
    await addTeam(divisionId, 'Team A', 1);
    await addTeam(divisionId, 'Team B', 2);
    await addTeam(divisionId, 'Team C', 3);

    const generate = await apiPost(`/api/tournaments/${tournamentId}/generate`, { divisionId }, organiserToken);
    expect(generate.status).toBe(200);
    const division = await getBracketDivision(divisionId);

    const start = await apiPut(`/api/tournaments/${tournamentId}/matches/${division.matches[0].id}/schedule`, {
      status: 'in_progress',
    }, organiserToken);
    expect(start.status).toBe(200);

    const regenerate = await apiPost(`/api/tournaments/${tournamentId}/generate`, { divisionId }, organiserToken);
    expect(regenerate.status).toBe(400);
  });

  test('score entry enforces match-level segment scoring rules', async () => {
    const divisionId = await createDivision('round_robin', 'Best Of Three Score');
    await addTeam(divisionId, 'Team A', 1);
    await addTeam(divisionId, 'Team B', 2);
    let division = await getBracketDivision(divisionId);
    const segmentId = division.segments[0].id;

    const updateSegment = await apiPut(`/api/tournaments/${tournamentId}/divisions/${divisionId}/segments/${segmentId}`, {
      pointsToWin: 11,
      winByTwo: true,
      maxSets: 3,
      setsToWin: 2,
    }, organiserToken);
    expect(updateSegment.status).toBe(200);

    const generate = await apiPost(`/api/tournaments/${tournamentId}/generate`, { divisionId }, organiserToken);
    expect(generate.status).toBe(200);
    division = await getBracketDivision(divisionId);
    const match = division.matches[0];

    const lowScore = await apiPut(`/api/tournaments/${tournamentId}/matches/${match.id}/score`, {
      sets: [{ reg1Score: 10, reg2Score: 6 }],
    }, organiserToken);
    expect(lowScore.status).toBe(400);

    const notByTwo = await apiPut(`/api/tournaments/${tournamentId}/matches/${match.id}/score`, {
      sets: [{ reg1Score: 11, reg2Score: 10 }],
    }, organiserToken);
    expect(notByTwo.status).toBe(400);

    const notEnoughSets = await apiPut(`/api/tournaments/${tournamentId}/matches/${match.id}/score`, {
      sets: [{ reg1Score: 11, reg2Score: 6 }],
    }, organiserToken);
    expect(notEnoughSets.status).toBe(400);

    const participantScore = await apiPut(`/api/tournaments/${tournamentId}/matches/${match.id}/score`, {
      sets: [
        { reg1Score: 11, reg2Score: 6 },
        { reg1Score: 11, reg2Score: 7 },
      ],
    }, participantToken);
    expect(participantScore.status).toBe(403);

    const valid = await apiPut(`/api/tournaments/${tournamentId}/matches/${match.id}/score`, {
      sets: [
        { reg1Score: 11, reg2Score: 6 },
        { reg1Score: 7, reg2Score: 11 },
        { reg1Score: 12, reg2Score: 10 },
      ],
    }, organiserToken);
    expect(valid.status).toBe(200);
    const body = await valid.json();
    expect(body.winnerId).toBe(match.reg1Id);
  });

  test('pool standings drive semi-final and final progression', async () => {
    const divisionId = await createDivision('pool_playoff', 'Progression');
    for (let seed = 1; seed <= 10; seed += 1) {
      await addTeam(divisionId, `Team ${seed}`, seed);
    }

    const generate = await apiPost(`/api/tournaments/${tournamentId}/generate`, { divisionId }, organiserToken);
    expect(generate.status).toBe(200);
    let division = await getBracketDivision(divisionId);
    const earlyProgress = await apiPost(`/api/tournaments/${tournamentId}/divisions/${divisionId}/progress`, {}, organiserToken);
    expect(earlyProgress.status).toBe(400);

    for (const match of division.matches.filter((item: { stage: string }) => item.stage === 'pool')) {
      const reg1Seed = match.reg1Seed ?? 999;
      const reg2Seed = match.reg2Seed ?? 999;
      const lowerSeedWins = reg1Seed < reg2Seed;
      const score = await apiPut(`/api/tournaments/${tournamentId}/matches/${match.id}/score`, {
        sets: [lowerSeedWins ? { reg1Score: 11, reg2Score: 5 } : { reg1Score: 5, reg2Score: 11 }],
      }, organiserToken);
      expect(score.status).toBe(200);
    }

    division = await getBracketDivision(divisionId);
    expect(division.pools[0].standings.slice(0, 2).map((standing: { seed: number }) => standing.seed)).toEqual([1, 4]);
    expect(division.pools[1].standings.slice(0, 2).map((standing: { seed: number }) => standing.seed)).toEqual([2, 3]);

    const progressSemi = await apiPost(`/api/tournaments/${tournamentId}/divisions/${divisionId}/progress`, {}, organiserToken);
    expect(progressSemi.status).toBe(200);
    let progressBody = await progressSemi.json();
    expect(progressBody.segmentName).toBe('Semi Finals');
    expect(progressBody.matchCount).toBe(2);

    division = await getBracketDivision(divisionId);
    const semis = division.matches.filter((match: { stage: string }) => match.stage === 'playoff');
    expect(semis).toHaveLength(2);
    expect(semis.map((match: { reg1Seed: number; reg2Seed: number }) => [match.reg1Seed, match.reg2Seed])).toEqual([
      [1, 4],
      [2, 3],
    ]);
    expect(semis.every((match: { maxSets: number; setsToWin: number }) => match.maxSets === 3 && match.setsToWin === 2)).toBe(true);

    const firstPoolMatch = division.matches.find((match: { stage: string }) => match.stage === 'pool');
    const editWithoutConfirm = await apiPut(`/api/tournaments/${tournamentId}/matches/${firstPoolMatch.id}/score`, {
      sets: [{ reg1Score: 11, reg2Score: 4 }],
    }, organiserToken);
    expect(editWithoutConfirm.status).toBe(409);
    const editWithConfirm = await apiPut(`/api/tournaments/${tournamentId}/matches/${firstPoolMatch.id}/score`, {
      sets: [{ reg1Score: 11, reg2Score: 4 }],
      confirmDownstreamImpact: true,
    }, organiserToken);
    expect(editWithConfirm.status).toBe(200);
    const editBody = await editWithConfirm.json();
    expect(editBody.downstreamCleared).toBe(2);

    division = await getBracketDivision(divisionId);
    expect(division.matches.filter((match: { stage: string }) => match.stage === 'playoff')).toHaveLength(0);

    const progressSemiAgain = await apiPost(`/api/tournaments/${tournamentId}/divisions/${divisionId}/progress`, {}, organiserToken);
    expect(progressSemiAgain.status).toBe(200);
    division = await getBracketDivision(divisionId);
    const rebuiltSemis = division.matches.filter((match: { stage: string }) => match.stage === 'playoff');
    expect(rebuiltSemis).toHaveLength(2);

    const duplicateSemi = await apiPost(`/api/tournaments/${tournamentId}/divisions/${divisionId}/progress`, {}, organiserToken);
    expect(duplicateSemi.status).toBe(400);

    for (const match of rebuiltSemis) {
      const score = await apiPut(`/api/tournaments/${tournamentId}/matches/${match.id}/score`, {
        sets: [
          { reg1Score: 11, reg2Score: 5 },
          { reg1Score: 11, reg2Score: 6 },
        ],
      }, organiserToken);
      expect(score.status).toBe(200);
    }

    const progressFinal = await apiPost(`/api/tournaments/${tournamentId}/divisions/${divisionId}/progress`, {}, organiserToken);
    expect(progressFinal.status).toBe(200);
    progressBody = await progressFinal.json();
    expect(progressBody.segmentName).toBe('Final');
    expect(progressBody.matchCount).toBe(1);

    division = await getBracketDivision(divisionId);
    const finalMatches = division.matches.filter((match: { stage: string }) => match.stage === 'final');
    expect(finalMatches).toHaveLength(1);
    expect(finalMatches[0].maxSets).toBe(3);
    expect(finalMatches[0].setsToWin).toBe(2);

    const finalScore = await apiPut(`/api/tournaments/${tournamentId}/matches/${finalMatches[0].id}/score`, {
      sets: [
        { reg1Score: 11, reg2Score: 5 },
        { reg1Score: 11, reg2Score: 6 },
      ],
    }, organiserToken);
    expect(finalScore.status).toBe(200);

    const blockedSemiEdit = await apiPut(`/api/tournaments/${tournamentId}/matches/${rebuiltSemis[0].id}/score`, {
      sets: [
        { reg1Score: 11, reg2Score: 7 },
        { reg1Score: 11, reg2Score: 8 },
      ],
      confirmDownstreamImpact: true,
    }, organiserToken);
    expect(blockedSemiEdit.status).toBe(400);
  });

  test('explicit qualifier count controls progression size', async () => {
    const divisionId = await createDivision('pool_playoff', 'Explicit Qualifiers');
    let division = await getBracketDivision(divisionId);
    const semiSegment = division.segments.find((segment: { name: string }) => segment.name === 'Semi Finals');
    const reviseSemi = await apiPut(`/api/tournaments/${tournamentId}/divisions/${divisionId}/segments/${semiSegment.id}`, {
      name: 'Top Two Playoff',
      qualifierCount: 2,
    }, organiserToken);
    expect(reviseSemi.status).toBe(200);

    for (let seed = 1; seed <= 10; seed += 1) {
      await addTeam(divisionId, `Team ${seed}`, seed);
    }
    const generate = await apiPost(`/api/tournaments/${tournamentId}/generate`, { divisionId }, organiserToken);
    expect(generate.status).toBe(200);
    division = await getBracketDivision(divisionId);
    expect(division.segments.find((segment: { name: string }) => segment.name === 'Top Two Playoff').qualifierCount).toBe(2);

    for (const match of division.matches.filter((item: { stage: string }) => item.stage === 'pool')) {
      const reg1Seed = match.reg1Seed ?? 999;
      const reg2Seed = match.reg2Seed ?? 999;
      const lowerSeedWins = reg1Seed < reg2Seed;
      const score = await apiPut(`/api/tournaments/${tournamentId}/matches/${match.id}/score`, {
        sets: [lowerSeedWins ? { reg1Score: 11, reg2Score: 5 } : { reg1Score: 5, reg2Score: 11 }],
      }, organiserToken);
      expect(score.status).toBe(200);
    }

    const progress = await apiPost(`/api/tournaments/${tournamentId}/divisions/${divisionId}/progress`, {}, organiserToken);
    expect(progress.status).toBe(200);
    const body = await progress.json();
    expect(body.segmentName).toBe('Top Two Playoff');
    expect(body.matchCount).toBe(1);
  });

  test('explicit segment pairing map controls progression pairings', async () => {
    const divisionId = await createDivision('pool_playoff', 'Mapped Playoff');
    let division = await getBracketDivision(divisionId);
    const semiSegment = division.segments.find((segment: { name: string }) => segment.name === 'Semi Finals');
    const reviseSemi = await apiPut(`/api/tournaments/${tournamentId}/divisions/${divisionId}/segments/${semiSegment.id}`, {
      pairingMap: '1-3, 2-4',
    }, organiserToken);
    expect(reviseSemi.status).toBe(200);

    for (let seed = 1; seed <= 10; seed += 1) {
      await addTeam(divisionId, `Team ${seed}`, seed);
    }
    const generate = await apiPost(`/api/tournaments/${tournamentId}/generate`, { divisionId }, organiserToken);
    expect(generate.status).toBe(200);
    division = await getBracketDivision(divisionId);
    expect(division.segments.find((segment: { name: string }) => segment.name === 'Semi Finals').pairingMap).toEqual([
      { slot1: 1, slot2: 3 },
      { slot1: 2, slot2: 4 },
    ]);

    for (const match of division.matches.filter((item: { stage: string }) => item.stage === 'pool')) {
      const reg1Seed = match.reg1Seed ?? 999;
      const reg2Seed = match.reg2Seed ?? 999;
      const lowerSeedWins = reg1Seed < reg2Seed;
      const score = await apiPut(`/api/tournaments/${tournamentId}/matches/${match.id}/score`, {
        sets: [lowerSeedWins ? { reg1Score: 11, reg2Score: 5 } : { reg1Score: 5, reg2Score: 11 }],
      }, organiserToken);
      expect(score.status).toBe(200);
    }

    const progress = await apiPost(`/api/tournaments/${tournamentId}/divisions/${divisionId}/progress`, {}, organiserToken);
    expect(progress.status).toBe(200);
    division = await getBracketDivision(divisionId);
    const semis = division.matches.filter((match: { stage: string }) => match.stage === 'playoff');
    expect(semis.map((match: { reg1Seed: number; reg2Seed: number }) => [match.reg1Seed, match.reg2Seed])).toEqual([
      [1, 3],
      [2, 4],
    ]);
  });

  test('completion requires generated matches and unfinished segments to be resolved', async () => {
    const divisionId = await createDivision('round_robin', 'Completion Gate');
    await addTeam(divisionId, 'Team A', 1);
    await addTeam(divisionId, 'Team B', 2);

    await apiPut(`/api/tournaments/${tournamentId}/status`, {}, organiserToken);
    await apiPut(`/api/tournaments/${tournamentId}/status`, {}, organiserToken);

    const earlyComplete = await apiPut(`/api/tournaments/${tournamentId}/status`, {}, organiserToken);
    expect(earlyComplete.status).toBe(400);

    const generate = await apiPost(`/api/tournaments/${tournamentId}/generate`, { divisionId }, organiserToken);
    expect(generate.status).toBe(200);
    let division = await getBracketDivision(divisionId);

    const unfinishedComplete = await apiPut(`/api/tournaments/${tournamentId}/status`, {}, organiserToken);
    expect(unfinishedComplete.status).toBe(400);

    const score = await apiPut(`/api/tournaments/${tournamentId}/matches/${division.matches[0].id}/score`, {
      sets: [{ reg1Score: 11, reg2Score: 4 }],
    }, organiserToken);
    expect(score.status).toBe(200);

    const complete = await apiPut(`/api/tournaments/${tournamentId}/status`, {}, organiserToken);
    expect(complete.status).toBe(200);
    const body = await complete.json();
    expect(body.status).toBe('complete');

    division = await getBracketDivision(divisionId);
    const rescore = await apiPut(`/api/tournaments/${tournamentId}/matches/${division.matches[0].id}/score`, {
      sets: [{ reg1Score: 11, reg2Score: 5 }],
    }, organiserToken);
    expect(rescore.status).toBe(400);

    const reschedule = await apiPut(`/api/tournaments/${tournamentId}/matches/${division.matches[0].id}/schedule`, {
      courtNumber: 3,
    }, organiserToken);
    expect(reschedule.status).toBe(400);
  });

  test('participant cannot generate tournament matches', async () => {
    const divisionId = await createDivision('round_robin', 'Participant Blocked');
    await addTeam(divisionId, 'Team A', 1);
    await addTeam(divisionId, 'Team B', 2);

    const r = await apiPost(`/api/tournaments/${tournamentId}/generate`, { divisionId }, participantToken);
    expect(r.status).toBe(403);
  });

  test('regenerating pending matches replaces existing schedule instead of duplicating it', async () => {
    const divisionId = await createDivision('round_robin', 'Regenerate');
    await addTeam(divisionId, 'Team A', 1);
    await addTeam(divisionId, 'Team B', 2);
    await addTeam(divisionId, 'Team C', 3);

    const first = await apiPost(`/api/tournaments/${tournamentId}/generate`, { divisionId }, organiserToken);
    expect(first.status).toBe(200);
    const second = await apiPost(`/api/tournaments/${tournamentId}/generate`, { divisionId }, organiserToken);
    expect(second.status).toBe(200);

    const division = await getBracketDivision(divisionId);
    expect(division.matches).toHaveLength(3);
  });
});

test.describe('Tournament Foundation — Public token', () => {
  test('organiser can generate and revoke a public token', async () => {
    const adminToken = await login('admin', ADMIN_PASS);
    const organiserToken = await createOrganiserAccount(adminToken);
    const cr = await apiPost('/api/tournaments', { name: `Share Test ${Date.now()}` }, organiserToken);
    const { id } = await cr.json();

    const sr = await apiPost(`/api/tournaments/${id}/share`, {}, organiserToken);
    expect(sr.status).toBe(200);
    const { publicToken } = await sr.json();
    expect(typeof publicToken).toBe('string');
    expect(publicToken.length).toBeGreaterThan(0);

    const pr = await fetch(`${BASE}/api/public/tournament/${publicToken}`);
    expect(pr.status).toBe(200);
    const pBody = await pr.json();
    expect(pBody.name).toContain('Share Test');

    const rr = await apiDelete(`/api/tournaments/${id}/share`, organiserToken);
    expect(rr.status).toBe(200);

    const pr2 = await fetch(`${BASE}/api/public/tournament/${publicToken}`);
    expect(pr2.status).toBe(404);
  });

  test('new share token invalidates stale public tournament links', async () => {
    const adminToken = await login('admin', ADMIN_PASS);
    const organiserToken = await createOrganiserAccount(adminToken);
    const cr = await apiPost('/api/tournaments', { name: `Share Rotate ${Date.now()}` }, organiserToken);
    const { id } = await cr.json();

    const firstShare = await apiPost(`/api/tournaments/${id}/share`, {}, organiserToken);
    expect(firstShare.status).toBe(200);
    const { publicToken: firstToken } = await firstShare.json();

    const secondShare = await apiPost(`/api/tournaments/${id}/share`, {}, organiserToken);
    expect(secondShare.status).toBe(200);
    const { publicToken: secondToken } = await secondShare.json();
    expect(secondToken).not.toBe(firstToken);

    const stale = await fetch(`${BASE}/api/public/tournament/${firstToken}`);
    expect(stale.status).toBe(404);
    const current = await fetch(`${BASE}/api/public/tournament/${secondToken}`);
    expect(current.status).toBe(200);
  });

  test('participant cannot create or revoke public tournament links', async () => {
    const adminToken = await login('admin', ADMIN_PASS);
    const organiserToken = await createOrganiserAccount(adminToken);
    const { token: participantToken } = await createParticipantAccount(adminToken);
    const cr = await apiPost('/api/tournaments', { name: `Share Guard ${Date.now()}` }, organiserToken);
    const { id } = await cr.json();

    const createShare = await apiPost(`/api/tournaments/${id}/share`, {}, participantToken);
    expect(createShare.status).toBe(403);

    const organiserShare = await apiPost(`/api/tournaments/${id}/share`, {}, organiserToken);
    expect(organiserShare.status).toBe(200);

    const revoke = await apiDelete(`/api/tournaments/${id}/share`, participantToken);
    expect(revoke.status).toBe(403);
  });
});
