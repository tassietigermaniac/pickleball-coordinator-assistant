const assert = require('node:assert/strict');
const test = require('node:test');
const {
  parseCsv,
  parseScoreFormat,
} = require('./tournamentEventImport');

test('parseCsv handles quoted commas and escaped quotes', () => {
  const parsed = parseCsv('Title,Venue\n"Mens, Doubles","Court ""A"""\n');
  assert.deepEqual(parsed.headers, ['Title', 'Venue']);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].Title, 'Mens, Doubles');
  assert.equal(parsed.rows[0].Venue, 'Court "A"');
});

test('parseCsv accepts copied spreadsheet tab-delimited event rows', () => {
  const parsed = parseCsv('Title\tFormatTitle\tBracketTitle\tDateOfActivity\tScoreFormat_RR\nMens Doubles\tDoubles\tRound-Robin\tFeb  7 2026  8:00 AM\t1 game to 15 win by 2\n');
  assert.deepEqual(parsed.headers, ['Title', 'FormatTitle', 'BracketTitle', 'DateOfActivity', 'ScoreFormat_RR']);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].Title, 'Mens Doubles');
  assert.equal(parsed.rows[0].ScoreFormat_RR, '1 game to 15 win by 2');
});

test('parseScoreFormat parses single game win by two', () => {
  assert.deepEqual(parseScoreFormat('1 game to 15 win by 2'), {
    pointsToWin: 15,
    winByTwo: true,
    maxSets: 1,
    setsToWin: 1,
    source: '1 game to 15 win by 2',
    defaulted: false,
  });
});

test('parseScoreFormat parses best-of-three formats', () => {
  assert.deepEqual(parseScoreFormat('2 out of 3; All games to 11 win by 2'), {
    pointsToWin: 11,
    winByTwo: true,
    maxSets: 3,
    setsToWin: 2,
    source: '2 out of 3; All games to 11 win by 2',
    defaulted: false,
  });
});
