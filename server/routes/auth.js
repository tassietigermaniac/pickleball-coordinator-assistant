const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const { getDb } = require('../db');
const { requireAuth, JWT_SECRET, isSuperOrAdmin } = require('../middleware/auth');
const asyncRoute = require('../middleware/asyncRoute');
const { normaliseEmail, createRawToken, hashToken, addMinutes, escapeHtml } = require('../lib/email-utils');
const { publicAppUrl, sendEmail, isEmailConfigured } = require('../lib/mailer');
const { loginLimitsFromEnv } = require('../lib/loginLimits');

const router = express.Router();

const passwordResetCooldownMinutes = Number.parseInt(process.env.PASSWORD_RESET_EMAIL_COOLDOWN_MINUTES || '15', 10);

// Failed-login limits: per address, per address + username (one-hour lockout),
// and per username. See lib/loginLimits.js.
const loginLimits = loginLimitsFromEnv();

const accessRequestLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many access requests. Please try again later.' },
});

const resetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many reset attempts. Please try again in 15 minutes.' },
});

const VALID_ROLES = ['admin', 'coordinator', 'viewer'];
const resetEmailCooldownMinutes = Number.isFinite(passwordResetCooldownMinutes)
  ? Math.max(0, passwordResetCooldownMinutes)
  : 15;

function makeToken(user) {
  return jwt.sign(
    {
      id: user.id,
      tv: user.tokenVersion,
      username: user.username,
      role: user.role,
      tournamentRole: user.tournamentRole ?? null,
      clubId: user.clubId ?? null,
      linkedPlayerId: user.linkedPlayerId ?? null,
      email: user.email ?? null,
      emailVerifiedAt: user.emailVerifiedAt ?? null,
      tourOffered: Boolean(user.tourOffered),
      tourCompleted: Boolean(user.tourCompleted),
      atpEnabled: Boolean(user.atpEnabled),
    },
    JWT_SECRET,
    { expiresIn: '30d' },
  );
}

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    tournamentRole: user.tournamentRole ?? null,
    clubId: user.clubId ?? null,
    linkedPlayerId: user.linkedPlayerId ?? null,
    email: user.email ?? null,
    emailVerifiedAt: user.emailVerifiedAt ?? null,
    tourOffered: Boolean(user.tourOffered),
    tourCompleted: Boolean(user.tourCompleted),
    atpEnabled: Boolean(user.atpEnabled),
  };
}

function getUserClubs(db, userId) {
  return db.prepare(`
    SELECT c.id, c.name
    FROM user_clubs uc
    JOIN clubs c ON c.id = uc.clubId
    WHERE uc.userId = ?
    ORDER BY c.name ASC, c.id ASC
  `).all(userId);
}

function attachClubMemberships(db, users) {
  if (users.length === 0) return users;
  const placeholders = users.map(() => '?').join(',');
  const rows = db.prepare(`
    SELECT uc.userId, c.id, c.name
    FROM user_clubs uc
    JOIN clubs c ON c.id = uc.clubId
    WHERE uc.userId IN (${placeholders})
    ORDER BY c.name ASC, c.id ASC
  `).all(...users.map((user) => user.id));
  const clubsByUser = new Map();
  for (const row of rows) {
    if (!clubsByUser.has(row.userId)) clubsByUser.set(row.userId, []);
    clubsByUser.get(row.userId).push({ id: row.id, name: row.name });
  }
  return users.map((user) => {
    const clubs = clubsByUser.get(user.id) ?? [];
    return {
      ...user,
      atpEnabled: Boolean(user.atpEnabled),
      clubs,
      clubIds: clubs.map((club) => club.id),
    };
  });
}

function parsePositiveId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function isOptionalClubId(value) {
  return value == null || value === '' ||
    ((typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))) && parsePositiveId(value) !== null);
}

function canManageTargetUser(actor, target) {
  if (target.role === 'superuser') return false;
  if (target.role === 'admin' && actor.role !== 'superuser') return false;
  return true;
}

function cleanAccessText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, maxLength);
}

