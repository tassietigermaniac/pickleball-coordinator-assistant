const MONTHS = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

function cleanHeader(value) {
  return String(value || '').replace(/^\uFEFF/, '').trim();
}

function parseTabDelimited(text) {
  const records = String(text || '').split(/\r?\n/)
    .filter(line => line.trim() !== '')
    .map(line => line.split('\t').map(cell => cell.trim()));
  if (records.length === 0) return { headers: [], rows: [] };
  const headers = records[0].map(cleanHeader);
  const rows = records.slice(1)
    .filter(record => record.some(cell => String(cell).trim() !== ''))
    .map((record, index) => {
      const rowObject = { __rowNumber: index + 2 };
      headers.forEach((header, headerIndex) => {
        rowObject[header] = record[headerIndex] === undefined ? '' : String(record[headerIndex]).trim();
      });
      return rowObject;
    });
  return { headers, rows };
}

function parseCsv(text) {
  if (typeof text !== 'string' || text.trim() === '') return { headers: [], rows: [] };
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;
  if (tabCount > 0 && tabCount >= commaCount) return parseTabDelimited(text);

  const records = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (char === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      records.push(row);
      row = [];
      field = '';
    } else if (char !== '\r') {
      field += char;
    }
  }

  row.push(field);
  records.push(row);

  while (records.length && records[records.length - 1].every(cell => String(cell).trim() === '')) {
    records.pop();
  }
  if (records.length === 0) return { headers: [], rows: [] };

  const headers = records[0].map(cleanHeader);
  const rows = records.slice(1)
    .filter(record => record.some(cell => String(cell).trim() !== ''))
    .map((record, index) => {
      const rowObject = { __rowNumber: index + 2 };
      headers.forEach((header, headerIndex) => {
        rowObject[header] = record[headerIndex] === undefined ? '' : String(record[headerIndex]).trim();
      });
      return rowObject;
    });
  return { headers, rows };
}

function rowValue(row, key) {
  return String(row[key] || '').trim();
}

function parseNumber(value) {
  const cleaned = String(value || '').replace(/[^0-9.-]/g, '').trim();
  if (!cleaned) return null;
  const number = Number(cleaned);
  return Number.isFinite(number) ? number : null;
}

function parsePositiveInteger(value) {
  const number = parseNumber(value);
  if (!Number.isInteger(number) || number <= 0) return null;
  return number;
}

