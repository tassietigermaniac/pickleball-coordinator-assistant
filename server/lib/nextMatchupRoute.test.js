const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { before, after, test } = require('node:test');
const jwt = require('jsonwebtoken');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pickleball-next-matchup-'));
process.env.DATA_DIR = directory;
process.env.JWT_SECRET = 'isolated-next-matchup-test-signing-secret';
process.env.ADMIN_PASSWORD = 'IsolatedTestPassword42';

const { getDb, initDb } = require('../db');
const app = require('../index');
let server;
let base;
let headers;
let clubId;
let counter = 0;

before(async () => {
  initDb();
  const db = getDb();
  const user = db.prepare("SELECT id FROM users WHERE username = 'admin'").get();
  clubId = db.prepare('SELECT id FROM clubs ORDER BY id LIMIT 1').get().id;
  headers = {
    authorization: `Bearer ${jwt.sign({ id: user.id }, process.env.JWT_SECRET)}`,
    'X-Club-Id': String(clubId),
    'Content-Type': 'application/json',
  };
  server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  getDb().close();
  fs.rmSync(directory, { force: true, recursive: true });
});

async function call(method, route, body, extraHeaders = {}) {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: { ...headers, ...extraHeaders },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() };
}

async function fixture({ players = 5, gameType = 'variety', autoGenerateNext = true, isRanked = true, scoreApprovalRequired = false } = {}) {
  const db = getDb();
  counter += 1;
  const ids = Array.from({ length: players }, (_, i) => Number(
    db.prepare('INSERT INTO players (name, rating, clubId) VALUES (?, 5, ?)').run(`Next ${counter}-${i}`, clubId).lastInsertRowid,
  ));
  const sessionId = (await call('POST', '/sessions', { name: `Next session ${counter}` })).body.id;
  assert.equal((await call('PUT', `/sessions/${sessionId}/activate`, {})).status, 200);
  const courtCount = Math.floor(players / 4);
  const payload = {
    courts: Array.from({ length: courtCount }, (_, i) => ({
      courtNumber: i + 1,
      team1: [ids[i * 4], ids[i * 4 + 1]],
      team2: [ids[i * 4 + 2], ids[i * 4 + 3]],
    })),
    sittingOutIds: ids.slice(courtCount * 4),
    gameType,
    isRanked,
    autoGenerateNext,
    scoreApprovalRequired,
    generationSettings: { activePlayerIds: ids, sitOutCounts: {}, courtCount },
  };
  const published = await call('POST', `/sessions/${sessionId}/rounds`, payload);
  assert.equal(published.status, 200, JSON.stringify(published.body));
  return { ids, sessionId, round: published.body.round, payload };
}

const openRound = (sessionId) => getDb().prepare("SELECT * FROM session_rounds WHERE sessionId = ? AND status = 'open'").get(sessionId);
const next = (roundId, body = {}) => call('POST', `/session-rounds/${roundId}/next-matchup`, body);
const pairKey = (a, b) => [a, b].sort((x, y) => x - y).join('_');

test('next matchup records nothing against players but remembers sit-outs and pairings', async () => {
  const db = getDb();
  const f = await fixture();
  const playersBefore = db.prepare(`SELECT * FROM players WHERE id IN (${f.ids.join(',')})`).all();
  const matchesBefore = db.prepare('SELECT COUNT(*) AS n FROM matches').get().n;

  const result = await next(f.round.id);
  assert.equal(result.status, 200, JSON.stringify(result.body));

  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM matches').get().n, matchesBefore);
  assert.deepEqual(db.prepare(`SELECT * FROM players WHERE id IN (${f.ids.join(',')})`).all(), playersBefore);
  assert.deepEqual((await call('GET', `/sessions/${f.sessionId}/stats`)).body, []);

  const round2 = openRound(f.sessionId);
  assert.equal(round2.id, result.body.nextRoundId);
  assert.equal(round2.roundNumber, 2);
  const restedFirst = f.round.sittingOut[0].id;
  assert.equal(JSON.parse(round2.generationSettings).sitOutCounts[restedFirst], 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM session_round_sitouts WHERE roundId = ? AND playerId = ?').get(round2.id, restedFirst).n, 0);

  const rows = (await call('GET', `/sessions/${f.sessionId}/opponent-frequencies`)).body;
  const byPair = new Map(rows.map((row) => [pairKey(row.playerId1, row.playerId2), row]));
  const [a, b, c, d] = f.ids;
  assert.equal(rows.length, 6);
  for (const [x, y] of [[a, b], [c, d]]) {
    assert.equal(byPair.get(pairKey(x, y)).partnerCount, 1);
    assert.equal(byPair.get(pairKey(x, y)).recentPartnerCount, 1);
  }
  for (const [x, y] of [[a, c], [a, d], [b, c], [b, d]]) assert.equal(byPair.get(pairKey(x, y)).opponentCount, 1);
});

test('repeated next matchups give four players every partner once before any repeat', async () => {
  const db = getDb();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const f = await fixture({ players: 4 });
    let round = openRound(f.sessionId);
    const partners = [];
    for (let i = 0; i < 3; i += 1) {
      const court = db.prepare('SELECT * FROM session_round_courts WHERE roundId = ?').get(round.id);
      partners.push(pairKey(court.team1Player1Id, court.team1Player2Id), pairKey(court.team2Player1Id, court.team2Player2Id));
      assert.equal((await next(round.id)).status, 200);
      round = openRound(f.sessionId);
    }
    assert.equal(new Set(partners).size, 6, partners.join(' '));
  }
});