function configuredAccessRequestEmail(db) {
  const configured = normaliseEmail(process.env.ACCESS_REQUEST_EMAIL || process.env.ADMIN_NOTIFICATION_EMAIL || '');
  if (configured) return configured;
  const admin = db.prepare(`
    SELECT email
    FROM users
    WHERE role IN ('superuser', 'admin')
      AND email IS NOT NULL
      AND emailVerifiedAt IS NOT NULL
    ORDER BY CASE role WHEN 'superuser' THEN 0 ELSE 1 END, id ASC
    LIMIT 1
  `).get();
  return normaliseEmail(admin?.email || '');
}

// POST /api/auth/access-request
router.post('/access-request', accessRequestLimiter, asyncRoute(async (req, res) => {
  const name = cleanAccessText(req.body?.name, 120);
  const email = normaliseEmail(req.body?.email || '');
  const club = cleanAccessText(req.body?.club, 120);
  const role = cleanAccessText(req.body?.role, 80);
  const message = cleanAccessText(req.body?.message, 1000);

  if (!name) return res.status(400).json({ error: 'Name is required.' });
  if (!email) return res.status(400).json({ error: 'A valid email address is required.' });

  const db = getDb();
  const to = configuredAccessRequestEmail(db) || (!isEmailConfigured() ? 'access-request@example.invalid' : null);
  if (!to) {
    return res.status(503).json({ error: 'Access requests are not configured yet. Please contact the coordinator directly.' });
  }

  const submittedAt = new Date().toISOString();
  const appLink = publicAppUrl('/');
  const subject = `Pickleball Manager access request from ${name}`;
  const text = [
    'A new Pickleball Manager access request was submitted.',
    '',
    `Name: ${name}`,
    `Email: ${email}`,
    club ? `Club / group: ${club}` : null,
    role ? `Requested role / use: ${role}` : null,
    message ? `Message:\n${message}` : null,
    '',
    `Submitted: ${submittedAt}`,
    `App: ${appLink}`,
    '',
    'Approve or deny this manually, then create the account from More > Users if approved.',
  ].filter(Boolean).join('\n');

  const html = `
    <p>A new Pickleball Manager access request was submitted.</p>
    <table cellpadding="6" cellspacing="0" style="border-collapse:collapse">
      <tr><td><strong>Name</strong></td><td>${escapeHtml(name)}</td></tr>
      <tr><td><strong>Email</strong></td><td><a href="mailto:${escapeHtml(email)}">${escapeHtml(email)}</a></td></tr>
      ${club ? `<tr><td><strong>Club / group</strong></td><td>${escapeHtml(club)}</td></tr>` : ''}
      ${role ? `<tr><td><strong>Requested role / use</strong></td><td>${escapeHtml(role)}</td></tr>` : ''}
      ${message ? `<tr><td><strong>Message</strong></td><td>${escapeHtml(message).replace(/\n/g, '<br>')}</td></tr>` : ''}
      <tr><td><strong>Submitted</strong></td><td>${escapeHtml(submittedAt)}</td></tr>
    </table>
    <p>Approve or deny this manually, then create the account from <a href="${escapeHtml(appLink)}">Pickleball Manager</a>.</p>
  `;

  try {
    await sendEmail({ to, subject, text, html });
  } catch (err) {
    console.error('Access request email failed:', err);
    return res.status(502).json({ error: 'Could not send the access request email. Please try again later.' });
  }

  return res.json({ ok: true });
}));

// POST /api/auth/login
router.post('/login', ...loginLimits.middleware, (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    return res.status(400).json({ error: 'Username and password are required.' });
  }
  const user = getDb().prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user || !bcrypt.compareSync(password, user.passwordHash)) {
    return res.status(401).json({ error: 'Invalid username or password.' });
  }
  res.json({ token: makeToken(user), user: publicUser(user) });
});

