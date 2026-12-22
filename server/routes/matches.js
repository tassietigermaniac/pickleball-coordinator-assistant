const express = require('express');
const { getDb } = require('../db');
const { recordMatchInTx } = require('../utils/recordMatch');

const router = express.Router();
const K = 0.6;
const SCALE = 3.0;

function requireClub(req, res) {
  if (req.isAllClubs) { res.status(403).json({ error: 'Select a specific club to modify data.' }); return false; }
  if (!req.clubId) { res.status(403).json({ error: 'Your account is not assigned to a club.' }); return false; }
  return true;
}

function requireActiveSessionOwnerForSession(req, res, db, sessionId) {
  if (sessionId === null || sessionId === undefined) return true;
  const session = db.prepare(`
    SELECT s.*, u.username AS ownerUsername
    FROM sessions s
    LEFT JOIN users u ON u.id = s.ownerUserId
    WHERE s.id = ? AND s.clubId = ?
  `).get(sessionId, req.clubId);
  if (!session) {
    res.status(400).json({ error: 'Session not found.' });
    return false;
  }
  return true;
}

function calculateElo(ratingA, ratingB, scoreA, scoreB) {
  const cappedA = Math.max(scoreA, 1);
  const cappedB = Math.max(scoreB, 1);
  const scoreRatioA = cappedA / (cappedA + cappedB);
  const expectedA = 1 / (1 + Math.pow(10, (ratingB - ratingA) / SCALE));
  const delta1 = Number((K * (scoreRatioA - expectedA)).toFixed(2));
  const delta2 = Number((-delta1).toFixed(2));
  return { delta1, delta2 };
}

function clampRating(rating) {
  return Math.min(10, Math.max(1, rating));
}

function validateScore(value) {
  const score = Number.parseInt(value, 10);
  return Number.isInteger(score) && score >= 0 && score <= 99 ? score : null;
}

function normalizeTeam(value) {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const ids = value.map((p) => Number.parseInt(p?.playerId, 10));
  if (ids.some((id) => !Number.isFinite(id) || id <= 0)) return null;
  return ids;
}

function loadMatchPlayersForTeams(db, clubId, team1Ids, team2Ids) {
  const ids = [...team1Ids, ...team2Ids];
  if (new Set(ids).size !== 4) throw new Error('Each player can only appear once in a match.');
  const players = db.prepare(
    `SELECT * FROM players WHERE clubId = ? AND id IN (${ids.map(() => '?').join(',')})`,
  ).all(clubId, ...ids);
  if (players.length !== 4) throw new Error('All match players must belong to this club.');
  const byId = new Map(players.map((p) => [p.id, p]));
  return {
    team1: team1Ids.map((id) => byId.get(id)),
    team2: team2Ids.map((id) => byId.get(id)),
  };
}

function loadPlayersForMatchPlayers(db, clubId, matchPlayers) {
  if (matchPlayers.length === 0) return new Map();
  const ids = matchPlayers.map((mp) => mp.playerId);
  const players = db.prepare(
    `SELECT * FROM players WHERE clubId = ? AND id IN (${ids.map(() => '?').join(',')})`,
  ).all(clubId, ...ids);
  return new Map(players.map((p) => [p.id, p]));
}

function applyRankedStats(db, player, ratingDelta, teamScore, oppScore) {
  db.prepare(`
    UPDATE players
    SET rating = ?, wins = ?, losses = ?, pointsWon = ?, pointsLost = ?
    WHERE id = ? AND clubId = ?
  `).run(
    clampRating(player.rating + ratingDelta),
    player.wins + (teamScore > oppScore ? 1 : 0),
    player.losses + (teamScore < oppScore ? 1 : 0),
    player.pointsWon + teamScore,
    player.pointsLost + oppScore,
    player.id,
    player.clubId,
  );
}

