const jwt = require('jsonwebtoken');
const { getDb } = require('../db');

if (!process.env.JWT_SECRET) {
  console.error('FATAL: JWT_SECRET environment variable is not set. Refusing to start.');
  process.exit(1);
}
const JWT_SECRET = process.env.JWT_SECRET;

function isSuperOrAdmin(role) {
  return role === 'superuser' || role === 'admin';
}

function parseClubHeader(value) {
  if (Array.isArray(value)) return null;
  if (!value || value === 'all' || value === 'null') return null;
  if (!/^\d+$/.test(String(value))) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function getFirstUserClub(db, userId) {
  return db.prepare(`
    SELECT uc.clubId
    FROM user_clubs uc
    JOIN clubs c ON c.id = uc.clubId
    WHERE uc.userId = ?
    ORDER BY c.name ASC, uc.clubId ASC
    LIMIT 1
  `).get(userId);
}

function userBelongsToClub(db, userId, clubId) {
  return Boolean(db.prepare(`
    SELECT 1
    FROM user_clubs uc
    JOIN clubs c ON c.id = uc.clubId
    WHERE uc.userId = ? AND uc.clubId = ?
  `).get(userId, clubId));
}

function resolveNonAdminClub(db, user, clubHeader) {
  if (clubHeader !== undefined) {
    const requestedClubId = parseClubHeader(clubHeader);
    if (!requestedClubId || !userBelongsToClub(db, user.id, requestedClubId)) {
      return { ok: false, status: 403, error: 'Not assigned to this club.' };
    }
    return { ok: true, clubId: requestedClubId };
  }

  if (user.clubId && userBelongsToClub(db, user.id, user.clubId)) {
    return { ok: true, clubId: user.clubId };
  }

  const fallback = getFirstUserClub(db, user.id);
  return { ok: true, clubId: fallback?.clubId ?? null };
}

function rejectSession(res, error) {
  return res.status(401).json({ error, code: 'SESSION_INVALID' });
}

function requireAuth(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return rejectSession(res, 'Unauthorised');
  }
  let payload;
  try {
    payload = jwt.verify(header.slice(7), JWT_SECRET);
  } catch {
    return rejectSession(res, 'Token invalid or expired');
  }
  if (!Number.isSafeInteger(payload?.id) || payload.id < 1) {
    return rejectSession(res, 'Token invalid or expired');
  }

  const db = getDb();
  // Reload each time so password, club and role changes take effect immediately.
  const user = db.prepare(`
    SELECT id, username, role, tournamentRole, clubId, linkedPlayerId, email, emailVerifiedAt,
           tourOffered, tourCompleted, atpEnabled, tokenVersion
    FROM users WHERE id = ?
  `).get(payload.id);
  if (!user) return rejectSession(res, 'User not found.');
  // Tokens minted before this column was added belong to version zero.
  if ((payload.tv ?? 0) !== user.tokenVersion) {
    return rejectSession(res, 'Session expired. Please sign in again.');
  }
  req.authTokenVersion = user.tokenVersion;

  req.user = {
    id: user.id,
    username: user.username,
    role: user.role,
    tournamentRole: user.tournamentRole ?? null,
    clubId: user.clubId,
    linkedPlayerId: user.linkedPlayerId ?? null,
    email: user.email ?? null,
    emailVerifiedAt: user.emailVerifiedAt ?? null,
    tourOffered: Boolean(user.tourOffered),
    tourCompleted: Boolean(user.tourCompleted),
    atpEnabled: Boolean(user.atpEnabled),
  };

  // Resolve effective club filter for this request.
  if (isSuperOrAdmin(user.role)) {
    const clubId = parseClubHeader(req.headers['x-club-id']);
    const club = clubId && db.prepare('SELECT id FROM clubs WHERE id = ?').get(clubId);
    req.clubId = club ? club.id : null;
    req.isAllClubs = !club;
  } else {
    const resolved = resolveNonAdminClub(db, user, req.headers['x-club-id']);
    if (!resolved.ok) {
      return res.status(resolved.status).json({ error: resolved.error });
    }
    req.clubId = resolved.clubId;
    req.isAllClubs = false;
  }
  next();
}

function requireAdmin(req, res, next) {
  if (!isSuperOrAdmin(req.user?.role)) {
    return res.status(403).json({ error: 'Admin only.' });
  }
  next();
}

module.exports = { requireAuth, requireAdmin, isSuperOrAdmin, JWT_SECRET, resolveNonAdminClub };
