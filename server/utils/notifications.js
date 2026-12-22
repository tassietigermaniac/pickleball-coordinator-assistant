const { notificationsEnabled } = require('./features');

const VALID_NOTIFICATION_TYPES = new Set([
  'live_round_published',
  'score_pending_approval',
  'score_approved',
  'round_ready_to_complete',
  'round_completed',
  'new_message',
  'admin_alert',
  'coordinator_alert',
]);

const MAX_TITLE_LENGTH = 120;
const MAX_BODY_LENGTH = 1000;

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLength);
}

function cleanMetadata(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '{}';
  try {
    return JSON.stringify(value);
  } catch {
    return '{}';
  }
}

function getDatabase() {
  return require('../db').getDb();
}

function userHasClubAccess(db, userId, clubId) {
  if (!clubId) return false;
  return Boolean(db.prepare(`
    SELECT 1
    FROM user_clubs
    WHERE userId = ? AND clubId = ?
    LIMIT 1
  `).get(userId, clubId));
}

function parseNotificationInput(input) {
  const type = cleanText(input?.type, 60);
  if (!VALID_NOTIFICATION_TYPES.has(type)) {
    const error = new Error('Invalid notification type.');
    error.status = 400;
    throw error;
  }
  const title = cleanText(input?.title, MAX_TITLE_LENGTH);
  if (!title) {
    const error = new Error('Notification title is required.');
    error.status = 400;
    throw error;
  }
  return {
    type,
    title,
    body: cleanText(input?.body, MAX_BODY_LENGTH),
    entityType: cleanText(input?.entityType, 60) || null,
    entityId: Number.isSafeInteger(input?.entityId) && input.entityId > 0 ? input.entityId : null,
    dedupeKey: cleanText(input?.dedupeKey, 180) || null,
    metadataJson: cleanMetadata(input?.metadata),
  };
}

function createNotificationForUser(userId, input, options = {}) {
  if (!notificationsEnabled() && !options.ignoreFeatureFlag) {
    return { created: false, skipped: 'notifications-disabled' };
  }

  const db = options.db || getDatabase();
  const targetUserId = Number(userId);
  if (!Number.isSafeInteger(targetUserId) || targetUserId < 1) {
    const error = new Error('Invalid notification user.');
    error.status = 400;
    throw error;
  }

  const parsed = parseNotificationInput(input);
  const clubId = Number.isSafeInteger(input?.clubId) && input.clubId > 0 ? input.clubId : null;
  const user = db.prepare('SELECT id, role FROM users WHERE id = ?').get(targetUserId);
  if (!user) {
    return { created: false, skipped: 'user-not-found' };
  }
  if (clubId && user.role !== 'admin' && user.role !== 'superuser' && !userHasClubAccess(db, targetUserId, clubId)) {
    return { created: false, skipped: 'user-not-in-club' };
  }

  if (parsed.dedupeKey) {
    const existing = db.prepare(`
      SELECT id
      FROM notifications
      WHERE userId = ? AND dedupeKey = ? AND readAt IS NULL
      LIMIT 1
    `).get(targetUserId, parsed.dedupeKey);
    if (existing) {
      db.prepare(`
        UPDATE notifications
        SET clubId = ?, type = ?, title = ?, body = ?, entityType = ?, entityId = ?,
            metadataJson = ?, createdAt = datetime('now')
        WHERE id = ?
      `).run(
        clubId,
        parsed.type,
        parsed.title,
        parsed.body,
        parsed.entityType,
        parsed.entityId,
        parsed.metadataJson,
        existing.id,
      );
      return { created: false, updated: true, id: existing.id };
    }
  }

  const result = db.prepare(`
    INSERT INTO notifications
      (userId, clubId, type, title, body, entityType, entityId, dedupeKey, metadataJson)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    targetUserId,
    clubId,
    parsed.type,
    parsed.title,
    parsed.body,
    parsed.entityType,
    parsed.entityId,
    parsed.dedupeKey,
    parsed.metadataJson,
  );
  return { created: true, id: result.lastInsertRowid };
}

function createNotificationForClubManagers(clubId, input, options = {}) {
  if (!notificationsEnabled() && !options.ignoreFeatureFlag) {
    return { created: 0, skipped: 'notifications-disabled' };
  }
  const db = options.db || getDatabase();
  const numericClubId = Number(clubId);
  if (!Number.isSafeInteger(numericClubId) || numericClubId < 1) {
    const error = new Error('Invalid club id.');
    error.status = 400;
    throw error;
  }

  const users = db.prepare(`
    SELECT DISTINCT u.id
    FROM users u
    LEFT JOIN user_clubs uc ON uc.userId = u.id
    WHERE u.role IN ('admin', 'superuser')
       OR (u.role = 'coordinator' AND uc.clubId = ?)
    ORDER BY u.id ASC
  `).all(numericClubId);

  let created = 0;
  let updated = 0;
  for (const user of users) {
    const result = createNotificationForUser(user.id, { ...input, clubId: numericClubId }, { ...options, db });
    if (result.created) created += 1;
    if (result.updated) updated += 1;
  }
  return { created, updated };
}

function createNotificationForAdmins(input, options = {}) {
  if (!notificationsEnabled() && !options.ignoreFeatureFlag) {
    return { created: 0, skipped: 'notifications-disabled' };
  }
  const db = options.db || getDatabase();
  const users = db.prepare(`
    SELECT id
    FROM users
    WHERE role IN ('admin', 'superuser')
    ORDER BY id ASC
  `).all();

  let created = 0;
  let updated = 0;
  for (const user of users) {
    const result = createNotificationForUser(user.id, input, { ...options, db });
    if (result.created) created += 1;
    if (result.updated) updated += 1;
  }
  return { created, updated };
}

function resolveNotificationsByDedupeKey(dedupeKey, options = {}) {
  if (!notificationsEnabled() && !options.ignoreFeatureFlag) {
    return { updated: 0, skipped: 'notifications-disabled' };
  }
  const key = cleanText(dedupeKey, 180);
  if (!key) return { updated: 0, skipped: 'missing-dedupe-key' };
  const db = options.db || getDatabase();
  const clubId = Number.isSafeInteger(options.clubId) && options.clubId > 0 ? options.clubId : null;
  const clubSql = clubId ? 'AND clubId = ?' : '';
  const params = clubId ? [key, clubId] : [key];
  const result = db.prepare(`
    UPDATE notifications
    SET readAt = COALESCE(readAt, datetime('now'))
    WHERE dedupeKey = ?
      AND readAt IS NULL
      ${clubSql}
  `).run(...params);
  return { updated: result.changes };
}

module.exports = {
  VALID_NOTIFICATION_TYPES,
  createNotificationForAdmins,
  createNotificationForClubManagers,
  createNotificationForUser,
  resolveNotificationsByDedupeKey,
  userHasClubAccess,
};
