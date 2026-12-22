const assert = require('node:assert/strict');
const test = require('node:test');
const {
  applyTournamentAttendeePartnerImport,
  applyTournamentPlayerImport,
  buildTournamentPlayerImportPreview,
  parseAttendeePartnerPages,
  parseDelimited,
  usernameCandidates,
} = require('./tournamentPlayerImport');

function fakeDb({ divisions = [], players = [], registrations = [] } = {}) {
  return {
    prepare(sql) {
      return {
        all(...args) {
          if (sql.includes('FROM tournament_divisions')) return divisions;
          if (sql.includes('FROM players')) return players;
          return [];
        },
        get(...args) {
          if (sql.includes('FROM tournament_registrations')) {
            const [, divisionId, playerId] = args;
            return registrations.find(reg => reg.divisionId === divisionId && (reg.player1Id === playerId || reg.player2Id === playerId)) || null;
          }
          return null;
        },
      };
    },
  };
}

function fakeApplyDb({ divisions = [], players = [], registrations = [], users = [] } = {}) {
  const state = {
    players: [...players],
    registrations: [...registrations],
    users: [...users],
    userClubs: [],
    nextPlayerId: Math.max(0, ...players.map(player => player.id)) + 1,
    nextRegistrationId: Math.max(0, ...registrations.map(reg => reg.id || 0)) + 1,
    nextUserId: Math.max(0, ...users.map(user => user.id || 0)) + 1,
  };
  return {
    state,
    transaction(fn) {
      return fn;
    },
    prepare(sql) {
      return {
        all(...args) {
          if (sql.includes('FROM tournament_divisions')) return divisions;
          if (sql.includes('FROM players')) return state.players;
          if (sql.includes('FROM users')) return state.users.map(user => ({ username: String(user.username).toLowerCase() }));
          return [];
        },
        get(...args) {
          if (sql.includes('FROM users') && sql.includes('linkedPlayerId')) {
            const [linkedPlayerId] = args;
            return state.users.find(user => user.linkedPlayerId === linkedPlayerId) || null;
          }
          if (sql.includes('FROM tournament_registrations')) {
            const [, divisionId, playerId] = args;
            return state.registrations.find(reg => reg.divisionId === divisionId && reg.status !== 'withdrawn' && (reg.player1Id === playerId || reg.player2Id === playerId)) || null;
          }
          return null;
        },
        run(...args) {
          if (sql.includes('INSERT INTO players')) {
            const player = { id: state.nextPlayerId++, name: args[0], clubId: null };
            state.players.push(player);
            return { lastInsertRowid: player.id };
          }
          if (sql.includes('INSERT INTO users')) {
            const [username, passwordHash, clubId, linkedPlayerId] = args;
            if (state.users.some(user => String(user.username).toLowerCase() === String(username).toLowerCase())) {
              throw new Error('UNIQUE constraint failed: users.username');
            }
            const user = { id: state.nextUserId++, username, passwordHash, role: 'viewer', clubId, linkedPlayerId };
            state.users.push(user);
            return { lastInsertRowid: user.id };
          }
          if (sql.includes('INSERT OR IGNORE INTO user_clubs')) {
            const [userId, clubId] = args;
            if (!state.userClubs.some(row => row.userId === userId && row.clubId === clubId)) {
              state.userClubs.push({ userId, clubId });
            }
            return { changes: 1 };
          }
          if (sql.includes('INSERT INTO tournament_registrations')) {
            const [tournamentId, divisionId, player1Id, player2Id, teamNameOrStatus, maybeStatus] = args;
            const hasTeamName = args.length > 5;
            const registration = {
              id: state.nextRegistrationId++,
              tournamentId,
              divisionId,
              player1Id,
              player2Id,
              teamName: hasTeamName ? teamNameOrStatus : null,
              status: hasTeamName ? maybeStatus : teamNameOrStatus,
            };
            state.registrations.push(registration);
            return { lastInsertRowid: registration.id };
          }
          if (sql.includes('UPDATE tournament_registrations')) {
            const [player1Id, player2Id, id] = args;
            const registration = state.registrations.find(reg => reg.id === id);
            if (registration) {
              registration.player1Id = player1Id;
              registration.player2Id = player2Id;
              registration.status = 'confirmed';
              return { changes: 1 };
            }
          }
          if (sql.includes('DELETE FROM tournament_registrations')) {
            const [id] = args;
            const before = state.registrations.length;
            state.registrations = state.registrations.filter(reg => reg.id !== id);
            return { changes: before - state.registrations.length };
          }
          return { changes: 0, lastInsertRowid: 0 };
        },
      };
    },
  };
}