// POST /api/auth/forgot-password
router.post('/forgot-password', resetLimiter, asyncRoute(async (req, res) => {
  const { identifier } = req.body || {};
  const generic = { ok: true, message: 'If that account has a verified email, a reset link has been sent.' };
  const input = typeof identifier === 'string' ? identifier.trim() : '';
  if (!input) return res.json(generic);

  const db = getDb();
  const email = normaliseEmail(input);
  const user = email
    ? db.prepare('SELECT id, username, email, emailVerifiedAt FROM users WHERE email = ?').get(email)
    : db.prepare('SELECT id, username, email, emailVerifiedAt FROM users WHERE username = ?').get(input);

  if (!user || !user.email || !user.emailVerifiedAt) return res.json(generic);

  if (resetEmailCooldownMinutes > 0) {
    const recentReset = db.prepare(`
      SELECT id
      FROM password_reset_tokens
      WHERE userId = ? AND createdAt > datetime('now', ?)
      ORDER BY createdAt DESC
      LIMIT 1
    `).get(user.id, `-${resetEmailCooldownMinutes} minutes`);
    if (recentReset) return res.json(generic);
  }

  const token = createRawToken();
  const link = publicAppUrl(`/?resetToken=${encodeURIComponent(token)}`);
  db.transaction(() => {
    db.prepare('UPDATE password_reset_tokens SET usedAt = datetime(\'now\') WHERE userId = ? AND usedAt IS NULL').run(user.id);
    db.prepare('INSERT INTO password_reset_tokens (userId, tokenHash, expiresAt) VALUES (?, ?, ?)')
      .run(user.id, hashToken(token), addMinutes(30));
  })();
  try {
    await sendEmail({
      to: user.email,
      subject: 'Reset your Pickleball Manager password',
      text: `Reset your Pickleball Manager password:\n\n${link}\n\nThis link expires in 30 minutes. If you did not request it, you can ignore this email.`,
      html: `
        <p>Reset your Pickleball Manager password:</p>
        <p><a href="${escapeHtml(link)}">Reset password</a></p>
        <p>This link expires in 30 minutes. If you did not request it, you can ignore this email.</p>
      `,
    });
  } catch (err) {
    console.error('Password reset email failed:', err);
  }

  res.json(generic);
}));

// POST /api/auth/reset-password
router.post('/reset-password', resetLimiter, asyncRoute(async (req, res) => {
  const { token, newPassword } = req.body || {};
  if (!token || typeof token !== 'string') return res.status(400).json({ error: 'Reset token is required.' });
  if (!newPassword || typeof newPassword !== 'string' || newPassword.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }

  const db = getDb();
  const tokenHash = hashToken(token);
  const row = db.prepare(`
    SELECT prt.*, u.id AS userId, u.username
    FROM password_reset_tokens prt
    JOIN users u ON u.id = prt.userId
    WHERE prt.tokenHash = ? AND prt.usedAt IS NULL AND prt.expiresAt > datetime('now')
  `).get(tokenHash);
  if (!row) return res.status(400).json({ error: 'This reset link is invalid or expired.' });

  const hash = bcrypt.hashSync(newPassword, 10);
  const reset = db.transaction(() => {
    const claim = db.prepare(`
      UPDATE password_reset_tokens SET usedAt = datetime('now')
      WHERE id = ? AND usedAt IS NULL AND expiresAt > datetime('now')
    `).run(row.id);
    if (claim.changes !== 1) return false;
    db.prepare('UPDATE users SET passwordHash = ?, tokenVersion = tokenVersion + 1 WHERE id = ?').run(hash, row.userId);
    db.prepare('UPDATE password_reset_tokens SET usedAt = datetime(\'now\') WHERE userId = ? AND usedAt IS NULL').run(row.userId);
    return true;
  }).immediate();
  if (!reset) return res.status(400).json({ error: 'This reset link is invalid or expired.' });

  // Completing a reset proves control of the account's verified email, so lift
  // any login lockout on it for the connection that completed the reset.
  try {
    await loginLimits.clearAfterPasswordReset(req, row.username);
  } catch (err) {
    console.error('Could not clear login limits after password reset:', err);
  }

  res.json({ ok: true });
}));

// GET /api/auth/verify-email
router.get('/verify-email', (req, res) => {
  const { token } = req.query || {};
  if (!token || typeof token !== 'string') {
    return res.status(400).send('<h1>Invalid verification link</h1>');
  }

  const db = getDb();
  const row = db.prepare(`
    SELECT evt.*, u.id AS userId
    FROM email_verification_tokens evt
    JOIN users u ON u.id = evt.userId
    WHERE evt.tokenHash = ? AND evt.usedAt IS NULL AND evt.expiresAt > datetime('now')
  `).get(hashToken(token));

  if (!row) {
    return res.status(400).send('<h1>Email verification link expired</h1><p>Please sign in and resend verification from Account & Security.</p>');
  }

  db.transaction(() => {
    db.prepare('UPDATE users SET email = ?, emailVerifiedAt = datetime(\'now\') WHERE id = ?').run(row.email, row.userId);
    db.prepare('UPDATE email_verification_tokens SET usedAt = datetime(\'now\') WHERE id = ?').run(row.id);
  })();

  const appLink = publicAppUrl('/');
  res.send(`
    <h1>Email verified</h1>
    <p>Your Pickleball Manager email address is ready for password resets and stats emails.</p>
    <p><a href="${escapeHtml(appLink)}">Return to Pickleball Manager</a></p>
  `);
});

