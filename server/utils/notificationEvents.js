const {
  createNotificationForAdmins,
  createNotificationForClubManagers,
  createNotificationForUser,
  resolveNotificationsByDedupeKey,
} = require('./notifications');
const { notificationsEnabled } = require('./features');

function safeNotify(label, fn) {
  try {
    return fn();
  } catch (err) {
    console.error(`notification hook failed (${label})`, err);
    return { created: 0, failed: true };
  }
}

function resolveScoreApprovalNeeded(db, { clubId, roundId }) {
  return safeNotify('resolve-score-approval-needed', () => resolveNotificationsByDedupeKey(
    `score-approval:${clubId}:${roundId}`,
    { db, clubId },
  ));
}

function notifyScoreApprovalNeeded(db, { clubId, sessionId, sessionName, roundId, roundNumber, courtNumber, pendingCount, totalCourts, allCourtsSubmitted }) {
  return safeNotify('score-approval-needed', () => createNotificationForClubManagers(clubId, {
    clubId,
    type: 'score_pending_approval',
    title: allCourtsSubmitted ? 'Round ready for score approval' : 'Score approval needed',
    body: allCourtsSubmitted
      ? `Round ${roundNumber} in ${sessionName} has all ${totalCourts} court scores submitted.`
      : `Court ${courtNumber} submitted a score for Round ${roundNumber} in ${sessionName}. ${pendingCount} court${pendingCount === 1 ? '' : 's'} need approval.`,
    entityType: 'session_round',
    entityId: roundId,
    dedupeKey: `score-approval:${clubId}:${roundId}`,
    metadata: { sessionId, roundId, roundNumber, courtNumber, pendingCount, totalCourts, allCourtsSubmitted },
  }, { db }));
}

function notifyLiveRoundPublished(db, { clubId, sessionId, sessionName, roundId, roundNumber }) {
  if (!notificationsEnabled()) return { created: 0, skipped: 'notifications-disabled' };
  return safeNotify('live-round-published', () => {
    const users = db.prepare(`
      SELECT DISTINCT u.id
      FROM users u
      LEFT JOIN user_clubs uc ON uc.userId = u.id AND uc.clubId = ?
      WHERE (uc.clubId IS NOT NULL OR u.role IN ('admin', 'superuser'))
        AND u.linkedPlayerId IN (
        SELECT team1Player1Id FROM session_round_courts WHERE roundId = ?
        UNION
        SELECT team1Player2Id FROM session_round_courts WHERE roundId = ?
        UNION
        SELECT team2Player1Id FROM session_round_courts WHERE roundId = ?
        UNION
        SELECT team2Player2Id FROM session_round_courts WHERE roundId = ?
        UNION
        SELECT playerId FROM session_round_sitouts WHERE roundId = ?
      )
      ORDER BY u.id ASC
    `).all(clubId, roundId, roundId, roundId, roundId, roundId);

    let created = 0;
    let updated = 0;
    for (const user of users) {
      const result = createNotificationForUser(user.id, {
        clubId,
        type: 'live_round_published',
        title: 'Live round published',
        body: `Round ${roundNumber} in ${sessionName} is now live.`,
        entityType: 'session_round',
        entityId: roundId,
        dedupeKey: `live-round:${clubId}:${roundId}`,
        metadata: { sessionId, roundId, roundNumber },
      }, { db });
      if (result.created) created += 1;
      if (result.updated) updated += 1;
    }
    return { created, updated };
  });
}

function notifyAutoGenerateFailed(db, { clubId, sessionId, sessionName, roundId, roundNumber, reason }) {
  return safeNotify('auto-generate-failed', () => createNotificationForClubManagers(clubId, {
    clubId,
    type: 'coordinator_alert',
    title: 'Next round needs manual generation',
    body: `Auto-generation failed after Round ${roundNumber} in ${sessionName}: ${reason}`,
    entityType: 'session_round',
    entityId: roundId,
    dedupeKey: `auto-generate-failed:${clubId}:${roundId}`,
    metadata: { sessionId, roundId, roundNumber, reason },
  }, { db }));
}

function notifyBugReportSubmitted(db, { clubId, bugReportId, username, area, type = 'bug' }) {
  const isFeature = type === 'feature';
  return safeNotify('bug-report-submitted', () => createNotificationForAdmins({
    clubId,
    type: 'admin_alert',
    title: isFeature ? 'Feature request submitted' : 'Bug report submitted',
    body: `${username} submitted ${isFeature ? 'a feature request' : 'a bug report'} in ${area}.`,
    entityType: 'bug_report',
    entityId: bugReportId,
    dedupeKey: `bug-report:${bugReportId}`,
    metadata: { bugReportId, username, area, type },
  }, { db }));
}

function notifyOpenSportsIssues(db, { clubId, skippedUnavailable, issueCount }) {
  if (skippedUnavailable <= 0) {
    return safeNotify('resolve-opensports-issues', () => resolveNotificationsByDedupeKey(
      `opensports-issues:${clubId}`,
      { db, clubId },
    ));
  }
  return safeNotify('opensports-issues', () => createNotificationForClubManagers(clubId, {
    clubId,
    type: 'coordinator_alert',
    title: 'OpenSports sync needs attention',
    body: `${skippedUnavailable} attendee${skippedUnavailable === 1 ? '' : 's'} could not get a viewer login. Review the sync issues.`,
    entityType: 'opensports_sync',
    entityId: null,
    dedupeKey: `opensports-issues:${clubId}`,
    metadata: { skippedUnavailable, issueCount },
  }, { db }));
}

function notifyScoreApproved(db, { userId, clubId, sessionId, sessionName, roundId, roundNumber, courtNumber }) {
  if (!userId) return { created: false, skipped: 'no-user' };
  return safeNotify('score-approved', () => createNotificationForUser(userId, {
    clubId,
    type: 'score_approved',
    title: 'Score approved',
    body: `Your score for Court ${courtNumber}, Round ${roundNumber} in ${sessionName} was approved.`,
    entityType: 'session_round',
    entityId: roundId,
    dedupeKey: `score-approved:${clubId}:${roundId}:${courtNumber}:${userId}`,
    metadata: { sessionId, roundId, roundNumber, courtNumber },
  }, { db }));
}

module.exports = {
  notifyAutoGenerateFailed,
  notifyBugReportSubmitted,
  notifyLiveRoundPublished,
  notifyOpenSportsIssues,
  resolveScoreApprovalNeeded,
  notifyScoreApprovalNeeded,
  notifyScoreApproved,
  safeNotify,
};
