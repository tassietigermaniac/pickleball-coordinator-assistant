const express = require('express');
const { getDb } = require('../db');
const { requireAdmin } = require('../middleware/auth');

const router = express.Router();

// All club management is admin-only
router.use(requireAdmin);

// GET /api/clubs
router.get('/', (req, res) => {
  const clubs = getDb().prepare('SELECT * FROM clubs ORDER BY name ASC').all();
  // Attach member counts
  const counts = getDb().prepare(
    'SELECT clubId, COUNT(*) as count FROM players GROUP BY clubId',
  ).all();
  const countMap = new Map(counts.map((r) => [r.clubId, r.count]));
  res.json(clubs.map((c) => ({ ...c, memberCount: countMap.get(c.id) ?? 0 })));
});

// POST /api/clubs
router.post('/', (req, res) => {
  const { name } = req.body || {};
  if (typeof name !== 'string' || !name.trim()) return res.status(400).json({ error: 'Club name is required.' });
  try {
    const result = getDb().prepare('INSERT INTO clubs (name) VALUES (?)').run(name.trim());
    res.json({ id: result.lastInsertRowid });
  } catch (e) {
    if (e.message.includes('UNIQUE')) return res.status(409).json({ error: 'A club with that name already exists.' });
    res.status(500).json({ error: 'Failed to create club.' });
  }
});

// PUT /api/clubs/:id
router.put('/:id', (req, res) => {
  const { name } = req.body || {};
  if (typeof name !== 'string' || !name.trim()) return res.status(400).json({ error: 'Club name is required.' });
  try {
    getDb().prepare('UPDATE clubs SET name = ? WHERE id = ?').run(name.trim(), req.params.id);
    res.json({ ok: true });
  } catch (e) {
    if (e.message.includes('UNIQUE')) return res.status(409).json({ error: 'A club with that name already exists.' });
    res.status(500).json({ error: 'Failed to rename club.' });
  }
});

// DELETE /api/clubs/:id
router.delete('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid club id.' });
  const db = getDb();
  const primaryFallbacks = db.prepare(`
    SELECT
      u.id AS userId,
      (
        SELECT uc.clubId
        FROM user_clubs uc
        JOIN clubs c ON c.id = uc.clubId
        WHERE uc.userId = u.id AND uc.clubId != ?
        ORDER BY c.name ASC, uc.clubId ASC
        LIMIT 1
      ) AS fallbackClubId
    FROM users u
    WHERE u.clubId = ?
  `).all(id, id);

  db.transaction(() => {
    db.prepare('DELETE FROM user_clubs WHERE clubId = ?').run(id);
    const updatePrimary = db.prepare('UPDATE users SET clubId = ? WHERE id = ?');
    for (const row of primaryFallbacks) {
      updatePrimary.run(row.fallbackClubId ?? null, row.userId);
    }
    db.prepare('DELETE FROM clubs WHERE id = ?').run(id);
  })();
  res.json({ ok: true });
});

module.exports = router;
