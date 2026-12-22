const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createNotificationForClubManagers,
  createNotificationForUser,
  resolveNotificationsByDedupeKey,
} = require('./notifications');
const {
  notifyBugReportSubmitted,
  notifyLiveRoundPublished,
  notifyOpenSportsIssues,
  notifyScoreApprovalNeeded,
  resolveScoreApprovalNeeded,
} = require('./notificationEvents');

function fakeDb() {
  const state = {
    users: [],
    userClubs: [],
    roundCourts: [],
    roundSitouts: [],
    notifications: [],
    nextUserId: 1,
    nextNotificationId: 1,
  };

  function addUser(username, role, clubId = null, linkedPlayerId = null) {
    const id = state.nextUserId++;
    state.users.push({ id, username, role, clubId, linkedPlayerId });
    if (clubId) state.userClubs.push({ userId: id, clubId });
    return id;
  }

  function addRoundCourt(roundId, playerIds) {
    state.roundCourts.push({ roundId, playerIds });
  }

  function addRoundSitout(roundId, playerId) {
    state.roundSitouts.push({ roundId, playerId });
  }

  return {
    state,
    addUser,
    addRoundCourt,
    addRoundSitout,
    prepare(sql) {
      return {
        get(...params) {
          if (sql.includes('FROM user_clubs')) {
            const [userId, clubId] = params;
            return state.userClubs.find((row) => row.userId === userId && row.clubId === clubId) || null;
          }
          if (sql.includes('SELECT id, role FROM users WHERE id')) {
            const [id] = params;
            return state.users.find((user) => user.id === id) || null;
          }
          if (sql.includes('SELECT id') && sql.includes('FROM notifications')) {
            const [userId, dedupeKey] = params;
            return state.notifications.find((row) => row.userId === userId && row.dedupeKey === dedupeKey && !row.readAt) || null;
          }
          throw new Error(`Unexpected get SQL: ${sql}`);
        },
        all(...params) {
          if (sql.includes('u.linkedPlayerId IN')) {
            const [clubId, roundId] = params;
            const playerIds = new Set();
            for (const court of state.roundCourts.filter((row) => row.roundId === roundId)) {
              for (const playerId of court.playerIds) playerIds.add(playerId);
            }
            for (const sitout of state.roundSitouts.filter((row) => row.roundId === roundId)) {
              playerIds.add(sitout.playerId);
            }
            return state.users
              .filter((user) => {
                const hasClub = state.userClubs.some((row) => row.userId === user.id && row.clubId === clubId);
                return (hasClub || user.role === 'admin' || user.role === 'superuser') && playerIds.has(user.linkedPlayerId);
              })
              .sort((a, b) => a.id - b.id)
              .map((user) => ({ id: user.id }));
          }
          if (sql.includes('SELECT DISTINCT u.id')) {
            const [clubId] = params;
            const coordinatorIds = new Set(state.userClubs
              .filter((row) => row.clubId === clubId)
              .map((row) => row.userId));
            return state.users
              .filter((user) => user.role === 'admin' || user.role === 'superuser' || (user.role === 'coordinator' && coordinatorIds.has(user.id)))
              .sort((a, b) => a.id - b.id)
              .map((user) => ({ id: user.id }));
          }
          if (sql.includes('FROM users') && sql.includes("role IN ('admin', 'superuser')")) {
            return state.users
              .filter((user) => user.role === 'admin' || user.role === 'superuser')
              .sort((a, b) => a.id - b.id)
              .map((user) => ({ id: user.id }));
          }
          throw new Error(`Unexpected all SQL: ${sql}`);
        },
        run(...params) {
          if (sql.includes('SET readAt')) {
            if (sql.includes('dedupeKey')) {
              const [dedupeKey, clubId] = params;
              let changes = 0;
              for (const row of state.notifications) {
                if (row.dedupeKey === dedupeKey && !row.readAt && (clubId == null || row.clubId === clubId)) {
                  row.readAt = 'now';
                  changes += 1;
                }
              }
              return { changes };
            }
            throw new Error(`Unexpected readAt SQL: ${sql}`);
          }
          if (sql.includes('UPDATE notifications')) {
            const [clubId, type, title, body, entityType, entityId, metadataJson, id] = params;
            const row = state.notifications.find((notification) => notification.id === id);
            if (!row) return { changes: 0 };
            Object.assign(row, { clubId, type, title, body, entityType, entityId, metadataJson });
            return { changes: 1 };
          }
          if (sql.includes('INSERT INTO notifications')) {
            const [userId, clubId, type, title, body, entityType, entityId, dedupeKey, metadataJson] = params;
            const id = state.nextNotificationId++;
            state.notifications.push({
              id,
              userId,
              clubId,
              type,
              title,
              body,
              entityType,
              entityId,
              dedupeKey,
              metadataJson,
              readAt: null,
            });
            return { lastInsertRowid: id, changes: 1 };
          }
          throw new Error(`Unexpected run SQL: ${sql}`);
        },
      };
    },
  };
}

