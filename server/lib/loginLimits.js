const rateLimit = require('express-rate-limit');

// Login throttling. Only failed attempts are counted (a successful sign-in is
// not), and every limit applies to every submitted username whether or not the
// account exists, so responses reveal nothing about roles or existence.
//
//   1. Per address:            many usernames from one connection.
//   2. Per address + username: one connection guessing one account. After the
//                              limit the pair is locked for the rest of the
//                              hour; the same person on another connection can
//                              still sign in.
//   3. Per username:           many connections guessing one account.
//
// Counters live in memory. Restarting the server clears all of them; a
// completed password reset clears the ones that affect that user.

const MINUTE = 60 * 1000;
const MAX_USERNAME_KEY_LENGTH = 200;

function intFromEnv(name, fallback) {
  const value = Number.parseInt(process.env[name] || '', 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function submittedUsername(req) {
  const username = req.body?.username;
  return typeof username === 'string' && username.length > 0 && username.length <= MAX_USERNAME_KEY_LENGTH
    ? username
    : null;
}

const addressKey = (ip) => `login-ip:${ip}`;
const addressAccountKey = (ip, username) => `login-ip-account:${ip}:${username}`;
const accountKey = (username) => `login-account:${username}`;

function createLoginLimiters({
  addressMax = 30,
  addressWindowMs = 30 * MINUTE,
  addressAccountMax = 5,
  accountMax = 50,
  accountWindowMs = 60 * MINUTE,
} = {}) {
  const common = {
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
  };
  const lockedMessage = {
    error: 'Too many failed sign-in attempts for this account. Please try again in an hour, or reset your password.',
  };

  const perAddress = rateLimit({
    ...common,
    windowMs: addressWindowMs,
    max: addressMax,
    keyGenerator: (req) => addressKey(req.ip),
    message: { error: 'Too many login attempts. Please try again in 30 minutes.' },
  });

  const perAddressAccount = rateLimit({
    ...common,
    windowMs: accountWindowMs,
    max: addressAccountMax,
    skip: (req) => !submittedUsername(req),
    keyGenerator: (req) => addressAccountKey(req.ip, submittedUsername(req)),
    message: lockedMessage,
  });

  const perAccount = rateLimit({
    ...common,
    windowMs: accountWindowMs,
    max: accountMax,
    skip: (req) => !submittedUsername(req),
    keyGenerator: (req) => accountKey(submittedUsername(req)),
    message: lockedMessage,
  });

  // Called after a password reset has been completed. Clears every counter that
  // could still block this user from the connection that completed the reset,
  // plus the account-wide counter. Other connections' pair counters are left
  // alone; they expire on their own.
  async function clearAfterPasswordReset(req, username) {
    await Promise.all([
      perAddress.resetKey(addressKey(req.ip)),
      perAddressAccount.resetKey(addressAccountKey(req.ip, username)),
      perAccount.resetKey(accountKey(username)),
    ]);
  }

  return {
    middleware: [perAddress, perAddressAccount, perAccount],
    clearAfterPasswordReset,
  };
}

function loginLimitsFromEnv() {
  return createLoginLimiters({
    addressMax: intFromEnv('LOGIN_RATE_LIMIT_MAX', 30),
    addressAccountMax: intFromEnv('LOGIN_SOURCE_ACCOUNT_RATE_LIMIT_MAX', 5),
    accountMax: intFromEnv('LOGIN_ACCOUNT_RATE_LIMIT_MAX', 50),
  });
}

module.exports = { createLoginLimiters, loginLimitsFromEnv };
