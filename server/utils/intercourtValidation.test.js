const test = require('node:test');
const assert = require('node:assert/strict');
const { hasValidIntercourtSchedule, validateIntercourtCourts } = require('./intercourtValidation');

test('hasValidIntercourtSchedule accepts the canonical 5-player schedule', () => {
  assert.equal(hasValidIntercourtSchedule([
    { courtNumber: 1, matchupNumber: 1, team1: [1, 2], team2: [3, 4] },
    { courtNumber: 1, matchupNumber: 2, team1: [1, 3], team2: [4, 5] },
    { courtNumber: 1, matchupNumber: 3, team1: [1, 5], team2: [2, 3] },
    { courtNumber: 1, matchupNumber: 4, team1: [1, 4], team2: [2, 5] },
    { courtNumber: 1, matchupNumber: 5, team1: [2, 4], team2: [3, 5] },
  ]), true);
});

test('validateIntercourtCourts returns the physical court count', () => {
  const result = validateIntercourtCourts([
    { courtNumber: 1, matchupNumber: 1, team1: [1, 2], team2: [3, 4] },
    { courtNumber: 1, matchupNumber: 2, team1: [1, 3], team2: [2, 4] },
    { courtNumber: 1, matchupNumber: 3, team1: [1, 4], team2: [2, 3] },
    { courtNumber: 2, matchupNumber: 1, team1: [5, 6], team2: [7, 8] },
    { courtNumber: 2, matchupNumber: 2, team1: [5, 7], team2: [6, 8] },
    { courtNumber: 2, matchupNumber: 3, team1: [5, 8], team2: [6, 7] },
  ]);

  assert.equal(result.physicalCourtCount, 2);
});

test('validateIntercourtCourts rejects players reused across physical courts', () => {
  assert.throws(() => validateIntercourtCourts([
    { courtNumber: 1, matchupNumber: 1, team1: [1, 2], team2: [3, 4] },
    { courtNumber: 1, matchupNumber: 2, team1: [1, 3], team2: [2, 4] },
    { courtNumber: 1, matchupNumber: 3, team1: [1, 4], team2: [2, 3] },
    { courtNumber: 2, matchupNumber: 1, team1: [1, 5], team2: [6, 7] },
    { courtNumber: 2, matchupNumber: 2, team1: [1, 6], team2: [5, 7] },
    { courtNumber: 2, matchupNumber: 3, team1: [1, 7], team2: [5, 6] },
  ]), /one physical court/i);
});

test('validateIntercourtCourts rejects incomplete schedules', () => {
  assert.throws(() => validateIntercourtCourts([
    { courtNumber: 1, matchupNumber: 1, team1: [1, 2], team2: [3, 4] },
    { courtNumber: 1, matchupNumber: 2, team1: [1, 3], team2: [4, 5] },
    { courtNumber: 1, matchupNumber: 3, team1: [1, 5], team2: [2, 3] },
    { courtNumber: 1, matchupNumber: 4, team1: [1, 4], team2: [2, 5] },
  ]), /must include 5 sub-matchups/i);
});