function reverseRankedStats(db, player, ratingDelta, teamScore, oppScore) {
  db.prepare(`
    UPDATE players
    SET rating = ?, wins = ?, losses = ?, pointsWon = ?, pointsLost = ?
    WHERE id = ? AND clubId = ?
  `).run(
    clampRating(player.rating - ratingDelta),
    Math.max(0, player.wins - (teamScore > oppScore ? 1 : 0)),
    Math.max(0, player.losses - (teamScore < oppScore ? 1 : 0)),
    Math.max(0, player.pointsWon - teamScore),
    Math.max(0, player.pointsLost - oppScore),
    player.id,
    player.clubId,
  );
}

function loadMatchSnapshot(db, matchId) {
  const match = db.prepare(`
    SELECT m.*, s.name AS sessionName
    FROM matches m
    LEFT JOIN sessions s ON s.id = m.sessionId
    WHERE m.id = ?
  `).get(matchId);
  if (!match) return null;
  const players = db.prepare(`
    SELECT mp.playerId, mp.team, mp.ratingBefore, mp.ratingDelta, p.name AS playerName
    FROM match_players mp
    LEFT JOIN players p ON p.id = mp.playerId
    WHERE mp.matchId = ?
    ORDER BY mp.team ASC, p.name COLLATE NOCASE ASC
  `).all(matchId);
  return {
    matchId: match.id,
    team1Score: match.team1Score,
    team2Score: match.team2Score,
    sessionId: match.sessionId,
    sessionName: match.sessionName ?? null,
    courtNumber: match.courtNumber ?? null,
    isRanked: match.isRanked ?? 1,
    gameType: match.gameType ?? 'skill',
    clubId: match.clubId,
    playedAt: match.playedAt,
    players: players.map((p) => ({
      playerId: p.playerId,
      playerName: p.playerName ?? 'Unknown',
      team: p.team,
      ratingBefore: p.ratingBefore ?? null,
      ratingDelta: p.ratingDelta,
    })),
  };
}

