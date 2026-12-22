const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { before, after, test } = require('node:test');
const jwt = require('jsonwebtoken');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pickleball-sit-outs-'));
process.env.DATA_DIR = directory;
process.env.JWT_SECRET = 'isolated-sit-out-test-signing-secret';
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

async function call(method, route, body) {
  const response = await fetch(`${base}${route}`, {
    method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() };
}

// Player 1 and 2 rest first with the lowest counts, so counts alone would rest them again.
async function fixture({ gameType, settings = {}, publish = true }) {
  const db = getDb();
  counter += 1;
  const ids = Array.from({ length: 10 }, (_, i) => Number(
    db.prepare('INSERT INTO players (name, rating, clubId) VALUES (?, ?, ?)').run(`Sit ${counter}-${i}`, 5 + i * 0.1, clubId).lastInsertRowid,
  ));
  const sessionId = (await call('POST', '/sessions', { name: `Sit session ${counter}` })).body.id;
  assert.equal((await call('PUT', `/sessions/${sessionId}/activate`, {})).status, 200);
  const payload = {
    courts: [0, 1].map((i) => ({
      courtNumber: i + 1,
      team1: [ids[2 + i * 4], ids[3 + i * 4]],
      team2: [ids[4 + i * 4], ids[5 + i * 4]],
    })),
    sittingOutIds: ids.slice(0, 2),
    gameType,
    isRanked: false,
    autoGenerateNext: true,
    generationSettings: {
      activePlayerIds: ids,
      sitOutCounts: Object.fromEntries(ids.slice(2).map((id) => [id, 5])),
      courtCount: 2,
      ...settings,
    },
  };
  let round = null;
  if (publish) {
    const published = await call('POST', `/sessions/${sessionId}/rounds`, payload);
    assert.equal(published.status, 200, JSON.stringify(published.body));
    round = published.body.round;
  }
  return { ids, sessionId, round, payload };
}

const openRound = (sessionId) => getDb().prepare("SELECT * FROM session_rounds WHERE sessionId = ? AND status = 'open'").get(sessionId);
const resters = (roundId) => getDb().prepare('SELECT playerId FROM session_round_sitouts WHERE roundId = ?').all(roundId).map((row) => row.playerId);

async function score(roundId) {
  for (const court of getDb().prepare('SELECT id FROM session_round_courts WHERE roundId = ?').all(roundId)) {
    const result = await call('PUT', `/session-round-courts/${court.id}/score`, { team1Score: 11, team2Score: 5 });
    assert.equal(result.status, 200, JSON.stringify(result.body));
  }
}

for (const gameType of ['skill', 'variety', 'rating', 'development']) {
  test(`scored ${gameType} rounds never rest the same player twice in a row`, async () => {
    const f = await fixture({ gameType });
    let round = openRound(f.sessionId);
    let last = resters(round.id);
    for (let i = 0; i < 8; i += 1) {
      await score(round.id);
      round = openRound(f.sessionId);
      const now = resters(round.id);
      assert.equal(now.length, 2);
      assert.deepEqual(now.filter((id) => last.includes(id)), [], `round ${round.roundNumber}`);
      last = now;
    }
    const counts = JSON.parse(round.generationSettings).sitOutCounts;
    assert.ok(Object.values(counts).every((count) => count < 20), 'stored counts stay real counts');
  });
}

test('next matchup never rests the same player twice in a row, with or without locked pairs', async () => {
  for (const pairs of [[], [[0, 1], [4, 5]]]) {
    const f = await fixture({ gameType: 'variety' });
    const db = getDb();
    const settings = JSON.parse(openRound(f.sessionId).generationSettings);
    settings.fixedPairIds = pairs.map((pair) => pair.map((i) => f.ids[i]));
    db.prepare('UPDATE session_rounds SET generationSettings = ? WHERE id = ?').run(JSON.stringify(settings), f.round.id);
    let round = openRound(f.sessionId);
    let last = resters(round.id);
    for (let i = 0; i < 12; i += 1) {
      assert.equal((await call('POST', `/session-rounds/${round.id}/next-matchup`, {})).status, 200);
      round = openRound(f.sessionId);
      const now = resters(round.id);
      assert.deepEqual(now.filter((id) => last.includes(id)), [], `round ${round.roundNumber}`);
      last = now;
    }
  }
});

test('manual Rating picks list last round\'s resters last and mark them', async () => {
  const f = await fixture({ gameType: 'rating', settings: { ratingSitOutMode: 'manual' } });
  await score(f.round.id);
  const board = await call('GET', '/sessions/active/round-board');
  assert.equal(board.body.status, 'rating_manual_pending', JSON.stringify(board.body));
  const players = board.body.ratingNext.activePlayers;
  assert.deepEqual(players.slice(-2).map((player) => player.id).sort((a, b) => a - b), f.ids.slice(0, 2));
  assert.deepEqual(players.filter((player) => player.satOutLastRound).map((player) => player.id).sort((a, b) => a - b), f.ids.slice(0, 2));
});

test('the session roster reports who rests immediately before the next generated round', async () => {
  const f = await fixture({ gameType: 'skill', publish: false });
  const last = async () => {
    const ids = (await call('GET', `/sessions/${f.sessionId}/players`)).body.lastSitOutIds;
    return ids && ids.sort((a, b) => a - b);
  };
  assert.equal(await last(), null);
  const published = await call('POST', `/sessions/${f.sessionId}/rounds`, { ...f.payload, autoGenerateNext: false });
  assert.equal(published.status, 200);
  assert.deepEqual(await last(), f.ids.slice(0, 2));

  // A queued round is played before anything generated now.
  const queued = {
    ...f.payload,
    autoGenerateNext: false,
    courts: [0, 1].map((i) => ({ courtNumber: i + 1, team1: [f.ids[i * 4], f.ids[i * 4 + 1]], team2: [f.ids[i * 4 + 2], f.ids[i * 4 + 3]] })),
    sittingOutIds: f.ids.slice(8),
  };
  assert.equal((await call('POST', `/sessions/${f.sessionId}/queued-rounds`, queued)).status, 200);
  assert.deepEqual(await last(), f.ids.slice(8));

  getDb().prepare("UPDATE queued_session_rounds SET status = 'cancelled' WHERE sessionId = ?").run(f.sessionId);
  assert.deepEqual(await last(), f.ids.slice(0, 2));
});

test('planning state remembers the last resters between visits', async () => {
  const f = await fixture({ gameType: 'skill', publish: false });
  assert.deepEqual((await call('PUT', '/planning-state', { lastSitOutIds: [f.ids[0], 'bad'] })).body.lastSitOutIds, [f.ids[0]]);
  assert.deepEqual((await call('GET', '/planning-state')).body.lastSitOutIds, [f.ids[0]]);
  assert.equal((await call('PUT', '/planning-state', {})).body.lastSitOutIds, null);
});
