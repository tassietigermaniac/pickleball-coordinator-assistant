const { parseCsv } = require('./tournamentEventImport');
const { randomViewerPassword } = require('./viewerPasswords');
const { playerNameError } = require('./playerNames');

function normaliseHeader(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function normaliseName(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function usernamePart(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function usernameNameParts(playerName) {
  const parts = String(playerName || '').trim().replace(/\s+/g, ' ').split(' ').filter(Boolean);
  if (parts.length === 0) return null;
  const first = usernamePart(parts[0]);
  const last = usernamePart(parts.length > 1 ? parts[parts.length - 1] : parts[0]);
  if (!first || !last) return null;
  return { first, last };
}

function usernameCandidates(playerName) {
  const parts = usernameNameParts(playerName);
  if (!parts) return [];
  const candidates = [];
  for (let i = 1; i <= parts.first.length; i += 1) {
    candidates.push(`${parts.first.slice(0, i)}${parts.last}`.slice(0, 60));
  }
  const fullBase = `${parts.first}${parts.last}`.slice(0, 56);
  for (let suffix = 2; suffix <= 999; suffix += 1) {
    candidates.push(`${fullBase}${suffix}`);
  }
  return [...new Set(candidates)].filter(Boolean);
}

function loadTakenUsernames(db) {
  return new Set(db.prepare('SELECT lower(username) AS username FROM users').all()
    .map(row => String(row.username || '').toLowerCase()));
}

function availableUsernameFor(playerName, takenUsernames) {
  return usernameCandidates(playerName).find(candidate => !takenUsernames.has(candidate.toLowerCase())) || null;
}

function defaultHashPassword(password) {
  const bcrypt = require('bcrypt');
  return bcrypt.hashSync(password, 10);
}

function buildViewerLoginMessage(loginUrl, accounts) {
  if (accounts.length === 0) return '';
  const lines = ['Logins were created. See below.', '', `URL: ${loginUrl || ''}`.trim(), ''];
  accounts.forEach((account) => {
    lines.push(account.playerName);
    lines.push(`Username: ${account.username}`);
    lines.push(`Password: ${account.password}`);
    lines.push('');
  });
  return lines.join('\n').trim();
}

function addViewerAccountIssue(accountState, playerName, reason) {
  accountState.applied.viewerAccountIssues.push({ playerName, reason });
}

function normaliseEventName(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function decodeHtml(value) {
  return String(value || '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function stripHtml(value) {
  return decodeHtml(String(value || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function htmlCells(rowHtml) {
  return [...String(rowHtml || '').matchAll(/<t[dh]\b[\s\S]*?<\/t[dh]>/gi)]
    .map(match => stripHtml(match[0]));
}

function displayNameFromLastFirst(value) {
  const raw = String(value || '').trim();
  const withoutRating = raw.replace(/^(?:DUPR\s*)?(?:\d+(?:\.\d+)?|\d+\.\d+)\s+/i, '').trim();
  const match = withoutRating.match(/^([^,]+),\s*(.+)$/);
  if (!match) return withoutRating;
  return `${match[2].trim()} ${match[1].trim()}`.replace(/\s+/g, ' ').trim();
}

function cleanAttendeeEventName(value) {
  return String(value || '')
    .trim()
    .replace(/^(?:DUPR\s*)?(?:\d+(?:\.\d+)?|\d+\.\d+)\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseDelimited(text) {
  const firstLine = String(text || '').split(/\r?\n/, 1)[0] || '';
  if (firstLine.includes('\t') && !firstLine.includes(',')) {
    const records = String(text || '').split(/\r?\n/)
      .filter(line => line.trim() !== '')
      .map(line => line.split('\t').map(cell => cell.trim()));
    if (records.length === 0) return { headers: [], rows: [] };
    const headers = records[0].map(header => String(header || '').replace(/^\uFEFF/, '').trim());
    return {
      headers,
      rows: records.slice(1).map((record, index) => {
        const row = { __rowNumber: index + 2 };
        headers.forEach((header, headerIndex) => {
          row[header] = record[headerIndex] || '';
        });
        return row;
      }),
    };
  }
  return parseCsv(text);
}

function makeHeaderLookup(headers) {
  const lookup = new Map();
  headers.forEach((header) => {
    lookup.set(normaliseHeader(header), header);
  });
  return lookup;
}

function rowValue(row, lookup, names) {
  for (const name of names) {
    const header = lookup.get(normaliseHeader(name));
    if (header && row[header] !== undefined) return String(row[header] || '').trim();
  }
  return '';
}

function playerNameFromRow(row, lookup) {
  const first = rowValue(row, lookup, ['FirstName', 'First Name', 'GivenName', 'Given Name']);
  const last = rowValue(row, lookup, ['LastName', 'Last Name', 'Surname']);
  const full = rowValue(row, lookup, ['Name', 'FullName', 'Full Name']);
  if (first || last) return [first, last].filter(Boolean).join(' ').trim();
  return full.trim();
}

function extractEventEntries(row, headers) {
  return headers
    .filter(header => /^event\s*\d+$/i.test(header.trim()))
    .map((header) => ({
      column: header,
      value: String(row[header] || '').trim(),
    }))
    .filter(entry => entry.value);
}

function sourceTeamKeyFromRow(row, lookup) {
  const key = rowValue(row, lookup, [
    'TeamID', 'Team ID',
    'TeamId', 'Team Id',
    'TeamActivityID', 'Team Activity ID',
    'TeamActivityId', 'Team Activity Id',
    'TeamActivity', 'Team Activity',
    'TeamActivityCode', 'Team Activity Code',
    'TeamCode', 'Team Code',
    'PartnerTeamID', 'Partner Team ID',
    'TeamName', 'Team Name',
  ]);
  return key ? normaliseEventName(key) : null;
}

function partnerNameFromRow(row, lookup) {
  const partnerFullName = rowValue(row, lookup, [
    'PartnerName', 'Partner Name',
    'Partner',
    'DoublesPartner', 'Doubles Partner',
    'Teammate', 'Team Mate', 'TeamMate',
  ]);
  if (partnerFullName) return partnerFullName;
  const first = rowValue(row, lookup, ['PartnerFirstName', 'Partner First Name', 'PartnerGivenName', 'Partner Given Name']);
  const last = rowValue(row, lookup, ['PartnerLastName', 'Partner Last Name', 'PartnerSurname']);
  return [first, last].filter(Boolean).join(' ').trim();
}

function pairKeyForNames(nameA, nameB) {
  return [normaliseName(nameA), normaliseName(nameB)].sort().join('::');
}

function extractPrivateFieldNames(row, headers) {
  const privatePatterns = [
    /email/i,
    /phone/i,
    /age/i,
    /rating/i,
    /dupr/i,
    /attendee/i,
    /activityid/i,
    /servicefee/i,
    /total/i,
  ];
  return headers.filter(header => (
    row[header] !== undefined &&
    String(row[header] || '').trim() !== '' &&
    privatePatterns.some(pattern => pattern.test(header.replace(/\s+/g, '')))
  ));
}

function extractRatingSnapshot(row, headers) {
  const ratingHeaders = headers.filter(header => /rating/i.test(header) || /dupr/i.test(header));
  const snapshot = {};
  ratingHeaders.forEach((header) => {
    const value = String(row[header] || '').trim();
    if (value) snapshot[header] = value;
  });
  return snapshot;
}

function loadDivisionMatches(db, tournamentId) {
  const divisions = db.prepare(`
    SELECT d.id, d.name, d.type, d.startsAt, d.venue, d.sourceEventTitle,
           COUNT(r.id) AS registrationCount
    FROM tournament_divisions d
    LEFT JOIN tournament_registrations r ON r.divisionId = d.id
    WHERE d.tournamentId = ?
    GROUP BY d.id
    ORDER BY d.sortOrder ASC, d.id ASC
  `).all(tournamentId);
  const byName = new Map();
  divisions.forEach((division) => {
    const names = [...new Set([division.name, division.sourceEventTitle]
      .filter(Boolean)
      .flatMap(name => [normaliseEventName(name), normaliseEventName(cleanAttendeeEventName(name))]))];
    names.forEach((name) => {
      const key = name;
      const list = byName.get(key) || [];
      if (!list.some(item => item.id === division.id)) list.push(division);
      byName.set(key, list);
    });
  });
  return byName;
}

function parseAttendeePartnerPages(text) {
  let pages;
  try {
    pages = JSON.parse(String(text || ''));
  } catch {
    return { ok: false, error: 'Attendees import must be the JSON file captured from the attendees page.', entries: [] };
  }
  if (!Array.isArray(pages)) {
    return { ok: false, error: 'Attendees import JSON must be an array of captured pages.', entries: [] };
  }

  const entries = [];
  const seen = new Set();
  pages.forEach((page) => {
    const html = String(page?.html || '');
    let currentPlayer = null;
    for (const match of html.matchAll(/<tr\b[\s\S]*?<\/tr>/gi)) {
      const cells = htmlCells(match[0]);
      if (cells.length === 9 && /Age:\s*\d+/i.test(cells[1] || '')) {
        currentPlayer = displayNameFromLastFirst(String(cells[1]).replace(/\s*Age:\s*\d+[\s\S]*$/i, ''));
        continue;
      }
      if (!currentPlayer || cells.length !== 5 || !cells[1]) continue;
      const eventName = cleanAttendeeEventName(cells[1]);
      const partnerName = displayNameFromLastFirst(cells[2]);
      if (!eventName || !partnerName) continue;
      const key = `${normaliseName(currentPlayer)}|${normaliseEventName(eventName)}|${normaliseName(partnerName)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({ playerName: currentPlayer, eventName, partnerName });
    }
  });

  return { ok: true, entries };
}

function candidateDivision(division) {
  return {
    id: division.id,
    name: division.name,
    type: division.type,
    startsAt: division.startsAt ?? null,
    venue: division.venue ?? null,
    registrationCount: division.registrationCount ?? 0,
  };
}

function loadPlayerMatches(db) {
  const players = db.prepare('SELECT id, name, clubId FROM players ORDER BY name ASC, id ASC').all();
  const byName = new Map();
  players.forEach((player) => {
    const key = normaliseName(player.name);
    const list = byName.get(key) || [];
    list.push(player);
    byName.set(key, list);
  });
  return byName;
}

function existingRegistrationFor(db, tournamentId, divisionId, playerId) {
  if (!playerId) return null;
  return db.prepare(`
    SELECT id, status, teamName
    FROM tournament_registrations
    WHERE tournamentId = ? AND divisionId = ? AND status != 'withdrawn' AND (player1Id = ? OR player2Id = ?)
    LIMIT 1
  `).get(tournamentId, divisionId, playerId, playerId) || null;
}

function findOrCreatePlayer(db, playersByName, playerName) {
  const key = normaliseName(playerName);
  const matches = playersByName.get(key) || [];
  if (matches.length === 1) return { player: matches[0], created: false };
  if (matches.length > 1) return { error: 'Multiple existing players match this name.' };
  const nameError = playerNameError(playerName);
  if (nameError) return { error: nameError };
  const result = db.prepare('INSERT INTO players (name) VALUES (?)').run(playerName);
  const player = { id: result.lastInsertRowid, name: playerName, clubId: null };
  playersByName.set(key, [player]);
  return { player, created: true };
}

function createViewerAccountForPlayer(db, player, options, accountState) {
  if (!options?.createViewerAccounts || !player?.id) return null;
  if (accountState.processedPlayerIds.has(player.id)) return null;
  accountState.processedPlayerIds.add(player.id);

  const existingLinkedUser = db.prepare('SELECT id, username FROM users WHERE linkedPlayerId = ? LIMIT 1').get(player.id);
  if (existingLinkedUser) {
    accountState.applied.skippedExistingViewerAccounts += 1;
    addViewerAccountIssue(accountState, player.name, `Skipped: player already has linked user ${existingLinkedUser.username}.`);
    return null;
  }

  const username = availableUsernameFor(player.name, accountState.takenUsernames);
  if (!username) {
    accountState.applied.skippedViewerAccounts += 1;
    addViewerAccountIssue(accountState, player.name, 'Skipped: no available username could be generated.');
    return null;
  }

  const password = randomViewerPassword();
  let passwordHash;
  try {
    passwordHash = (options.hashPassword || defaultHashPassword)(password);
  } catch (err) {
    accountState.applied.skippedViewerAccounts += 1;
    addViewerAccountIssue(accountState, player.name, `Skipped: password could not be hashed (${err instanceof Error ? err.message : String(err)}).`);
    return null;
  }
  try {
    const insert = db.prepare(`
      INSERT INTO users (username, passwordHash, role, clubId, linkedPlayerId)
      VALUES (?, ?, 'viewer', ?, ?)
    `).run(username, passwordHash, options.clubId || null, player.id);
    if (options.clubId) {
      db.prepare('INSERT OR IGNORE INTO user_clubs (userId, clubId) VALUES (?, ?)')
        .run(insert.lastInsertRowid, options.clubId);
    }
    accountState.takenUsernames.add(username.toLowerCase());
    accountState.applied.createdViewerAccounts += 1;
    accountState.accounts.push({ playerName: player.name, username, password });
    return { username, password };
  } catch (err) {
    accountState.takenUsernames.add(username.toLowerCase());
    accountState.applied.skippedViewerAccounts += 1;
    addViewerAccountIssue(accountState, player.name, `Skipped: user insert failed (${err instanceof Error ? err.message : String(err)}).`);
    return null;
  }
}

function activeRegistrationForPlayer(db, tournamentId, divisionId, playerId) {
  if (!playerId) return null;
  return db.prepare(`
    SELECT *
    FROM tournament_registrations
    WHERE tournamentId = ? AND divisionId = ? AND status != 'withdrawn' AND (player1Id = ? OR player2Id = ?)
    ORDER BY id ASC
    LIMIT 1
  `).get(tournamentId, divisionId, playerId, playerId) || null;
}

function buildTournamentPlayerImportPreview(db, tournamentId, text) {
  const { headers, rows } = parseDelimited(text);
  const lookup = makeHeaderLookup(headers);
  const missingNameHeaders = !lookup.has('firstname') && !lookup.has('lastname') && !lookup.has('name') && !lookup.has('fullname');
  if (missingNameHeaders) {
    return {
      ok: false,
      error: 'Missing player name columns. Expected FirstName/LastName or Name.',
      rowCount: rows.length,
      items: [],
      registrations: [],
      warnings: [],
    };
  }

  const eventHeaders = headers.filter(header => /^event\s*\d+$/i.test(header.trim()));
  if (eventHeaders.length === 0) {
    return {
      ok: false,
      error: 'Missing Event columns. Expected columns named Event 1, Event 2, etc.',
      rowCount: rows.length,
      items: [],
      registrations: [],
      warnings: [],
    };
  }

  const divisionsByName = loadDivisionMatches(db, tournamentId);
  const playersByName = loadPlayerMatches(db);
  const items = [];
  const registrations = [];
  const warnings = [];

  rows.forEach((row) => {
    const playerName = playerNameFromRow(row, lookup);
    const playerMatches = playerName ? (playersByName.get(normaliseName(playerName)) || []) : [];
    const events = extractEventEntries(row, headers);
    const privateFields = extractPrivateFieldNames(row, headers);
    const ratingSnapshot = extractRatingSnapshot(row, headers);
    const rowWarnings = [];

    let playerStatus = 'new_player';
    if (!playerName) playerStatus = 'missing_name';
    else if (playerMatches.length === 1) playerStatus = 'matched_player';
    else if (playerMatches.length > 1) playerStatus = 'ambiguous_player';

    if (!playerName) rowWarnings.push('Player name is missing.');
    if (playerMatches.length > 1) rowWarnings.push('Multiple existing players match this name.');
    if (events.length === 0) rowWarnings.push('No event entries found for this player.');

    const item = {
      rowNumber: row.__rowNumber,
      playerName: playerName || '(missing name)',
      playerStatus,
      matchedPlayerId: playerMatches.length === 1 ? playerMatches[0].id : null,
      matchedPlayerCount: playerMatches.length,
      eventCount: events.length,
      privateFieldCount: privateFields.length,
      privateFields,
      ratingFieldCount: Object.keys(ratingSnapshot).length,
      warnings: rowWarnings,
    };
    items.push(item);

    const seenRegistrationKeys = new Set();
    events.forEach((event) => {
      const divisionMatches = divisionsByName.get(normaliseEventName(event.value)) || [];
      let action = 'propose';
      let reason = 'Registration can be created after apply is enabled.';
      let matchedDivision = null;
      const registrationWarnings = [];

      if (!playerName) {
        action = 'error';
        reason = 'Missing player name.';
      } else if (playerMatches.length > 1) {
        action = 'ambiguous_player';
        reason = 'Multiple existing players match this name.';
      } else if (divisionMatches.length === 0) {
        action = 'unmatched_event';
        reason = 'No imported division matches this event name.';
      } else if (divisionMatches.length > 1) {
        action = 'ambiguous_event';
        reason = 'Multiple divisions match this event name.';
      } else {
        matchedDivision = divisionMatches[0];
        const registrationKey = `${playerMatches[0]?.id || normaliseName(playerName)}:${matchedDivision.id}`;
        if (seenRegistrationKeys.has(registrationKey)) {
          action = 'duplicate_registration';
          reason = 'This pasted player export repeats the same player and division.';
        } else {
          seenRegistrationKeys.add(registrationKey);
        }
        if (matchedDivision.type !== 'singles') {
          const hasPartnerSignal = Boolean(sourceTeamKeyFromRow(row, lookup) || partnerNameFromRow(row, lookup));
          registrationWarnings.push(hasPartnerSignal
            ? 'Partner/team information detected; apply will try to pair this registration.'
            : 'Partner was not detected in this export row; this team will need partner resolution.');
        }
        const existing = existingRegistrationFor(db, tournamentId, matchedDivision.id, playerMatches[0]?.id);
        if (existing && action !== 'duplicate_registration') {
          action = 'already_registered';
          reason = 'This matched player is already registered in the division.';
        }
      }

      registrations.push({
        rowNumber: row.__rowNumber,
        playerName: playerName || '(missing name)',
        playerStatus,
        matchedPlayerId: playerMatches.length === 1 ? playerMatches[0].id : null,
        eventColumn: event.column,
        eventName: event.value,
        action,
        reason,
        matchedDivisionId: matchedDivision?.id ?? null,
        matchedDivisionName: matchedDivision?.name ?? null,
        matchedDivisionType: matchedDivision?.type ?? null,
        candidateDivisions: divisionMatches.map(candidateDivision),
        privateFieldCount: privateFields.length,
        ratingFieldCount: Object.keys(ratingSnapshot).length,
        warnings: registrationWarnings,
      });
    });
  });

  const summary = {
    rowCount: rows.length,
    playerCount: items.length,
    matchedPlayerCount: items.filter(item => item.playerStatus === 'matched_player').length,
    newPlayerCount: items.filter(item => item.playerStatus === 'new_player').length,
    ambiguousPlayerCount: items.filter(item => item.playerStatus === 'ambiguous_player').length,
    missingNameCount: items.filter(item => item.playerStatus === 'missing_name').length,
    registrationCount: registrations.length,
    proposedRegistrationCount: registrations.filter(item => item.action === 'propose').length,
    unmatchedEventCount: registrations.filter(item => item.action === 'unmatched_event').length,
    ambiguousEventCount: registrations.filter(item => item.action === 'ambiguous_event').length,
    duplicateRegistrationCount: registrations.filter(item => item.action === 'duplicate_registration').length,
    alreadyRegisteredCount: registrations.filter(item => item.action === 'already_registered').length,
    partnerResolutionCount: registrations.filter(item => item.warnings.some(warning => warning.includes('partner'))).length,
    privateFieldCount: items.reduce((count, item) => count + item.privateFieldCount, 0),
    warningCount: items.reduce((count, item) => count + item.warnings.length, 0) +
      registrations.reduce((count, item) => count + item.warnings.length, 0),
  };

  if (summary.unmatchedEventCount > 0) warnings.push(`${summary.unmatchedEventCount} event entr${summary.unmatchedEventCount === 1 ? 'y' : 'ies'} did not match an imported division.`);
  if (summary.ambiguousEventCount > 0) warnings.push(`${summary.ambiguousEventCount} event entr${summary.ambiguousEventCount === 1 ? 'y has' : 'ies have'} multiple matching divisions.`);
  if (summary.duplicateRegistrationCount > 0) warnings.push(`${summary.duplicateRegistrationCount} duplicate registration entr${summary.duplicateRegistrationCount === 1 ? 'y was' : 'ies were'} found in the pasted player export.`);
  if (summary.partnerResolutionCount > 0) warnings.push(`${summary.partnerResolutionCount} doubles/mixed registration${summary.partnerResolutionCount === 1 ? '' : 's'} need partner resolution before apply.`);

  return { ok: true, ...summary, warnings, items, registrations };
}

function applyTournamentPlayerImport(db, tournamentId, text, options = {}) {
  const preview = buildTournamentPlayerImportPreview(db, tournamentId, text);
  if (!preview.ok) return preview;
  if (preview.unmatchedEventCount > 0 || preview.ambiguousEventCount > 0 || preview.ambiguousPlayerCount > 0 || preview.missingNameCount > 0) {
    return { ...preview, ok: false, error: 'Fix unmatched, ambiguous, or missing player rows before applying.' };
  }

  const { headers, rows } = parseDelimited(text);
  const lookup = makeHeaderLookup(headers);
  const divisionsByName = loadDivisionMatches(db, tournamentId);
  const playersByName = loadPlayerMatches(db);
  const groups = new Map();

  rows.forEach((row) => {
    const playerName = playerNameFromRow(row, lookup);
    if (!playerName) return;
    const events = extractEventEntries(row, headers);
    events.forEach((event) => {
      const divisionMatches = divisionsByName.get(normaliseEventName(event.value)) || [];
      if (divisionMatches.length !== 1) return;
      const division = divisionMatches[0];
      const partnerName = partnerNameFromRow(row, lookup);
      const sourceTeamKey = sourceTeamKeyFromRow(row, lookup);
      const teamKey = division.type === 'singles'
        ? `singles:${normaliseName(playerName)}:${division.id}`
        : partnerName
          ? `partner:${pairKeyForNames(playerName, partnerName)}:${division.id}`
          : sourceTeamKey
            ? `team:${sourceTeamKey}:${division.id}`
            : `unresolved:${normaliseName(playerName)}:${normaliseEventName(event.value)}:${division.id}`;
      const key = `${division.id}:${teamKey}`;
      const group = groups.get(key) || {
        division,
        teamName: division.type === 'singles' ? null : rowValue(row, lookup, ['TeamName', 'Team Name']) || null,
        playerNames: [],
        needsPartnerResolution: division.type !== 'singles' && !partnerName && !sourceTeamKey,
      };
      if (!group.playerNames.some(name => normaliseName(name) === normaliseName(playerName))) {
        group.playerNames.push(playerName);
      }
      if (partnerName && !group.playerNames.some(name => normaliseName(name) === normaliseName(partnerName))) {
        group.playerNames.push(partnerName);
      }
      groups.set(key, group);
    });
  });

  const applied = {
    createdPlayers: 0,
    createdRegistrations: 0,
    skippedExisting: 0,
    skippedDuplicate: 0,
    skippedOverflow: 0,
    needsPartnerResolution: 0,
    createdViewerAccounts: 0,
    skippedExistingViewerAccounts: 0,
    skippedViewerAccounts: 0,
    viewerAccountIssues: [],
    viewerLoginMessage: '',
  };

  const accountState = {
    applied,
    accounts: [],
    processedPlayerIds: new Set(),
    takenUsernames: options.createViewerAccounts ? loadTakenUsernames(db) : new Set(),
  };

  const apply = db.transaction(() => {
    for (const group of groups.values()) {
      const playerIds = [];
      for (const playerName of group.playerNames) {
        const playerResult = findOrCreatePlayer(db, playersByName, playerName);
        if (playerResult.error) continue;
        if (playerResult.created) applied.createdPlayers += 1;
        createViewerAccountForPlayer(db, playerResult.player, options, accountState);
        playerIds.push(playerResult.player.id);
      }

      const uniquePlayerIds = [...new Set(playerIds)];
      if (uniquePlayerIds.length === 0) continue;
      const player1Id = uniquePlayerIds[0];
      const player2Id = group.division.type === 'singles' ? null : (uniquePlayerIds[1] || null);
      if (group.division.type !== 'singles' && uniquePlayerIds.length > 2) applied.skippedOverflow += uniquePlayerIds.length - 2;
      const needsPartnerResolution = group.division.type !== 'singles' && !player2Id;
      if (needsPartnerResolution || group.needsPartnerResolution) applied.needsPartnerResolution += 1;

      const existing = uniquePlayerIds.some(playerId => existingRegistrationFor(db, tournamentId, group.division.id, playerId));
      if (existing) {
        applied.skippedExisting += 1;
        continue;
      }

      try {
        db.prepare(`
          INSERT INTO tournament_registrations
            (tournamentId, divisionId, player1Id, player2Id, teamName, status)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(
          tournamentId,
          group.division.id,
          player1Id,
          player2Id,
          group.teamName,
          needsPartnerResolution ? 'pending' : 'confirmed',
        );
        applied.createdRegistrations += 1;
      } catch {
        applied.skippedDuplicate += 1;
      }
    }
  });
  apply();

  applied.viewerLoginMessage = buildViewerLoginMessage(options.loginUrl, accountState.accounts);

  return { ...preview, ok: true, applied };
}

function applyTournamentAttendeePartnerImport(db, tournamentId, text) {
  const parsed = parseAttendeePartnerPages(text);
  if (!parsed.ok) return { ok: false, error: parsed.error, parsedEntries: 0 };

  const divisionsByName = loadDivisionMatches(db, tournamentId);
  const playersByName = loadPlayerMatches(db);
  const pairEntries = new Map();

  parsed.entries.forEach((entry) => {
    const divisionMatches = divisionsByName.get(normaliseEventName(entry.eventName)) || [];
    if (divisionMatches.length !== 1) return;
    const division = divisionMatches[0];
    if (division.type === 'singles') return;
    const pairKey = [
      division.id,
      ...[normaliseName(entry.playerName), normaliseName(entry.partnerName)].sort(),
    ].join('|');
    if (!pairEntries.has(pairKey)) {
      pairEntries.set(pairKey, {
        division,
        playerName: entry.playerName,
        partnerName: entry.partnerName,
      });
    }
  });

  const applied = {
    parsedEntries: parsed.entries.length,
    pairCount: pairEntries.size,
    pairedTeams: 0,
    createdPlayers: 0,
    createdRegistrations: 0,
    mergedRegistrations: 0,
    skippedExisting: 0,
    skippedMissingDivision: parsed.entries.length - pairEntries.size,
    skippedDuplicate: 0,
  };

  const apply = db.transaction(() => {
    for (const entry of pairEntries.values()) {
      const playerResult = findOrCreatePlayer(db, playersByName, entry.playerName);
      const partnerResult = findOrCreatePlayer(db, playersByName, entry.partnerName);
      if (playerResult.error || partnerResult.error) continue;
      if (playerResult.created) applied.createdPlayers += 1;
      if (partnerResult.created) applied.createdPlayers += 1;
      const playerId = playerResult.player.id;
      const partnerId = partnerResult.player.id;
      if (playerId === partnerId) continue;

      const playerRegistration = activeRegistrationForPlayer(db, tournamentId, entry.division.id, playerId);
      const partnerRegistration = activeRegistrationForPlayer(db, tournamentId, entry.division.id, partnerId);
      if (playerRegistration && partnerRegistration && playerRegistration.id === partnerRegistration.id) {
        const hasBoth = [playerRegistration.player1Id, playerRegistration.player2Id].includes(playerId) &&
          [playerRegistration.player1Id, playerRegistration.player2Id].includes(partnerId);
        if (hasBoth) {
          applied.skippedExisting += 1;
          continue;
        }
      }

      try {
        if (playerRegistration) {
          db.prepare(`
            UPDATE tournament_registrations
            SET player1Id = ?, player2Id = ?, status = 'confirmed'
            WHERE id = ?
          `).run(playerId, partnerId, playerRegistration.id);
          if (partnerRegistration && partnerRegistration.id !== playerRegistration.id) {
            db.prepare('DELETE FROM tournament_registrations WHERE id = ?').run(partnerRegistration.id);
            applied.mergedRegistrations += 1;
          }
          applied.pairedTeams += 1;
        } else if (partnerRegistration) {
          db.prepare(`
            UPDATE tournament_registrations
            SET player1Id = ?, player2Id = ?, status = 'confirmed'
            WHERE id = ?
          `).run(playerId, partnerId, partnerRegistration.id);
          applied.pairedTeams += 1;
        } else {
          db.prepare(`
            INSERT INTO tournament_registrations
              (tournamentId, divisionId, player1Id, player2Id, status)
            VALUES (?, ?, ?, ?, 'confirmed')
          `).run(tournamentId, entry.division.id, playerId, partnerId);
          applied.createdRegistrations += 1;
          applied.pairedTeams += 1;
        }
      } catch {
        applied.skippedDuplicate += 1;
      }
    }
  });
  apply();

  return { ok: true, applied };
}

module.exports = {
  applyTournamentAttendeePartnerImport,
  applyTournamentPlayerImport,
  buildTournamentPlayerImportPreview,
  usernameCandidates,
  parseAttendeePartnerPages,
  parseDelimited,
};
