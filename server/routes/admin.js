const express = require('express');
const { getDb } = require('../db');
const { isSuperOrAdmin } = require('../middleware/auth');

const router = express.Router();

const TEST_CLUB_NAME_PATTERNS = [
  'Adversarial %',
  'Guided Live %',
  'Live Round Test %',
  'Foreign Names %',
  'IC\\_Live\\_%',
  'MC Phase%',
  'Messages %',
  'Phase 4 Review%',
  'Phase 4 Browser Review%',
  'Players Selected Top %',
  'Stats Sort %',
  'Session Owner Test %',
  'TakeOver Test %',
  'TakeOver Guards Test %',
  'Transactional Match Test %',
  'Sessions UI %',
  'Sessions Delete %',
  'Freshness%',
  'Intercourt\\_%',
  'IntercourtStats\\_%',
  'RatingOrder\\_%',
];

const TEST_PLAYER_NAME_PATTERNS = [
  'TestPlayer\\_%',
  'DupTest\\_%',
  'DeleteTest\\_%',
  'Planning\\_%',
  'AutoTop%',
  'StatsSort%',
  'Freshness%',
  'Intercourt\\_%',
  'IntercourtStats\\_%',
  'RatingOrder\\_%',
];

const TEST_USERNAME_PATTERNS = [
  'adv\\_%',
  'guided\\_viewer\\_%',
  'live\\_coord\\_%',
  'live\\_viewer\\_%',
  'live\\_admin\\_player\\_%',
  'ic\\_coord\\_%',
  'ic\\_viewer\\_%',
  'mc-phase%',
  'msg-%',
  'phase4-%',
  'session\\_owner\\_%',
  'session\\_other\\_%',
  'takeover\\_%',
  'to\\_guard\\_%',
  'admin\\_test\\_%',
  'admin\\_edit\\_%',
  'admin\\_renamed\\_%',
  'admin\\_demote\\_%',
  'admin\\_del\\_%',
  'admin\\_a\\_%',
  'admin\\_b\\_%',
  'admin\\_b\\_hacked\\_%',
  'admin\\_creator\\_%',
  'test\\_organiser\\_%',
  'test\\_participant\\_%',
  'org\\_%',
  'part\\_%',
  'coord\\_%',
  'coord\\_dual\\_%',
  'planner\\_%',
];

const TEST_TOURNAMENT_NAME_PATTERNS = [
  'Test Open %',
  'Status Test %',
  'Delete Test %',
  'No Delete %',
  'Dual Role Test %',
  'Div Test %',
  'Reg Test %',
  'Generate Test %',
  'Share Test %',
  'Share Rotate %',
  'Share Guard %',
  'UI Admin Test %',
  'Division UI %',
  'Live Division UI %',
  'Registration UI %',
  'Generate UI %',
  'Delete Draft %',
];

const RESET_CONFIRMATION = 'DELETE ALL DATA';

function testCleanupEnabled() {
  return process.env.TEST_CLEANUP_ENABLED === 'true';
}

function adminResetEnabled() {
  return process.env.ADMIN_RESET_ENABLED === 'true';
}

function testCleanupAuthorised(req) {
  const configuredToken = String(process.env.TEST_CLEANUP_TOKEN || '');
  const suppliedToken = String(req.get('X-Test-Cleanup-Token') || '');
  return (
    req.user.role === 'superuser' &&
    configuredToken.length >= 16 &&
    suppliedToken === configuredToken
  );
}

function deleteByPatterns(db, table, column, patterns, extraWhere = '', extraParams = []) {
  let total = 0;
  const statement = db.prepare(`
    DELETE FROM ${table}
    WHERE ${column} LIKE ? ESCAPE '\\'
    ${extraWhere}
  `);
  for (const pattern of patterns) {
    total += statement.run(pattern, ...extraParams).changes;
  }
  return total;
}

function selectedClubWhere(req) {
  if (req.isAllClubs) return { sql: '', params: [], clubId: null };
  if (!req.clubId) return { sql: 'WHERE 1=0', params: [], clubId: null };
  return { sql: 'WHERE clubId = ?', params: [req.clubId], clubId: req.clubId };
}

function addIssue(issues, severity, code, title, detail, entityType = null, entityId = null) {
  issues.push({ severity, code, title, detail, entityType, entityId });
}

