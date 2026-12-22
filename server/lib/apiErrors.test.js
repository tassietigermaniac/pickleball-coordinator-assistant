const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { before, after, test } = require('node:test');
const jwt = require('jsonwebtoken');
const { hashToken } = require('./email-utils');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pickleball-api-errors-'));
process.env.DATA_DIR = directory;
process.env.JWT_SECRET = 'isolated-api-error-test-signing-secret';
process.env.ADMIN_PASSWORD = 'IsolatedTestPassword42';

const { getDb, initDb } = require('../db');
const app = require('../index');
let server;
let base;
let authorization;

before(async () => {
  initDb();
  const user = getDb().prepare("SELECT id FROM users WHERE username = 'admin'").get();
  authorization = `Bearer ${jwt.sign({ id: user.id }, process.env.JWT_SECRET)}`;
  server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  getDb().close();
  fs.rmSync(directory, { force: true, recursive: true });
});

async function assertJson(response, status, body) {
  assert.equal(response.status, status);
  assert.match(response.headers.get('content-type'), /^application\/json\b/);
  assert.deepEqual(await response.json(), body);
}

test('unknown API routes return JSON 404 and mounted routes still require authentication', async () => {
  const missing = { error: 'Not found.' };
  await assertJson(await fetch(base + '/api/does-not-exist'), 404, missing);
  await assertJson(await fetch(base + '/api/players/1/does-not-exist', { headers: { authorization } }), 404, missing);
  const unauthorized = await fetch(base + '/api/players/1/does-not-exist');
  assert.equal(unauthorized.status, 401);
  assert.equal((await unauthorized.json()).code, 'SESSION_INVALID');
});

test('malformed and oversized request bodies return safe JSON errors', async () => {
  const options = { method: 'POST', headers: { 'Content-Type': 'application/json' } };
  const url = base + '/api/auth/login';
  await assertJson(await fetch(url, { ...options, body: '{"broken":' }), 400, { error: 'Invalid request body.' });
  const body = JSON.stringify({ oversized: 'a'.repeat(5 * 1024 * 1024) });
  await assertJson(await fetch(url, { ...options, body }), 413, { error: 'Request is too large.' });
});

test('a database failure is a safe 500 and the same session works after recovery', async (t) => {
  const options = { headers: { authorization } };
  const url = base + '/api/auth/me';
  const beforeFailure = await fetch(url, options);
  assert.equal(beforeFailure.status, 200);
  const existingUser = await beforeFailure.json();

  const internalError = 'Simulated private SQLite diagnostic';
  const log = t.mock.method(console, 'error', () => {});
  const db = getDb();
  const prepare = t.mock.method(db, 'prepare', () => { throw new Error(internalError); });
  try {
    await assertJson(await fetch(url, options), 500, { error: 'Something went wrong.' });
    assert.equal(log.mock.callCount(), 1);
    assert.match(log.mock.calls[0].arguments.join(' '), /Simulated private SQLite diagnostic/);
  } finally {
    prepare.mock.restore();
  }
  await assertJson(await fetch(url, options), 200, existingUser);
});

