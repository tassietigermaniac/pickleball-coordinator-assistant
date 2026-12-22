const express = require('express');
const { getDb } = require('../db');
const { isSuperOrAdmin } = require('../middleware/auth');
const { publicAppUrl } = require('../lib/mailer');
const { notifyOpenSportsIssues } = require('../utils/notificationEvents');
const { fetchOpenSportsEvent, sendOpenSportsFailure } = require('../utils/opensports');
const { randomViewerPassword } = require('../utils/viewerPasswords');

const router = express.Router();

function usernamePart(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function usernameCandidates(playerName) {
  const parts = String(playerName || '').trim().replace(/\s+/g, ' ').split(' ').filter(Boolean);
  if (parts.length === 0) return [];
  const first = usernamePart(parts[0]);
  const last = usernamePart(parts.length > 1 ? parts[parts.length - 1] : parts[0]);
  if (!first || !last) return [];
  const candidates = [];
  for (let i = 1; i <= first.length; i += 1) candidates.push(`${first.slice(0, i)}${last}`.slice(0, 60));
  const fullBase = `${first}${last}`.slice(0, 56);
  for (let suffix = 2; suffix <= 999; suffix += 1) candidates.push(`${fullBase}${suffix}`);
  return [...new Set(candidates)].filter(Boolean);
}

function hashPassword(password) {
  const bcrypt = require('bcrypt');
  return bcrypt.hashSync(password, 10);
}

function normaliseName(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function buildViewerLoginMessage(accounts) {
  if (accounts.length === 0) return '';
  const lines = ['Login details are below.', '', `URL: ${publicAppUrl('/')}`, ''];
  accounts.forEach((account) => {
    lines.push(account.playerName);
    lines.push(`Username: ${account.username}`);
    lines.push(`Password: ${account.password}`);
    lines.push('');
  });
  return lines.join('\n').trim();
}

function issueReason(error) {
  return error instanceof Error ? error.message : String(error);
}

function requireViewerAccountManager(req, res) {
  if (!isSuperOrAdmin(req.user.role) && req.user.role !== 'coordinator') {
    res.status(403).json({ error: 'Only admins and coordinators can manage viewer accounts.' });
    return false;
  }
  if (req.isAllClubs || !req.clubId) {
    res.status(400).json({ error: 'Choose a specific club before managing viewer accounts.' });
    return false;
  }
  return true;
}

// GET /api/opensports/attendees?url=<opensports-event-url>
router.get('/attendees', async (req, res, next) => {
  if (!isSuperOrAdmin(req.user.role) && req.user.role !== 'coordinator') {
    return res.status(403).json({ error: 'Only admins and coordinators can look up attendees.' });
  }
  const { url } = req.query;
  if (!url || typeof url !== 'string') {
    return res.status(400).json({ error: 'url query parameter is required.' });
  }
  try {
    res.json(await fetchOpenSportsEvent(url));
  } catch (err) {
    sendOpenSportsFailure(res, err);
  }
});

// POST /api/opensports/viewer-accounts
router.post('/viewer-accounts', (req, res) => {
  if (!requireViewerAccountManager(req, res)) return;
  const names = Array.isArray(req.body?.names)
    ? req.body.names.map(name => String(name || '').trim()).filter(Boolean)
    : [];
  if (names.length === 0) return res.status(400).json({ error: 'names are required.' });
  const createMissingViewerAccounts = req.body?.createViewerAccounts !== false;
  const resetExistingViewerPasswords = req.body?.resetViewerPasswords === true;
  if (!createMissingViewerAccounts && !resetExistingViewerPasswords) {
    return res.status(400).json({ error: 'Choose whether to create or reset viewer accounts.' });
  }

  const db = getDb();
  const uniqueNames = [];
  const seenNames = new Set();
  names.forEach((name) => {
    const key = normaliseName(name);
    if (!key || seenNames.has(key)) return;
    seenNames.add(key);
    uniqueNames.push(name);
  });

  const takenUsernames = new Set(db.prepare('SELECT lower(username) AS username FROM users').all()
    .map(row => String(row.username || '').toLowerCase()));
  const playersByName = new Map(db.prepare('SELECT id, name FROM players WHERE clubId = ?').all(req.clubId)
    .map(player => [normaliseName(player.name), player]));
  const accounts = [];
  const result = {
    created: 0,
    reset: 0,
    skippedExisting: 0,
    skippedUnavailable: 0,
    message: '',
    accounts,
    issues: [],
  };

  const createAccounts = db.transaction(() => {
    for (const name of uniqueNames) {
      const key = normaliseName(name);
      let player = playersByName.get(key);
      if (!player) {
        result.skippedUnavailable += 1;
        result.issues.push({ playerName: name, reason: 'Skipped: player was not found in this club.' });
        continue;
      }

      const existingLinkedUser = db.prepare('SELECT id, username, role FROM users WHERE linkedPlayerId = ? LIMIT 1').get(player.id);
      if (existingLinkedUser) {
        if (resetExistingViewerPasswords && existingLinkedUser.role === 'viewer') {
          const password = randomViewerPassword();
          let passwordHash;
          try {
            passwordHash = hashPassword(password);
          } catch (err) {
            result.skippedUnavailable += 1;
            result.issues.push({ playerName: player.name, reason: `Skipped: password could not be hashed (${issueReason(err)}).` });
            continue;
          }
          try {
            db.prepare('UPDATE users SET passwordHash = ?, tokenVersion = tokenVersion + 1 WHERE id = ?')
              .run(passwordHash, existingLinkedUser.id);
            accounts.push({ playerName: player.name, username: existingLinkedUser.username, password });
            result.reset += 1;
          } catch (err) {
            result.skippedUnavailable += 1;
            result.issues.push({ playerName: player.name, reason: `Skipped: password update failed (${issueReason(err)}).` });
          }
          continue;
        }
        result.skippedExisting += 1;
        result.issues.push({
          playerName: player.name,
          reason: existingLinkedUser.role === 'viewer'
            ? 'Skipped: player already has a linked user account.'
            : `Skipped: linked account ${existingLinkedUser.username} is not a viewer account.`,
        });
        continue;
      }

      if (!createMissingViewerAccounts) {
        result.skippedUnavailable += 1;
        result.issues.push({ playerName: player.name, reason: 'Skipped: no linked viewer account exists.' });
        continue;
      }

      const username = usernameCandidates(player.name).find(candidate => !takenUsernames.has(candidate.toLowerCase()));
      if (!username) {
        result.skippedUnavailable += 1;
        result.issues.push({ playerName: player.name, reason: 'Skipped: no available username could be generated.' });
        continue;
      }

      const password = randomViewerPassword();
      let passwordHash;
      try {
        passwordHash = hashPassword(password);
      } catch (err) {
        result.skippedUnavailable += 1;
        result.issues.push({ playerName: player.name, reason: `Skipped: password could not be hashed (${issueReason(err)}).` });
        continue;
      }
      try {
        const insertUser = db.prepare(`
          INSERT INTO users (username, passwordHash, role, clubId, linkedPlayerId)
          VALUES (?, ?, 'viewer', ?, ?)
        `).run(username, passwordHash, req.clubId, player.id);
        db.prepare('INSERT OR IGNORE INTO user_clubs (userId, clubId) VALUES (?, ?)')
          .run(insertUser.lastInsertRowid, req.clubId);
        takenUsernames.add(username.toLowerCase());
        accounts.push({ playerName: player.name, username, password });
        result.created += 1;
      } catch (err) {
        takenUsernames.add(username.toLowerCase());
        result.skippedUnavailable += 1;
        result.issues.push({ playerName: player.name, reason: `Skipped: user insert failed (${issueReason(err)}).` });
      }
    }
  });
  createAccounts();
  result.message = buildViewerLoginMessage(accounts);
  notifyOpenSportsIssues(db, {
    clubId: req.clubId,
    skippedUnavailable: result.skippedUnavailable,
    issueCount: result.issues.length,
  });
  res.json(result);
});

module.exports = router;