function buildDataHealthReport(req) {
  const db = getDb();
  const scope = selectedClubWhere(req);
  const issues = [];
  const matches = db.prepare(`SELECT * FROM matches ${scope.sql}`).all(...scope.params);
  const players = db.prepare(`SELECT * FROM players ${scope.sql}`).all(...scope.params);
  const sessions = db.prepare(`SELECT * FROM sessions ${scope.sql}`).all(...scope.params);
  const matchIds = matches.map((m) => m.id);
  const matchPlayers = matchIds.length > 0
    ? db.prepare(`SELECT * FROM match_players WHERE matchId IN (${matchIds.map(() => '?').join(',')})`).all(...matchIds)
    : [];
  const playersById = new Map(players.map((p) => [p.id, p]));
  const matchPlayersByMatch = new Map();
  for (const mp of matchPlayers) {
    if (!matchPlayersByMatch.has(mp.matchId)) matchPlayersByMatch.set(mp.matchId, []);
    matchPlayersByMatch.get(mp.matchId).push(mp);
  }

  for (const player of players) {
    if (player.rating < 1 || player.rating > 10) {
      addIssue(
        issues,
        'error',
        'player-rating-out-of-range',
        'Player rating is outside 1-10',
        `${player.name} has rating ${player.rating}.`,
        'player',
        player.id,
      );
    }
    for (const field of ['wins', 'losses', 'pointsWon', 'pointsLost']) {
      if (!Number.isInteger(player[field]) || player[field] < 0) {
        addIssue(
          issues,
          'error',
          'player-negative-stat',
          'Player stat is invalid',
          `${player.name} has ${field}=${player[field]}.`,
          'player',
          player.id,
        );
      }
    }
  }

  const expectedStats = new Map(players.map((p) => [p.id, { wins: 0, losses: 0, pointsWon: 0, pointsLost: 0 }]));

  for (const match of matches) {
    const mps = matchPlayersByMatch.get(match.id) ?? [];
    const team1 = mps.filter((mp) => mp.team === 1);
    const team2 = mps.filter((mp) => mp.team === 2);

    if (match.team1Score < 0 || match.team1Score > 99 || match.team2Score < 0 || match.team2Score > 99) {
      addIssue(
        issues,
        'error',
        'match-score-out-of-range',
        'Match score is outside 0-99',
        `Match ${match.id} has score ${match.team1Score}-${match.team2Score}.`,
        'match',
        match.id,
      );
    }
    if (match.team1Score === match.team2Score) {
      addIssue(
        issues,
        'error',
        'match-tied-score',
        'Match has a tied score',
        `Match ${match.id} has tied score ${match.team1Score}-${match.team2Score}.`,
        'match',
        match.id,
      );
    }
    if (mps.length !== 4 || team1.length !== 2 || team2.length !== 2) {
      addIssue(
        issues,
        'error',
        'match-player-shape',
        'Match does not have two players per team',
        `Match ${match.id} has ${team1.length} player(s) on Team 1 and ${team2.length} player(s) on Team 2.`,
        'match',
        match.id,
      );
    }

    const seenPlayers = new Set();
    for (const mp of mps) {
      const player = playersById.get(mp.playerId);
      if (seenPlayers.has(mp.playerId)) {
        addIssue(issues, 'error', 'match-duplicate-player', 'Player appears twice in one match', `Player ${mp.playerId} appears more than once in match ${match.id}.`, 'match', match.id);
      }
      seenPlayers.add(mp.playerId);
      if (!player) {
        addIssue(issues, 'error', 'match-player-missing', 'Match references a missing player', `Match ${match.id} references player ${mp.playerId}.`, 'match', match.id);
        continue;
      }
      if (player.clubId !== match.clubId) {
        addIssue(issues, 'error', 'match-player-wrong-club', 'Match references a player from another club', `${player.name} is attached to match ${match.id} but belongs to club ${player.clubId}.`, 'match', match.id);
      }
      if (!Number.isFinite(mp.ratingDelta) || Math.abs(mp.ratingDelta) > 0.6) {
        addIssue(issues, 'warning', 'rating-delta-suspicious', 'Rating delta looks suspicious', `Match ${match.id} player ${player.name} has rating delta ${mp.ratingDelta}.`, 'match', match.id);
      }
      if (match.isRanked && mp.ratingBefore == null) {
        addIssue(issues, 'warning', 'rating-before-missing', 'Ranked match is missing pre-match rating', `Match ${match.id} player ${player.name} has no rating-before snapshot. Older matches may not have this value.`, 'match', match.id);
      }
      if (mp.ratingBefore != null && (mp.ratingBefore < 1 || mp.ratingBefore > 10)) {
        addIssue(issues, 'warning', 'rating-before-out-of-range', 'Pre-match rating is outside 1-10', `Match ${match.id} player ${player.name} has rating-before ${mp.ratingBefore}.`, 'match', match.id);
      }
    }

    if (match.isRanked) {
      for (const mp of mps) {
        const stats = expectedStats.get(mp.playerId);
        if (!stats) continue;
        const myScore = mp.team === 1 ? match.team1Score : match.team2Score;
        const oppScore = mp.team === 1 ? match.team2Score : match.team1Score;
        if (myScore > oppScore) stats.wins++;
        if (myScore < oppScore) stats.losses++;
        stats.pointsWon += myScore;
        stats.pointsLost += oppScore;
      }

      const team1Delta = team1[0]?.ratingDelta;
      const team2Delta = team2[0]?.ratingDelta;
      if (
        team1.length === 2 &&
        team2.length === 2 &&
        (
          team1.some((mp) => mp.ratingDelta !== team1Delta) ||
          team2.some((mp) => mp.ratingDelta !== team2Delta) ||
          Number((team1Delta + team2Delta).toFixed(2)) !== 0
        )
      ) {
        addIssue(
          issues,
          'warning',
          'ranked-delta-mismatch',
          'Ranked match rating deltas are inconsistent',
          `Match ${match.id} has team deltas ${team1.map((mp) => mp.ratingDelta).join(', ')} and ${team2.map((mp) => mp.ratingDelta).join(', ')}.`,
          'match',
          match.id,
        );
      }
    } else {
      for (const mp of mps) {
        if (mp.ratingDelta !== 0) {
          addIssue(
            issues,
            'warning',
            'unranked-delta-nonzero',
            'Unranked match has a rating delta',
            `Match ${match.id} is unranked but player ${mp.playerId} has rating delta ${mp.ratingDelta}.`,
            'match',
            match.id,
          );
        }
      }
    }
  }

  for (const player of players) {
    const expected = expectedStats.get(player.id) ?? { wins: 0, losses: 0, pointsWon: 0, pointsLost: 0 };
    const mismatches = ['wins', 'losses', 'pointsWon', 'pointsLost'].filter((field) => player[field] !== expected[field]);
    if (mismatches.length > 0) {
      addIssue(
        issues,
        'error',
        'player-stat-mismatch',
        'Player stats do not match ranked match history',
        `${player.name}: expected ${expected.wins}W/${expected.losses}L, ${expected.pointsWon}-${expected.pointsLost} points; found ${player.wins}W/${player.losses}L, ${player.pointsWon}-${player.pointsLost} points.`,
        'player',
        player.id,
      );
    }
  }

  // Matches attached to a session that belongs to a different club. Session
  // stats leave these out, so they need finding and repairing by hand.
  const sessionClubMismatches = req.isAllClubs
    ? db.prepare(`
        SELECT m.id, m.clubId, s.id AS sessionId, s.clubId AS sessionClubId
        FROM matches m JOIN sessions s ON s.id = m.sessionId
        WHERE m.clubId IS NOT s.clubId
      `).all()
    : req.clubId
    ? db.prepare(`
        SELECT m.id, m.clubId, s.id AS sessionId, s.clubId AS sessionClubId
        FROM matches m JOIN sessions s ON s.id = m.sessionId
        WHERE m.clubId IS NOT s.clubId AND (m.clubId = ? OR s.clubId = ?)
      `).all(req.clubId, req.clubId)
    : [];
  for (const row of sessionClubMismatches) {
    addIssue(
      issues,
      'error',
      'match-session-club-mismatch',
      'Match is attached to another club\'s session',
      `Match ${row.id} belongs to club ${row.clubId} but is attached to session ${row.sessionId} in club ${row.sessionClubId}.`,
      'match',
      row.id,
    );
  }

  const activeRows = req.isAllClubs
    ? db.prepare('SELECT * FROM session_active_users').all()
    : req.clubId
    ? db.prepare('SELECT * FROM session_active_users WHERE clubId = ?').all(req.clubId)
    : [];
  const activeByCoordinator = new Map();
  for (const row of activeRows) {
    const key = `${row.clubId}:${row.userId}`;
    const active = activeByCoordinator.get(key) ?? [];
    active.push(row);
    activeByCoordinator.set(key, active);
  }
  for (const [ownerKey, active] of activeByCoordinator.entries()) {
    if (active.length > 1) {
      const [clubId, ownerId] = ownerKey.split(':');
      addIssue(
        issues,
        'error',
        'multiple-active-sessions-for-owner',
        'Coordinator has more than one active session',
        `Club ${clubId} owner ${ownerId} has ${active.length} active sessions.`,
        'club',
        Number(clubId),
      );
    }
  }

  const planningRows = req.isAllClubs
    ? db.prepare('SELECT * FROM user_planning_states').all()
    : req.clubId
    ? db.prepare('SELECT * FROM user_planning_states WHERE clubId = ?').all(req.clubId)
    : [];
  for (const row of planningRows) {
    try {
      JSON.parse(row.stateJson || '{}');
    } catch {
      addIssue(
        issues,
        'warning',
        'planning-state-invalid-json',
        'Planning state cannot be parsed',
        `Planning state for user ${row.userId} in club ${row.clubId} contains invalid JSON.`,
        'planning-state',
        row.userId,
      );
    }
  }

  return {
    checkedAt: new Date().toISOString(),
    scope: req.isAllClubs ? 'all' : 'club',
    clubId: scope.clubId,
    counts: {
      players: players.length,
      matches: matches.length,
      sessions: sessions.length,
      planningStates: planningRows.length,
    },
    issueCount: issues.length,
    errorCount: issues.filter((issue) => issue.severity === 'error').length,
    warningCount: issues.filter((issue) => issue.severity === 'warning').length,
    issues,
  };
}

