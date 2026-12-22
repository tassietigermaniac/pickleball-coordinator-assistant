const express = require('express');
const { getDb } = require('../db');
const { isSuperOrAdmin } = require('../middleware/auth');
const asyncRoute = require('../middleware/asyncRoute');
const { publicAppUrl } = require('../lib/mailer');
const { randomViewerPassword } = require('../utils/viewerPasswords');
const { playerNameError } = require('../utils/playerNames');

const router = express.Router();

// Route IDs must be whole positive numbers. parseInt alone would read "123abc" as 123.
function rejectInvalidRouteId(label) {
  return (req, res, next, value) => {
    const id = /^\d+$/.test(value) ? Number(value) : NaN;
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: `Invalid ${label} id.` });
    return next();
  };
}
router.param('id', rejectInvalidRouteId('player'));
router.param('matchId', rejectInvalidRouteId('match'));

const PPA_MEMBERSHIP_STATUSES = new Set(['unknown', 'current', 'expired', 'not_found']);
const PPA_MEMBER_FINDER_URL = 'https://www.revolutionise.com.au/pickleballaus/member-finder/';
const DUPR_STATUSES = new Set(['unknown', 'current', 'not_found', 'blocked']);
const DUPR_PLAYER_SEARCH_URL = 'https://dashboard.dupr.com/dashboard/browse/players';

// Resolve club filter helper
function clubWhere(req) {
  if (req.isAllClubs) return { sql: '', params: [] };
  if (!req.clubId) return { sql: 'WHERE 1=0', params: [] };
  return { sql: 'WHERE clubId = ?', params: [req.clubId] };
}

function requireClub(req, res) {
  if (req.isAllClubs) { res.status(403).json({ error: 'Select a specific club to modify data.' }); return false; }
  if (!req.clubId) { res.status(403).json({ error: 'Your account is not assigned to a club.' }); return false; }
  return true;
}

function requirePlayerManager(req, res) {
  if (req.user.role === 'viewer') {
    res.status(403).json({ error: 'Not authorised.' });
    return false;
  }
  return requireClub(req, res);
}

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

function buildViewerLoginMessage(playerName, username, password) {
  return [
    'Logins were created. See below.',
    '',
    `URL: ${publicAppUrl('/')}`,
    '',
    playerName,
    `Username: ${username}`,
    `Password: ${password}`,
  ].join('\n');
}

function parseListLimit(value) {
  if (value === undefined) return null;
  const limit = Number.parseInt(value, 10);
  if (!Number.isInteger(limit) || limit < 1) return null;
  return Math.min(limit, 1000);
}

function parsePpaMembershipStatus(value) {
  const status = String(value || '').trim();
  return PPA_MEMBERSHIP_STATUSES.has(status) ? status : null;
}

function parseDuprStatus(value) {
  const status = String(value || '').trim();
  return DUPR_STATUSES.has(status) ? status : null;
}

function parseOptionalDuprRating(value) {
  if (value === null || value === undefined || value === '') return null;
  const rating = Number.parseFloat(value);
  if (!Number.isFinite(rating) || rating < 1 || rating > 10) return undefined;
  return Math.round(rating * 1000) / 1000;
}

function parseOptionalMemberNumber(value) {
  if (value === null || value === undefined) return null;
  const memberNumber = String(value).trim();
  return memberNumber ? memberNumber.slice(0, 80) : null;
}