// GET /api/auth/me
router.get('/me', requireAuth, (req, res) => {
  res.json(req.user);
});

// GET /api/auth/me/clubs
router.get('/me/clubs', requireAuth, (req, res) => {
  res.json(getUserClubs(getDb(), req.user.id));
});

router.put('/tour-state', requireAuth, (req, res) => {
  const db = getDb();
  const tourOffered = req.body?.tourOffered ? 1 : 0;
  const tourCompleted = req.body?.tourCompleted ? 1 : 0;
  db.prepare('UPDATE users SET tourOffered = ?, tourCompleted = ? WHERE id = ?')
    .run(tourOffered, tourCompleted, req.user.id);
  res.json({ ok: true });
});

// GET /api/auth/users  (admin: all; coordinator: viewers in own club)
router.get('/users', requireAuth, (req, res) => {
  if (!isSuperOrAdmin(req.user.role) && req.user.role !== 'coordinator') {
    return res.status(403).json({ error: 'Not authorised.' });
  }
  const db = getDb();
  const users = isSuperOrAdmin(req.user.role)
    ? db.prepare('SELECT id, username, role, tournamentRole, clubId, linkedPlayerId, atpEnabled, createdAt FROM users ORDER BY createdAt ASC').all()
    : req.clubId
      ? db.prepare(`
        SELECT DISTINCT u.id, u.username, u.role, u.tournamentRole, u.clubId, u.linkedPlayerId, u.atpEnabled, u.createdAt
        FROM users u
        JOIN user_clubs uc ON uc.userId = u.id
        WHERE u.role = 'viewer' AND uc.clubId = ?
        ORDER BY u.createdAt ASC
      `).all(req.clubId)
      : [];
  res.json(attachClubMemberships(db, users));
});

// POST /api/auth/users  (admin: any role/club; coordinator: viewer in own club only)
router.post('/users', requireAuth, (req, res) => {
  const isCoordinator = req.user.role === 'coordinator';
  if (!isSuperOrAdmin(req.user.role) && !isCoordinator) {
    return res.status(403).json({ error: 'Forbidden.' });
  }
  const { username, password } = req.body || {};
  let { role = 'coordinator', clubId = null } = req.body || {};
  if (isCoordinator) {
    role = 'viewer';
    clubId = req.clubId;
  }
  if (typeof username !== 'string' || !username || typeof password !== 'string' || !password) {
    return res.status(400).json({ error: 'Username and password are required.' });
  }
  if (username.trim().length > 60) {
    return res.status(400).json({ error: 'Username must be 60 characters or fewer.' });
  }
  if (!VALID_ROLES.includes(role) || role === 'superuser') {
    return res.status(400).json({ error: 'Invalid role.' });
  }
  if (role === 'admin' && req.user.role !== 'superuser') {
    return res.status(403).json({ error: 'Only superusers can create admin accounts.' });
  }
  // Coordinators can only create viewer accounts
  if (isCoordinator && role !== 'viewer') {
    return res.status(403).json({ error: 'Coordinators can only create viewer accounts.' });
  }
  if (isCoordinator && !clubId) {
    return res.status(400).json({ error: 'Select a club before creating a viewer account.' });
  }
  if (!isOptionalClubId(clubId)) return res.status(400).json({ error: 'Invalid club id.' });
  if (password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }
  try {
    const db = getDb();
    const hash = bcrypt.hashSync(password, 10);
    const normalizedClubId = clubId || null;
    if (normalizedClubId && !db.prepare('SELECT id FROM clubs WHERE id = ?').get(normalizedClubId)) {
      return res.status(400).json({ error: 'Club not found.' });
    }
    const result = db.transaction(() => {
      const insert = db
        .prepare('INSERT INTO users (username, passwordHash, role, clubId) VALUES (?, ?, ?, ?)')
        .run(username, hash, role, normalizedClubId);
      if (normalizedClubId) {
        db.prepare('INSERT OR IGNORE INTO user_clubs (userId, clubId) VALUES (?, ?)')
          .run(insert.lastInsertRowid, normalizedClubId);
      }
      return insert;
    })();
    res.status(201).json({ id: result.lastInsertRowid });
  } catch (e) {
    if (e.message.includes('UNIQUE')) {
      return res.status(409).json({ error: 'That username is already taken.' });
    }
    res.status(500).json({ error: 'Failed to create user.' });
  }
});