router.get('/data-health', (req, res) => {
  if (!isSuperOrAdmin(req.user.role)) return res.status(403).json({ error: 'Admin only.' });
  res.json(buildDataHealthReport(req));
});

router.delete('/reset', (req, res) => {
  if (req.user.role !== 'superuser') return res.status(403).json({ error: 'Superuser only.' });
  if (!adminResetEnabled()) return res.status(404).json({ error: 'Reset is disabled.' });
  if (req.body?.confirmation !== RESET_CONFIRMATION) {
    return res.status(400).json({ error: `Type ${RESET_CONFIRMATION} to confirm reset.` });
  }

  const db = getDb();
  db.transaction(() => {
    // Keep user accounts, but remove every club/game/supporting record.
    db.prepare('UPDATE users SET clubId = NULL, linkedPlayerId = NULL').run();
    db.prepare('DELETE FROM password_reset_tokens').run();
    db.prepare('DELETE FROM email_verification_tokens').run();
    db.prepare('DELETE FROM user_clubs').run();
    db.prepare('DELETE FROM user_planning_states').run();
    db.prepare('DELETE FROM notifications').run();
    db.prepare('DELETE FROM messages').run();
    db.prepare('DELETE FROM message_thread_participants').run();
    db.prepare('DELETE FROM message_threads').run();
    db.prepare('DELETE FROM match_audit_events').run();
    db.prepare('DELETE FROM bug_reports').run();
    db.prepare('DELETE FROM match_players').run();
    db.prepare('DELETE FROM matches').run();
    db.prepare('DELETE FROM sessions').run();
    db.prepare('DELETE FROM players').run();
    db.prepare('DELETE FROM clubs').run();
  })();
  res.json({ ok: true });
});

router.delete('/test-data', (req, res) => {
  if (!testCleanupEnabled()) return res.status(404).json({ error: 'Test cleanup is disabled.' });
  if (!testCleanupAuthorised(req)) return res.status(403).json({ error: 'Test cleanup is not authorised.' });

  const db = getDb();
  const cleanup = db.transaction(() => {
    const tournaments = deleteByPatterns(db, 'tournaments', 'name', TEST_TOURNAMENT_NAME_PATTERNS);
    const clubs = deleteByPatterns(db, 'clubs', 'name', TEST_CLUB_NAME_PATTERNS);
    const players = deleteByPatterns(db, 'players', 'name', TEST_PLAYER_NAME_PATTERNS);
    const users = deleteByPatterns(
      db,
      'users',
      'username',
      TEST_USERNAME_PATTERNS,
      "AND role != 'superuser' AND id != ?",
      [req.user.id],
    );
    return { tournaments, clubs, players, users };
  });

  res.json({ ok: true, counts: cleanup() });
});

module.exports = router;