test('notification creation is inert while feature flag is disabled', () => {
  delete process.env.NOTIFICATIONS_ENABLED;
  const db = fakeDb();
  const clubId = 10;
  const userId = db.addUser('notify_disabled_user', 'viewer', clubId);

  const result = createNotificationForUser(userId, {
    clubId,
    type: 'admin_alert',
    title: 'Needs attention',
  }, { db });

  assert.equal(result.created, false);
  assert.equal(result.skipped, 'notifications-disabled');
  assert.equal(db.state.notifications.length, 0);
});

test('notification service dedupes unread action-needed notifications', () => {
  process.env.NOTIFICATIONS_ENABLED = 'true';
  const db = fakeDb();
  const clubId = 11;
  const coordinatorId = db.addUser('notify_coord', 'coordinator', clubId);

  const first = createNotificationForUser(coordinatorId, {
    clubId,
    type: 'score_pending_approval',
    title: 'Score approval needed',
    body: 'Court 1 needs review.',
    dedupeKey: `score-approval:${clubId}:1`,
  }, { db });
  const second = createNotificationForUser(coordinatorId, {
    clubId,
    type: 'score_pending_approval',
    title: 'Score approval still needed',
    body: 'Court 1 still needs review.',
    dedupeKey: `score-approval:${clubId}:1`,
  }, { db });

  assert.equal(first.created, true);
  assert.equal(second.updated, true);
  assert.equal(db.state.notifications.length, 1);
  assert.equal(db.state.notifications[0].title, 'Score approval still needed');
});

test('club manager targeting includes admins and club coordinators only', () => {
  process.env.NOTIFICATIONS_ENABLED = 'true';
  const db = fakeDb();
  const clubA = 20;
  const clubB = 21;
  const adminId = db.addUser('notify_admin', 'admin');
  const superuserId = db.addUser('notify_superuser', 'superuser');
  const coordA = db.addUser('notify_coord_a', 'coordinator', clubA);
  const coordB = db.addUser('notify_coord_b', 'coordinator', clubB);
  const viewerA = db.addUser('notify_viewer_a', 'viewer', clubA);

  const result = createNotificationForClubManagers(clubA, {
    type: 'coordinator_alert',
    title: 'Needs coordinator attention',
    dedupeKey: `round-ready:${clubA}:1`,
  }, { db });

  assert.equal(result.created, 3);
  const recipients = db.state.notifications.map((row) => row.userId).sort((a, b) => a - b);
  assert.deepEqual(recipients, [adminId, superuserId, coordA].sort((a, b) => a - b));
  assert.equal(recipients.includes(coordB), false);
  assert.equal(recipients.includes(viewerA), false);
});

test('bug report notification events target admins only', () => {
  process.env.NOTIFICATIONS_ENABLED = 'true';
  const db = fakeDb();
  const clubId = 30;
  const adminId = db.addUser('notify_bug_admin', 'admin');
  const superuserId = db.addUser('notify_bug_superuser', 'superuser');
  const coordId = db.addUser('notify_bug_coord', 'coordinator', clubId);
  const viewerId = db.addUser('notify_bug_viewer', 'viewer', clubId);

  const result = notifyBugReportSubmitted(db, {
    clubId,
    bugReportId: 7,
    username: 'notify_bug_viewer',
    area: 'Live round',
  });

  assert.equal(result.created, 2);
  const recipients = db.state.notifications.map((row) => row.userId).sort((a, b) => a - b);
  assert.deepEqual(recipients, [adminId, superuserId].sort((a, b) => a - b));
  assert.equal(recipients.includes(coordId), false);
  assert.equal(recipients.includes(viewerId), false);
});

test('OpenSports issue events only notify when action is needed', () => {
  process.env.NOTIFICATIONS_ENABLED = 'true';
  const db = fakeDb();
  const clubId = 31;
  const adminId = db.addUser('notify_sync_admin', 'admin');
  const coordId = db.addUser('notify_sync_coord', 'coordinator', clubId);

  const skipped = notifyOpenSportsIssues(db, { clubId, skippedUnavailable: 0, issueCount: 0 });
  assert.equal(skipped.updated, 0);
  assert.equal(db.state.notifications.length, 0);

  const result = notifyOpenSportsIssues(db, { clubId, skippedUnavailable: 2, issueCount: 3 });
  assert.equal(result.created, 2);
  const recipients = db.state.notifications.map((row) => row.userId).sort((a, b) => a - b);
  assert.deepEqual(recipients, [adminId, coordId].sort((a, b) => a - b));
});

