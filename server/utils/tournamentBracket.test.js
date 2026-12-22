const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildPoolAssignments,
  buildRoundRobinMatches,
  buildSingleElimFirstRound,
  generateDivisionSchedule,
  orderRegistrationsForDraw,
  sortRegistrationsForSeed,
} = require('./tournamentBracket');

function registration(id, seed = null, averageRating = 0) {
  return { id, seed, averageRating, createdAt: `2026-04-28 00:00:0${id}` };
}

test('seed ordering prefers manual seed then rating then creation order', () => {
  const sorted = sortRegistrationsForSeed([
    registration(1, null, 6),
    registration(2, 2, 1),
    registration(3, 1, 1),
    registration(4, null, 7),
  ]);
  assert.deepEqual(sorted.map((item) => item.id), [3, 2, 4, 1]);
});

test('random draw shuffles without considering seeds or ratings', () => {
  const ordered = orderRegistrationsForDraw(
    [
      registration(1, 1, 10),
      registration(2, 2, 9),
      registration(3, 3, 8),
      registration(4, 4, 7),
    ],
    'random',
    () => 0,
  );
  assert.deepEqual(ordered.map((item) => item.id), [2, 3, 4, 1]);
});

test('round robin creates every unique pairing once', () => {
  const matches = buildRoundRobinMatches([registration(1), registration(2), registration(3), registration(4)]);
  assert.equal(matches.length, 6);
  assert.deepEqual(matches.map((match) => [match.reg1Id, match.reg2Id]), [
    [1, 2],
    [1, 3],
    [1, 4],
    [2, 3],
    [2, 4],
    [3, 4],
  ]);
});

test('pool playoff uses snake seeding and pool round robins', () => {
  const schedule = generateDivisionSchedule(
    { format: 'pool_playoff', drawMethod: 'seeded' },
    Array.from({ length: 10 }, (_, index) => registration(index + 1, index + 1)),
  );
  assert.equal(schedule.pools.length, 2);
  assert.deepEqual(schedule.pools[0].registrations.map((item) => item.id), [1, 4, 5, 8, 9]);
  assert.deepEqual(schedule.pools[1].registrations.map((item) => item.id), [2, 3, 6, 7, 10]);
  assert.equal(schedule.matches.length, 20);
});

test('single elimination first round inserts byes for top seeds', () => {
  const matches = buildSingleElimFirstRound(
    Array.from({ length: 5 }, (_, index) => registration(index + 1, index + 1)),
  );
  assert.equal(matches.length, 4);
  assert.deepEqual(matches.map((match) => [match.reg1Id, match.reg2Id, match.isBye]), [
    [1, null, true],
    [2, null, true],
    [3, null, true],
    [4, 5, false],
  ]);
  assert.equal(matches.filter((match) => match.status === 'complete').length, 3);
});

test('generation rejects divisions with fewer than two confirmed teams', () => {
  assert.throws(
    () => generateDivisionSchedule({ format: 'round_robin' }, [registration(1)]),
    /At least two confirmed registrations/,
  );
});
