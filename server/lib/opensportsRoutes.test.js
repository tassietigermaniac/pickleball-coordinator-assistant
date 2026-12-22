const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { before, after, test } = require('node:test');
const jwt = require('jsonwebtoken');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pickleball-opensports-routes-'));
process.env.DATA_DIR = directory;
process.env.JWT_SECRET = 'isolated-opensports-route-test-signing-secret';
process.env.ADMIN_PASSWORD = 'IsolatedTestPassword42';

const { getDb, initDb } = require('../db');
const app = require('../index');
const realFetch = globalThis.fetch;
const friendly = { error: "Couldn't load that OpenSports event. Check the link and try again in a moment." };
let server;
let base;
let headers;
let sessionId;

before(async () => {
  initDb();
  const db = getDb();
  const user = db.prepare("SELECT id FROM users WHERE username = 'admin'").get();
  const clubId = db.prepare('SELECT id FROM clubs ORDER BY id LIMIT 1').get().id;
  sessionId = Number(db.prepare("INSERT INTO sessions (name, clubId) VALUES ('OpenSports route test', ?)").run(clubId).lastInsertRowid);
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

// Requests to the test server go through; requests to OpenSports get `upstream`.
function mockOpenSports(t, upstream) {
  return t.mock.method(globalThis, 'fetch', (url, options) => (
    String(url).startsWith(base) ? realFetch(url, options) : upstream(url, options)
  ));
}

const eventUrl = 'https://opensports.net/posts/test';
const routes = () => [
  ['GET', `/opensports/attendees?url=${encodeURIComponent(eventUrl)}`, undefined],
  ['POST', `/sessions/${sessionId}/opensports/refresh`, { url: eventUrl }],
  ['POST', `/sessions/${sessionId}/opensports/sync-planned`, { url: eventUrl }],
];

async function call(method, route, body) {
  const response = await fetch(base + route, { method, headers, body: body && JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}

for (const [label, upstream] of [
  ['an OpenSports error page', async () => new Response('gone', { status: 404 })],
  ['a refused redirect', async () => new Response(null, { status: 302, headers: { Location: 'https://example.org/' } })],
  ['a network failure', async () => { throw new TypeError('fetch failed'); }],
  ['unreadable page data', async () => new Response('<script id="__NEXT_DATA__" type="application/json">{broken</script>')],
]) {
  test(`${label} gives every OpenSports route a friendly 502`, async (t) => {
    const log = t.mock.method(console, 'error', () => {});
    mockOpenSports(t, upstream);
    for (const [method, route, body] of routes()) {
      assert.deepEqual(await call(method, route, body), { status: 502, body: friendly }, `${method} ${route}`);
    }
    assert.equal(log.mock.callCount(), routes().length, 'details are logged on the server');
  });
}

test('a missing event is a 422 and does not clear planned players or the saved event', async (t) => {
  const db = getDb();
  const clubId = db.prepare('SELECT clubId FROM sessions WHERE id = ?').get(sessionId).clubId;
  const playerId = Number(db.prepare("INSERT INTO players (name, rating, clubId) VALUES ('Planned Player', 5, ?)").run(clubId).lastInsertRowid);
  db.prepare('INSERT INTO session_players (sessionId, playerId) VALUES (?, ?)').run(sessionId, playerId);
  db.prepare("UPDATE sessions SET opensportsTitle = 'Saved event' WHERE id = ?").run(sessionId);
  // The page OpenSports serves for an event that does not exist.
  const placeholder = '<script id="__NEXT_DATA__" type="application/json">{"props":{"initialState":{"postDetail":{"list":[{"aliasID":"x","loading":false,"error":true}]}}}}</script>';
  mockOpenSports(t, async () => new Response(placeholder));

  for (const [method, route, body] of routes()) {
    const result = await call(method, route, body);
    assert.equal(result.status, 422, `${method} ${route}`);
    assert.match(result.body.error, /Couldn't find that OpenSports event/);
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM session_players WHERE sessionId = ?').get(sessionId).n, 1);
  assert.equal(db.prepare('SELECT opensportsTitle FROM sessions WHERE id = ?').get(sessionId).opensportsTitle, 'Saved event');
});

// ---- Sync planned players: only a complete, readable roster may replace the list ----

const page = (post) => `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { initialState: { postDetail: { list: [post] } } } })}</script>`;
const order = (firstName, lastName) => ({ id: 1, status: 'paid', attendeeSummary: [{ userSummary: { firstName, lastName, userID: 9 } }] });

// A fresh session with two planned players and saved event details.
function plannedSession(tag) {
  const db = getDb();
  const clubId = db.prepare('SELECT clubId FROM sessions WHERE id = ?').get(sessionId).clubId;
  const id = Number(db.prepare(`
    INSERT INTO sessions (name, clubId, opensportsUrl, opensportsTitle) VALUES (?, ?, ?, 'Saved event')
  `).run(`Sync ${tag}`, clubId, eventUrl).lastInsertRowid);
  for (const name of [`Ana Lee ${tag}`, `Ben Ng ${tag}`]) {
    const playerId = Number(db.prepare('INSERT INTO players (name, rating, clubId) VALUES (?, 5, ?)').run(name, clubId).lastInsertRowid);
    db.prepare('INSERT INTO session_players (sessionId, playerId) VALUES (?, ?)').run(id, playerId);
  }
  return id;
}
const plannedNames = (id) => getDb().prepare(`
  SELECT p.name FROM session_players sp JOIN players p ON p.id = sp.playerId WHERE sp.sessionId = ? ORDER BY p.name
`).all(id).map((row) => row.name);
const savedTitle = (id) => getDb().prepare('SELECT opensportsTitle FROM sessions WHERE id = ?').get(id).opensportsTitle;
const syncPlanned = (id) => call('POST', `/sessions/${id}/opensports/sync-planned`, { url: eventUrl });

test('sync-planned keeps the planned list and saved event when the roster is not trustworthy', async (t) => {
  for (const [label, post] of [
    ['no attendee list', (tag) => ({ title: 'Looks valid', registeredAttendees: 14 })],
    ['empty list, count missing', () => ({ title: 'Looks valid', attending: [] })],
    ['empty list, count null', () => ({ title: 'Looks valid', registeredAttendees: null, attending: [] })],
    ['empty list, count as text', () => ({ title: 'Looks valid', registeredAttendees: '14', attending: [] })],
    ['fewer names than registrations', (tag) => ({ title: 'Looks valid', registeredAttendees: 2, attending: [order('Ana', `Lee ${tag}`)] })],
    ['one unreadable record', (tag) => ({ title: 'Looks valid', registeredAttendees: 2, attending: [order('Ana', `Lee ${tag}`), { attendeeSummary: [{ userSummary: {} }] }] })],
    ['attendees hidden', () => ({ title: 'Looks valid', hideAttendees: true, registeredAttendees: 2 })],
  ]) {
    const tag = label.replace(/\W+/g, '');
    const id = plannedSession(tag);
    const before = plannedNames(id);
    t.mock.restoreAll();
    mockOpenSports(t, async () => new Response(page(post(tag))));
    const result = await syncPlanned(id);
    assert.equal(result.status, 422, label);
    assert.deepEqual(plannedNames(id), before, `${label}: planned players unchanged`);
    assert.equal(savedTitle(id), 'Saved event', `${label}: saved event unchanged`);
  }
});

test('sync-planned replaces the list from a complete roster', async (t) => {
  const id = plannedSession('Full');
  mockOpenSports(t, async () => new Response(page({ title: 'Social', registeredAttendees: 1, attending: [order('Ana', 'Lee Full')] })));
  const result = await syncPlanned(id);
  assert.equal(result.status, 200);
  assert.deepEqual(plannedNames(id), ['Ana Lee Full']);
  assert.equal(savedTitle(id), 'Social');
});

test('sync-planned clears the list only for an explicit empty roster with zero registrations', async (t) => {
  const id = plannedSession('Empty');
  mockOpenSports(t, async () => new Response(page({ title: 'Quiet night', hideAttendees: false, registeredAttendees: 0, attending: [] })));
  const result = await syncPlanned(id);
  assert.equal(result.status, 200);
  assert.deepEqual(plannedNames(id), []);
  assert.equal(savedTitle(id), 'Quiet night');
});

test('sync-planned changes nothing when any attendee cannot be added', async (t) => {
  const id = plannedSession('Partial');
  const db = getDb();
  const before = {
    planned: plannedNames(id),
    players: db.prepare('SELECT COUNT(*) AS n FROM players').get().n,
    session: db.prepare('SELECT opensportsUrl, opensportsTitle, opensportsSnapshotJson, opensportsLastSyncAt FROM sessions WHERE id = ?').get(id),
  };
  const tooLong = 'X'.repeat(81);
  mockOpenSports(t, async () => new Response(page({
    title: 'Partly importable', registeredAttendees: 2, attending: [order('Cara', 'New Partial'), order(tooLong, '')],
  })));
  const result = await syncPlanned(id);
  assert.equal(result.status, 422);
  assert.match(result.body.error, /nothing was changed/);
  assert.equal(result.body.failed.length, 1);
  assert.deepEqual(plannedNames(id), before.planned, 'planned players unchanged');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM players').get().n, before.players, 'the valid new attendee was not created');
  assert.deepEqual(
    db.prepare('SELECT opensportsUrl, opensportsTitle, opensportsSnapshotJson, opensportsLastSyncAt FROM sessions WHERE id = ?').get(id),
    before.session,
    'saved event details unchanged',
  );
});

test('a session deleted while OpenSports is loading gives a 404, not a stalled request', async (t) => {
  for (const action of ['refresh', 'sync-planned']) {
    const id = plannedSession(`Gone${action.replace(/\W/g, '')}`);
    const players = getDb().prepare('SELECT COUNT(*) AS n FROM players').get().n;
    mockOpenSports(t, async () => {
      getDb().prepare('DELETE FROM sessions WHERE id = ?').run(id);
      return new Response(page({ title: 'Social', registeredAttendees: 1, attending: [order('Dee', `Gone ${action}`)] }));
    });
    const result = await call('POST', `/sessions/${id}/opensports/${action}`, { url: eventUrl });
    assert.deepEqual(result, { status: 404, body: { error: 'Session not found.' } }, action);
    assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM players').get().n, players, `${action}: no players created`);
    t.mock.restoreAll();
  }
});

test('an unexpected database error during sync-planned reaches the JSON error handler', async (t) => {
  const id = plannedSession('DbError');
  const before = plannedNames(id);
  const log = t.mock.method(console, 'error', () => {});
  mockOpenSports(t, async () => {
    // Make the planned-list write fail after the event details are saved.
    getDb().exec(`CREATE TEMP TRIGGER fail_sync BEFORE DELETE ON session_players
      WHEN OLD.sessionId = ${id} BEGIN SELECT RAISE(ABORT, 'simulated failure'); END`);
    return new Response(page({ title: 'Social', registeredAttendees: 1, attending: [order('Ana', 'Lee DbError')] }));
  });
  try {
    const result = await call('POST', `/sessions/${id}/opensports/sync-planned`, { url: eventUrl });
    assert.equal(result.status, 500);
    assert.deepEqual(result.body, { error: 'Something went wrong.' });
  } finally {
    getDb().exec('DROP TRIGGER IF EXISTS fail_sync');
  }
  assert.deepEqual(plannedNames(id), before, 'planned players unchanged');
  assert.equal(savedTitle(id), 'Saved event', 'saved event unchanged');
  assert.ok(log.mock.callCount() >= 1, 'error logged on the server');
});

test('bad links keep their specific 400 message', async (t) => {
  const upstream = mockOpenSports(t, async () => new Response('unexpected'));
  for (const [method, route, body] of [
    ['GET', `/opensports/attendees?url=${encodeURIComponent('https://example.org/x')}`, undefined],
    ['POST', `/sessions/${sessionId}/opensports/refresh`, { url: 'https://example.org/x' }],
  ]) {
    const result = await call(method, route, body);
    assert.equal(result.status, 400, route);
    assert.match(result.body.error, /opensports\.net/);
  }
  assert.equal(upstream.mock.calls.filter((c) => !String(c.arguments[0]).startsWith(base)).length, 0);
});
