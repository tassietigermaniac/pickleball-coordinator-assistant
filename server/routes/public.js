const express = require('express');
const { getDb } = require('../db');

const router = express.Router();

// GET /api/public/tournament/:token — no auth required
// Returns tournament name, status, and all divisions with confirmed registrations and matches.
router.get('/tournament/:token', (req, res) => {
  const db = getDb();
  const t = db.prepare(
    'SELECT id, name, status, startsAt, endsAt, timezone FROM tournaments WHERE publicToken = ?'
  ).get(req.params.token);
  if (!t) return res.status(404).json({ error: 'Tournament not found or sharing is disabled.' });

  const divisions = db.prepare(
    'SELECT * FROM tournament_divisions WHERE tournamentId = ? ORDER BY sortOrder ASC, id ASC'
  ).all(t.id);

  const divisionsWithData = divisions.map(div => {
    const registrations = db.prepare(`
      SELECT r.id, r.teamName, r.seed, r.status,
             p1.name AS player1Name, p2.name AS player2Name
      FROM tournament_registrations r
      LEFT JOIN players p1 ON p1.id = r.player1Id
      LEFT JOIN players p2 ON p2.id = r.player2Id
      WHERE r.divisionId = ? AND r.status = 'confirmed'
      ORDER BY CASE WHEN r.seed IS NULL THEN 1 ELSE 0 END, r.seed ASC, r.createdAt ASC
    `).all(div.id);

    const matches = db.prepare(`
      SELECT m.id, m.stage, m.roundNumber, m.position, m.isBye, m.courtNumber,
             m.status, m.winnerId, m.scheduledAt, m.completedAt,
             s.name AS segmentName, s.sortOrder AS segmentSortOrder,
             r1.teamName AS team1Name, r1.id AS reg1Id, r1.seed AS reg1Seed,
             r2.teamName AS team2Name, r2.id AS reg2Id, r2.seed AS reg2Seed,
             p1a.name AS team1player1Name, p1b.name AS team1player2Name,
             p2a.name AS team2player1Name, p2b.name AS team2player2Name
      FROM tournament_matches m
      LEFT JOIN tournament_segments s ON s.id = m.segmentId
      LEFT JOIN tournament_registrations r1 ON r1.id = m.reg1Id
      LEFT JOIN tournament_registrations r2 ON r2.id = m.reg2Id
      LEFT JOIN players p1a ON p1a.id = r1.player1Id
      LEFT JOIN players p1b ON p1b.id = r1.player2Id
      LEFT JOIN players p2a ON p2a.id = r2.player1Id
      LEFT JOIN players p2b ON p2b.id = r2.player2Id
      WHERE m.divisionId = ?
      ORDER BY COALESCE(s.sortOrder, 999), m.stage, m.roundNumber, m.position
    `).all(div.id);

    const sets = matches.length > 0
      ? db.prepare(`
          SELECT s.matchId, s.setNumber, s.reg1Score, s.reg2Score, s.winnerId
          FROM tournament_match_sets s
          WHERE s.matchId IN (${matches.map(() => '?').join(',')})
          ORDER BY s.matchId, s.setNumber
        `).all(...matches.map(m => m.id))
      : [];

    const setsByMatch = {};
    for (const s of sets) {
      if (!setsByMatch[s.matchId]) setsByMatch[s.matchId] = [];
      setsByMatch[s.matchId].push(s);
    }

    return {
      ...div,
      winByTwo: div.winByTwo === 1,
      registrations,
      matches: matches.map(m => ({ ...m, sets: setsByMatch[m.id] || [] })),
    };
  });

  res.json({ ...t, divisions: divisionsWithData });
});

module.exports = router;