// PUT /api/auth/users/:id  (admin: edit coordinator/viewer; coordinator: edit viewer in same club)
router.put('/users/:id', requireAuth, (req, res) => {
  if (!isSuperOrAdmin(req.user.role) && req.user.role !== 'coordinator') {
    return res.status(403).json({ error: 'Not authorised.' });
  }
  const targetId = parseInt(req.params.id, 10);
  if (targetId === req.user.id) {
    return res.status(400).json({ error: 'Use the change-password endpoint to edit your own account.' });
  }
  const db = getDb();
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId);
  if (!target) return res.status(404).json({ error: 'User not found.' });
  if (target.role === 'superuser') return res.status(403).json({ error: 'Superuser accounts cannot be edited.' });
  if (target.role === 'admin' && req.user.role !== 'superuser') {
    return res.status(403).json({ error: 'Admin accounts cannot be edited.' });
  }
  if (req.user.role === 'coordinator' && target.role !== 'viewer') {
    return res.status(403).json({ error: 'Coordinators can only edit viewer accounts.' });
  }
  if (req.user.role === 'coordinator') {
    if (!req.clubId) return res.status(403).json({ error: 'Select a club before editing viewer accounts.' });
    const targetMembership = db
      .prepare('SELECT 1 FROM user_clubs WHERE userId = ? AND clubId = ?')
      .get(targetId, req.clubId);
    if (!targetMembership) return res.status(403).json({ error: 'Not authorised.' });
  }

  const { username, newPassword, role, clubId, linkedPlayerId, atpEnabled } = req.body || {};

  if (role !== undefined && !isSuperOrAdmin(req.user.role)) return res.status(403).json({ error: 'Only admins can change roles.' });
  if (role !== undefined) {
    if (role === 'superuser') return res.status(400).json({ error: 'Invalid role.' });
    if (role === 'admin' && req.user.role !== 'superuser') return res.status(400).json({ error: 'Invalid role.' });
    if (!['admin', 'coordinator', 'viewer'].includes(role)) return res.status(400).json({ error: 'Invalid role.' });
  }
  if (clubId !== undefined && !isSuperOrAdmin(req.user.role)) return res.status(403).json({ error: 'Only admins can change club assignments.' });
  if (!isOptionalClubId(clubId)) return res.status(400).json({ error: 'Invalid club id.' });
  if (clubId !== undefined && clubId !== null && clubId !== '' && !db.prepare('SELECT id FROM clubs WHERE id = ?').get(clubId)) {
    return res.status(400).json({ error: 'Club not found.' });
  }
  if (atpEnabled !== undefined && !isSuperOrAdmin(req.user.role)) return res.status(403).json({ error: 'Only admins can change ATP access.' });
  if (atpEnabled !== undefined && typeof atpEnabled !== 'boolean') return res.status(400).json({ error: 'atpEnabled must be a boolean.' });
  if (username !== undefined && typeof username !== 'string') return res.status(400).json({ error: 'Username must be a string.' });
  if (username !== undefined && !username.trim()) return res.status(400).json({ error: 'Username cannot be empty.' });
  if (username !== undefined && username.trim().length > 60) return res.status(400).json({ error: 'Username must be 60 characters or fewer.' });
  if (newPassword !== undefined && (typeof newPassword !== 'string' || newPassword.length < 6)) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }

  if (linkedPlayerId !== undefined && linkedPlayerId !== null) {
    if (!Number.isInteger(linkedPlayerId) || linkedPlayerId < 1) {
      return res.status(400).json({ error: 'linkedPlayerId must be a positive integer.' });
    }
    const player = db.prepare('SELECT id, clubId FROM players WHERE id = ?').get(linkedPlayerId);
    if (!player) return res.status(400).json({ error: 'Player not found.' });
    const effectiveClubId = req.user.role === 'coordinator' ? req.clubId : (clubId ?? target.clubId);
    if (effectiveClubId && player.clubId !== effectiveClubId) {
      return res.status(400).json({ error: 'Player does not belong to this club.' });
    }
  }

  const setClauses = [];
  const params = [];
  if (username !== undefined) { setClauses.push('username = ?'); params.push(username.trim()); }
  if (newPassword !== undefined) {
    setClauses.push('passwordHash = ?', 'tokenVersion = tokenVersion + 1');
    params.push(bcrypt.hashSync(newPassword, 10));
  }
  if (role !== undefined) { setClauses.push('role = ?'); params.push(role); }
  if (clubId !== undefined) { setClauses.push('clubId = ?'); params.push(clubId || null); }
  if (linkedPlayerId !== undefined) { setClauses.push('linkedPlayerId = ?'); params.push(linkedPlayerId ?? null); }
  if (atpEnabled !== undefined) { setClauses.push('atpEnabled = ?'); params.push(atpEnabled ? 1 : 0); }

  if (setClauses.length === 0) return res.status(400).json({ error: 'Nothing to update.' });

  params.push(targetId);
  try {
    db.transaction(() => {
      db.prepare(`UPDATE users SET ${setClauses.join(', ')} WHERE id = ?`).run(...params);
      if (clubId !== undefined && clubId) {
        db.prepare('INSERT OR IGNORE INTO user_clubs (userId, clubId) VALUES (?, ?)')
          .run(targetId, clubId);
      }
    })();
    res.json({ ok: true });
  } catch (e) {
    if (e.message.includes('UNIQUE')) return res.status(409).json({ error: 'That username is already taken.' });
    res.status(500).json({ error: 'Failed to update user.' });
  }
});