test('parseDelimited supports copied spreadsheet tab data', () => {
  const parsed = parseDelimited('LastName\tFirstName\tEvent 1\nHart\tMarcus\tMens Doubles\n');
  assert.deepEqual(parsed.headers, ['LastName', 'FirstName', 'Event 1']);
  assert.equal(parsed.rows[0].LastName, 'Hart');
});

test('player import preview expands event columns into proposed registrations', () => {
  const db = fakeDb({
    divisions: [{ id: 10, name: 'Mens Doubles', type: 'doubles', startsAt: null, venue: null, sourceEventTitle: null, registrationCount: 0 }],
    players: [{ id: 4, name: 'Marcus Hart', clubId: 1 }],
  });
  const preview = buildTournamentPlayerImportPreview(
    db,
    1,
    'LastName\tFirstName\tEmail\tDUPR\tEvent 1\nHart\tMarcus\tm@example.test\t3.1\tMens Doubles\n',
  );
  assert.equal(preview.ok, true);
  assert.equal(preview.playerCount, 1);
  assert.equal(preview.proposedRegistrationCount, 1);
  assert.equal(preview.partnerResolutionCount, 1);
  assert.equal(preview.registrations[0].matchedDivisionId, 10);
  assert.equal(preview.registrations[0].matchedPlayerId, 4);
  assert.equal(preview.registrations[0].privateFieldCount, 2);
});

test('player import preview surfaces ambiguous candidate divisions', () => {
  const db = fakeDb({
    divisions: [
      { id: 10, name: 'Mens Doubles', type: 'doubles', startsAt: '2026-02-07 08:00:00', venue: 'Indoor', sourceEventTitle: null, registrationCount: 2 },
      { id: 11, name: 'Mens Doubles', type: 'doubles', startsAt: '2026-02-07 14:00:00', venue: 'Outdoor', sourceEventTitle: null, registrationCount: 4 },
    ],
  });
  const preview = buildTournamentPlayerImportPreview(
    db,
    1,
    'LastName\tFirstName\tEvent 1\nHart\tMarcus\tMens Doubles\n',
  );
  assert.equal(preview.ambiguousEventCount, 1);
  assert.equal(preview.registrations[0].candidateDivisions.length, 2);
  assert.equal(preview.registrations[0].candidateDivisions[1].venue, 'Outdoor');
});

test('player import preview does not duplicate one division when name and source title match', () => {
  const db = fakeDb({
    divisions: [
      { id: 10, name: 'Mens Doubles', type: 'doubles', startsAt: null, venue: null, sourceEventTitle: 'Mens Doubles', registrationCount: 0 },
    ],
  });
  const preview = buildTournamentPlayerImportPreview(
    db,
    1,
    'LastName\tFirstName\tEvent 1\nHart\tMarcus\tMens   Doubles\n',
  );
  assert.equal(preview.ambiguousEventCount, 0);
  assert.equal(preview.proposedRegistrationCount, 1);
  assert.equal(preview.registrations[0].matchedDivisionId, 10);
  assert.equal(preview.registrations[0].candidateDivisions.length, 1);
});

test('player import preview flags repeated player division entries in the same paste', () => {
  const db = fakeDb({
    divisions: [{ id: 10, name: 'Mens Doubles', type: 'doubles', startsAt: null, venue: null, sourceEventTitle: null, registrationCount: 0 }],
    players: [{ id: 4, name: 'Marcus Hart', clubId: 1 }],
  });
  const preview = buildTournamentPlayerImportPreview(
    db,
    1,
    'LastName\tFirstName\tEvent 1\tEvent 2\nHart\tMarcus\tMens Doubles\tMens   Doubles\n',
  );
  assert.equal(preview.proposedRegistrationCount, 1);
  assert.equal(preview.duplicateRegistrationCount, 1);
  assert.equal(preview.registrations[1].action, 'duplicate_registration');
});

test('player import preview flags unmatched event names', () => {
  const preview = buildTournamentPlayerImportPreview(
    fakeDb(),
    1,
    'LastName,FirstName,Event 1\nHart,Marcus,Unknown Event\n',
  );
  assert.equal(preview.unmatchedEventCount, 1);
  assert.equal(preview.registrations[0].action, 'unmatched_event');
});