test('OpenSports clean sync resolves an existing unread issue alert', () => {
  process.env.NOTIFICATIONS_ENABLED = 'true';
  const db = fakeDb();
  const clubId = 34;
  db.addUser('notify_sync_clean_admin', 'admin');
  db.addUser('notify_sync_clean_coord', 'coordinator', clubId);

  notifyOpenSportsIssues(db, { clubId, skippedUnavailable: 2, issueCount: 2 });
  assert.equal(db.state.notifications.filter((row) => !row.readAt).length, 2);

  const result = notifyOpenSportsIssues(db, { clubId, skippedUnavailable: 0, issueCount: 0 });
  assert.equal(result.updated, 2);
  assert.equal(db.state.notifications.filter((row) => !row.readAt).length, 0);
});

test('score approval events dedupe to one unread action per round per manager', () => {
  process.env.NOTIFICATIONS_ENABLED = 'true';
  const db = fakeDb();
  const clubId = 32;
  const adminId = db.addUser('notify_score_admin', 'admin');
  const coordId = db.addUser('notify_score_coord', 'coordinator', clubId);

  const first = notifyScoreApprovalNeeded(db, {
    clubId,
    sessionId: 5,
    sessionName: 'Friday Doubles',
    roundId: 9,
    roundNumber: 2,
    courtNumber: 1,
    pendingCount: 1,
    totalCourts: 4,
    allCourtsSubmitted: false,
  });
  const second = notifyScoreApprovalNeeded(db, {
    clubId,
    sessionId: 5,
    sessionName: 'Friday Doubles',
    roundId: 9,
    roundNumber: 2,
    courtNumber: 4,
    pendingCount: 4,
    totalCourts: 4,
    allCourtsSubmitted: true,
  });

  assert.equal(first.created, 2);
  assert.equal(second.updated, 2);
  assert.equal(db.state.notifications.length, 2);
  const recipients = db.state.notifications.map((row) => row.userId).sort((a, b) => a - b);
  assert.deepEqual(recipients, [adminId, coordId].sort((a, b) => a - b));
  assert.equal(db.state.notifications.every((row) => row.title === 'Round ready for score approval'), true);
});

test('score approval action alerts resolve when the round is approved', () => {
  process.env.NOTIFICATIONS_ENABLED = 'true';
  const db = fakeDb();
  const clubId = 35;
  db.addUser('notify_score_resolve_admin', 'admin');
  db.addUser('notify_score_resolve_coord', 'coordinator', clubId);

  notifyScoreApprovalNeeded(db, {
    clubId,
    sessionId: 5,
    sessionName: 'Friday Doubles',
    roundId: 10,
    roundNumber: 2,
    courtNumber: 1,
    pendingCount: 1,
    totalCourts: 4,
    allCourtsSubmitted: false,
  });
  assert.equal(db.state.notifications.filter((row) => !row.readAt).length, 2);

  const result = resolveScoreApprovalNeeded(db, { clubId, roundId: 10 });
  assert.equal(result.updated, 2);
  assert.equal(db.state.notifications.filter((row) => !row.readAt).length, 0);
});

test('notification resolver is inert while feature flag is disabled', () => {
  delete process.env.NOTIFICATIONS_ENABLED;
  const db = fakeDb();
  const result = resolveNotificationsByDedupeKey('score-approval:1:1', { db, clubId: 1 });
  assert.equal(result.updated, 0);
  assert.equal(result.skipped, 'notifications-disabled');
});

test('live round published events notify linked round players and sit-outs once', () => {
  process.env.NOTIFICATIONS_ENABLED = 'true';
  const db = fakeDb();
  const clubId = 33;
  const playerOneUser = db.addUser('notify_live_one', 'viewer', clubId, 101);
  const playerTwoUser = db.addUser('notify_live_two', 'viewer', clubId, 102);
  const sitoutUser = db.addUser('notify_live_sitout', 'viewer', clubId, 103);
  const linkedAdminUser = db.addUser('notify_live_admin', 'admin', null, 201);
  const unrelatedUser = db.addUser('notify_live_unrelated', 'viewer', clubId, 104);
  const otherClubUser = db.addUser('notify_live_other_club', 'viewer', 34, 101);
  db.addRoundCourt(15, [101, 102, 201, 202]);
  db.addRoundSitout(15, 103);

  const first = notifyLiveRoundPublished(db, {
    clubId,
    sessionId: 8,
    sessionName: 'Friday Doubles',
    roundId: 15,
    roundNumber: 3,
  });
  const second = notifyLiveRoundPublished(db, {
    clubId,
    sessionId: 8,
    sessionName: 'Friday Doubles',
    roundId: 15,
    roundNumber: 3,
  });

  assert.equal(first.created, 4);
  assert.equal(second.updated, 4);
  assert.equal(db.state.notifications.length, 4);
  const recipients = db.state.notifications.map((row) => row.userId).sort((a, b) => a - b);
  assert.deepEqual(recipients, [playerOneUser, playerTwoUser, sitoutUser, linkedAdminUser].sort((a, b) => a - b));
  assert.equal(recipients.includes(unrelatedUser), false);
  assert.equal(recipients.includes(otherClubUser), false);
});
