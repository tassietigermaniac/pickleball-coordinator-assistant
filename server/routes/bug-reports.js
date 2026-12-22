const express = require('express');
const { getDb } = require('../db');
const { isSuperOrAdmin } = require('../middleware/auth');
const { notifyBugReportSubmitted } = require('../utils/notificationEvents');

const router = express.Router();

const VALID_AREAS = ['General', 'Players', 'Matchup', 'Sessions', 'Record Result', 'Stats', 'More', 'Other'];
const VALID_STATUSES = ['open', 'acknowledged', 'resolved'];
const VALID_TYPES = ['bug', 'feature'];
const MAX_DESCRIPTION = 2000;

function cleanText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, MAX_DESCRIPTION);
}

// POST /api/bug-reports — any authenticated user
router.post('/', (req, res) => {
  const { area = 'General', description = '', type = 'bug' } = req.body || {};
  const safeArea = VALID_AREAS.includes(area) ? area : 'General';
  const safeType = VALID_TYPES.includes(type) ? type : 'bug';
  const safeDesc = cleanText(description);
  if (!safeDesc) return res.status(400).json({ error: 'Description is required.' });

  const db = getDb();
  const result = db
    .prepare(
      'INSERT INTO bug_reports (userId, username, clubId, area, description, type) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(req.user.id, req.user.username, req.clubId ?? null, safeArea, safeDesc, safeType);

  notifyBugReportSubmitted(db, {
    clubId: req.clubId ?? null,
    bugReportId: result.lastInsertRowid,
    username: req.user.username,
    area: safeArea,
    type: safeType,
  });

  res.json({ id: result.lastInsertRowid });
});

// GET /api/bug-reports — admin only
router.get('/', (req, res) => {
  if (!isSuperOrAdmin(req.user.role)) return res.status(403).json({ error: 'Admin only.' });
  const rows = getDb()
    .prepare('SELECT * FROM bug_reports ORDER BY createdAt DESC')
    .all();
  res.json(rows);
});

// PUT /api/bug-reports/:id/status — admin only
router.put('/:id/status', (req, res) => {
  if (!isSuperOrAdmin(req.user.role)) return res.status(403).json({ error: 'Admin only.' });
  const { status } = req.body || {};
  if (!VALID_STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid status.' });
  getDb()
    .prepare('UPDATE bug_reports SET status = ? WHERE id = ?')
    .run(status, req.params.id);
  res.json({ ok: true });
});

module.exports = router;