// POST /api/auth/users/:id/clubs/:clubId  (admin only)
router.post('/users/:id/clubs/:clubId', requireAuth, (req, res) => {
  if (!isSuperOrAdmin(req.user.role)) return res.status(403).json({ error: 'Admin only.' });
  const userId = parsePositiveId(req.params.id);
  const clubId = parsePositiveId(req.params.clubId);
  if (!userId || !clubId) return res.status(400).json({ error: 'Invalid user or club id.' });

  const db = getDb();
  const target = db.prepare('SELECT id, role, clubId FROM users WHERE id = ?').get(userId);
  if (!target) return res.status(404).json({ error: 'User not found.' });
  if (!canManageTargetUser(req.user, target)) return res.status(403).json({ error: 'Not authorised.' });
  const club = db.prepare('SELECT id FROM clubs WHERE id = ?').get(clubId);
  if (!club) return res.status(404).json({ error: 'Club not found.' });

  db.transaction(() => {
    db.prepare('INSERT OR IGNORE INTO user_clubs (userId, clubId) VALUES (?, ?)').run(userId, clubId);
    if (!target.clubId) {
      db.prepare('UPDATE users SET clubId = ? WHERE id = ?').run(clubId, userId);
    }
  })();
  const clubs = getUserClubs(db, userId);
  res.json({ ok: true, clubs, clubIds: clubs.map((clubRow) => clubRow.id) });
});

// DELETE /api/auth/users/:id/clubs/:clubId  (admin only)
router.delete('/users/:id/clubs/:clubId', requireAuth, (req, res) => {
  if (!isSuperOrAdmin(req.user.role)) return res.status(403).json({ error: 'Admin only.' });
  const userId = parsePositiveId(req.params.id);
  const clubId = parsePositiveId(req.params.clubId);
  if (!userId || !clubId) return res.status(400).json({ error: 'Invalid user or club id.' });

  const db = getDb();
  const target = db.prepare('SELECT id, role, clubId FROM users WHERE id = ?').get(userId);
  if (!target) return res.status(404).json({ error: 'User not found.' });
  if (!canManageTargetUser(req.user, target)) return res.status(403).json({ error: 'Not authorised.' });
  const membership = db.prepare('SELECT 1 FROM user_clubs WHERE userId = ? AND clubId = ?').get(userId, clubId);
  if (!membership) return res.status(404).json({ error: 'User is not assigned to this club.' });

  const membershipCount = db.prepare('SELECT COUNT(*) AS count FROM user_clubs WHERE userId = ?').get(userId).count;
  if (membershipCount <= 1) {
    return res.status(400).json({ error: 'A user must belong to at least one club.' });
  }

  const fallback = db.prepare(`
    SELECT uc.clubId
    FROM user_clubs uc
    JOIN clubs c ON c.id = uc.clubId
    WHERE uc.userId = ? AND uc.clubId != ?
    ORDER BY c.name ASC, uc.clubId ASC
    LIMIT 1
  `).get(userId, clubId);

  db.transaction(() => {
    db.prepare('DELETE FROM user_clubs WHERE userId = ? AND clubId = ?').run(userId, clubId);
    if (target.clubId === clubId) {
      db.prepare('UPDATE users SET clubId = ? WHERE id = ?').run(fallback?.clubId ?? null, userId);
    }
  })();
  const clubs = getUserClubs(db, userId);
  res.json({ ok: true, clubs, clubIds: clubs.map((clubRow) => clubRow.id) });
});

