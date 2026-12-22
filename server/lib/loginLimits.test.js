// Needs express and express-rate-limit, which are installed in the server image
// but not on the host. Run inside the staging image:
//   docker run --rm -v "<repo>/server:/src:ro" -w /src -e NODE_PATH=/app/node_modules \
//     pickleballapp-pickleball-staging:latest node --test lib/loginLimits.test.js
const assert = require('assert');
const { test } = require('node:test');
const express = require('express');
const { createLoginLimiters } = require('./loginLimits');

const PASSWORDS = { viewer1: 'right', admin: 'right' };

async function startApp(options) {
  const limits = createLoginLimiters(options);
  const app = express();
  app.set('trust proxy', true); // lets the test choose the address via X-Forwarded-For
  app.use(express.json());
  app.post('/login', ...limits.middleware, (req, res) => {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
      return res.status(400).json({ error: 'missing' });
    }
    if (PASSWORDS[username] !== password) return res.status(401).json({ error: 'bad' });
    return res.json({ ok: true });
  });
  app.post('/reset', async (req, res) => {
    await limits.clearAfterPasswordReset(req, req.body.username);
    res.json({ ok: true });
  });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (path, body, ip) => {
    const response = await fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
      body: JSON.stringify(body),
    });
    await response.text();
    return response.status;
  };
  const login = (username, password, ip) => post('/login', { username, password }, ip);
  return { post, login, close: () => new Promise((resolve) => server.close(resolve)) };
}

const DEFAULTS = { addressMax: 30, addressAccountMax: 5, accountMax: 50 };

test('one address is locked out of one account after five failures, even with the right password', async () => {
  const app = await startApp(DEFAULTS);
  try {
    for (let i = 0; i < 5; i += 1) assert.equal(await app.login('viewer1', 'wrong', '10.0.0.1'), 401);
    assert.equal(await app.login('viewer1', 'wrong', '10.0.0.1'), 429);
    assert.equal(await app.login('viewer1', 'right', '10.0.0.1'), 429);
  } finally {
    await app.close();
  }
});

test('a lockout on one address does not block the same account from another address', async () => {
  const app = await startApp(DEFAULTS);
  try {
    for (let i = 0; i < 6; i += 1) await app.login('viewer1', 'wrong', '10.0.0.1');
    assert.equal(await app.login('viewer1', 'right', '10.0.0.2'), 200);
  } finally {
    await app.close();
  }
});

test('a lockout on one account does not block other accounts from the same address', async () => {
  const app = await startApp(DEFAULTS);
  try {
    for (let i = 0; i < 6; i += 1) await app.login('viewer1', 'wrong', '10.0.0.1');
    assert.equal(await app.login('admin', 'right', '10.0.0.1'), 200);
  } finally {
    await app.close();
  }
});

test('failures spread across many addresses lock the account everywhere', async () => {
  const app = await startApp({ ...DEFAULTS, accountMax: 50 });
  try {
    // 10 addresses x 5 failures = 50; none of them hits its own pair limit early.
    for (let a = 0; a < 10; a += 1) {
      for (let i = 0; i < 5; i += 1) assert.equal(await app.login('viewer1', 'wrong', `10.1.0.${a}`), 401);
    }
    assert.equal(await app.login('viewer1', 'right', '10.9.9.9'), 429);
  } finally {
    await app.close();
  }
});

test('successful sign-ins are not counted, so a shared venue address is not blocked', async () => {
  const app = await startApp(DEFAULTS);
  try {
    for (let i = 0; i < 40; i += 1) assert.equal(await app.login('viewer1', 'right', '10.0.0.5'), 200);
  } finally {
    await app.close();
  }
});

test('unknown usernames are limited exactly like real ones', async () => {
  const app = await startApp(DEFAULTS);
  try {
    for (let i = 0; i < 5; i += 1) assert.equal(await app.login('nobody_here', 'wrong', '10.0.0.1'), 401);
    assert.equal(await app.login('nobody_here', 'wrong', '10.0.0.1'), 429);
  } finally {
    await app.close();
  }
});

test('a completed password reset unlocks the account from the same address', async () => {
  const app = await startApp(DEFAULTS);
  try {
    // Hit the pair lockout and the account-wide limit from one address.
    for (let a = 0; a < 9; a += 1) {
      for (let i = 0; i < 5; i += 1) await app.login('viewer1', 'wrong', `10.2.0.${a}`);
    }
    for (let i = 0; i < 6; i += 1) await app.login('viewer1', 'wrong', '10.0.0.7');
    assert.equal(await app.login('viewer1', 'right', '10.0.0.7'), 429);

    assert.equal(await app.post('/reset', { username: 'viewer1' }, '10.0.0.7'), 200);
    assert.equal(await app.login('viewer1', 'right', '10.0.0.7'), 200);
  } finally {
    await app.close();
  }
});

test('a password reset also clears the per-address limit for that address', async () => {
  const app = await startApp({ ...DEFAULTS, addressMax: 3 });
  try {
    for (const name of ['x1', 'x2', 'x3']) await app.login(name, 'wrong', '10.0.0.8');
    assert.equal(await app.login('viewer1', 'right', '10.0.0.8'), 429);
    await app.post('/reset', { username: 'viewer1' }, '10.0.0.8');
    assert.equal(await app.login('viewer1', 'right', '10.0.0.8'), 200);
  } finally {
    await app.close();
  }
});

test('requests without a username skip the account limits and get the handler\'s 400', async () => {
  const app = await startApp(DEFAULTS);
  try {
    for (let i = 0; i < 8; i += 1) assert.equal(await app.post('/login', { password: 'x' }, '10.0.0.9'), 400);
    assert.equal(await app.post('/login', { username: 42, password: 'x' }, '10.0.0.9'), 400);
  } finally {
    await app.close();
  }
});