test('account, password and membership routes handle unexpected database failures', async (t) => {
  const db = getDb();
  const userId = db.prepare("SELECT id FROM users WHERE username = 'admin'").get().id;
  const clubId = db.prepare('SELECT id FROM clubs ORDER BY id LIMIT 1').get().id;
  const playerId = db.prepare("INSERT INTO players (name, clubId) VALUES ('Test Member', ?)").run(clubId).lastInsertRowid;
  db.prepare("UPDATE users SET email = 'test@example.invalid', emailVerifiedAt = datetime('now'), linkedPlayerId = ? WHERE id = ?")
    .run(playerId, userId);
  db.prepare(`
    INSERT INTO password_reset_tokens (userId, tokenHash, expiresAt, createdAt)
    VALUES (?, ?, datetime('now', '+1 hour'), datetime('now', '-1 day'))
  `).run(userId, hashToken('isolated-reset-link'));
  db.prepare(`
    INSERT INTO email_verification_tokens (userId, email, tokenHash, expiresAt)
    VALUES (?, 'test@example.invalid', ?, datetime('now', '+1 hour'))
  `).run(userId, hashToken('isolated-verify-link'));

  const snapshot = () => ({
    user: db.prepare('SELECT email, emailVerifiedAt, tokenVersion, passwordHash FROM users WHERE id = ?').get(userId),
    verification: db.prepare('SELECT id, usedAt FROM email_verification_tokens WHERE userId = ?').all(userId),
    resets: db.prepare('SELECT id, usedAt FROM password_reset_tokens WHERE userId = ?').all(userId),
    player: db.prepare('SELECT ppaMembershipStatus, ppaMemberNumber, ppaMembershipCheckedAt FROM players WHERE id = ?').get(playerId),
  });
  const playerPath = `/api/players/${playerId}`;
  const realFetch = globalThis.fetch;
  const cases = [
    ['PUT', '/api/account/email', /INSERT INTO email_verification_tokens/, { email: 'replacement@example.invalid' }],
    ['PUT', '/api/account/email', /UPDATE email_verification_tokens/, { email: null }],
    ['POST', '/api/account/email/personal-stats', /SELECT \* FROM match_players WHERE playerId =/, {}],
    ['POST', '/api/auth/access-request', /SELECT email\s+FROM users\s+WHERE role IN/, { name: 'Sample', email: 'request@example.invalid' }],
    ['POST', '/api/auth/forgot-password', /INSERT INTO password_reset_tokens/, { identifier: 'admin' }],
    ['POST', '/api/auth/reset-password', /UPDATE users SET passwordHash/, { token: 'isolated-reset-link', newPassword: 'NewIsolatedPass42' }],
    ['POST', `${playerPath}/dupr/check`, /SELECT id, name FROM players WHERE id =/, {}],
    ['POST', `${playerPath}/ppa-membership/check`, /SET ppaMembershipStatus/, {}],
    ['POST', '/api/account/email/resend-verification', /INSERT INTO email_verification_tokens/, {}],
  ];

  for (const [method, route, sqlPattern, body] of cases) {
    await t.test(`${method} ${route} (${sqlPattern.source})`, async (subtest) => {
      if (route.endsWith('/resend-verification')) {
        db.prepare('UPDATE users SET emailVerifiedAt = NULL WHERE id = ?').run(userId);
      }
      const beforeRequest = snapshot();
      let ppaRequests = 0;
      subtest.mock.method(globalThis, 'fetch', async (url) => {
        assert.match(String(url), /^https:\/\/www\.revolutionise\.com\.au\//);
        ppaRequests += 1;
        return new Response('<html><body>No results</body></html>');
      });
      const prepare = db.prepare.bind(db);
      let injected = false;
      const failure = subtest.mock.method(db, 'prepare', (sql) => {
        if (sqlPattern.test(sql)) {
          injected = true;
          throw new Error('Private route database diagnostic');
        }
        return prepare(sql);
      });
      const log = subtest.mock.method(console, 'error', () => {});
      try {
        const response = await realFetch(base + route, {
          method,
          headers: { authorization, 'X-Club-Id': String(clubId), 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(3000),
        });
        await assertJson(response, 500, { error: 'Something went wrong.' });
        assert.equal(injected, true);
        assert.equal(ppaRequests, route.endsWith('/ppa-membership/check') ? 1 : 0);
        assert.equal(log.mock.callCount(), 1);
        assert.match(log.mock.calls[0].arguments.join(' '), /Private route database diagnostic/);
      } finally {
        failure.mock.restore();
      }
      assert.deepEqual(snapshot(), beforeRequest);
      const healthy = await realFetch(base + '/api/auth/me', { headers: { authorization } });
      assert.equal(healthy.status, 200);
    });
  }
});
