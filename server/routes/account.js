const express = require('express');
const { getDb } = require('../db');
const asyncRoute = require('../middleware/asyncRoute');
const { normaliseEmail, createRawToken, hashToken, addMinutes, escapeHtml } = require('../lib/email-utils');
const { publicAppUrl, sendEmail } = require('../lib/mailer');

const router = express.Router();

const EMAIL_VERIFY_MINUTES = Number.parseInt(process.env.EMAIL_VERIFY_TOKEN_MINUTES || '1440', 10);
const PERSONAL_STATS_MATCH_LIMIT = Number.parseInt(process.env.PERSONAL_STATS_EMAIL_MATCH_LIMIT || '200', 10);

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    clubId: user.clubId ?? null,
    linkedPlayerId: user.linkedPlayerId ?? null,
    email: user.email ?? null,
    emailVerifiedAt: user.emailVerifiedAt ?? null,
    tourOffered: Boolean(user.tourOffered),
    tourCompleted: Boolean(user.tourCompleted),
    atpEnabled: Boolean(user.atpEnabled),
  };
}

function saveVerificationToken(db, userId, email) {
  const token = createRawToken();
  const tokenHash = hashToken(token);
  db.prepare('UPDATE email_verification_tokens SET usedAt = datetime(\'now\') WHERE userId = ? AND usedAt IS NULL').run(userId);
  db.prepare('INSERT INTO email_verification_tokens (userId, email, tokenHash, expiresAt) VALUES (?, ?, ?, ?)')
    .run(userId, email, tokenHash, addMinutes(Number.isFinite(EMAIL_VERIFY_MINUTES) ? EMAIL_VERIFY_MINUTES : 1440));
  return token;
}

async function sendVerificationEmail(email, token) {
  const link = publicAppUrl(`/api/auth/verify-email?token=${encodeURIComponent(token)}`);
  await sendEmail({
    to: email,
    subject: 'Verify your Pickleball Manager email',
    text: `Verify your email address for Pickleball Manager:\n\n${link}\n\nIf you did not request this, you can ignore this email.`,
    html: `
      <p>Verify your email address for Pickleball Manager:</p>
      <p><a href="${escapeHtml(link)}">Verify email address</a></p>
      <p>If you did not request this, you can ignore this email.</p>
    `,
  });
}