// DELETE /api/auth/users/:id  (admin only)
router.delete('/users/:id', requireAuth, (req, res) => {
  if (!isSuperOrAdmin(req.user.role)) return res.status(403).json({ error: 'Admin only.' });
  const targetId = parseInt(req.params.id, 10);
  if (targetId === req.user.id) {
    return res.status(400).json({ error: 'You cannot delete your own account.' });
  }
  const target = getDb().prepare('SELECT role FROM users WHERE id = ?').get(targetId);
  if (!target) return res.status(404).json({ error: 'User not found.' });
  if (target.role === 'superuser') return res.status(403).json({ error: 'Superuser accounts cannot be deleted.' });
  if (target.role === 'admin' && req.user.role !== 'superuser') {
    return res.status(403).json({ error: 'Admin accounts cannot be deleted.' });
  }
  getDb().prepare('DELETE FROM users WHERE id = ?').run(targetId);
  res.json({ ok: true });
});

// PUT /api/auth/users/:id/tournament-role
router.put('/users/:id/tournament-role', requireAuth, (req, res) => {
  if (!isSuperOrAdmin(req.user.role)) {
    return res.status(403).json({ error: 'Admin only.' });
  }
  const { tournamentRole } = req.body || {};
  if (tournamentRole !== null && tournamentRole !== undefined &&
      !['organiser', 'participant'].includes(tournamentRole)) {
    return res.status(400).json({ error: "tournamentRole must be 'organiser', 'participant', or null." });
  }
  const db = getDb();
  const target = db.prepare('SELECT id, role FROM users WHERE id = ?').get(req.params.id);
  if (!target) return res.status(404).json({ error: 'User not found.' });
  if (target.role === 'superuser') {
    return res.status(400).json({ error: 'Superuser accounts do not need a tournament role.' });
  }
  db.prepare('UPDATE users SET tournamentRole = ? WHERE id = ?')
    .run(tournamentRole ?? null, target.id);
  res.json({ ok: true });
});

// PUT /api/auth/password  (change own password)
router.put('/password', requireAuth, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || !currentPassword || !newPassword) {
    return res.status(400).json({ error: 'currentPassword and newPassword are required.' });
  }
  if (newPassword.length < 6) {
    return res.status(400).json({ error: 'New password must be at least 6 characters.' });
  }
  const db = getDb();
  const user = db.prepare('SELECT passwordHash FROM users WHERE id = ? AND tokenVersion = ?')
    .get(req.user.id, req.authTokenVersion);
  if (!user) {
    return res.status(409).json({ error: 'Your password was changed elsewhere. Please sign in again.' });
  }
  if (!bcrypt.compareSync(currentPassword, user.passwordHash)) {
    return res.status(400).json({ error: 'Current password is incorrect.' });
  }
  const hash = bcrypt.hashSync(newPassword, 10);
  const updated = db.prepare(`
    UPDATE users
    SET passwordHash = ?, tokenVersion = tokenVersion + 1
    WHERE id = ? AND passwordHash = ? AND tokenVersion = ?
    RETURNING *
  `).get(hash, req.user.id, user.passwordHash, req.authTokenVersion);
  if (!updated) {
    return res.status(409).json({ error: 'Your password was changed elsewhere. Please sign in again.' });
  }
  res.json({ ok: true, token: makeToken(updated) });
});

module.exports = router;
