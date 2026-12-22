const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { before, after, test } = require('node:test');
const bcrypt = require('bcrypt');
const Database = require('better-sqlite3');
const express = require('express');
const jwt = require('jsonwebtoken');
const { hashToken } = require('./email-utils');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pickleball-auth-sessions-'));
const initialPassword = 'InitialPassword42';
const nextPassword = 'ReplacementPassword83';
process.env.DATA_DIR = directory;
process.env.JWT_SECRET = 'isolated-auth-session-test-signing-secret';
process.env.ADMIN_PASSWORD = initialPassword;

const { getDb, initDb } = require('../db');
const { requireAuth } = require('../middleware/auth');
const initialHash = bcrypt.hashSync(initialPassword, 4);
let server;
let base;
let clubId;

before(async () => {
  const legacy = new Database(path.join(directory, 'pickleball.db'));
  legacy.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      passwordHash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'coordinator',
      createdAt TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  legacy.prepare("INSERT INTO users (username, passwordHash) VALUES ('legacy-session', ?)").run(initialHash);
  legacy.close();

  initDb();
  initDb(); // An upgraded database can start again without changing its token versions.
  const db = getDb();
  clubId = db.prepare('SELECT id FROM clubs ORDER BY id LIMIT 1').get().id;
  const app = express();
  app.use(express.json());
  app.use('/api/auth', require('../routes/auth'));
  app.use('/api/opensports', requireAuth, require('../routes/opensports'));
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

function addUser(username, role = 'viewer', linkedPlayerId = null) {
  const db = getDb();
  const { lastInsertRowid: id } = db.prepare(`
    INSERT INTO users (username, passwordHash, role, clubId, linkedPlayerId)
    VALUES (?, ?, ?, ?, ?)
  `).run(username, initialHash, role, clubId, linkedPlayerId);
  db.prepare('INSERT INTO user_clubs (userId, clubId) VALUES (?, ?)').run(id, clubId);
  return id;
}

async function request(route, { token, method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(base + route, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

async function login(username, password = initialPassword) {
  const result = await request('/auth/login', { method: 'POST', body: { username, password } });
  assert.equal(result.status, 200);
  return result.body.token;
}

async function assertRevoked(token) {
  const result = await request('/auth/me', { token });
  assert.equal(result.status, 401);
  assert.equal(result.body.code, 'SESSION_INVALID');
}

test('OpenSports attendee lookup is limited to admins, superusers and coordinators', async () => {
  for (const role of ['viewer', 'coordinator', 'admin', 'superuser']) {
    const id = addUser(`attendee-lookup-${role}`, role);
    const token = jwt.sign({ id }, process.env.JWT_SECRET);
    const result = await request('/opensports/attendees', { token });
    // An allowed role reaches input validation without making an upstream request.
    assert.equal(result.status, role === 'viewer' ? 403 : 400, role);
  }
});

test('legacy version-zero tokens survive migration and become invalid on password change', async () => {
  const user = getDb().prepare("SELECT id, tokenVersion FROM users WHERE username = 'legacy-session'").get();
  assert.equal(user.tokenVersion, 0);
  const legacy = jwt.sign({ id: user.id }, process.env.JWT_SECRET);
  assert.equal((await request('/auth/me', { token: legacy })).status, 200);

  const change = await request('/auth/password', {
    token: legacy, method: 'PUT', body: { currentPassword: initialPassword, newPassword: nextPassword },
  });
  assert.equal(change.status, 200);
  assert.equal(jwt.decode(change.body.token).tv, 1);
  await assertRevoked(legacy);
  assert.equal((await request('/auth/me', { token: change.body.token })).status, 200);
});

test('incorrect passwords leave the current session valid', async () => {
  const username = 'wrong-current-password';
  addUser(username);
  const token = await login(username);
  const wrongLogin = await request('/auth/login', {
    method: 'POST', body: { username, password: 'incorrect' },
  });
  assert.deepEqual(wrongLogin, { status: 401, body: { error: 'Invalid username or password.' } });

  const wrongChange = await request('/auth/password', {
    token, method: 'PUT', body: { currentPassword: 'incorrect', newPassword: nextPassword },
  });
  assert.deepEqual(wrongChange, { status: 400, body: { error: 'Current password is incorrect.' } });
  assert.equal((await request('/auth/me', { token })).status, 200);
});

test('completing an email reset revokes prior sessions and consumes the reset link', async () => {
  const username = 'email-reset';
  const id = addUser(username);
  const previous = await login(username);
  const resetToken = 'issued-reset-token';
  getDb().prepare(`
    INSERT INTO password_reset_tokens (userId, tokenHash, expiresAt)
    VALUES (?, ?, datetime('now', '+10 minutes'))
  `).run(id, hashToken(resetToken));
  const reset = { method: 'POST', body: { token: resetToken, newPassword: nextPassword } };

  assert.equal((await request('/auth/reset-password', reset)).status, 200);
  await assertRevoked(previous);
  const current = await login(username, nextPassword);
  assert.equal((await request('/auth/reset-password', reset)).status, 400);
  assert.equal((await request('/auth/me', { token: current })).status, 200);
});

test('a coordinator can revoke a viewer session by resetting their password', async () => {
  addUser('session-coordinator', 'coordinator');
  const id = addUser('session-viewer');
  const actor = await login('session-coordinator');
  const previous = await login('session-viewer');
  const route = `/auth/users/${id}`;

  const edit = await request(route, { token: actor, method: 'PUT', body: { username: 'renamed-viewer' } });
  assert.equal(edit.status, 200);
  assert.equal((await request('/auth/me', { token: previous })).status, 200);
  const reset = await request(route, { token: actor, method: 'PUT', body: { newPassword: nextPassword } });
  assert.equal(reset.status, 200);
  await assertRevoked(previous);
  assert.equal((await request('/auth/me', { token: await login('renamed-viewer', nextPassword) })).status, 200);
  assert.equal((await request('/auth/me', { token: actor })).status, 200);
});

test('reissuing OpenSports viewer credentials revokes the linked viewer session', async () => {
  const playerName = 'OpenSports Test Player';
  const { lastInsertRowid: playerId } = getDb().prepare('INSERT INTO players (name, clubId) VALUES (?, ?)').run(playerName, clubId);
  addUser('opensports-viewer', 'viewer', playerId);
  addUser('opensports-manager', 'coordinator');
  const previous = await login('opensports-viewer');
  const actor = await login('opensports-manager');
  const result = await request('/opensports/viewer-accounts', {
    token: actor, method: 'POST',
    body: { names: [playerName], createViewerAccounts: false, resetViewerPasswords: true },
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.reset, 1);
  await assertRevoked(previous);
  const current = await login('opensports-viewer', result.body.accounts[0].password);
  assert.equal((await request('/auth/me', { token: current })).status, 200);
});