test('player import apply creates name-only players and registrations', () => {
  const db = fakeApplyDb({
    divisions: [{ id: 10, name: 'Mens Singles', type: 'singles', startsAt: null, venue: null, sourceEventTitle: null, registrationCount: 0 }],
  });
  const result = applyTournamentPlayerImport(
    db,
    1,
    'LastName\tFirstName\tEmail\tPhone\tEvent 1\nHart\tMarcus\tm@example.test\t123\tMens Singles\nSmith\tJane\tj@example.test\t456\tMens Singles\n',
  );
  assert.equal(result.ok, true);
  assert.equal(result.applied.createdPlayers, 2);
  assert.equal(result.applied.createdRegistrations, 2);
  assert.deepEqual(db.state.players.map(player => player.name), ['Marcus Hart', 'Jane Smith']);
  assert.equal(db.state.registrations[0].player1Id, db.state.players[0].id);
  assert.equal(db.state.registrations[0].player2Id, null);
});

test('player import apply skips names longer than the player name limit', () => {
  const db = fakeApplyDb({
    divisions: [{ id: 10, name: 'Mens Singles', type: 'singles', startsAt: null, venue: null, sourceEventTitle: null, registrationCount: 0 }],
  });
  const longFirst = 'A'.repeat(90);
  const result = applyTournamentPlayerImport(
    db,
    1,
    `LastName\tFirstName\tEmail\tPhone\tEvent 1\nHart\t${longFirst}\tm@example.test\t123\tMens Singles\nSmith\tJane\tj@example.test\t456\tMens Singles\n`,
  );
  assert.equal(result.ok, true);
  assert.deepEqual(db.state.players.map(player => player.name), ['Jane Smith']);
});

test('username candidates extend first-name prefix before numeric fallback', () => {
  assert.deepEqual(usernameCandidates('Marcus Hart').slice(0, 3), ['mhart', 'mahart', 'marhart']);
});

test('player import apply can create linked viewer accounts and login message', () => {
  const db = fakeApplyDb({
    divisions: [{ id: 10, name: 'Mens Singles', type: 'singles', startsAt: null, venue: null, sourceEventTitle: null, registrationCount: 0 }],
    users: [{ id: 8, username: 'mhart', role: 'viewer', clubId: 1, linkedPlayerId: null }],
  });
  const result = applyTournamentPlayerImport(
    db,
    1,
    'LastName\tFirstName\tEvent 1\nHart\tMarcus\tMens Singles\nSmith\tJane\tMens Singles\n',
    { createViewerAccounts: true, clubId: 2, loginUrl: 'https://pickle.test/', hashPassword: password => `hash:${password}` },
  );
  assert.equal(result.ok, true);
  assert.equal(result.applied.createdViewerAccounts, 2);
  assert.equal(db.state.users.find(user => user.linkedPlayerId === db.state.players[0].id).username, 'mahart');
  assert.equal(db.state.users.find(user => user.linkedPlayerId === db.state.players[1].id).username, 'jsmith');
  assert.equal(db.state.userClubs.length, 2);
  assert.match(result.applied.viewerLoginMessage, /Logins were created/);
  assert.match(result.applied.viewerLoginMessage, /URL: https:\/\/pickle\.test\//);
  assert.match(result.applied.viewerLoginMessage, /Username: mahart/);
  assert.match(result.applied.viewerLoginMessage, /Password: [a-z]+[0-9]{3}/);
});

test('player import apply skips viewer account when player already has linked user', () => {
  const db = fakeApplyDb({
    divisions: [{ id: 10, name: 'Mens Singles', type: 'singles', startsAt: null, venue: null, sourceEventTitle: null, registrationCount: 0 }],
    players: [{ id: 4, name: 'Marcus Hart', clubId: 1 }],
    users: [{ id: 8, username: 'mhart', role: 'viewer', clubId: 1, linkedPlayerId: 4 }],
  });
  const result = applyTournamentPlayerImport(
    db,
    1,
    'LastName\tFirstName\tEvent 1\nHart\tMarcus\tMens Singles\n',
    { createViewerAccounts: true, clubId: 1, loginUrl: 'https://pickle.test/', hashPassword: password => `hash:${password}` },
  );
  assert.equal(result.ok, true);
  assert.equal(result.applied.createdViewerAccounts, 0);
  assert.equal(result.applied.skippedExistingViewerAccounts, 1);
  assert.equal(result.applied.viewerLoginMessage, '');
});

test('player import apply pairs doubles rows by team id when present', () => {
  const db = fakeApplyDb({
    divisions: [{ id: 10, name: 'Mens Doubles', type: 'doubles', startsAt: null, venue: null, sourceEventTitle: null, registrationCount: 0 }],
  });
  const result = applyTournamentPlayerImport(
    db,
    1,
    'LastName\tFirstName\tTeamID\tEvent 1\nHart\tMarcus\tT1\tMens Doubles\nSmith\tJane\tT1\tMens Doubles\n',
  );
  assert.equal(result.ok, true);
  assert.equal(result.applied.createdRegistrations, 1);
  assert.equal(db.state.registrations[0].player1Id, db.state.players[0].id);
  assert.equal(db.state.registrations[0].player2Id, db.state.players[1].id);
  assert.equal(db.state.registrations[0].status, 'confirmed');
});

test('player import apply pairs doubles rows by partner name when present', () => {
  const db = fakeApplyDb({
    divisions: [{ id: 10, name: 'Mens Doubles', type: 'doubles', startsAt: null, venue: null, sourceEventTitle: null, registrationCount: 0 }],
  });
  const result = applyTournamentPlayerImport(
    db,
    1,
    'LastName\tFirstName\tPartner Name\tEvent 1\nHart\tMarcus\tRiley Fraser\tMens Doubles\nFraser\tRiley\tMarcus Hart\tMens Doubles\n',
  );
  assert.equal(result.ok, true);
  assert.equal(result.applied.createdRegistrations, 1);
  assert.equal(db.state.registrations[0].player1Id, db.state.players.find(player => player.name === 'Marcus Hart').id);
  assert.equal(db.state.registrations[0].player2Id, db.state.players.find(player => player.name === 'Riley Fraser').id);
  assert.equal(db.state.registrations[0].status, 'confirmed');
});

test('player import apply marks unpaired doubles registrations as pending', () => {
  const db = fakeApplyDb({
    divisions: [{ id: 10, name: 'Mens Doubles', type: 'doubles', startsAt: null, venue: null, sourceEventTitle: null, registrationCount: 0 }],
  });
  const result = applyTournamentPlayerImport(
    db,
    1,
    'LastName\tFirstName\tEvent 1\nHart\tMarcus\tMens Doubles\n',
  );
  assert.equal(result.ok, true);
  assert.equal(result.applied.createdRegistrations, 1);
  assert.equal(result.applied.needsPartnerResolution, 1);
  assert.equal(db.state.registrations[0].player2Id, null);
  assert.equal(db.state.registrations[0].status, 'pending');
});

test('parseAttendeePartnerPages extracts attendee event partner rows', () => {
  const html = `
    <table>
      <tr><td>Menu</td><td>Hart, Marcus Age: 36 Gender: M</td><td>x</td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
      <tr><td></td><td>DUPR 2.5 19+ Men's Doubles DUPR: 3.0-3.49</td><td>DUPR 3.0 Fraser, Riley</td><td>x</td><td>EVT</td></tr>
    </table>`;
  const parsed = parseAttendeePartnerPages(JSON.stringify([{ html }]));
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.entries[0], {
    playerName: 'Marcus Hart',
    eventName: "19+ Men's Doubles DUPR: 3.0-3.49",
    partnerName: 'Riley Fraser',
  });
});

