const express = require('express');
const { getDb } = require('../db');
const { requireNotificationsEnabled } = require('../utils/features');

const router = express.Router();

router.use(requireNotificationsEnabled);

function parseLimit(value, fallback = 50, max = 100) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
}

function parseCursor(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const [createdAt, idText] = value.split('|');
  const id = Number.parseInt(idText, 10);
  if (!createdAt || !Number.isSafeInteger(id) || id < 1) return null;
  return { createdAt, id };
}

function serializeCursor(row) {
  return row ? `${row.createdAt}|${row.id}` : null;
}

function parseMetadata(value) {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function clubFilter(req) {
  if (req.isAllClubs) return { sql: '', params: [] };
  if (!req.clubId) return { sql: 'AND 1=0', params: [] };
  return { sql: 'AND (clubId IS NULL OR clubId = ?)', params: [req.clubId] };
}

router.get('/', (req, res) => {
  const db = getDb();
  const limit = parseLimit(req.query.limit);
  const cursor = parseCursor(req.query.cursor);
  const club = clubFilter(req);
  const cursorSql = cursor
    ? 'AND (createdAt < ? OR (createdAt = ? AND id < ?))'
    : '';
  const cursorParams = cursor ? [cursor.createdAt, cursor.createdAt, cursor.id] : [];
  const rows = db.prepare(`
    SELECT id, userId, clubId, type, title, body, entityType, entityId, metadataJson, readAt, createdAt
    FROM notifications
    WHERE userId = ?
      ${club.sql}
      ${cursorSql}
    ORDER BY createdAt DESC, id DESC
    LIMIT ?
  `).all(req.user.id, ...club.params, ...cursorParams, limit + 1);
  const page = rows.slice(0, limit).map((row) => ({
    ...row,
    metadata: parseMetadata(row.metadataJson),
    metadataJson: undefined,
  }));
  res.json({
    notifications: page,
    nextCursor: rows.length > limit ? serializeCursor(page[page.length - 1]) : null,
  });
});

router.get('/unread-count', (req, res) => {
  const club = clubFilter(req);
  const row = getDb().prepare(`
    SELECT COUNT(*) AS count
    FROM notifications
    WHERE userId = ?
      AND readAt IS NULL
      ${club.sql}
  `).get(req.user.id, ...club.params);
  res.json({ count: row?.count ?? 0 });
});

router.put('/:id/read', (req, res) => {
  const club = clubFilter(req);
  const result = getDb().prepare(`
    UPDATE notifications
    SET readAt = COALESCE(readAt, datetime('now'))
    WHERE id = ? AND userId = ?
      ${club.sql}
  `).run(req.params.id, req.user.id, ...club.params);
  if (result.changes !== 1) return res.status(404).json({ error: 'Notification not found.' });
  res.json({ ok: true });
});

router.put('/read-all', (req, res) => {
  const club = clubFilter(req);
  const result = getDb().prepare(`
    UPDATE notifications
    SET readAt = COALESCE(readAt, datetime('now'))
    WHERE userId = ?
      AND readAt IS NULL
      ${club.sql}
  `).run(req.user.id, ...club.params);
  res.json({ ok: true, updated: result.changes });
});

module.exports = router;