router.put('/email', asyncRoute(async (req, res) => {
  const { email } = req.body || {};
  const db = getDb();
  const user = db.prepare('SELECT id, username, role, clubId, linkedPlayerId, email, emailVerifiedAt, tourOffered, tourCompleted, atpEnabled FROM users WHERE id = ?').get(req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found.' });

  if (email === null || email === '') {
    db.transaction(() => {
      db.prepare('UPDATE users SET email = NULL, emailVerifiedAt = NULL WHERE id = ?').run(user.id);
      db.prepare('UPDATE email_verification_tokens SET usedAt = datetime(\'now\') WHERE userId = ? AND usedAt IS NULL').run(user.id);
    })();
    return res.json({ user: publicUser({ ...user, email: null, emailVerifiedAt: null }), verificationSent: false });
  }

  const normalised = normaliseEmail(email);
  if (!normalised) return res.status(400).json({ error: 'Enter a valid email address.' });

  const existing = db.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(normalised, req.user.id);
  if (existing) return res.status(409).json({ error: 'That email address is already associated with another account.' });

  const token = db.transaction(() => {
    db.prepare('UPDATE users SET email = ?, emailVerifiedAt = NULL WHERE id = ?').run(normalised, user.id);
    return saveVerificationToken(db, user.id, normalised);
  })();

  try {
    await sendVerificationEmail(normalised, token);
  } catch (err) {
    console.error('Verification email failed:', err);
    return res.status(502).json({ error: 'Email saved, but the verification email could not be sent. Please try again later.' });
  }

  res.json({ user: publicUser({ ...user, email: normalised, emailVerifiedAt: null }), verificationSent: true });
}));

router.post('/email/resend-verification', asyncRoute(async (req, res) => {
  const db = getDb();
  const user = db.prepare('SELECT id, username, role, clubId, linkedPlayerId, email, emailVerifiedAt FROM users WHERE id = ?').get(req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found.' });
  if (!user.email) return res.status(400).json({ error: 'Add an email address first.' });
  if (user.emailVerifiedAt) return res.json({ ok: true, alreadyVerified: true });

  const token = db.transaction(() => saveVerificationToken(db, user.id, user.email))();
  try {
    await sendVerificationEmail(user.email, token);
  } catch (err) {
    console.error('Verification email failed:', err);
    return res.status(502).json({ error: 'Verification email could not be sent. Please try again later.' });
  }
  res.json({ ok: true, alreadyVerified: false });
}));

function formatPct(won, lost) {
  const total = won + lost;
  return total === 0 ? 'N/A' : `${Math.round((won / total) * 100)}%`;
}

function getPlayerMatches(db, playerId, limit) {
  const myMPs = db.prepare('SELECT * FROM match_players WHERE playerId = ?').all(playerId);
  if (myMPs.length === 0) return [];

  const matchIds = myMPs.map((mp) => mp.matchId);
  const ph = matchIds.map(() => '?').join(',');
  const matches = db.prepare(`SELECT * FROM matches WHERE id IN (${ph}) ORDER BY playedAt DESC LIMIT ?`).all(...matchIds, limit);
  const limitedIds = matches.map((m) => m.id);
  if (limitedIds.length === 0) return [];

  const limitedPh = limitedIds.map(() => '?').join(',');
  const allMPs = db.prepare(`SELECT * FROM match_players WHERE matchId IN (${limitedPh})`).all(...limitedIds);
  const players = db.prepare('SELECT id, name FROM players').all();
  const sessions = db.prepare('SELECT id, name FROM sessions').all();
  const playerMap = new Map(players.map((p) => [p.id, p.name]));
  const sessionMap = new Map(sessions.map((s) => [s.id, s.name]));
  const myTeamMap = new Map(myMPs.map((mp) => [mp.matchId, mp.team]));

  return matches.map((match) => {
    const myTeam = myTeamMap.get(match.id) ?? 1;
    const teammates = [];
    const opponents = [];
    for (const mp of allMPs.filter((row) => row.matchId === match.id)) {
      if (mp.playerId === playerId) continue;
      const name = playerMap.get(mp.playerId) ?? 'Unknown';
      if (mp.team === myTeam) teammates.push(name);
      else opponents.push(name);
    }
    const myScore = myTeam === 1 ? match.team1Score : match.team2Score;
    const theirScore = myTeam === 1 ? match.team2Score : match.team1Score;
    return {
      matchId: match.id,
      playedAt: match.playedAt,
      sessionName: match.sessionId ? (sessionMap.get(match.sessionId) ?? null) : null,
      gameType: match.gameType ?? 'skill',
      isRanked: match.isRanked ?? 1,
      myScore,
      theirScore,
      won: myScore > theirScore,
      teammates: teammates.join(', '),
      opponents: opponents.join(', '),
    };
  });
}

router.post('/email/personal-stats', asyncRoute(async (req, res) => {
  const db = getDb();
  const user = db.prepare('SELECT id, username, role, clubId, linkedPlayerId, email, emailVerifiedAt FROM users WHERE id = ?').get(req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found.' });
  if (!user.email || !user.emailVerifiedAt) return res.status(400).json({ error: 'Verify an email address before sending yourself stats.' });
  if (!user.linkedPlayerId) return res.status(400).json({ error: 'Your account is not linked to a player yet.' });

  const player = db.prepare('SELECT * FROM players WHERE id = ?').get(user.linkedPlayerId);
  if (!player) return res.status(404).json({ error: 'Linked player not found.' });
  if (user.role !== 'admin' && user.role !== 'superuser') {
    const membership = db.prepare('SELECT 1 FROM user_clubs WHERE userId = ? AND clubId = ?').get(user.id, player.clubId);
    if (!membership) {
      return res.status(403).json({ error: 'Not authorised.' });
    }
  }

  const limit = Number.isFinite(PERSONAL_STATS_MATCH_LIMIT) ? PERSONAL_STATS_MATCH_LIMIT : 200;
  const matches = getPlayerMatches(db, player.id, limit);
  const truncated = matches.length === limit;
  const winPct = formatPct(player.wins, player.losses);
  const pointPct = formatPct(player.pointsWon, player.pointsLost);

  const matchRows = matches.map((match) => `
    <tr>
      <td>${escapeHtml(new Date(match.playedAt).toLocaleDateString())}</td>
      <td>${escapeHtml(match.won ? 'W' : 'L')} ${escapeHtml(match.myScore)}-${escapeHtml(match.theirScore)}</td>
      <td>${escapeHtml(match.gameType)}</td>
      <td>${escapeHtml(match.teammates || 'None')}</td>
      <td>${escapeHtml(match.opponents || 'None')}</td>
      <td>${escapeHtml(match.sessionName || '')}</td>
    </tr>
  `).join('');

  const textMatches = matches.map((match) =>
    `${new Date(match.playedAt).toLocaleDateString()} | ${match.won ? 'W' : 'L'} ${match.myScore}-${match.theirScore} | ${match.gameType} | With: ${match.teammates || 'None'} | Against: ${match.opponents || 'None'}${match.sessionName ? ` | ${match.sessionName}` : ''}`,
  ).join('\n');

  const email = {
    to: user.email,
    subject: `Your Pickleball stats for ${player.name}`,
    text: [
      `Stats for ${player.name}`,
      '',
      `Rating: ${player.rating.toFixed(1)}`,
      `Wins: ${player.wins}`,
      `Losses: ${player.losses}`,
      `Win %: ${winPct}`,
      `Point Win %: ${pointPct}`,
      '',
      `Recent games${truncated ? ` (latest ${limit})` : ''}:`,
      textMatches || 'No games recorded yet.',
    ].join('\n'),
    html: `
      <h2>Stats for ${escapeHtml(player.name)}</h2>
      <ul>
        <li><strong>Rating:</strong> ${escapeHtml(player.rating.toFixed(1))}</li>
        <li><strong>Wins:</strong> ${escapeHtml(player.wins)}</li>
        <li><strong>Losses:</strong> ${escapeHtml(player.losses)}</li>
        <li><strong>Win %:</strong> ${escapeHtml(winPct)}</li>
        <li><strong>Point Win %:</strong> ${escapeHtml(pointPct)}</li>
      </ul>
      <h3>Games Played${truncated ? ` (latest ${escapeHtml(limit)})` : ''}</h3>
      ${matches.length === 0 ? '<p>No games recorded yet.</p>' : `
        <table border="1" cellpadding="6" cellspacing="0">
          <thead>
            <tr><th>Date</th><th>Result</th><th>Type</th><th>With</th><th>Against</th><th>Session</th></tr>
          </thead>
          <tbody>${matchRows}</tbody>
        </table>
      `}
    `,
  };
  try {
    await sendEmail(email);
  } catch (err) {
    console.error('Stats email failed:', err);
    return res.status(502).json({ error: 'Stats email could not be sent. Please try again later.' });
  }

  res.json({ ok: true, matchCount: matches.length, truncated });
}));

module.exports = router;