test('attendee partner import merges separate one-player doubles registrations', () => {
  const db = fakeApplyDb({
    divisions: [{ id: 10, name: "19+ Men's Doubles DUPR: 3.0-3.49", type: 'doubles', startsAt: null, venue: null, sourceEventTitle: null, registrationCount: 0 }],
    players: [
      { id: 1, name: 'Marcus Hart', clubId: null },
      { id: 2, name: 'Riley Fraser', clubId: null },
    ],
    registrations: [
      { id: 1, tournamentId: 1, divisionId: 10, player1Id: 1, player2Id: null, status: 'pending' },
      { id: 2, tournamentId: 1, divisionId: 10, player1Id: 2, player2Id: null, status: 'pending' },
    ],
  });
  const html = `
    <table>
      <tr><td>Menu</td><td>Hart, Marcus Age: 36 Gender: M</td><td>x</td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
      <tr><td></td><td>DUPR 2.5 19+ Men's Doubles DUPR: 3.0-3.49</td><td>DUPR 3.0 Fraser, Riley</td><td>x</td><td>EVT</td></tr>
      <tr><td>Menu</td><td>Fraser, Riley Age: 40 Gender: M</td><td>x</td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
      <tr><td></td><td>DUPR 3.0 19+ Men's Doubles DUPR: 3.0-3.49</td><td>DUPR 2.5 Hart, Marcus</td><td>x</td><td>EVT</td></tr>
    </table>`;
  const result = applyTournamentAttendeePartnerImport(db, 1, JSON.stringify([{ html }]));
  assert.equal(result.ok, true);
  assert.equal(result.applied.pairedTeams, 1);
  assert.equal(result.applied.mergedRegistrations, 1);
  assert.equal(db.state.registrations.length, 1);
  assert.equal(db.state.registrations[0].player1Id, 1);
  assert.equal(db.state.registrations[0].player2Id, 2);
  assert.equal(db.state.registrations[0].status, 'confirmed');
});