function decodeHtml(value) {
  return String(value || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function normaliseNamePart(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z\s'-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitPlayerName(playerName) {
  const cleanName = String(playerName || '').trim().replace(/\s+/g, ' ');
  if (!cleanName) return null;
  if (cleanName.includes(',')) {
    const [surname, firstName] = cleanName.split(',').map((part) => part.trim());
    if (firstName && surname) return { firstName: firstName.split(/\s+/)[0], surname };
  }
  const parts = cleanName.split(' ').filter(Boolean);
  if (parts.length < 2) return null;
  return { firstName: parts[0], surname: parts[parts.length - 1] };
}

function buildPpaFinderUrl(firstName, surname) {
  const url = new URL(PPA_MEMBER_FINDER_URL);
  url.searchParams.set('firstname', firstName);
  url.searchParams.set('surname', surname);
  return url.toString();
}

function buildDuprSearchUrl(playerName) {
  const url = new URL(DUPR_PLAYER_SEARCH_URL);
  const cleanName = String(playerName || '').trim();
  if (cleanName) url.searchParams.set('query', cleanName);
  return url.toString();
}

function parsePpaMemberFinderHtml(html) {
  const matches = [];
  const resultPattern = /<b>\s*([^<]+?)\s*<\/b>[\s\S]{0,1400}?National Member ID:\s*<b>\s*([^<]+?)\s*<\/b>/gi;
  let match;
  while ((match = resultPattern.exec(html)) !== null) {
    const displayName = decodeHtml(match[1]).replace(/\s+/g, ' ').trim();
    const memberNumber = decodeHtml(match[2]).replace(/\s+/g, ' ').trim();
    if (displayName && memberNumber) matches.push({ displayName, memberNumber });
  }
  return matches;
}

function isExactPpaNameMatch(displayName, firstName, surname) {
  const normalised = normaliseNamePart(displayName);
  const expectedComma = `${normaliseNamePart(surname)}, ${normaliseNamePart(firstName)}`;
  const expectedSpace = `${normaliseNamePart(firstName)} ${normaliseNamePart(surname)}`;
  return normalised === expectedComma || normalised === expectedSpace;
}

async function fetchPpaMemberMatches(firstName, surname) {
  const finderUrl = buildPpaFinderUrl(firstName, surname);
  const response = await fetch(finderUrl, {
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
    headers: {
      'User-Agent': 'Mozilla/5.0 PickleballApp/1.0',
      'Accept': 'text/html,application/xhtml+xml',
    },
  });
  const wafAction = response.headers.get('x-amzn-waf-action');
  if (response.status === 202 && wafAction === 'challenge') {
    await response.body?.cancel();
    return {
      blocked: true,
      finderUrl,
      matches: [],
      message: 'Revolutionise requires a browser challenge for this lookup. Open the finder and update the status manually.',
    };
  }
  if (!response.ok) {
    await response.body?.cancel();
    return {
      blocked: true,
      finderUrl,
      matches: [],
      message: `Revolutionise returned ${response.status} for this lookup.`,
    };
  }
  const html = await response.text();
  return { blocked: false, finderUrl, matches: parsePpaMemberFinderHtml(html), message: null };
}

function playerOrderBy(sort) {
  if (sort === 'pointWinPct') {
    return `
      CASE WHEN (p.pointsWon + p.pointsLost) > 0 THEN 1.0 * p.pointsWon / (p.pointsWon + p.pointsLost) ELSE -1 END DESC,
      (p.wins + p.losses) DESC,
      p.rating DESC,
      p.name ASC
    `;
  }
  if (sort === 'matchWinPct') {
    return `
      CASE WHEN (p.wins + p.losses) > 0 THEN 1.0 * p.wins / (p.wins + p.losses) ELSE -1 END DESC,
      (p.wins + p.losses) DESC,
      CASE WHEN (p.pointsWon + p.pointsLost) > 0 THEN 1.0 * p.pointsWon / (p.pointsWon + p.pointsLost) ELSE -1 END DESC,
      p.name ASC
    `;
  }
  if (sort === 'matchesPlayed') {
    return `
      (p.wins + p.losses) DESC,
      CASE WHEN (p.wins + p.losses) > 0 THEN 1.0 * p.wins / (p.wins + p.losses) ELSE -1 END DESC,
      CASE WHEN (p.pointsWon + p.pointsLost) > 0 THEN 1.0 * p.pointsWon / (p.pointsWon + p.pointsLost) ELSE -1 END DESC,
      p.name ASC
    `;
  }
  if (sort === 'recentlyPlayed') {
    return 'lastPlayedAt IS NULL ASC, lastPlayedAt DESC, (p.wins + p.losses) DESC, p.name ASC';
  }
  if (sort === 'rating') return 'p.rating DESC, p.name ASC';
  return 'p.name ASC';
}

function hasOpenLiveRoundAssignment(db, playerId, clubId) {
  return Boolean(db.prepare(`
    SELECT c.id
    FROM session_round_courts c
    JOIN session_rounds r ON r.id = c.roundId
    JOIN sessions s ON s.id = r.sessionId
    WHERE s.clubId = ?
      AND r.status = 'open'
      AND (
        c.team1Player1Id = ?
        OR c.team1Player2Id = ?
        OR c.team2Player1Id = ?
        OR c.team2Player2Id = ?
      )
    LIMIT 1
  `).get(clubId, playerId, playerId, playerId, playerId));
}

function loadScopedPlayer(req, playerId) {
  const db = getDb();
  if (req.isAllClubs) {
    return db.prepare('SELECT id, clubId FROM players WHERE id = ?').get(playerId);
  }
  return req.clubId
    ? db.prepare('SELECT id, clubId FROM players WHERE id = ? AND clubId = ?').get(playerId, req.clubId)
    : null;
}

function canUseAtp(req, playerId) {
  if (isSuperOrAdmin(req.user.role)) return true;
  if (!req.user?.atpEnabled) return false;
  return req.user.linkedPlayerId === playerId;
}

function reconcilePlayerStats(db, clubId = null) {
  const players = clubId === null
    ? db.prepare('SELECT id FROM players').all()
    : db.prepare('SELECT id FROM players WHERE clubId = ?').all(clubId);

  if (players.length === 0) return;

  const statsByPlayer = new Map();
  const rankedMatchPlayers = clubId === null
    ? db.prepare(`
        SELECT mp.playerId, mp.team, m.team1Score, m.team2Score
        FROM match_players mp
        JOIN matches m ON m.id = mp.matchId
        WHERE m.isRanked = 1
      `).all()
    : db.prepare(`
        SELECT mp.playerId, mp.team, m.team1Score, m.team2Score
        FROM match_players mp
        JOIN matches m ON m.id = mp.matchId
        WHERE m.isRanked = 1 AND m.clubId = ?
      `).all(clubId);

  for (const mp of rankedMatchPlayers) {
    const myScore = mp.team === 1 ? mp.team1Score : mp.team2Score;
    const oppScore = mp.team === 1 ? mp.team2Score : mp.team1Score;
    if (!statsByPlayer.has(mp.playerId)) {
      statsByPlayer.set(mp.playerId, { wins: 0, losses: 0, pointsWon: 0, pointsLost: 0 });
    }
    const stats = statsByPlayer.get(mp.playerId);
    if (myScore > oppScore) stats.wins++;
    if (myScore < oppScore) stats.losses++;
    stats.pointsWon += myScore;
    stats.pointsLost += oppScore;
  }

  const update = db.prepare('UPDATE players SET wins = ?, losses = ?, pointsWon = ?, pointsLost = ? WHERE id = ?');
  db.transaction(() => {
    for (const player of players) {
      const stats = statsByPlayer.get(player.id) ?? { wins: 0, losses: 0, pointsWon: 0, pointsLost: 0 };
      update.run(stats.wins, stats.losses, stats.pointsWon, stats.pointsLost, player.id);
    }
  })();
}

router.get('/', (req, res) => {
  const db = getDb();
  reconcilePlayerStats(db, req.isAllClubs ? null : req.clubId);
  const { sql, params } = clubWhere(req);
  const limit = parseListLimit(req.query.limit);
  const orderBy = playerOrderBy(req.query.sort);
  // Join lastPlayedAt from match_players so the frontend can sort by recently played
  const rows = db.prepare(`
    SELECT p.*,
      (SELECT MAX(m.playedAt)
       FROM match_players mp
       JOIN matches m ON m.id = mp.matchId
       WHERE mp.playerId = p.id
      ) AS lastPlayedAt
    FROM players p
    ${sql}
    ORDER BY ${orderBy}
    ${limit ? 'LIMIT ?' : ''}
  `).all(...(limit ? [...params, limit] : params));
  res.json(rows);
});

router.post('/', (req, res) => {
  if (!requirePlayerManager(req, res)) return;
  const {
    name,
    rating = 5,
    ppaMembershipStatus = 'unknown',
    ppaMemberNumber = null,
    duprStatus = 'unknown',
    duprId = null,
    duprSingles = null,
    duprDoubles = null,
  } = req.body || {};
  const nameError = playerNameError(name);
  if (nameError) return res.status(400).json({ error: nameError });
  const ratingNum = parseFloat(rating);
  if (!Number.isFinite(ratingNum) || ratingNum < 1 || ratingNum > 10) {
    return res.status(400).json({ error: 'Rating must be a number between 1 and 10.' });
  }
  const membershipStatus = parsePpaMembershipStatus(ppaMembershipStatus);
  if (!membershipStatus) return res.status(400).json({ error: 'PPA membership status is invalid.' });
  const memberNumber = parseOptionalMemberNumber(ppaMemberNumber);
  const parsedDuprStatus = parseDuprStatus(duprStatus);
  if (!parsedDuprStatus) return res.status(400).json({ error: 'DUPR status is invalid.' });
  const cleanDuprId = parseOptionalMemberNumber(duprId);
  const parsedDuprSingles = parseOptionalDuprRating(duprSingles);
  const parsedDuprDoubles = parseOptionalDuprRating(duprDoubles);
  if (parsedDuprSingles === undefined || parsedDuprDoubles === undefined) {
    return res.status(400).json({ error: 'DUPR ratings must be between 1 and 10.' });
  }
  const existing = getDb()
    .prepare('SELECT id FROM players WHERE name = ? AND clubId = ?')
    .get(name.trim(), req.clubId);
  if (existing) return res.status(409).json({ error: 'A player with that name already exists in this club.' });
  try {
    const result = getDb()
      .prepare(`
        INSERT INTO players (
          name, rating, clubId, ppaMembershipStatus, ppaMemberNumber, ppaMembershipCheckedAt,
          duprStatus, duprId, duprSingles, duprDoubles, duprCheckedAt
        )
        VALUES (?, ?, ?, ?, ?, CASE WHEN ? != 'unknown' OR ? IS NOT NULL THEN datetime('now') ELSE NULL END,
          ?, ?, ?, ?, CASE WHEN ? != 'unknown' OR ? IS NOT NULL OR ? IS NOT NULL THEN datetime('now') ELSE NULL END)
      `)
      .run(
        name.trim(),
        ratingNum,
        req.clubId,
        membershipStatus,
        memberNumber,
        membershipStatus,
        memberNumber,
        parsedDuprStatus,
        cleanDuprId,
        parsedDuprSingles,
        parsedDuprDoubles,
        parsedDuprStatus,
        parsedDuprSingles,
        parsedDuprDoubles,
      );
    res.json({ id: result.lastInsertRowid });
  } catch (e) {
    if (e.message.includes('UNIQUE')) return res.status(409).json({ error: 'A player with that name already exists in this club.' });
    res.status(500).json({ error: 'Failed to create player.' });
  }
});

router.put('/:id', (req, res) => {
  if (!requirePlayerManager(req, res)) return;
  const { name, rating } = req.body || {};
  const nameError = playerNameError(name);
  if (nameError) return res.status(400).json({ error: nameError });
  const ratingNum = parseFloat(rating);
  if (!Number.isFinite(ratingNum) || ratingNum < 1 || ratingNum > 10) {
    return res.status(400).json({ error: 'Rating must be a number between 1 and 10.' });
  }
  const hasPpaStatus = Object.prototype.hasOwnProperty.call(req.body || {}, 'ppaMembershipStatus');
  const hasMemberNumber = Object.prototype.hasOwnProperty.call(req.body || {}, 'ppaMemberNumber');
  const hasDuprStatus = Object.prototype.hasOwnProperty.call(req.body || {}, 'duprStatus');
  const hasDuprId = Object.prototype.hasOwnProperty.call(req.body || {}, 'duprId');
  const hasDuprSingles = Object.prototype.hasOwnProperty.call(req.body || {}, 'duprSingles');
  const hasDuprDoubles = Object.prototype.hasOwnProperty.call(req.body || {}, 'duprDoubles');
  const membershipStatus = hasPpaStatus ? parsePpaMembershipStatus(req.body.ppaMembershipStatus) : null;
  if (hasPpaStatus && !membershipStatus) return res.status(400).json({ error: 'PPA membership status is invalid.' });
  const memberNumber = hasMemberNumber ? parseOptionalMemberNumber(req.body.ppaMemberNumber) : null;
  const duprStatus = hasDuprStatus ? parseDuprStatus(req.body.duprStatus) : null;
  if (hasDuprStatus && !duprStatus) return res.status(400).json({ error: 'DUPR status is invalid.' });
  const duprId = hasDuprId ? parseOptionalMemberNumber(req.body.duprId) : null;
  const duprSingles = hasDuprSingles ? parseOptionalDuprRating(req.body.duprSingles) : null;
  const duprDoubles = hasDuprDoubles ? parseOptionalDuprRating(req.body.duprDoubles) : null;
  if (duprSingles === undefined || duprDoubles === undefined) {
    return res.status(400).json({ error: 'DUPR ratings must be between 1 and 10.' });
  }
  const existing = getDb()
    .prepare('SELECT id FROM players WHERE name = ? AND clubId = ? AND id != ?')
    .get(name.trim(), req.clubId, req.params.id);
  if (existing) return res.status(409).json({ error: 'A player with that name already exists in this club.' });
  try {
    const result = getDb()
      .prepare(`
        UPDATE players
        SET name = ?,
            rating = ?,
            ppaMembershipStatus = CASE WHEN ? THEN ? ELSE ppaMembershipStatus END,
            ppaMemberNumber = CASE WHEN ? THEN ? ELSE ppaMemberNumber END,
            ppaMembershipCheckedAt = CASE
              WHEN ? OR ? THEN datetime('now')
              ELSE ppaMembershipCheckedAt
            END,
            duprStatus = CASE WHEN ? THEN ? ELSE duprStatus END,
            duprId = CASE WHEN ? THEN ? ELSE duprId END,
            duprSingles = CASE WHEN ? THEN ? ELSE duprSingles END,
            duprDoubles = CASE WHEN ? THEN ? ELSE duprDoubles END,
            duprCheckedAt = CASE
              WHEN ? OR ? OR ? OR ? THEN datetime('now')
              ELSE duprCheckedAt
            END
        WHERE id = ? AND clubId = ?
      `)
      .run(
        name.trim(),
        ratingNum,
        hasPpaStatus ? 1 : 0,
        membershipStatus,
        hasMemberNumber ? 1 : 0,
        memberNumber,
        hasPpaStatus ? 1 : 0,
        hasMemberNumber ? 1 : 0,
        hasDuprStatus ? 1 : 0,
        duprStatus,
        hasDuprId ? 1 : 0,
        duprId,
        hasDuprSingles ? 1 : 0,
        duprSingles,
        hasDuprDoubles ? 1 : 0,
        duprDoubles,
        hasDuprStatus ? 1 : 0,
        hasDuprId ? 1 : 0,
        hasDuprSingles ? 1 : 0,
        hasDuprDoubles ? 1 : 0,
        req.params.id,
        req.clubId,
      );
    if (result.changes !== 1) return res.status(404).json({ error: 'Player not found.' });
    res.json({ ok: true });
  } catch (e) {
    if (e.message.includes('UNIQUE')) return res.status(409).json({ error: 'A player with that name already exists in this club.' });
    res.status(500).json({ error: 'Failed to update player.' });
  }
});

router.post('/:id/viewer-account', (req, res) => {
  if (!requirePlayerManager(req, res)) return;
  const playerId = parseInt(req.params.id, 10);
  if (!Number.isInteger(playerId) || playerId < 1) return res.status(400).json({ error: 'Invalid player id.' });

  const db = getDb();
  const player = loadScopedPlayer(req, playerId);
  if (!player) return res.status(404).json({ error: 'Player not found.' });
  const fullPlayer = db.prepare('SELECT id, name, clubId FROM players WHERE id = ?').get(playerId);
  if (!fullPlayer) return res.status(404).json({ error: 'Player not found.' });

  const existingLinkedUser = db.prepare('SELECT username FROM users WHERE linkedPlayerId = ? LIMIT 1').get(playerId);
  if (existingLinkedUser) {
    return res.status(409).json({ error: `This player already has linked user ${existingLinkedUser.username}.` });
  }

  const takenUsernames = new Set(db.prepare('SELECT lower(username) AS username FROM users').all()
    .map(row => String(row.username || '').toLowerCase()));
  const username = usernameCandidates(fullPlayer.name).find(candidate => !takenUsernames.has(candidate.toLowerCase()));
  if (!username) return res.status(409).json({ error: 'No available username could be generated for this player.' });

  const password = randomViewerPassword();
  let passwordHash;
  try {
    passwordHash = hashPassword(password);
  } catch (err) {
    return res.status(500).json({ error: `Could not hash generated password: ${err instanceof Error ? err.message : String(err)}` });
  }

  try {
    const insertUser = db.transaction(() => {
      const insert = db.prepare(`
        INSERT INTO users (username, passwordHash, role, clubId, linkedPlayerId)
        VALUES (?, ?, 'viewer', ?, ?)
      `).run(username, passwordHash, req.clubId, fullPlayer.id);
      db.prepare('INSERT OR IGNORE INTO user_clubs (userId, clubId) VALUES (?, ?)')
        .run(insert.lastInsertRowid, req.clubId);
      return insert;
    })();
    if (!insertUser.lastInsertRowid) return res.status(500).json({ error: 'Viewer account was not created.' });
  } catch (err) {
    return res.status(500).json({ error: `Viewer account insert failed: ${err instanceof Error ? err.message : String(err)}` });
  }

  res.status(201).json({
    username,
    password,
    message: buildViewerLoginMessage(fullPlayer.name, username, password),
  });
});

router.post('/:id/dupr/check', (req, res) => {
  if (!requirePlayerManager(req, res)) return;
  const playerId = parseInt(req.params.id, 10);
  if (!Number.isInteger(playerId) || playerId < 1) return res.status(400).json({ error: 'Invalid player id.' });

  const db = getDb();
  const player = req.clubId
    ? db.prepare('SELECT id, name FROM players WHERE id = ? AND clubId = ?').get(playerId, req.clubId)
    : null;
  if (!player) return res.status(404).json({ error: 'Player not found.' });

  const searchUrl = buildDuprSearchUrl(player.name);
  return res.json({
    status: 'blocked',
    duprId: null,
    duprSingles: null,
    duprDoubles: null,
    checkedAt: null,
    searchUrl,
    message: 'DUPR lookup requires a DUPR-approved API connection. Open the search result and enter the doubles rating manually for now.',
  });
});

router.post('/:id/ppa-membership/check', asyncRoute(async (req, res) => {
  if (!requirePlayerManager(req, res)) return;
  const playerId = parseInt(req.params.id, 10);
  if (!Number.isInteger(playerId) || playerId < 1) return res.status(400).json({ error: 'Invalid player id.' });

  const db = getDb();
  const player = req.clubId
    ? db.prepare('SELECT id, name FROM players WHERE id = ? AND clubId = ?').get(playerId, req.clubId)
    : null;
  if (!player) return res.status(404).json({ error: 'Player not found.' });

  const nameParts = splitPlayerName(player.name);
  if (!nameParts) {
    return res.status(400).json({ error: 'Player name needs at least a first and last name for PPA lookup.' });
  }

  let lookup;
  try {
    lookup = await fetchPpaMemberMatches(nameParts.firstName, nameParts.surname);
  } catch (err) {
    console.error('PPA member lookup failed:', err.stack || err);
    return res.json({
      status: 'blocked',
      memberNumber: null,
      checkedAt: null,
      finderUrl: buildPpaFinderUrl(nameParts.firstName, nameParts.surname),
      matches: [],
      message: 'Could not reach the PPA member finder. Try again or open the finder to check manually.',
    });
  }

  if (lookup.blocked) {
    return res.json({
      status: 'blocked',
      memberNumber: null,
      checkedAt: null,
      finderUrl: lookup.finderUrl,
      matches: lookup.matches,
      message: lookup.message,
    });
  }

  const exactMatch = lookup.matches.find((match) => isExactPpaNameMatch(match.displayName, nameParts.firstName, nameParts.surname));
  const selectedMatch = exactMatch ?? (lookup.matches.length === 1 ? lookup.matches[0] : null);
  const status = selectedMatch ? 'current' : 'not_found';
  const memberNumber = selectedMatch?.memberNumber ?? null;
  const updated = db.prepare(`
    UPDATE players
    SET ppaMembershipStatus = ?,
        ppaMemberNumber = ?,
        ppaMembershipCheckedAt = datetime('now')
    WHERE id = ? AND clubId = ?
    RETURNING ppaMembershipStatus, ppaMemberNumber, ppaMembershipCheckedAt
  `).get(status, memberNumber, playerId, req.clubId);
  if (!updated) return res.status(404).json({ error: 'Player not found.' });

  res.json({
    status: updated.ppaMembershipStatus,
    memberNumber: updated.ppaMemberNumber,
    checkedAt: updated.ppaMembershipCheckedAt,
    finderUrl: lookup.finderUrl,
    matches: lookup.matches,
    message: selectedMatch
      ? `Matched ${selectedMatch.displayName}.`
      : 'No active PA membership was found for that first and last name.',
  });
}));

router.put('/:id/stats', (req, res) => {
  if (!requirePlayerManager(req, res)) return;
  const { rating, wins, losses, pointsWon, pointsLost } = req.body || {};
  const ratingNum = parseFloat(rating);
  const winsNum = parseInt(wins, 10);
  const lossesNum = parseInt(losses, 10);
  const pwNum = parseInt(pointsWon, 10);
  const plNum = parseInt(pointsLost, 10);
  if (!Number.isFinite(ratingNum) || ratingNum < 1 || ratingNum > 10) {
    return res.status(400).json({ error: 'Rating must be between 1 and 10.' });
  }
  if (!Number.isFinite(winsNum) || winsNum < 0 || !Number.isFinite(lossesNum) || lossesNum < 0) {
    return res.status(400).json({ error: 'Wins and losses must be non-negative integers.' });
  }
  if (!Number.isFinite(pwNum) || pwNum < 0 || !Number.isFinite(plNum) || plNum < 0) {
    return res.status(400).json({ error: 'Points won and lost must be non-negative integers.' });
  }
  const result = getDb()
    .prepare('UPDATE players SET rating = ?, wins = ?, losses = ?, pointsWon = ?, pointsLost = ? WHERE id = ? AND clubId = ?')
    .run(ratingNum, winsNum, lossesNum, pwNum, plNum, req.params.id, req.clubId);
  if (result.changes !== 1) return res.status(404).json({ error: 'Player not found.' });
  res.json({ ok: true });
});

router.delete('/:id', (req, res) => {
  if (!requirePlayerManager(req, res)) return;
  const playerId = parseInt(req.params.id, 10);
  if (!Number.isInteger(playerId) || playerId < 1) return res.status(400).json({ error: 'Invalid player id.' });
  const db = getDb();
  const outcome = db.transaction(() => {
    const player = db.prepare('SELECT id FROM players WHERE id = ? AND clubId = ?').get(playerId, req.clubId);
    if (!player) return 'missing';
    if (hasOpenLiveRoundAssignment(db, playerId, req.clubId)) return 'open-round';
    if (db.prepare('SELECT 1 FROM match_players WHERE playerId = ? LIMIT 1').get(playerId)) return 'has-matches';
    db.prepare('DELETE FROM players WHERE id = ? AND clubId = ?').run(playerId, req.clubId);
    return 'deleted';
  }).immediate();
  if (outcome === 'missing') return res.status(404).json({ error: 'Player not found.' });
  if (outcome === 'open-round') {
    return res.status(409).json({ error: 'Cancel or complete the open live round before deleting this player.' });
  }
  if (outcome === 'has-matches') {
    return res.status(409).json({ error: 'This player has recorded matches and cannot be deleted.' });
  }
  res.json({ ok: true });
});

// ATP tracking. ATP is user-scoped (not player/club-scoped) and club-independent.
// Admins can read/write the ATP of the user linked to any visible player.
// Non-admin users can only manage their own linked player's ATP.
router.get('/:id/atps', (req, res) => {
  const playerId = parseInt(req.params.id, 10);
  if (!Number.isInteger(playerId) || playerId < 1) {
    return res.status(400).json({ error: 'Invalid player id.' });
  }
  const player = loadScopedPlayer(req, playerId);
  if (!player) return res.status(404).json({ error: 'Player not found.' });
  if (!canUseAtp(req, playerId)) return res.status(403).json({ error: 'ATP access is not enabled for this account.' });

  const db = getDb();
  const userId = isSuperOrAdmin(req.user.role)
    ? (db.prepare('SELECT id FROM users WHERE linkedPlayerId = ?').get(playerId)?.id ?? null)
    : req.user.id;

  if (!userId) return res.json([]);

  const rows = db.prepare(
    'SELECT matchId, count, updatedAt FROM user_atps WHERE userId = ?',
  ).all(userId);
  res.json(rows);
});

router.put('/:id/atps/:matchId', (req, res) => {
  const playerId = parseInt(req.params.id, 10);
  const matchId = parseInt(req.params.matchId, 10);
  const count = parseInt(req.body?.count, 10);
  if (!Number.isInteger(playerId) || playerId < 1 || !Number.isInteger(matchId) || matchId < 1) {
    return res.status(400).json({ error: 'Invalid player or match id.' });
  }
  if (!Number.isInteger(count) || count < 0 || count > 99) {
    return res.status(400).json({ error: 'ATP count must be between 0 and 99.' });
  }

  const db = getDb();
  const player = loadScopedPlayer(req, playerId);
  if (!player) return res.status(404).json({ error: 'Player not found.' });
  if (!canUseAtp(req, playerId)) return res.status(403).json({ error: 'ATP access is not enabled for this account.' });

  const storageUserId = isSuperOrAdmin(req.user.role)
    ? (db.prepare('SELECT id FROM users WHERE linkedPlayerId = ?').get(playerId)?.id ?? null)
    : req.user.id;

  if (!storageUserId) {
    return res.status(404).json({ error: 'No user account linked to this player.' });
  }

  // ATP is club-independent: validate match + player participation without club filter.
  const matchPlayer = db.prepare(
    'SELECT playerId FROM match_players WHERE playerId = ? AND matchId = ?',
  ).get(playerId, matchId);
  if (!matchPlayer) return res.status(404).json({ error: 'Match not found for this player.' });

  if (count === 0) {
    db.prepare('DELETE FROM user_atps WHERE userId = ? AND matchId = ?').run(storageUserId, matchId);
    return res.json({ ok: true, count: 0 });
  }

  db.prepare(`
    INSERT INTO user_atps (userId, matchId, count, updatedAt)
    VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(userId, matchId) DO UPDATE SET
      count = excluded.count,
      updatedAt = excluded.updatedAt
  `).run(storageUserId, matchId, count);
  res.json({ ok: true, count });
});

// Player match history
router.get('/:id/history', (req, res) => {
  const playerId = parseInt(req.params.id, 10);
  const db = getDb();

  // Verify the player belongs to the requester's club (skip check for isAllClubs admin)
  if (!req.isAllClubs) {
    const player = req.clubId
      ? db.prepare('SELECT id FROM players WHERE id = ? AND clubId = ?').get(playerId, req.clubId)
      : null;
    if (!player) return res.status(404).json({ error: 'Player not found.' });
  }

  const myMPs = db.prepare('SELECT * FROM match_players WHERE playerId = ?').all(playerId);
  if (myMPs.length === 0) return res.json([]);
  const matchIds = myMPs.map((mp) => mp.matchId);
  const ph = matchIds.map(() => '?').join(',');

  const matches = db.prepare(`SELECT * FROM matches WHERE id IN (${ph})`).all(...matchIds);
  const allMPs = db.prepare(`SELECT * FROM match_players WHERE matchId IN (${ph})`).all(...matchIds);
  const players = db.prepare('SELECT id, name FROM players').all();
  const sessions = db.prepare('SELECT * FROM sessions').all();

  const playerMap = new Map(players.map((p) => [p.id, p.name]));
  const sessionMap = new Map(sessions.map((s) => [s.id, s.name]));
  const myTeamMap = new Map(myMPs.map((mp) => [mp.matchId, mp.team]));

  const matchMap = new Map();
  for (const m of matches) {
    matchMap.set(m.id, {
      matchId: m.id,
      team1Score: m.team1Score,
      team2Score: m.team2Score,
      playedAt: m.playedAt,
      sessionName: m.sessionId ? (sessionMap.get(m.sessionId) ?? null) : null,
      courtNumber: m.courtNumber ?? null,
      isRanked: m.isRanked ?? 1,
      gameType: m.gameType ?? 'skill',
      myTeam: myTeamMap.get(m.id) ?? 1,
      teammates: '',
      opponents: '',
    });
  }
  for (const mp of allMPs) {
    if (mp.playerId === playerId) continue;
    const match = matchMap.get(mp.matchId);
    if (!match) continue;
    const name = playerMap.get(mp.playerId) ?? 'Unknown';
    if (mp.team === match.myTeam) {
      match.teammates = match.teammates ? `${match.teammates}, ${name}` : name;
    } else {
      match.opponents = match.opponents ? `${match.opponents}, ${name}` : name;
    }
  }
  res.json(Array.from(matchMap.values()).sort((a, b) => b.playedAt.localeCompare(a.playedAt)));
});

// Head-to-head stats
router.get('/:id/headtohead', (req, res) => {
  const playerId = parseInt(req.params.id, 10);
  const limit = parseInt(req.query.limit, 10) || 5;
  const db = getDb();

  // Verify the player belongs to the requester's club (skip check for isAllClubs admin)
  if (!req.isAllClubs) {
    const player = req.clubId
      ? db.prepare('SELECT id FROM players WHERE id = ? AND clubId = ?').get(playerId, req.clubId)
      : null;
    if (!player) return res.status(404).json({ error: 'Player not found.' });
  }

  const myMPs = db.prepare('SELECT * FROM match_players WHERE playerId = ?').all(playerId);
  if (myMPs.length === 0) return res.json([]);
  const matchIds = myMPs.map((mp) => mp.matchId);
  const ph = matchIds.map(() => '?').join(',');

  const matches = db.prepare(`SELECT * FROM matches WHERE id IN (${ph})`).all(...matchIds);
  const allMPs = db.prepare(`SELECT * FROM match_players WHERE matchId IN (${ph})`).all(...matchIds);
  const players = db.prepare('SELECT id, name FROM players').all();

  const playerMap = new Map(players.map((p) => [p.id, p.name]));
  const myTeamMap = new Map(myMPs.map((mp) => [mp.matchId, mp.team]));
  const matchMap = new Map(matches.map((m) => [m.id, m]));
  const statMap = new Map();

  for (const mp of allMPs) {
    if (mp.playerId === playerId) continue;
    const myTeam = myTeamMap.get(mp.matchId);
    if (myTeam === undefined || mp.team === myTeam) continue;
    const match = matchMap.get(mp.matchId);
    if (!match) continue;
    const myScore = myTeam === 1 ? match.team1Score : match.team2Score;
    const oppScore = myTeam === 1 ? match.team2Score : match.team1Score;
    if (!statMap.has(mp.playerId)) {
      statMap.set(mp.playerId, { opponentId: mp.playerId, opponentName: playerMap.get(mp.playerId) ?? 'Unknown', matchesPlayed: 0, wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0 });
    }
    const s = statMap.get(mp.playerId);
    s.matchesPlayed++;
    if (myScore > oppScore) s.wins++;
    if (myScore < oppScore) s.losses++;
    s.pointsFor += myScore;
    s.pointsAgainst += oppScore;
  }
  res.json(Array.from(statMap.values()).sort((a, b) => b.matchesPlayed - a.matchesPlayed).slice(0, limit));
});

// Partner stats
router.get('/:id/partners', (req, res) => {
  const playerId = parseInt(req.params.id, 10);
  const limit = parseInt(req.query.limit, 10) || 5;
  const db = getDb();

  if (!req.isAllClubs) {
    const player = req.clubId
      ? db.prepare('SELECT id FROM players WHERE id = ? AND clubId = ?').get(playerId, req.clubId)
      : null;
    if (!player) return res.status(404).json({ error: 'Player not found.' });
  }

  const myMPs = db.prepare('SELECT * FROM match_players WHERE playerId = ?').all(playerId);
  if (myMPs.length === 0) return res.json([]);
  const matchIds = myMPs.map((mp) => mp.matchId);
  const ph = matchIds.map(() => '?').join(',');

  const matches = db.prepare(`SELECT * FROM matches WHERE id IN (${ph})`).all(...matchIds);
  const allMPs = db.prepare(`SELECT * FROM match_players WHERE matchId IN (${ph})`).all(...matchIds);
  const players = db.prepare('SELECT id, name FROM players').all();

  const playerMap = new Map(players.map((p) => [p.id, p.name]));
  const myTeamMap = new Map(myMPs.map((mp) => [mp.matchId, mp.team]));
  const matchMap = new Map(matches.map((m) => [m.id, m]));
  const statMap = new Map();

  for (const mp of allMPs) {
    if (mp.playerId === playerId) continue;
    const myTeam = myTeamMap.get(mp.matchId);
    if (myTeam === undefined || mp.team !== myTeam) continue;
    const match = matchMap.get(mp.matchId);
    if (!match) continue;
    const myScore = myTeam === 1 ? match.team1Score : match.team2Score;
    const oppScore = myTeam === 1 ? match.team2Score : match.team1Score;
    if (!statMap.has(mp.playerId)) {
      statMap.set(mp.playerId, { partnerId: mp.playerId, partnerName: playerMap.get(mp.playerId) ?? 'Unknown', matchesPlayed: 0, wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0 });
    }
    const s = statMap.get(mp.playerId);
    s.matchesPlayed++;
    if (myScore > oppScore) s.wins++;
    if (myScore < oppScore) s.losses++;
    s.pointsFor += myScore;
    s.pointsAgainst += oppScore;
  }

  res.json(Array.from(statMap.values()).sort((a, b) => {
    const winRateDiff = (b.wins / Math.max(1, b.matchesPlayed)) - (a.wins / Math.max(1, a.matchesPlayed));
    return winRateDiff !== 0 ? winRateDiff : b.matchesPlayed - a.matchesPlayed;
  }).slice(0, limit));
});

module.exports = router;