function recordMatchAudit(db, req, action, matchId, beforeSnapshot, afterSnapshot) {
  db.prepare(`
    INSERT INTO match_audit_events
      (matchId, clubId, actorUserId, actorUsername, action, beforeJson, afterJson)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    matchId,
    req.clubId,
    req.user.id,
    req.user.username,
    action,
    beforeSnapshot ? JSON.stringify(beforeSnapshot) : null,
    afterSnapshot ? JSON.stringify(afterSnapshot) : null,
  );
}

function buildMatchDetails(matches, allMPs, players, sessions) {
  const playerMap = new Map(players.map((p) => [p.id, p.name]));
  const sessionMap = new Map(sessions.map((s) => [s.id, s.name]));
  const mpByMatch = new Map();
  for (const mp of allMPs) {
    if (!mpByMatch.has(mp.matchId)) mpByMatch.set(mp.matchId, []);
    mpByMatch.get(mp.matchId).push(mp);
  }
  return matches.map((m) => {
    const mps = mpByMatch.get(m.id) ?? [];
    return {
      matchId: m.id,
      team1Score: m.team1Score,
      team2Score: m.team2Score,
      playedAt: m.playedAt,
      sessionId: m.sessionId,
      sessionName: m.sessionId ? (sessionMap.get(m.sessionId) ?? null) : null,
      courtNumber: m.courtNumber ?? null,
      isRanked: m.isRanked ?? 1,
      gameType: m.gameType ?? 'skill',
      team1Players: mps.filter((mp) => mp.team === 1).map((mp) => ({
        playerId: mp.playerId,
        playerName: playerMap.get(mp.playerId) ?? 'Unknown',
        ratingBefore: mp.ratingBefore ?? null,
        ratingDelta: mp.ratingDelta ?? 0,
      })),
      team2Players: mps.filter((mp) => mp.team === 2).map((mp) => ({
        playerId: mp.playerId,
        playerName: playerMap.get(mp.playerId) ?? 'Unknown',
        ratingBefore: mp.ratingBefore ?? null,
        ratingDelta: mp.ratingDelta ?? 0,
      })),
    };
  });
}

router.get('/', (req, res) => {
  const limit = parseInt(req.query.limit, 10) || 20;
  const { isAllClubs, clubId } = req;
  const matches = isAllClubs
    ? getDb().prepare('SELECT * FROM matches ORDER BY playedAt DESC LIMIT ?').all(limit)
    : clubId
    ? getDb().prepare('SELECT * FROM matches WHERE clubId = ? ORDER BY playedAt DESC LIMIT ?').all(clubId, limit)
    : [];
  res.json(matches);
});

router.get('/details', (req, res) => {
  const db = getDb();
  const limit = req.query.limit ? Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 500) : null;
  const { isAllClubs, clubId } = req;
  let matches;
  if (req.user.role === 'viewer') {
    matches = req.user.linkedPlayerId && clubId
      ? limit
        ? db.prepare(`
            SELECT DISTINCT m.*
            FROM matches m
            JOIN match_players mp ON mp.matchId = m.id
            WHERE m.clubId = ? AND mp.playerId = ?
            ORDER BY m.playedAt DESC
            LIMIT ?
          `).all(clubId, req.user.linkedPlayerId, limit)
        : db.prepare(`
            SELECT DISTINCT m.*
            FROM matches m
            JOIN match_players mp ON mp.matchId = m.id
            WHERE m.clubId = ? AND mp.playerId = ?
            ORDER BY m.playedAt DESC
          `).all(clubId, req.user.linkedPlayerId)
      : [];
  } else {
    matches = isAllClubs
      ? limit
        ? db.prepare('SELECT * FROM matches ORDER BY playedAt DESC LIMIT ?').all(limit)
        : db.prepare('SELECT * FROM matches ORDER BY playedAt DESC').all()
      : clubId
      ? limit
        ? db.prepare('SELECT * FROM matches WHERE clubId = ? ORDER BY playedAt DESC LIMIT ?').all(clubId, limit)
        : db.prepare('SELECT * FROM matches WHERE clubId = ? ORDER BY playedAt DESC').all(clubId)
      : [];
  }
  if (matches.length === 0) return res.json([]);
  const matchIds = matches.map((m) => m.id);
  const ph = matchIds.map(() => '?').join(',');
  const allMPs = db.prepare(`SELECT * FROM match_players WHERE matchId IN (${ph})`).all(...matchIds);
  const playerIds = Array.from(new Set(allMPs.map((mp) => mp.playerId).filter((id) => id != null)));
  const playerPh = playerIds.map(() => '?').join(',');
  const players = playerIds.length > 0
    ? db.prepare(`SELECT id, name FROM players WHERE id IN (${playerPh})`).all(...playerIds)
    : [];
  const sessionIds = Array.from(new Set(matches.map((m) => m.sessionId).filter((id) => id != null)));
  const sessionPh = sessionIds.map(() => '?').join(',');
  const sessions = sessionIds.length > 0
    ? db.prepare(`SELECT id, name FROM sessions WHERE id IN (${sessionPh})`).all(...sessionIds)
    : [];
  res.json(buildMatchDetails(matches, allMPs, players, sessions));
});

router.get('/audit', (req, res) => {
  if (req.user.role === 'viewer') return res.status(403).json({ error: 'Not authorised.' });
  const db = getDb();
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 200);
  const rows = req.isAllClubs
    ? db.prepare('SELECT * FROM match_audit_events ORDER BY createdAt DESC, id DESC LIMIT ?').all(limit)
    : req.clubId
    ? db.prepare('SELECT * FROM match_audit_events WHERE clubId = ? ORDER BY createdAt DESC, id DESC LIMIT ?').all(req.clubId, limit)
    : [];
  res.json(rows.map((row) => ({
    id: row.id,
    matchId: row.matchId,
    clubId: row.clubId,
    actorUserId: row.actorUserId,
    actorUsername: row.actorUsername,
    action: row.action,
    before: row.beforeJson ? JSON.parse(row.beforeJson) : null,
    after: row.afterJson ? JSON.parse(row.afterJson) : null,
    createdAt: row.createdAt,
  })));
});

router.get('/:id', (req, res) => {
  const db = getDb();
  const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(req.params.id);
  if (!match) return res.json(null);
  if (!req.isAllClubs && match.clubId !== req.clubId) return res.status(403).json({ error: 'Not authorised.' });
  res.json(match);
});

router.get('/:id/players', (req, res) => {
  const db = getDb();
  const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(req.params.id);
  if (!match) return res.json([]);
  if (!req.isAllClubs && match.clubId !== req.clubId) return res.status(403).json({ error: 'Not authorised.' });
  res.json(db.prepare('SELECT * FROM match_players WHERE matchId = ?').all(req.params.id));
});

router.post('/', (req, res) => {
  if (req.user.role === 'viewer') return res.status(403).json({ error: 'Not authorised.' });
  if (!requireClub(req, res)) return;
  const { team1Score, team2Score, team1, team2, sessionId = null, courtNumber = null, isRanked = true, gameType = 'skill' } = req.body || {};
  const safeTeam1Score = validateScore(team1Score);
  const safeTeam2Score = validateScore(team2Score);
  if (safeTeam1Score === null || safeTeam2Score === null) return res.status(400).json({ error: 'Scores must be numbers between 0 and 99.' });
  const team1Ids = normalizeTeam(team1);
  const team2Ids = normalizeTeam(team2);
  if (!team1Ids || !team2Ids) return res.status(400).json({ error: 'Each team must have exactly two players.' });
  const validGameTypes = ['skill', 'variety', 'rating', 'development', 'kotc', 'intercourt'];
  const safeGameType = validGameTypes.includes(gameType) ? gameType : 'skill';
  if (safeTeam1Score === safeTeam2Score && safeGameType !== 'variety') return res.status(400).json({ error: 'Scores cannot be equal.' });
  const db = getDb();
  if (!requireActiveSessionOwnerForSession(req, res, db, sessionId)) return;
  let matchId;
  try {
    matchId = db.transaction(() => {
      const id = recordMatchInTx(db, {
        clubId: req.clubId,
        team1Score: safeTeam1Score,
        team2Score: safeTeam2Score,
        team1Ids,
        team2Ids,
        sessionId,
        courtNumber,
        isRanked,
        gameType: safeGameType,
      });
      recordMatchAudit(db, req, 'create', id, null, loadMatchSnapshot(db, id));
      return id;
    })();
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Failed to record match.' });
  }
  res.json({ id: matchId });
});

router.put('/:id', (req, res) => {
  if (req.user.role === 'viewer') return res.status(403).json({ error: 'Not authorised.' });
  if (!requireClub(req, res)) return;
  const safeTeam1Score = validateScore(req.body?.team1Score);
  const safeTeam2Score = validateScore(req.body?.team2Score);
  if (safeTeam1Score === null || safeTeam2Score === null) return res.status(400).json({ error: 'Scores must be numbers between 0 and 99.' });

  const db = getDb();
  const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(req.params.id);
  if (!match) return res.status(404).json({ error: 'Match not found.' });
  if (safeTeam1Score === safeTeam2Score && match.gameType !== 'variety') return res.status(400).json({ error: 'Scores cannot be equal.' });
  if (match.clubId !== req.clubId) return res.status(403).json({ error: 'Not authorised.' });
  if (!requireActiveSessionOwnerForSession(req, res, db, match.sessionId)) return;

  try {
    db.transaction(() => {
      const matchPlayers = db.prepare('SELECT * FROM match_players WHERE matchId = ?').all(req.params.id);
      const beforeSnapshot = loadMatchSnapshot(db, req.params.id);
      if (match.isRanked) {
        if (matchPlayers.length !== 4) throw new Error('Ranked match must have exactly four players.');

        let byId = loadPlayersForMatchPlayers(db, match.clubId, matchPlayers);
        for (const mp of matchPlayers) {
          const player = byId.get(mp.playerId);
          if (!player) throw new Error('Match player not found.');
          const teamScore = mp.team === 1 ? match.team1Score : match.team2Score;
          const oppScore = mp.team === 1 ? match.team2Score : match.team1Score;
          reverseRankedStats(db, player, mp.ratingDelta, teamScore, oppScore);
        }

        byId = loadPlayersForMatchPlayers(db, match.clubId, matchPlayers);
        const team1Players = matchPlayers.filter((mp) => mp.team === 1).map((mp) => byId.get(mp.playerId));
        const team2Players = matchPlayers.filter((mp) => mp.team === 2).map((mp) => byId.get(mp.playerId));
        if (team1Players.length !== 2 || team2Players.length !== 2 || team1Players.some((p) => !p) || team2Players.some((p) => !p)) {
          throw new Error('Ranked match must have exactly two players per team.');
        }

        const team1AvgRating = team1Players.reduce((s, p) => s + p.rating, 0) / team1Players.length;
        const team2AvgRating = team2Players.reduce((s, p) => s + p.rating, 0) / team2Players.length;
        const { delta1, delta2 } = calculateElo(team1AvgRating, team2AvgRating, safeTeam1Score, safeTeam2Score);

        db.prepare('UPDATE matches SET team1Score = ?, team2Score = ? WHERE id = ?').run(safeTeam1Score, safeTeam2Score, req.params.id);
        const updateMP = db.prepare('UPDATE match_players SET ratingBefore = ?, ratingDelta = ? WHERE matchId = ? AND playerId = ?');
        for (const p of team1Players) updateMP.run(p.rating, delta1, req.params.id, p.id);
        for (const p of team2Players) updateMP.run(p.rating, delta2, req.params.id, p.id);

        for (const p of team1Players) applyRankedStats(db, p, delta1, safeTeam1Score, safeTeam2Score);
        for (const p of team2Players) applyRankedStats(db, p, delta2, safeTeam2Score, safeTeam1Score);
      } else {
        db.prepare('UPDATE matches SET team1Score = ?, team2Score = ? WHERE id = ?').run(safeTeam1Score, safeTeam2Score, req.params.id);
        db.prepare('UPDATE match_players SET ratingDelta = 0 WHERE matchId = ?').run(req.params.id);
      }
      recordMatchAudit(db, req, 'edit', match.id, beforeSnapshot, loadMatchSnapshot(db, req.params.id));
    })();
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Failed to update match.' });
  }

  res.json({ ok: true });
});

router.delete('/:id', (req, res) => {
  if (req.user.role === 'viewer') return res.status(403).json({ error: 'Not authorised.' });
  if (!requireClub(req, res)) return;
  const db = getDb();
  const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(req.params.id);
  if (!match) return res.status(404).json({ error: 'Match not found.' });
  if (match.clubId !== req.clubId) return res.status(403).json({ error: 'Not authorised.' });
  if (!requireActiveSessionOwnerForSession(req, res, db, match.sessionId)) return;
  try {
    db.transaction(() => {
      const beforeSnapshot = loadMatchSnapshot(db, req.params.id);
      if (match.isRanked) {
        const matchPlayers = db.prepare('SELECT * FROM match_players WHERE matchId = ?').all(req.params.id);
        if (matchPlayers.length > 0) {
          const byId = loadPlayersForMatchPlayers(db, match.clubId, matchPlayers);
          for (const mp of matchPlayers) {
            const player = byId.get(mp.playerId);
            if (!player) continue;
            const teamScore = mp.team === 1 ? match.team1Score : match.team2Score;
            const oppScore = mp.team === 1 ? match.team2Score : match.team1Score;
            reverseRankedStats(db, player, mp.ratingDelta, teamScore, oppScore);
          }
        }
      }
      db.prepare('DELETE FROM match_players WHERE matchId = ?').run(req.params.id);
      db.prepare('DELETE FROM matches WHERE id = ?').run(req.params.id);
      recordMatchAudit(db, req, 'delete', match.id, beforeSnapshot, null);
    })();
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Failed to delete match.' });
  }
  res.json({ ok: true });
});

module.exports = router;