test('next matchup works with auto-generate off and publishes a queued round first', async () => {
  const f = await fixture({ players: 4, autoGenerateNext: false });
  assert.equal((await call('POST', `/sessions/${f.sessionId}/queued-rounds`, f.payload)).status, 200);
  assert.equal((await next(f.round.id)).status, 200);
  const queue = (await call('GET', `/sessions/${f.sessionId}/queued-rounds`)).body;
  assert.equal(queue[0].status, 'published');
  const second = openRound(f.sessionId);
  assert.equal(queue[0].publishedRoundId, second.id);
  assert.equal((await next(second.id)).status, 200);
  const third = openRound(f.sessionId);
  assert.equal(third.roundNumber, 3);
  assert.equal(third.autoGenerateNext, 0);
});

test('entered scores are only dropped when the coordinator confirms', async () => {
  const db = getDb();
  const f = await fixture({ players: 8 });
  assert.equal((await call('PUT', `/session-round-courts/${f.round.courts[0].id}/score`, { team1Score: 11, team2Score: 4 })).status, 200);
  const refused = await next(f.round.id);
  assert.equal(refused.status, 409);
  assert.equal(openRound(f.sessionId).id, f.round.id);
  assert.equal((await next(f.round.id, { discardScores: true })).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM matches WHERE sessionId = ?').get(f.sessionId).n, 0);
});

test('a second press on the same round, other modes and impossible rounds change nothing', async () => {
  const db = getDb();
  const f = await fixture({ players: 4 });
  assert.equal((await next(f.round.id)).status, 200);
  assert.equal((await next(f.round.id)).status, 409);
  assert.equal(openRound(f.sessionId).roundNumber, 2);

  const skill = await fixture({ players: 4, gameType: 'skill' });
  assert.equal((await next(skill.round.id)).status, 400);
  assert.equal(openRound(skill.sessionId).id, skill.round.id);

  const small = await fixture({ players: 4 });
  const settings = JSON.parse(openRound(small.sessionId).generationSettings);
  db.prepare('UPDATE session_rounds SET generationSettings = ? WHERE id = ?')
    .run(JSON.stringify({ ...settings, activePlayerIds: small.ids.slice(0, 3) }), small.round.id);
  const failed = await next(small.round.id);
  assert.equal(failed.status, 400);
  assert.match(failed.body.error, /at least four/i);
  assert.equal(openRound(small.sessionId).id, small.round.id);
});

test('viewers and other clubs cannot use next matchup', async () => {
  const db = getDb();
  const f = await fixture({ players: 4 });
  const viewerId = Number(db.prepare("INSERT INTO users (username, passwordHash, role, clubId) VALUES (?, 'x', 'viewer', ?)").run(`next_viewer_${counter}`, clubId).lastInsertRowid);
  db.prepare('INSERT OR IGNORE INTO user_clubs (userId, clubId) VALUES (?, ?)').run(viewerId, clubId);
  const viewer = { authorization: `Bearer ${jwt.sign({ id: viewerId }, process.env.JWT_SECRET)}` };
  assert.equal((await call('POST', `/session-rounds/${f.round.id}/next-matchup`, {}, viewer)).status, 403);
  const otherClub = Number(db.prepare('INSERT INTO clubs (name) VALUES (?)').run(`Other ${counter}`).lastInsertRowid);
  assert.equal((await call('POST', `/session-rounds/${f.round.id}/next-matchup`, {}, { 'X-Club-Id': String(otherClub) })).status, 404);
  assert.equal(openRound(f.sessionId).id, f.round.id);
});

test('scored rounds and skipped rounds combine, and a deleted match is still forgotten', async () => {
  const db = getDb();
  const f = await fixture({ players: 4 });
  assert.equal((await call('PUT', `/session-round-courts/${f.round.courts[0].id}/score`, { team1Score: 11, team2Score: 4 })).status, 200);
  assert.equal((await next(openRound(f.sessionId).id)).status, 200);
  const total = async () => (await call('GET', `/sessions/${f.sessionId}/opponent-frequencies`)).body.reduce((sum, row) => sum + row.count, 0);
  assert.equal(await total(), 12);
  db.prepare('DELETE FROM matches WHERE sessionId = ?').run(f.sessionId);
  assert.equal(await total(), 6);
});

test('next matchup games show in the session as unrecorded games', async () => {
  const f = await fixture();
  const [a, b, c, d] = f.ids;
  assert.deepEqual((await call('GET', `/sessions/${f.sessionId}/unrecorded-games`)).body, []);

  assert.equal((await next(f.round.id)).status, 200);
  const games = (await call('GET', `/sessions/${f.sessionId}/unrecorded-games`));
  assert.equal(games.status, 200, JSON.stringify(games.body));
  assert.equal(games.body.length, 1);
  const [game] = games.body;
  assert.equal(game.roundNumber, 1);
  assert.equal(game.courtNumber, 1);
  assert.deepEqual(game.team1Players.map((p) => p.playerId), [a, b]);
  assert.deepEqual(game.team2Players.map((p) => p.playerId), [c, d]);
  assert.ok(game.team1Players.every((p) => typeof p.playerName === 'string' && p.playerName.length > 0));

  // The new open round is not listed until it, too, ends without results.
  assert.equal((await call('GET', `/sessions/${f.sessionId}/matches`)).body.length, 0);
  const otherClub = Number(getDb().prepare("INSERT INTO clubs (name) VALUES ('Unrecorded other club')").run().lastInsertRowid);
  assert.equal((await call('GET', `/sessions/${f.sessionId}/unrecorded-games`, undefined, { 'X-Club-Id': String(otherClub) })).status, 404);
});

test('manual generation gets the same pair history as automatic generation', async () => {
  const { loadSessionPairHistory } = require('../utils/matchups');
  const f = await fixture({ players: 9 });
  assert.equal((await next(f.round.id)).status, 200);
  const latestRound = getDb().prepare(
    "SELECT id FROM session_rounds WHERE sessionId = ? AND status = 'complete' ORDER BY roundNumber DESC LIMIT 1",
  ).get(f.sessionId);
  const automatic = loadSessionPairHistory(getDb(), f.sessionId, clubId, latestRound.id);
  const rows = (await call('GET', `/sessions/${f.sessionId}/opponent-frequencies`)).body;
  const fromRows = (field) => new Map(rows.filter((row) => row[field] > 0).map((row) => [`${row.playerId1}_${row.playerId2}`, row[field]]));
  const sorted = (map) => [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  assert.deepEqual(sorted(fromRows('opponentCount')), sorted(automatic.opponents));
  assert.deepEqual(sorted(fromRows('partnerCount')), sorted(automatic.partners));
  assert.deepEqual(sorted(fromRows('recentPartnerCount')), sorted(automatic.recentPartners));
  assert.deepEqual(sorted(fromRows('recentOpponentCount')), sorted(automatic.recentOpponents));
  assert.equal(automatic.recentOpponents.size, 8);
});

test('manual and automatic pair history also match after a scored round', async () => {
  const { loadSessionPairHistory } = require('../utils/matchups');
  const f = await fixture({ players: 9, autoGenerateNext: false });
  const courts = getDb().prepare('SELECT id FROM session_round_courts WHERE roundId = ?').all(f.round.id);
  for (const court of courts) {
    const scored = await call('PUT', `/session-round-courts/${court.id}/score`, { team1Score: 11, team2Score: 7 });
    assert.equal(scored.status, 200, JSON.stringify(scored.body));
  }
  const automatic = loadSessionPairHistory(getDb(), f.sessionId, clubId, f.round.id);
  const rows = (await call('GET', `/sessions/${f.sessionId}/opponent-frequencies`)).body;
  const fromRows = (field) => new Map(rows.filter((row) => row[field] > 0).map((row) => [`${row.playerId1}_${row.playerId2}`, row[field]]));
  const sorted = (map) => [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  for (const [field, map] of [
    ['opponentCount', automatic.opponents],
    ['partnerCount', automatic.partners],
    ['recentPartnerCount', automatic.recentPartners],
    ['recentOpponentCount', automatic.recentOpponents],
  ]) {
    assert.deepEqual(sorted(fromRows(field)), sorted(map), field);
  }
  assert.equal(automatic.recentOpponents.size, 8);
});