function parseSourceDate(value) {
  const raw = String(value || '').trim().replace(/\s+/g, ' ');
  if (!raw) return null;
  const match = raw.match(/^([A-Za-z]{3})\s+(\d{1,2})\s+(\d{4})\s+(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return null;
  const month = MONTHS[match[1].toLowerCase()];
  if (month === undefined) return null;
  let hour = Number(match[4]);
  const minute = Number(match[5]);
  const suffix = match[6].toUpperCase();
  if (suffix === 'PM' && hour < 12) hour += 12;
  if (suffix === 'AM' && hour === 12) hour = 0;
  const date = new Date(Number(match[3]), month, Number(match[2]), hour, minute, 0);
  const pad = (part) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:00`;
}

function parseScoreFormat(formatText) {
  const raw = String(formatText || '').trim();
  const lower = raw.toLowerCase();
  const bestOfMatch = lower.match(/(\d+)\s*out\s*of\s*(\d+)/);
  const maxSets = bestOfMatch ? Number(bestOfMatch[2]) : 1;
  const setsToWin = bestOfMatch ? Number(bestOfMatch[1]) : 1;
  const pointsMatch = lower.match(/(?:games?\s*)?to\s*(\d+)/);
  const pointsToWin = pointsMatch ? Number(pointsMatch[1]) : 11;
  const winByTwo = /win\s*by\s*2/.test(lower);
  const defaulted = !pointsMatch || !raw;

  return {
    pointsToWin: Number.isInteger(pointsToWin) && pointsToWin > 0 ? pointsToWin : 11,
    winByTwo,
    maxSets: Number.isInteger(maxSets) && maxSets > 0 ? maxSets : 1,
    setsToWin: Number.isInteger(setsToWin) && setsToWin > 0 ? setsToWin : 1,
    source: raw,
    defaulted,
  };
}

function mapDivisionType(row) {
  const title = rowValue(row, 'Title').toLowerCase();
  const formatTitle = rowValue(row, 'FormatTitle').toLowerCase();
  const groupTitle = rowValue(row, 'PlayerGroupTitle').toLowerCase();
  if (formatTitle.includes('double') && (groupTitle.includes('mixed') || title.includes('mixed'))) {
    return 'mixed_doubles';
  }
  if (formatTitle.includes('double')) return 'doubles';
  return 'singles';
}

function mapDivisionFormat(row) {
  const bracketTitle = rowValue(row, 'BracketTitle').toLowerCase();
  const playoff = rowValue(row, 'DoPlayoffBracket').toUpperCase();
  const qualifierCount = parsePositiveInteger(rowValue(row, 'CountAdvanceToPlayoff'));
  if (bracketTitle.includes('single')) return 'single_elim';
  if (playoff === 'SE' && qualifierCount && qualifierCount > 1) return 'pool_playoff';
  return 'round_robin';
}

function isInactiveSourceRow(row) {
  return Boolean(rowValue(row, 'DateDisabled') || rowValue(row, 'DisabledByFullName'));
}

function buildPairingMap(count) {
  if (!Number.isInteger(count) || count < 2) return null;
  const pairs = [];
  let low = 1;
  let high = count;
  while (low < high) {
    pairs.push({ slot1: low, slot2: high });
    low += 1;
    high -= 1;
  }
  if (low === high) pairs.push({ slot1: low, slot2: null });
  return pairs;
}

function buildSegments(row, divisionFormat, divisionScore) {
  const rrScore = parseScoreFormat(rowValue(row, 'ScoreFormat_RR') || divisionScore.source);
  const playoffScore = parseScoreFormat(rowValue(row, 'ScoreFormat_W') || rowValue(row, 'ScoreFormat_B') || divisionScore.source);
  const finalScore = parseScoreFormat(rowValue(row, 'ScoreFormat_GS') || rowValue(row, 'ScoreFormat_W') || divisionScore.source);
  const qualifierCount = parsePositiveInteger(rowValue(row, 'CountAdvanceToPlayoff'));
  const segments = [];

  if (divisionFormat === 'single_elim') {
    segments.push({ name: 'Playoff Round 1', stage: 'playoff', roundNumber: 1, sortOrder: 0, qualifierCount: null, pairingMap: null, ...playoffScore });
    segments.push({ name: 'Final', stage: 'final', roundNumber: 1, sortOrder: 10, qualifierCount: 2, pairingMap: null, ...finalScore });
    return segments;
  }

  segments.push({ name: 'Round Robin', stage: 'pool', roundNumber: 1, sortOrder: 0, qualifierCount: null, pairingMap: null, ...rrScore });

  if (divisionFormat === 'pool_playoff' && qualifierCount && qualifierCount > 1) {
    if (qualifierCount > 2) {
      segments.push({
        name: qualifierCount === 4 ? 'Semi Finals' : 'Playoff Round 1',
        stage: 'playoff',
        roundNumber: 1,
        sortOrder: 10,
        qualifierCount,
        pairingMap: buildPairingMap(qualifierCount),
        ...playoffScore,
      });
    }
    segments.push({
      name: 'Final',
      stage: 'final',
      roundNumber: 1,
      sortOrder: 20,
      qualifierCount: 2,
      pairingMap: null,
      ...finalScore,
    });
  }

  return segments;
}

function normaliseSourceKey(value) {
  return String(value || '').trim().toLowerCase();
}

function findExistingDivision(db, tournamentId, mapped) {
  if (mapped.sourceImportCode) {
    const byImportCode = db.prepare(`
      SELECT * FROM tournament_divisions
      WHERE tournamentId = ? AND LOWER(COALESCE(sourceImportCode, '')) = ?
      LIMIT 1
    `).get(tournamentId, normaliseSourceKey(mapped.sourceImportCode));
    if (byImportCode) return byImportCode;
  }
  if (mapped.sourceThirdPartyCode) {
    const byThirdPartyCode = db.prepare(`
      SELECT * FROM tournament_divisions
      WHERE tournamentId = ? AND LOWER(COALESCE(sourceThirdPartyCode, '')) = ?
      LIMIT 1
    `).get(tournamentId, normaliseSourceKey(mapped.sourceThirdPartyCode));
    if (byThirdPartyCode) return byThirdPartyCode;
  }
  return db.prepare(`
    SELECT * FROM tournament_divisions
    WHERE tournamentId = ? AND LOWER(name) = ?
    LIMIT 1
  `).get(tournamentId, mapped.name.toLowerCase());
}

function mapEventRow(row, sortOrder) {
  const title = rowValue(row, 'Title');
  const score = parseScoreFormat(rowValue(row, 'ScoreFormat_RR') || rowValue(row, 'ScoreFormat_W'));
  const format = mapDivisionFormat(row);
  const mapped = {
    rowNumber: row.__rowNumber,
    name: title,
    type: mapDivisionType(row),
    format,
    drawMethod: 'seeded',
    pointsToWin: score.pointsToWin,
    winByTwo: score.winByTwo,
    maxSets: score.maxSets,
    setsToWin: score.setsToWin,
    sortOrder,
    startsAt: parseSourceDate(rowValue(row, 'DateOfActivity')),
    venue: rowValue(row, 'Location_Venue') || null,
    eventCost: parseNumber(rowValue(row, 'EventCost')),
    maxEntrants: parsePositiveInteger(rowValue(row, 'MaxAttendies')),
    sourceImportCode: rowValue(row, 'ImportCode') || null,
    sourceThirdPartyCode: rowValue(row, 'ThirdPartyCode') || null,
    sourceEventTitle: title,
    sourceEventPayload: JSON.stringify(row),
    isInactive: isInactiveSourceRow(row),
    segments: buildSegments(row, format, score),
    warnings: [],
  };
  if (!title) mapped.warnings.push('Missing title.');
  if (score.defaulted) mapped.warnings.push('Score format was missing or could not be fully parsed; defaulted to 11 points.');
  if (rowValue(row, 'DateOfActivity') && !mapped.startsAt) mapped.warnings.push('Activity date could not be parsed.');
  if (rowValue(row, 'MaxAttendies') && !mapped.maxEntrants && rowValue(row, 'MaxAttendies').toLowerCase() !== 'unlimited') {
    mapped.warnings.push('Max attendees could not be parsed.');
  }
  if (mapped.format === 'pool_playoff' && mapped.segments.every(segment => segment.stage !== 'playoff')) {
    mapped.warnings.push('Playoff format has no playoff segment because qualifier count is too small.');
  }
  return mapped;
}

function buildTournamentEventImportPreview(db, tournamentId, csvText, options = {}) {
  const includeInactive = options.includeInactive === true;
  const { headers, rows } = parseCsv(csvText);
  const requiredHeaders = ['Title', 'FormatTitle', 'BracketTitle', 'DateOfActivity', 'ScoreFormat_RR'];
  const missingHeaders = requiredHeaders.filter(header => !headers.includes(header));
  if (missingHeaders.length > 0) {
    return {
      ok: false,
      error: `Missing required column${missingHeaders.length === 1 ? '' : 's'}: ${missingHeaders.join(', ')}`,
      rowCount: rows.length,
      items: [],
      warnings: [],
    };
  }

  const seenKeys = new Set();
  let skippedInactive = 0;
  let duplicateCount = 0;
  const items = [];
  const warnings = [];

  rows.forEach((row, index) => {
    const mapped = mapEventRow(row, index);
    const titleKey = [
      mapped.name,
      mapped.startsAt || rowValue(row, 'DateOfActivity'),
      mapped.venue || '',
      mapped.sourceImportCode || '',
      mapped.sourceThirdPartyCode || '',
    ].join('|').toLowerCase();

    if (!includeInactive && mapped.isInactive) {
      skippedInactive += 1;
      return;
    }
    if (seenKeys.has(titleKey)) {
      duplicateCount += 1;
      items.push({
        rowNumber: mapped.rowNumber,
        title: mapped.name || '(missing title)',
        action: 'skip',
        reason: 'Duplicate event row in this import.',
        warnings: mapped.warnings,
        mapped,
      });
      return;
    }
    seenKeys.add(titleKey);

    if (!mapped.name) {
      items.push({
        rowNumber: mapped.rowNumber,
        title: '(missing title)',
        action: 'error',
        reason: 'Title is required.',
        warnings: mapped.warnings,
        mapped,
      });
      return;
    }

    const existing = findExistingDivision(db, tournamentId, mapped);
    let action = existing ? 'update' : 'create';
    let reason = existing ? 'Existing division matched by source code or title.' : 'New division will be created.';
    if (existing) {
      const matchCount = db.prepare('SELECT COUNT(*) AS n FROM tournament_matches WHERE divisionId = ?').get(existing.id).n;
      if (matchCount > 0) {
        action = 'blocked';
        reason = 'Existing division already has generated matches.';
      }
    }
    if (mapped.isInactive) {
      mapped.warnings.push('Source row is disabled/merged/inactive.');
    }

    items.push({
      rowNumber: mapped.rowNumber,
      title: mapped.name,
      action,
      reason,
      existingDivisionId: existing?.id ?? null,
      warnings: mapped.warnings,
      mapped,
    });
  });

  const titleCounts = new Map();
  items
    .filter(item => item.action !== 'skip' && item.action !== 'error')
    .forEach((item) => {
      const key = item.title.toLowerCase();
      titleCounts.set(key, (titleCounts.get(key) || 0) + 1);
    });
  let duplicateTitleCount = 0;
  items.forEach((item) => {
    if (item.action === 'skip' || item.action === 'error') return;
    if ((titleCounts.get(item.title.toLowerCase()) || 0) > 1) {
      duplicateTitleCount += 1;
      item.warnings.push('Another imported event has the same title; player import matching may need date or venue context.');
    }
  });

  const summary = {
    rowCount: rows.length,
    candidateCount: items.length,
    skippedInactive,
    duplicateCount,
    createCount: items.filter(item => item.action === 'create').length,
    updateCount: items.filter(item => item.action === 'update').length,
    blockedCount: items.filter(item => item.action === 'blocked').length,
    errorCount: items.filter(item => item.action === 'error').length,
    warningCount: items.reduce((count, item) => count + item.warnings.length, 0),
  };

  if (skippedInactive > 0) warnings.push(`${skippedInactive} disabled or merged row${skippedInactive === 1 ? '' : 's'} skipped.`);
  if (duplicateCount > 0) warnings.push(`${duplicateCount} duplicate row${duplicateCount === 1 ? '' : 's'} skipped.`);
  if (duplicateTitleCount > 0) warnings.push(`${duplicateTitleCount} import row${duplicateTitleCount === 1 ? '' : 's'} share a title with another event.`);

  return { ok: true, ...summary, warnings, items };
}

function insertSegment(db, divisionId, segment) {
  db.prepare(`
    INSERT INTO tournament_segments
      (divisionId, name, stage, roundNumber, sortOrder, pointsToWin, winByTwo, maxSets, setsToWin, qualifierCount, pairingMap)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    divisionId,
    segment.name,
    segment.stage,
    segment.roundNumber,
    segment.sortOrder,
    segment.pointsToWin,
    segment.winByTwo ? 1 : 0,
    segment.maxSets,
    segment.setsToWin,
    segment.qualifierCount ?? null,
    segment.pairingMap ? JSON.stringify(segment.pairingMap) : null,
  );
}

function replaceSegments(db, divisionId, segments) {
  db.prepare('DELETE FROM tournament_segments WHERE divisionId = ?').run(divisionId);
  segments.forEach(segment => insertSegment(db, divisionId, segment));
}

function applyTournamentEventImport(db, tournamentId, csvText, options = {}) {
  const preview = buildTournamentEventImportPreview(db, tournamentId, csvText, options);
  if (!preview.ok) return preview;
  if (preview.errorCount > 0) {
    return { ...preview, ok: false, error: 'Fix import errors before applying.' };
  }

  const applied = { created: 0, updated: 0, skipped: 0, blocked: preview.blockedCount };
  const apply = db.transaction(() => {
    preview.items.forEach((item) => {
      if (item.action === 'blocked' || item.action === 'skip') {
        applied.skipped += 1;
        return;
      }
      const mapped = item.mapped;
      if (item.action === 'create') {
        const result = db.prepare(`
          INSERT INTO tournament_divisions
            (tournamentId, name, type, format, drawMethod, pointsToWin, winByTwo, maxSets, setsToWin, sortOrder,
             startsAt, venue, eventCost, maxEntrants, sourceImportCode, sourceThirdPartyCode, sourceEventTitle, sourceEventPayload, importedAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        `).run(
          tournamentId,
          mapped.name,
          mapped.type,
          mapped.format,
          mapped.drawMethod,
          mapped.pointsToWin,
          mapped.winByTwo ? 1 : 0,
          mapped.maxSets,
          mapped.setsToWin,
          mapped.sortOrder,
          mapped.startsAt,
          mapped.venue,
          mapped.eventCost,
          mapped.maxEntrants,
          mapped.sourceImportCode,
          mapped.sourceThirdPartyCode,
          mapped.sourceEventTitle,
          mapped.sourceEventPayload,
        );
        replaceSegments(db, result.lastInsertRowid, mapped.segments);
        applied.created += 1;
      } else if (item.action === 'update') {
        db.prepare(`
          UPDATE tournament_divisions
          SET name = ?,
              type = ?,
              format = ?,
              drawMethod = ?,
              pointsToWin = ?,
              winByTwo = ?,
              maxSets = ?,
              setsToWin = ?,
              sortOrder = ?,
              startsAt = ?,
              venue = ?,
              eventCost = ?,
              maxEntrants = ?,
              sourceImportCode = ?,
              sourceThirdPartyCode = ?,
              sourceEventTitle = ?,
              sourceEventPayload = ?,
              importedAt = datetime('now')
          WHERE id = ?
        `).run(
          mapped.name,
          mapped.type,
          mapped.format,
          mapped.drawMethod,
          mapped.pointsToWin,
          mapped.winByTwo ? 1 : 0,
          mapped.maxSets,
          mapped.setsToWin,
          mapped.sortOrder,
          mapped.startsAt,
          mapped.venue,
          mapped.eventCost,
          mapped.maxEntrants,
          mapped.sourceImportCode,
          mapped.sourceThirdPartyCode,
          mapped.sourceEventTitle,
          mapped.sourceEventPayload,
          item.existingDivisionId,
        );
        replaceSegments(db, item.existingDivisionId, mapped.segments);
        applied.updated += 1;
      }
    });
  });

  apply();
  return { ...preview, ok: true, applied };
}

module.exports = {
  parseCsv,
  parseScoreFormat,
  buildTournamentEventImportPreview,
  applyTournamentEventImport,
};
