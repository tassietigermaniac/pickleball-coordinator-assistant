const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { before, after, test } = require('node:test');
const jwt = require('jsonwebtoken');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pickleball-player-routes-'));
process.env.DATA_DIR = directory;
process.env.JWT_SECRET = 'isolated-player-route-test-signing-secret';
process.env.ADMIN_PASSWORD = 'IsolatedTestPassword42';

const { getDb, initDb } = require('../db');
const app = require('../index');
let server;
let base;
let headers;
let clubId;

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
  base = `http://127.0.0.1:${server.address().port}/api/players`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  getDb().close();
  fs.rmSync(directory, { force: true, recursive: true });
});

function addPlayer(name) {
  return Number(getDb().prepare('INSERT INTO players (name, rating, clubId) VALUES (?, 5, ?)').run(name, clubId).lastInsertRowid);
}

const playerExists = (id) => Boolean(getDb().prepare('SELECT 1 FROM players WHERE id = ?').get(id));

test('player route IDs must be whole positive numbers', async () => {
  const id = addPlayer('Strict Id Player');
  for (const bad of [`${id}abc`, `${id}.0`, '1e3', '0', '-1', '99999999999999999999', ' 1']) {
    const response = await fetch(`${base}/${encodeURIComponent(bad)}`, { method: 'DELETE', headers });
    assert.equal(response.status, 400, `DELETE /players/${bad}`);
    assert.deepEqual(await response.json(), { error: 'Invalid player id.' });
  }
  assert.ok(playerExists(id), 'a malformed ID must not delete the player it starts with');

  for (const route of [`${id}abc/history`, `${id}abc/headtohead`, `${id}abc/partners`, `${id}abc/atps`]) {
    assert.equal((await fetch(`${base}/${route}`, { headers })).status, 400, route);
  }
  const badMatch = await fetch(`${base}/${id}/atps/7x`, { method: 'PUT', headers, body: '{}' });
  assert.equal(badMatch.status, 400);
  assert.deepEqual(await badMatch.json(), { error: 'Invalid match id.' });

  const deleted = await fetch(`${base}/${id}`, { method: 'DELETE', headers });
  assert.equal(deleted.status, 200);
  assert.ok(!playerExists(id));
});

test('player names are limited to 80 characters on create and edit', async () => {
  const tooLong = { error: 'Name must be 80 characters or fewer.' };
  const create = (name) => fetch(base, { method: 'POST', headers, body: JSON.stringify({ name, rating: 4 }) });

  const rejected = await create('N'.repeat(81));
  assert.equal(rejected.status, 400);
  assert.deepEqual(await rejected.json(), tooLong);
  assert.equal((await create('x'.repeat(3 * 1024 * 1024))).status, 400);

  const exact = await create('L'.repeat(80));
  assert.equal(exact.status, 200);
  const padded = await create(`  ${'P'.repeat(80)}  `);
  assert.equal(padded.status, 200, 'surrounding spaces do not count');

  const { id } = await exact.json();
  const edit = await fetch(`${base}/${id}`, { method: 'PUT', headers, body: JSON.stringify({ name: 'E'.repeat(81), rating: 4 }) });
  assert.equal(edit.status, 400);
  assert.deepEqual(await edit.json(), tooLong);
  assert.equal(getDb().prepare('SELECT name FROM players WHERE id = ?').get(id).name, 'L'.repeat(80));
});
