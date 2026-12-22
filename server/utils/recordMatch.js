const K = 0.6;
const SCALE = 3.0;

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

function recordMatchInTx(db, {
  clubId,
  team1Score,
  team2Score,
  team1Ids,
  team2Ids,
  sessionId = null,
  courtNumber = null,
  isRanked = true,
  gameType = 'skill',
}) {
  const { team1, team2 } = loadMatchPlayersForTeams(db, clubId, team1Ids, team2Ids);
  const isRankedMatch = Boolean(isRanked);
  let delta1 = 0;
  let delta2 = 0;

  if (isRankedMatch) {
    const team1AvgRating = team1.reduce((sum, player) => sum + player.rating, 0) / team1.length;
    const team2AvgRating = team2.reduce((sum, player) => sum + player.rating, 0) / team2.length;
    const deltas = calculateElo(team1AvgRating, team2AvgRating, team1Score, team2Score);
    delta1 = deltas.delta1;
    delta2 = deltas.delta2;
  }

  const match = db.prepare(`
    INSERT INTO matches (team1Score, team2Score, sessionId, courtNumber, isRanked, gameType, clubId)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(team1Score, team2Score, sessionId, courtNumber, isRankedMatch ? 1 : 0, gameType, clubId);
  const matchId = match.lastInsertRowid;

  const insertMP = db.prepare(`
    INSERT INTO match_players (matchId, playerId, team, ratingBefore, ratingDelta)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (const player of team1) insertMP.run(matchId, player.id, 1, player.rating, delta1);
  for (const player of team2) insertMP.run(matchId, player.id, 2, player.rating, delta2);

  if (isRankedMatch) {
    for (const player of team1) applyRankedStats(db, player, delta1, team1Score, team2Score);
    for (const player of team2) applyRankedStats(db, player, delta2, team2Score, team1Score);
  }

  return matchId;
}

module.exports = {
  calculateElo,
  recordMatchInTx,
};
