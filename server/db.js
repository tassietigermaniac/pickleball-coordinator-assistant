const Database = require('better-sqlite3');
const bcrypt = require('bcrypt');
const path = require('path');
const fs = require('fs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'pickleball.db');

let db;

function getDb() {
  if (!db) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
  }
  return db;
}

function initDb() {
  const database = getDb();

  database.exec(`
    CREATE TABLE IF NOT EXISTS clubs (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      name      TEXT NOT NULL UNIQUE,
      createdAt TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS users (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      username     TEXT NOT NULL UNIQUE,
      passwordHash TEXT NOT NULL,
      tokenVersion INTEGER NOT NULL DEFAULT 0,
      role         TEXT NOT NULL DEFAULT 'coordinator',
      clubId       INTEGER REFERENCES clubs(id) ON DELETE SET NULL,
      atpEnabled   INTEGER NOT NULL DEFAULT 0,
      createdAt    TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      name      TEXT NOT NULL,
      notes     TEXT NOT NULL DEFAULT '',
      isActive  INTEGER NOT NULL DEFAULT 0,
      ownerUserId INTEGER REFERENCES users(id) ON DELETE SET NULL,
      clubId    INTEGER REFERENCES clubs(id) ON DELETE CASCADE,
      scheduledAt TEXT,
      opensportsUrl TEXT,
      opensportsTitle TEXT,
      opensportsStart TEXT,
      opensportsAttendeeCount INTEGER,
      opensportsWaitlistCount INTEGER,
      opensportsLastSyncAt TEXT,
      opensportsSnapshotJson TEXT,
      duprMinimum REAL,
      createdAt TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS players (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT NOT NULL,
      rating     REAL NOT NULL DEFAULT 5.0,
      wins       INTEGER NOT NULL DEFAULT 0,
      losses     INTEGER NOT NULL DEFAULT 0,
      pointsWon  INTEGER NOT NULL DEFAULT 0,
      pointsLost INTEGER NOT NULL DEFAULT 0,
      ppaMembershipStatus TEXT NOT NULL DEFAULT 'unknown'
        CHECK (ppaMembershipStatus IN ('unknown', 'current', 'expired', 'not_found')),
      ppaMemberNumber TEXT,
      ppaMembershipCheckedAt TEXT,
      duprStatus TEXT NOT NULL DEFAULT 'unknown'
        CHECK (duprStatus IN ('unknown', 'current', 'not_found', 'blocked')),
      duprId TEXT,
      duprSingles REAL,
      duprDoubles REAL,
      duprCheckedAt TEXT,
      clubId     INTEGER REFERENCES clubs(id) ON DELETE CASCADE,
      createdAt  TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(name, clubId)
    );

    CREATE TABLE IF NOT EXISTS matches (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      team1Score  INTEGER NOT NULL,
      team2Score  INTEGER NOT NULL,
      sessionId   INTEGER REFERENCES sessions(id) ON DELETE SET NULL,
      courtNumber INTEGER,
      isRanked    INTEGER NOT NULL DEFAULT 1,
      clubId      INTEGER REFERENCES clubs(id) ON DELETE CASCADE,
      playedAt    TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS match_players (
      matchId     INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      playerId    INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      team        INTEGER NOT NULL CHECK (team IN (1, 2)),
      ratingBefore REAL,
      ratingDelta REAL NOT NULL DEFAULT 0,
      PRIMARY KEY (matchId, playerId)
    );

    CREATE TABLE IF NOT EXISTS player_atps (
      playerId        INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      matchId         INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      count           INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
      updatedByUserId INTEGER REFERENCES users(id) ON DELETE SET NULL,
      updatedAt       TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (playerId, matchId)
    );

    CREATE TABLE IF NOT EXISTS user_atps (
      userId    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      matchId   INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      count     INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0 AND count <= 99),
      updatedAt TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (userId, matchId)
    );

    CREATE TABLE IF NOT EXISTS user_clubs (
      userId  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      clubId  INTEGER NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
      PRIMARY KEY (userId, clubId)
    );

    CREATE TABLE IF NOT EXISTS match_audit_events (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      matchId       INTEGER,
      clubId        INTEGER REFERENCES clubs(id) ON DELETE SET NULL,
      actorUserId   INTEGER REFERENCES users(id) ON DELETE SET NULL,
      actorUsername TEXT NOT NULL,
      action        TEXT NOT NULL CHECK (action IN ('create', 'edit', 'delete')),
      beforeJson    TEXT,
      afterJson     TEXT,
      createdAt     TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS user_planning_states (
      userId    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      clubId    INTEGER NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
      stateJson TEXT NOT NULL DEFAULT '{}',
      updatedAt TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (userId, clubId)
    );

    CREATE TABLE IF NOT EXISTS session_active_users (
      userId    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      clubId    INTEGER NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
      sessionId INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      activatedAt TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (userId, clubId)
    );

    CREATE TABLE IF NOT EXISTS session_players (
      sessionId INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      playerId  INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      addedByUserId INTEGER REFERENCES users(id) ON DELETE SET NULL,
      createdAt TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (sessionId, playerId)
    );

    CREATE TABLE IF NOT EXISTS message_threads (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      type            TEXT NOT NULL CHECK (type IN ('direct', 'session', 'club_announcement')),
      clubId          INTEGER REFERENCES clubs(id) ON DELETE CASCADE,
      sessionId       INTEGER REFERENCES sessions(id) ON DELETE CASCADE,
      directKey       TEXT,
      createdByUserId INTEGER REFERENCES users(id) ON DELETE SET NULL,
      title           TEXT,
      createdAt       TEXT NOT NULL DEFAULT (datetime('now')),
      updatedAt       TEXT NOT NULL DEFAULT (datetime('now')),
      CHECK (
        (type = 'direct' AND clubId IS NOT NULL AND directKey IS NOT NULL AND sessionId IS NULL)
        OR (type = 'session' AND clubId IS NOT NULL AND sessionId IS NOT NULL)
        OR (type = 'club_announcement' AND clubId IS NOT NULL AND sessionId IS NULL)
      )
    );

    CREATE TABLE IF NOT EXISTS message_thread_participants (
      threadId   INTEGER NOT NULL REFERENCES message_threads(id) ON DELETE CASCADE,
      userId     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      lastReadAt TEXT,
      mutedAt    TEXT,
      createdAt  TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (threadId, userId)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      threadId     INTEGER NOT NULL REFERENCES message_threads(id) ON DELETE CASCADE,
      senderUserId INTEGER REFERENCES users(id) ON DELETE SET NULL,
      body         TEXT NOT NULL,
      createdAt    TEXT NOT NULL DEFAULT (datetime('now')),
      editedAt     TEXT,
      deletedAt    TEXT
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      userId       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      clubId       INTEGER REFERENCES clubs(id) ON DELETE CASCADE,
      type         TEXT NOT NULL CHECK (type IN ('live_round_published', 'score_pending_approval', 'score_approved', 'round_ready_to_complete', 'round_completed', 'new_message', 'admin_alert', 'coordinator_alert')),
      title        TEXT NOT NULL,
      body         TEXT NOT NULL DEFAULT '',
      entityType   TEXT,
      entityId     INTEGER,
      dedupeKey    TEXT,
      metadataJson TEXT NOT NULL DEFAULT '{}',
      readAt       TEXT,
      createdAt    TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS app_migrations (
      id        TEXT PRIMARY KEY,
      appliedAt TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS session_rounds (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      sessionId          INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      roundNumber        INTEGER NOT NULL,
      status             TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'complete', 'cancelled')),
      gameType           TEXT NOT NULL DEFAULT 'skill',
      isRanked           INTEGER NOT NULL DEFAULT 1,
      autoGenerateNext   INTEGER NOT NULL DEFAULT 0,
      scoreApprovalRequired INTEGER NOT NULL DEFAULT 0,
      resultsSkipped     INTEGER NOT NULL DEFAULT 0,
      generationSettings TEXT,
      createdByUserId    INTEGER REFERENCES users(id) ON DELETE SET NULL,
      createdAt          TEXT NOT NULL DEFAULT (datetime('now')),
      completedAt        TEXT,
      UNIQUE(sessionId, roundNumber)
    );

    CREATE TABLE IF NOT EXISTS session_round_courts (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      roundId             INTEGER NOT NULL REFERENCES session_rounds(id) ON DELETE CASCADE,
      courtNumber         INTEGER NOT NULL,
      matchupNumber       INTEGER NOT NULL DEFAULT 1,
      team1Player1Id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      team1Player2Id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      team2Player1Id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      team2Player2Id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      team1Score          INTEGER,
      team2Score          INTEGER,
      status              TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'pending_approval', 'submitted')),
      submittedByUserId   INTEGER REFERENCES users(id) ON DELETE SET NULL,
      submittedByPlayerId INTEGER REFERENCES players(id) ON DELETE SET NULL,
      submittedAt         TEXT,
      finalMatchId        INTEGER REFERENCES matches(id) ON DELETE SET NULL,
      UNIQUE(roundId, courtNumber, matchupNumber)
    );

    CREATE TABLE IF NOT EXISTS session_round_sitouts (
      roundId  INTEGER NOT NULL REFERENCES session_rounds(id) ON DELETE CASCADE,
      playerId INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      PRIMARY KEY (roundId, playerId)
    );

    CREATE TABLE IF NOT EXISTS queued_session_rounds (
      id                    INTEGER PRIMARY KEY AUTOINCREMENT,
      sessionId             INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      queueOrder            INTEGER NOT NULL,
      status                TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'published', 'cancelled')),
      gameType              TEXT NOT NULL DEFAULT 'skill',
      isRanked              INTEGER NOT NULL DEFAULT 1,
      autoGenerateNext      INTEGER NOT NULL DEFAULT 0,
      scoreApprovalRequired INTEGER NOT NULL DEFAULT 0,
      generationSettings    TEXT,
      createdByUserId       INTEGER REFERENCES users(id) ON DELETE SET NULL,
      publishedRoundId      INTEGER REFERENCES session_rounds(id) ON DELETE SET NULL,
      createdAt             TEXT NOT NULL DEFAULT (datetime('now')),
      publishedAt           TEXT,
      UNIQUE(sessionId, queueOrder)
    );

    CREATE TABLE IF NOT EXISTS queued_session_round_courts (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      queuedRoundId       INTEGER NOT NULL REFERENCES queued_session_rounds(id) ON DELETE CASCADE,
      courtNumber         INTEGER NOT NULL,
      matchupNumber       INTEGER NOT NULL DEFAULT 1,
      team1Player1Id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      team1Player2Id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      team2Player1Id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      team2Player2Id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      UNIQUE(queuedRoundId, courtNumber, matchupNumber)
    );

    CREATE TABLE IF NOT EXISTS queued_session_round_sitouts (
      queuedRoundId INTEGER NOT NULL REFERENCES queued_session_rounds(id) ON DELETE CASCADE,
      playerId      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      PRIMARY KEY (queuedRoundId, playerId)
    );

    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      userId    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tokenHash TEXT NOT NULL UNIQUE,
      expiresAt TEXT NOT NULL,
      usedAt    TEXT,
      createdAt TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS email_verification_tokens (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      userId    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      email     TEXT NOT NULL,
      tokenHash TEXT NOT NULL UNIQUE,
      expiresAt TEXT NOT NULL,
      usedAt    TEXT,
      createdAt TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tournaments (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      name            TEXT NOT NULL,
      status          TEXT NOT NULL DEFAULT 'draft'
                        CHECK (status IN ('draft','registration','active','complete')),
      ratingImpact    INTEGER NOT NULL DEFAULT 0
                        CHECK (ratingImpact IN (0, 1)),
      notes           TEXT NOT NULL DEFAULT '',
      publicToken     TEXT UNIQUE,
      createdByUserId INTEGER REFERENCES users(id) ON DELETE SET NULL,
      createdAt       TEXT NOT NULL DEFAULT (datetime('now')),
      startsAt        TEXT,
      endsAt          TEXT,
      timezone        TEXT
    );

    CREATE TABLE IF NOT EXISTS tournament_divisions (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      tournamentId INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      name         TEXT NOT NULL,
      type         TEXT NOT NULL DEFAULT 'doubles'
                     CHECK (type IN ('singles','doubles','mixed_doubles')),
      format       TEXT NOT NULL DEFAULT 'round_robin'
                     CHECK (format IN ('round_robin','pool_playoff','single_elim')),
      drawMethod   TEXT NOT NULL DEFAULT 'random'
                     CHECK (drawMethod IN ('random','seeded')),
      pointsToWin  INTEGER NOT NULL DEFAULT 11,
      winByTwo     INTEGER NOT NULL DEFAULT 1,
      maxSets      INTEGER NOT NULL DEFAULT 1,
      setsToWin    INTEGER NOT NULL DEFAULT 1,
      status       TEXT NOT NULL DEFAULT 'draft'
                     CHECK (status IN ('draft','registration','active','complete')),
      sortOrder    INTEGER NOT NULL DEFAULT 0,
      startsAt     TEXT,
      venue        TEXT,
      eventCost    REAL,
      maxEntrants  INTEGER,
      sourceImportCode TEXT,
      sourceThirdPartyCode TEXT,
      sourceEventTitle TEXT,
      sourceEventPayload TEXT,
      importedAt   TEXT
    );

    CREATE TABLE IF NOT EXISTS tournament_registrations (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      tournamentId INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      divisionId   INTEGER NOT NULL REFERENCES tournament_divisions(id) ON DELETE CASCADE,
      player1Id    INTEGER REFERENCES players(id) ON DELETE SET NULL,
      player2Id    INTEGER REFERENCES players(id) ON DELETE SET NULL,
      user1Id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
      user2Id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
      teamName     TEXT,
      seed         INTEGER,
      status       TEXT NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending','confirmed','waitlisted','withdrawn')),
      createdAt    TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tournament_pools (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      divisionId   INTEGER NOT NULL REFERENCES tournament_divisions(id) ON DELETE CASCADE,
      name         TEXT NOT NULL,
      roundNumber  INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS tournament_pool_members (
      poolId         INTEGER NOT NULL REFERENCES tournament_pools(id) ON DELETE CASCADE,
      registrationId INTEGER NOT NULL REFERENCES tournament_registrations(id) ON DELETE CASCADE,
      PRIMARY KEY (poolId, registrationId)
    );

    CREATE TABLE IF NOT EXISTS tournament_segments (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      divisionId   INTEGER NOT NULL REFERENCES tournament_divisions(id) ON DELETE CASCADE,
      name         TEXT NOT NULL,
      stage        TEXT NOT NULL DEFAULT 'pool'
                   CHECK (stage IN ('pool','playoff','final','third_place')),
      roundNumber  INTEGER NOT NULL DEFAULT 1,
      sortOrder    INTEGER NOT NULL DEFAULT 0,
      pointsToWin  INTEGER NOT NULL DEFAULT 11,
      winByTwo     INTEGER NOT NULL DEFAULT 1
                   CHECK (winByTwo IN (0, 1)),
      maxSets      INTEGER NOT NULL DEFAULT 1,
      setsToWin    INTEGER NOT NULL DEFAULT 1,
      qualifierCount INTEGER,
      pairingMap   TEXT,
      createdAt    TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tournament_matches (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      tournamentId INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
      divisionId   INTEGER NOT NULL REFERENCES tournament_divisions(id) ON DELETE CASCADE,
      segmentId    INTEGER REFERENCES tournament_segments(id) ON DELETE SET NULL,
      poolId       INTEGER REFERENCES tournament_pools(id) ON DELETE SET NULL,
      stage        TEXT NOT NULL DEFAULT 'pool'
                     CHECK (stage IN ('pool','playoff','final','third_place')),
      roundNumber  INTEGER NOT NULL DEFAULT 1,
      position     INTEGER NOT NULL DEFAULT 1,
      reg1Id       INTEGER REFERENCES tournament_registrations(id) ON DELETE SET NULL,
      reg2Id       INTEGER REFERENCES tournament_registrations(id) ON DELETE SET NULL,
      isBye        INTEGER NOT NULL DEFAULT 0
                     CHECK (isBye IN (0, 1)),
      winnerId     INTEGER REFERENCES tournament_registrations(id) ON DELETE SET NULL,
      courtNumber  INTEGER,
      status       TEXT NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending','in_progress','complete','cancelled')),
      pointsToWin  INTEGER NOT NULL DEFAULT 11,
      winByTwo     INTEGER NOT NULL DEFAULT 1
                     CHECK (winByTwo IN (0, 1)),
      maxSets      INTEGER NOT NULL DEFAULT 1,
      setsToWin    INTEGER NOT NULL DEFAULT 1,
      scheduledAt  TEXT,
      completedAt  TEXT,
      createdAt    TEXT NOT NULL DEFAULT (datetime('now'))
    );
    -- Note: bracket progression FK (nextMatchId) will be added in Plan C when
    -- bracket generation logic is implemented. Omitted here to avoid coupling to
    -- the wrong table (regular club matches).

    CREATE TABLE IF NOT EXISTS tournament_match_sets (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      matchId   INTEGER NOT NULL REFERENCES tournament_matches(id) ON DELETE CASCADE,
      setNumber INTEGER NOT NULL,
      reg1Score INTEGER,
      reg2Score INTEGER,
      winnerId  INTEGER REFERENCES tournament_registrations(id) ON DELETE SET NULL,
      UNIQUE(matchId, setNumber)
    );
  `);

  // ── Migrations (safe to run on every start) ───────────────────────────────

  // Old isAdmin → role
  // This column is required for authentication. Fail startup if it cannot be added.
  database.transaction(() => {
    const column = database.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'tokenVersion'").get();
    if (!column) database.exec('ALTER TABLE users ADD COLUMN tokenVersion INTEGER NOT NULL DEFAULT 0');
  }).immediate();

  try { database.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'coordinator'"); } catch {}
  try { database.exec("UPDATE users SET role = 'admin' WHERE isAdmin = 1"); } catch {}

  // Add clubId to users
  try { database.exec('ALTER TABLE users ADD COLUMN clubId INTEGER REFERENCES clubs(id) ON DELETE SET NULL'); } catch {}

  // Add clubId to sessions
  try { database.exec('ALTER TABLE sessions ADD COLUMN clubId INTEGER REFERENCES clubs(id) ON DELETE CASCADE'); } catch {}

  // Add free-text notes to sessions
  try { database.exec("ALTER TABLE sessions ADD COLUMN notes TEXT NOT NULL DEFAULT ''"); } catch {}

  // Add session ownership for active-session edit locks.
  try { database.exec('ALTER TABLE sessions ADD COLUMN ownerUserId INTEGER REFERENCES users(id) ON DELETE SET NULL'); } catch {}
  try { database.exec('ALTER TABLE sessions ADD COLUMN scheduledAt TEXT'); } catch {}
  try { database.exec('ALTER TABLE sessions ADD COLUMN opensportsUrl TEXT'); } catch {}
  try { database.exec('ALTER TABLE sessions ADD COLUMN opensportsTitle TEXT'); } catch {}
  try { database.exec('ALTER TABLE sessions ADD COLUMN opensportsStart TEXT'); } catch {}
  try { database.exec('ALTER TABLE sessions ADD COLUMN opensportsAttendeeCount INTEGER'); } catch {}
  try { database.exec('ALTER TABLE sessions ADD COLUMN opensportsWaitlistCount INTEGER'); } catch {}
  try { database.exec('ALTER TABLE sessions ADD COLUMN opensportsLastSyncAt TEXT'); } catch {}
  try { database.exec('ALTER TABLE sessions ADD COLUMN opensportsSnapshotJson TEXT'); } catch {}
  try { database.exec('ALTER TABLE sessions ADD COLUMN duprMinimum REAL'); } catch {}
  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS session_active_users (
        userId    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        clubId    INTEGER NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
        sessionId INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        activatedAt TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (userId, clubId)
      )
    `);
  } catch {}
  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS session_players (
        sessionId INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        playerId  INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
        addedByUserId INTEGER REFERENCES users(id) ON DELETE SET NULL,
        createdAt TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (sessionId, playerId)
      )
    `);
  } catch {}
  try {
    database.exec(`
      INSERT OR IGNORE INTO session_active_users (userId, clubId, sessionId)
      SELECT ownerUserId, clubId, id
      FROM sessions
      WHERE isActive = 1 AND ownerUserId IS NOT NULL AND clubId IS NOT NULL
    `);
  } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_session_active_users_session ON session_active_users(sessionId)'); } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_session_players_player ON session_players(playerId)'); } catch {}

  // Add clubId to players
  try { database.exec('ALTER TABLE players ADD COLUMN clubId INTEGER REFERENCES clubs(id) ON DELETE CASCADE'); } catch {}

  // Add Pickleball Australia/PPA membership tracking to player profiles.
  try {
    database.exec("ALTER TABLE players ADD COLUMN ppaMembershipStatus TEXT NOT NULL DEFAULT 'unknown' CHECK (ppaMembershipStatus IN ('unknown', 'current', 'expired', 'not_found'))");
  } catch {}
  try { database.exec('ALTER TABLE players ADD COLUMN ppaMemberNumber TEXT'); } catch {}
  try { database.exec('ALTER TABLE players ADD COLUMN ppaMembershipCheckedAt TEXT'); } catch {}
  try {
    database.exec("ALTER TABLE players ADD COLUMN duprStatus TEXT NOT NULL DEFAULT 'unknown' CHECK (duprStatus IN ('unknown', 'current', 'not_found', 'blocked'))");
  } catch {}
  try { database.exec('ALTER TABLE players ADD COLUMN duprId TEXT'); } catch {}
  try { database.exec('ALTER TABLE players ADD COLUMN duprSingles REAL'); } catch {}
  try { database.exec('ALTER TABLE players ADD COLUMN duprDoubles REAL'); } catch {}
  try { database.exec('ALTER TABLE players ADD COLUMN duprCheckedAt TEXT'); } catch {}

  // Add clubId to matches
  try { database.exec('ALTER TABLE matches ADD COLUMN clubId INTEGER REFERENCES clubs(id) ON DELETE CASCADE'); } catch {}

  // Add courtNumber to matches
  try { database.exec('ALTER TABLE matches ADD COLUMN courtNumber INTEGER'); } catch {}

  // Add isRanked to matches
  try { database.exec('ALTER TABLE matches ADD COLUMN isRanked INTEGER NOT NULL DEFAULT 1'); } catch {}

  // Add gameType to matches (skill | variety | rating | kotc | intercourt)
  try { database.exec("ALTER TABLE matches ADD COLUMN gameType TEXT NOT NULL DEFAULT 'skill'"); } catch {}

  // Capture each player's rating before a match so match history can show the change.
  try { database.exec('ALTER TABLE match_players ADD COLUMN ratingBefore REAL'); } catch {}

  // Audit trail for match creation, edits, and deletions.
  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS match_audit_events (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        matchId       INTEGER,
        clubId        INTEGER REFERENCES clubs(id) ON DELETE SET NULL,
        actorUserId   INTEGER REFERENCES users(id) ON DELETE SET NULL,
        actorUsername TEXT NOT NULL,
        action        TEXT NOT NULL CHECK (action IN ('create', 'edit', 'delete')),
        beforeJson    TEXT,
        afterJson     TEXT,
        createdAt     TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `);
  } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_match_audit_events_club_created ON match_audit_events(clubId, createdAt DESC)'); } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_match_audit_events_match_created ON match_audit_events(matchId, createdAt DESC)'); } catch {}

  // Add linkedPlayerId to users
  try { database.exec('ALTER TABLE users ADD COLUMN linkedPlayerId INTEGER REFERENCES players(id) ON DELETE SET NULL'); } catch {}

  // Add account email fields. Email is nullable; verified email is required for password resets.
  try { database.exec('ALTER TABLE users ADD COLUMN email TEXT'); } catch {}
  try { database.exec('ALTER TABLE users ADD COLUMN emailVerifiedAt TEXT'); } catch {}
  try { database.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique ON users(email) WHERE email IS NOT NULL'); } catch {}

  // Guided tour onboarding state per user.
  try { database.exec('ALTER TABLE users ADD COLUMN tourOffered INTEGER NOT NULL DEFAULT 0'); } catch {}
  try { database.exec('ALTER TABLE users ADD COLUMN tourCompleted INTEGER NOT NULL DEFAULT 0'); } catch {}

  // Optional server-side ATP tracker access.
  try { database.exec('ALTER TABLE users ADD COLUMN atpEnabled INTEGER NOT NULL DEFAULT 0'); } catch {}

  // Email token tables for existing deployments.
  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS password_reset_tokens (
        id        INTEGER PRIMARY KEY AUTOINCREMENT,
        userId    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        tokenHash TEXT NOT NULL UNIQUE,
        expiresAt TEXT NOT NULL,
        usedAt    TEXT,
        createdAt TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `);
  } catch {}
  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS email_verification_tokens (
        id        INTEGER PRIMARY KEY AUTOINCREMENT,
        userId    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        email     TEXT NOT NULL,
        tokenHash TEXT NOT NULL UNIQUE,
        expiresAt TEXT NOT NULL,
        usedAt    TEXT,
        createdAt TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `);
  } catch {}

  // Bug reports
  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS bug_reports (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        userId      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        username    TEXT NOT NULL,
        clubId      INTEGER REFERENCES clubs(id) ON DELETE SET NULL,
        area        TEXT NOT NULL DEFAULT 'General',
        description TEXT NOT NULL,
        status      TEXT NOT NULL DEFAULT 'open',
        type        TEXT NOT NULL DEFAULT 'bug' CHECK (type IN ('bug', 'feature')),
        createdAt   TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `);
  } catch {}
  try {
    database.exec("ALTER TABLE bug_reports ADD COLUMN type TEXT NOT NULL DEFAULT 'bug' CHECK (type IN ('bug', 'feature'))");
  } catch {}

  // Messaging and notification foundation. Routes/UI stay disabled by default
  // until the complete workflow is ready for staging review.
  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS message_threads (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        type            TEXT NOT NULL CHECK (type IN ('direct', 'session', 'club_announcement')),
        clubId          INTEGER REFERENCES clubs(id) ON DELETE CASCADE,
        sessionId       INTEGER REFERENCES sessions(id) ON DELETE CASCADE,
        directKey       TEXT,
        createdByUserId INTEGER REFERENCES users(id) ON DELETE SET NULL,
        title           TEXT,
        createdAt       TEXT NOT NULL DEFAULT (datetime('now')),
        updatedAt       TEXT NOT NULL DEFAULT (datetime('now')),
        CHECK (
          (type = 'direct' AND clubId IS NOT NULL AND directKey IS NOT NULL AND sessionId IS NULL)
          OR (type = 'session' AND clubId IS NOT NULL AND sessionId IS NOT NULL)
          OR (type = 'club_announcement' AND clubId IS NOT NULL AND sessionId IS NULL)
        )
      );

      CREATE TABLE IF NOT EXISTS message_thread_participants (
        threadId   INTEGER NOT NULL REFERENCES message_threads(id) ON DELETE CASCADE,
        userId     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        lastReadAt TEXT,
        mutedAt    TEXT,
        createdAt  TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (threadId, userId)
      );

      CREATE TABLE IF NOT EXISTS messages (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        threadId     INTEGER NOT NULL REFERENCES message_threads(id) ON DELETE CASCADE,
        senderUserId INTEGER REFERENCES users(id) ON DELETE SET NULL,
        body         TEXT NOT NULL,
        createdAt    TEXT NOT NULL DEFAULT (datetime('now')),
        editedAt     TEXT,
        deletedAt    TEXT
      );

      CREATE TABLE IF NOT EXISTS notifications (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        userId       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        clubId       INTEGER REFERENCES clubs(id) ON DELETE CASCADE,
        type         TEXT NOT NULL CHECK (type IN ('live_round_published', 'score_pending_approval', 'score_approved', 'round_ready_to_complete', 'round_completed', 'new_message', 'admin_alert', 'coordinator_alert')),
        title        TEXT NOT NULL,
        body         TEXT NOT NULL DEFAULT '',
        entityType   TEXT,
        entityId     INTEGER,
        dedupeKey    TEXT,
        metadataJson TEXT NOT NULL DEFAULT '{}',
        readAt       TEXT,
        createdAt    TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);
  } catch {}
  try { database.exec('ALTER TABLE message_threads ADD COLUMN directKey TEXT'); } catch {}
  try { database.exec('ALTER TABLE notifications ADD COLUMN dedupeKey TEXT'); } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_message_threads_club_updated ON message_threads(clubId, updatedAt DESC)'); } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_thread_participants_user ON message_thread_participants(userId, threadId)'); } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_messages_thread_created ON messages(threadId, createdAt DESC, id DESC)'); } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_notifications_user_read_created ON notifications(userId, readAt, createdAt DESC, id DESC)'); } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_notifications_club_created ON notifications(clubId, createdAt DESC)'); } catch {}
  try { database.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_message_threads_direct_key ON message_threads(directKey) WHERE type = 'direct' AND directKey IS NOT NULL"); } catch {}
  try { database.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_message_threads_session_unique ON message_threads(sessionId) WHERE type = 'session' AND sessionId IS NOT NULL"); } catch {}
  try { database.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_user_dedupe ON notifications(userId, dedupeKey) WHERE dedupeKey IS NOT NULL AND readAt IS NULL'); } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(userId, createdAt DESC, id DESC)'); } catch {}
  try {
    database.exec(`
      CREATE TRIGGER IF NOT EXISTS trg_message_threads_validate_insert
      BEFORE INSERT ON message_threads
      WHEN NOT (
        (NEW.type = 'direct' AND NEW.clubId IS NOT NULL AND NEW.directKey IS NOT NULL AND NEW.sessionId IS NULL)
        OR (NEW.type = 'session' AND NEW.clubId IS NOT NULL AND NEW.sessionId IS NOT NULL)
        OR (NEW.type = 'club_announcement' AND NEW.clubId IS NOT NULL AND NEW.sessionId IS NULL)
      )
      BEGIN
        SELECT RAISE(ABORT, 'Invalid message thread shape');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_message_threads_validate_update
      BEFORE UPDATE ON message_threads
      WHEN NOT (
        (NEW.type = 'direct' AND NEW.clubId IS NOT NULL AND NEW.directKey IS NOT NULL AND NEW.sessionId IS NULL)
        OR (NEW.type = 'session' AND NEW.clubId IS NOT NULL AND NEW.sessionId IS NOT NULL)
        OR (NEW.type = 'club_announcement' AND NEW.clubId IS NOT NULL AND NEW.sessionId IS NULL)
      )
      BEGIN
        SELECT RAISE(ABORT, 'Invalid message thread shape');
      END;
    `);
  } catch {}

  // Performance indexes — safe to run on existing deployments.
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_matches_club_played ON matches(clubId, playedAt DESC)'); } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_matches_session ON matches(sessionId)'); } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_match_players_player ON match_players(playerId)'); } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_sessions_club_active ON sessions(clubId, isActive)'); } catch {}

  // Server-side ATP history for unlocked users.
  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS player_atps (
        playerId        INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
        matchId         INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
        count           INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
        updatedByUserId INTEGER REFERENCES users(id) ON DELETE SET NULL,
        updatedAt       TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (playerId, matchId)
      )
    `);
  } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_player_atps_player ON player_atps(playerId)'); } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_player_atps_match ON player_atps(matchId)'); } catch {}

  // User-scoped ATP (club-independent replacement for player_atps).
  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS user_atps (
        userId    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        matchId   INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
        count     INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0 AND count <= 99),
        updatedAt TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (userId, matchId)
      )
    `);
  } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_user_atps_user ON user_atps(userId)'); } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_user_atps_match ON user_atps(matchId)'); } catch {}

  // Multi-club user association scaffold (fully activated in a future release).
  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS user_clubs (
        userId  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        clubId  INTEGER NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
        PRIMARY KEY (userId, clubId)
      )
    `);
  } catch {}

  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS app_migrations (
        id        TEXT PRIMARY KEY,
        appliedAt TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `);
  } catch {}

  // Live round tables for player score entry and auto-generated next rounds.
  try { database.exec('ALTER TABLE session_rounds ADD COLUMN scoreApprovalRequired INTEGER NOT NULL DEFAULT 0'); } catch {}
  // 1 = completed with "Next matchup": kept for rotation history, no results recorded.
  try { database.exec('ALTER TABLE session_rounds ADD COLUMN resultsSkipped INTEGER NOT NULL DEFAULT 0'); } catch {}
  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS session_rounds (
        id                 INTEGER PRIMARY KEY AUTOINCREMENT,
        sessionId          INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        roundNumber        INTEGER NOT NULL,
        status             TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'complete', 'cancelled')),
        gameType           TEXT NOT NULL DEFAULT 'skill',
        isRanked           INTEGER NOT NULL DEFAULT 1,
        autoGenerateNext   INTEGER NOT NULL DEFAULT 0,
        scoreApprovalRequired INTEGER NOT NULL DEFAULT 0,
        resultsSkipped     INTEGER NOT NULL DEFAULT 0,
        generationSettings TEXT,
        createdByUserId    INTEGER REFERENCES users(id) ON DELETE SET NULL,
        createdAt          TEXT NOT NULL DEFAULT (datetime('now')),
        completedAt        TEXT,
        UNIQUE(sessionId, roundNumber)
      );
      CREATE TABLE IF NOT EXISTS session_round_courts (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        roundId             INTEGER NOT NULL REFERENCES session_rounds(id) ON DELETE CASCADE,
        courtNumber         INTEGER NOT NULL,
        matchupNumber       INTEGER NOT NULL DEFAULT 1,
        team1Player1Id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
        team1Player2Id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
        team2Player1Id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
        team2Player2Id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
        team1Score          INTEGER,
        team2Score          INTEGER,
        status              TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'pending_approval', 'submitted')),
        submittedByUserId   INTEGER REFERENCES users(id) ON DELETE SET NULL,
        submittedByPlayerId INTEGER REFERENCES players(id) ON DELETE SET NULL,
        submittedAt         TEXT,
        finalMatchId        INTEGER REFERENCES matches(id) ON DELETE SET NULL,
        UNIQUE(roundId, courtNumber, matchupNumber)
      );
      CREATE TABLE IF NOT EXISTS session_round_sitouts (
        roundId  INTEGER NOT NULL REFERENCES session_rounds(id) ON DELETE CASCADE,
        playerId INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
        PRIMARY KEY (roundId, playerId)
      );
      CREATE TABLE IF NOT EXISTS queued_session_rounds (
        id                    INTEGER PRIMARY KEY AUTOINCREMENT,
        sessionId             INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        queueOrder            INTEGER NOT NULL,
        status                TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'published', 'cancelled')),
        gameType              TEXT NOT NULL DEFAULT 'skill',
        isRanked              INTEGER NOT NULL DEFAULT 1,
        autoGenerateNext      INTEGER NOT NULL DEFAULT 0,
        scoreApprovalRequired INTEGER NOT NULL DEFAULT 0,
        generationSettings    TEXT,
        createdByUserId       INTEGER REFERENCES users(id) ON DELETE SET NULL,
        publishedRoundId      INTEGER REFERENCES session_rounds(id) ON DELETE SET NULL,
        createdAt             TEXT NOT NULL DEFAULT (datetime('now')),
        publishedAt           TEXT,
        UNIQUE(sessionId, queueOrder)
      );
      CREATE TABLE IF NOT EXISTS queued_session_round_courts (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        queuedRoundId       INTEGER NOT NULL REFERENCES queued_session_rounds(id) ON DELETE CASCADE,
        courtNumber         INTEGER NOT NULL,
        matchupNumber       INTEGER NOT NULL DEFAULT 1,
        team1Player1Id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
        team1Player2Id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
        team2Player1Id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
        team2Player2Id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
        UNIQUE(queuedRoundId, courtNumber, matchupNumber)
      );
      CREATE TABLE IF NOT EXISTS queued_session_round_sitouts (
        queuedRoundId INTEGER NOT NULL REFERENCES queued_session_rounds(id) ON DELETE CASCADE,
        playerId      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
        PRIMARY KEY (queuedRoundId, playerId)
      );
    `);
  } catch {}
  try { database.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_session_rounds_one_open ON session_rounds(sessionId) WHERE status = 'open'"); } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_session_rounds_session_status ON session_rounds(sessionId, status, roundNumber DESC)'); } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_session_round_courts_round_status ON session_round_courts(roundId, status)'); } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_session_round_sitouts_player ON session_round_sitouts(playerId)'); } catch {}
  try { database.exec("CREATE INDEX IF NOT EXISTS idx_queued_session_rounds_next ON queued_session_rounds(sessionId, status, queueOrder)"); } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_session_players_player ON session_players(playerId)'); } catch {}

  // ── Default club migration ────────────────────────────────────────────────
  // Use the club named DEFAULT_CLUB_NAME if it exists. Otherwise a fresh
  // database gets one club with that name, and an existing database falls
  // back to its oldest club. Orphaned (pre-multi-club) data is assigned to it.
  const defaultClubName = (process.env.DEFAULT_CLUB_NAME || '').trim() || 'My Club';
  const namedClub = database.prepare('SELECT id FROM clubs WHERE name = ?').get(defaultClubName);
  const oldestClub = database.prepare('SELECT id FROM clubs ORDER BY id LIMIT 1').get();
  let defaultClubId;
  if (namedClub) {
    defaultClubId = namedClub.id;
  } else if (oldestClub) {
    defaultClubId = oldestClub.id;
  } else {
    const r = database.prepare('INSERT INTO clubs (name) VALUES (?)').run(defaultClubName);
    defaultClubId = r.lastInsertRowid;
    console.log(`Created default club "${defaultClubName}" (id=${defaultClubId})`);
  }

  // Assign all orphaned data to the default club
  database.prepare('UPDATE players SET clubId = ? WHERE clubId IS NULL').run(defaultClubId);
  database.prepare('UPDATE sessions SET clubId = ? WHERE clubId IS NULL').run(defaultClubId);
  database.prepare('UPDATE matches SET clubId = ? WHERE clubId IS NULL').run(defaultClubId);
  database.prepare("UPDATE users SET clubId = ? WHERE role NOT IN ('admin', 'superuser') AND clubId IS NULL").run(defaultClubId);

  // ── Create default admin ──────────────────────────────────────────────────
  const count = database.prepare('SELECT COUNT(*) as c FROM users').get().c;
  if (count === 0) {
    const adminPassword = process.env.ADMIN_PASSWORD;
    if (!adminPassword) {
      // No shared default password: a fresh public install must choose one.
      console.error('FATAL: ADMIN_PASSWORD must be set to create the first admin account. Refusing to start.');
      process.exit(1);
    }
    const hash = bcrypt.hashSync(adminPassword, 10);
    database.prepare(
      "INSERT INTO users (username, passwordHash, role) VALUES (?, ?, 'admin')",
    ).run('admin', hash);
    console.log('---------------------------------------------');
    console.log('First run: admin account created.');
    console.log(`  Username: admin`);
    console.log('  Password: configured via ADMIN_PASSWORD.');
    console.log('Change the password in the app after first login.');
    console.log('---------------------------------------------');
  }

  // Upgrade seeded 'admin' account to superuser role
  try { database.exec("UPDATE users SET role = 'superuser' WHERE username = 'admin' AND role = 'admin'"); } catch {}

  // Migrate existing player_atps rows → user_atps via linkedPlayerId.
  runAppMigrationOnce(database, 'migrate_player_atps_to_user_atps_2026_04_24', () => {
    database.exec(`
      INSERT OR IGNORE INTO user_atps (userId, matchId, count, updatedAt)
      SELECT u.id, pa.matchId, pa.count, pa.updatedAt
      FROM player_atps pa
      JOIN users u ON u.linkedPlayerId = pa.playerId
      WHERE pa.count > 0
    `);
  });

  // Populate user_clubs from existing single-club users.clubId assignments.
  runAppMigrationOnce(database, 'populate_user_clubs_2026_04_24', () => {
    database.exec(`
      INSERT OR IGNORE INTO user_clubs (userId, clubId)
      SELECT id, clubId FROM users WHERE clubId IS NOT NULL
    `);
  });

  // Intercourt: add matchupNumber to session_round_courts and update unique constraint.
  // SQLite cannot drop inline constraints; table rebuild is required.
  try {
    const hasMatchupNumber = database
      .prepare("SELECT COUNT(*) AS c FROM pragma_table_info('session_round_courts') WHERE name='matchupNumber'")
      .get().c > 0;
    if (!hasMatchupNumber) {
      database.exec(`
        BEGIN IMMEDIATE;
        DROP TABLE IF EXISTS session_round_courts_new;
        CREATE TABLE session_round_courts_new (
          id                  INTEGER PRIMARY KEY AUTOINCREMENT,
          roundId             INTEGER NOT NULL REFERENCES session_rounds(id) ON DELETE CASCADE,
          courtNumber         INTEGER NOT NULL,
          matchupNumber       INTEGER NOT NULL DEFAULT 1,
          team1Player1Id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
          team1Player2Id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
          team2Player1Id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
          team2Player2Id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
          team1Score          INTEGER,
          team2Score          INTEGER,
          status              TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'pending_approval', 'submitted')),
          submittedByUserId   INTEGER REFERENCES users(id) ON DELETE SET NULL,
          submittedByPlayerId INTEGER REFERENCES players(id) ON DELETE SET NULL,
          submittedAt         TEXT,
          finalMatchId        INTEGER REFERENCES matches(id) ON DELETE SET NULL,
          UNIQUE(roundId, courtNumber, matchupNumber)
        );
        INSERT INTO session_round_courts_new
          SELECT id, roundId, courtNumber, 1,
                 team1Player1Id, team1Player2Id, team2Player1Id, team2Player2Id,
                 team1Score, team2Score, status,
                 submittedByUserId, submittedByPlayerId, submittedAt, finalMatchId
          FROM session_round_courts;
        DROP TABLE session_round_courts;
        ALTER TABLE session_round_courts_new RENAME TO session_round_courts;
        CREATE INDEX IF NOT EXISTS idx_session_round_courts_round_status
          ON session_round_courts(roundId, status);
        COMMIT;
      `);
    }
  } catch (e) { console.error('matchupNumber migration failed', e); }

  // Score approval adds a pending_approval court state. SQLite check constraints
  // require rebuilding the table on existing deployments.
  try {
    const table = database
      .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='session_round_courts'")
      .get();
    if (table?.sql && !table.sql.includes('pending_approval')) {
      database.exec(`
        BEGIN IMMEDIATE;
        DROP TABLE IF EXISTS session_round_courts_new;
        CREATE TABLE session_round_courts_new (
          id                  INTEGER PRIMARY KEY AUTOINCREMENT,
          roundId             INTEGER NOT NULL REFERENCES session_rounds(id) ON DELETE CASCADE,
          courtNumber         INTEGER NOT NULL,
          matchupNumber       INTEGER NOT NULL DEFAULT 1,
          team1Player1Id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
          team1Player2Id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
          team2Player1Id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
          team2Player2Id      INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
          team1Score          INTEGER,
          team2Score          INTEGER,
          status              TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'pending_approval', 'submitted')),
          submittedByUserId   INTEGER REFERENCES users(id) ON DELETE SET NULL,
          submittedByPlayerId INTEGER REFERENCES players(id) ON DELETE SET NULL,
          submittedAt         TEXT,
          finalMatchId        INTEGER REFERENCES matches(id) ON DELETE SET NULL,
          UNIQUE(roundId, courtNumber, matchupNumber)
        );
        INSERT INTO session_round_courts_new
          SELECT id, roundId, courtNumber, matchupNumber,
                 team1Player1Id, team1Player2Id, team2Player1Id, team2Player2Id,
                 team1Score, team2Score, status,
                 submittedByUserId, submittedByPlayerId, submittedAt, finalMatchId
          FROM session_round_courts;
        DROP TABLE session_round_courts;
        ALTER TABLE session_round_courts_new RENAME TO session_round_courts;
        CREATE INDEX IF NOT EXISTS idx_session_round_courts_round_status
          ON session_round_courts(roundId, status);
        COMMIT;
      `);
    }
  } catch (e) { console.error('score approval migration failed', e); }

  // Tournament roles — additive column alongside users.role
  try { database.exec("ALTER TABLE users ADD COLUMN tournamentRole TEXT CHECK (tournamentRole IN ('organiser', 'participant'))"); } catch {}

  // Performance indexes for tournament tables
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_tournaments_status ON tournaments(status)'); } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_tournament_divisions_tournament ON tournament_divisions(tournamentId)'); } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_tournament_registrations_division ON tournament_registrations(divisionId)'); } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_tournament_registrations_tournament ON tournament_registrations(tournamentId)'); } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_tournament_segments_division ON tournament_segments(divisionId, sortOrder)'); } catch {}
  try { database.exec('CREATE INDEX IF NOT EXISTS idx_tournament_matches_division ON tournament_matches(divisionId, stage, roundNumber)'); } catch {}
  try { database.exec('ALTER TABLE tournament_matches ADD COLUMN segmentId INTEGER REFERENCES tournament_segments(id) ON DELETE SET NULL'); } catch {}
  try { database.exec('ALTER TABLE tournament_matches ADD COLUMN pointsToWin INTEGER NOT NULL DEFAULT 11'); } catch {}
  try { database.exec('ALTER TABLE tournament_matches ADD COLUMN winByTwo INTEGER NOT NULL DEFAULT 1 CHECK (winByTwo IN (0, 1))'); } catch {}
  try { database.exec('ALTER TABLE tournament_matches ADD COLUMN maxSets INTEGER NOT NULL DEFAULT 1'); } catch {}
  try { database.exec('ALTER TABLE tournament_matches ADD COLUMN setsToWin INTEGER NOT NULL DEFAULT 1'); } catch {}
  try { database.exec('ALTER TABLE tournament_segments ADD COLUMN qualifierCount INTEGER'); } catch {}
  try { database.exec('ALTER TABLE tournament_segments ADD COLUMN pairingMap TEXT'); } catch {}
  try { database.exec('ALTER TABLE tournaments ADD COLUMN timezone TEXT'); } catch {}
  try { database.exec("ALTER TABLE tournament_divisions ADD COLUMN drawMethod TEXT"); } catch {}
  try { database.exec("UPDATE tournament_divisions SET drawMethod = 'seeded' WHERE drawMethod IS NULL"); } catch {}
  try { database.exec('ALTER TABLE tournament_divisions ADD COLUMN startsAt TEXT'); } catch {}
  try { database.exec('ALTER TABLE tournament_divisions ADD COLUMN venue TEXT'); } catch {}
  try { database.exec('ALTER TABLE tournament_divisions ADD COLUMN eventCost REAL'); } catch {}
  try { database.exec('ALTER TABLE tournament_divisions ADD COLUMN maxEntrants INTEGER'); } catch {}
  try { database.exec('ALTER TABLE tournament_divisions ADD COLUMN sourceImportCode TEXT'); } catch {}
  try { database.exec('ALTER TABLE tournament_divisions ADD COLUMN sourceThirdPartyCode TEXT'); } catch {}
  try { database.exec('ALTER TABLE tournament_divisions ADD COLUMN sourceEventTitle TEXT'); } catch {}
  try { database.exec('ALTER TABLE tournament_divisions ADD COLUMN sourceEventPayload TEXT'); } catch {}
  try { database.exec('ALTER TABLE tournament_divisions ADD COLUMN importedAt TEXT'); } catch {}

  // Prevent duplicate imported divisions and registrations at the database boundary.
  try { database.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_division_import_code ON tournament_divisions(tournamentId, lower(sourceImportCode)) WHERE sourceImportCode IS NOT NULL AND sourceImportCode != ''"); } catch {}
  try { database.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_division_third_party_code ON tournament_divisions(tournamentId, lower(sourceThirdPartyCode)) WHERE sourceThirdPartyCode IS NOT NULL AND sourceThirdPartyCode != ''"); } catch {}
  try { database.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_reg_player1_division ON tournament_registrations(divisionId, player1Id) WHERE player1Id IS NOT NULL'); } catch {}
  try { database.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_reg_player2_division ON tournament_registrations(divisionId, player2Id) WHERE player2Id IS NOT NULL'); } catch {}
  try { database.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_reg_user1_division ON tournament_registrations(divisionId, user1Id) WHERE user1Id IS NOT NULL'); } catch {}
  try { database.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_reg_user2_division ON tournament_registrations(divisionId, user2Id) WHERE user2Id IS NOT NULL'); } catch {}
}

function runAppMigrationOnce(database, id, fn) {
  const existing = database.prepare('SELECT id FROM app_migrations WHERE id = ?').get(id);
  if (existing) return;
  const tx = database.transaction(() => {
    fn();
    database.prepare('INSERT INTO app_migrations (id) VALUES (?)').run(id);
  });
  try {
    tx();
  } catch (err) {
    console.error(`migration ${id} failed`, err);
  }
}

module.exports = { getDb, initDb };
