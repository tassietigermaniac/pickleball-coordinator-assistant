const INTERCOURT_SCHEDULES = {
  4: [
    [[0, 1], [2, 3]],
    [[0, 2], [1, 3]],
    [[0, 3], [1, 2]],
  ],
  5: [
    [[0, 1], [2, 3]],
    [[0, 2], [3, 4]],
    [[0, 4], [1, 2]],
    [[0, 3], [1, 4]],
    [[1, 3], [2, 4]],
  ],
  6: [
    [[0, 1], [2, 3]],
    [[0, 2], [4, 5]],
    [[0, 3], [1, 4]],
    [[0, 4], [1, 5]],
    [[0, 5], [2, 4]],
    [[1, 2], [3, 5]],
    [[1, 3], [2, 5]],
    [[3, 4], [0, 1]],
  ],
};

function sortNumbers(values) {
  return [...values].sort((a, b) => a - b);
}

function teamKey(team) {
  return sortNumbers(team).join('_');
}

function matchupKey(team1, team2) {
  const [left, right] = [teamKey(team1), teamKey(team2)].sort();
  return `${left}|${right}`;
}

function buildExpectedIntercourtSignature(orderedPlayerIds, schedule) {
  return schedule
    .map(([team1, team2]) => matchupKey(
      [orderedPlayerIds[team1[0]], orderedPlayerIds[team1[1]]],
      [orderedPlayerIds[team2[0]], orderedPlayerIds[team2[1]]],
    ))
    .sort()
    .join(',');
}

function permutations(values) {
  if (values.length <= 1) return [values];
  const result = [];
  for (let i = 0; i < values.length; i += 1) {
    const current = values[i];
    const rest = [...values.slice(0, i), ...values.slice(i + 1)];
    for (const tail of permutations(rest)) {
      result.push([current, ...tail]);
    }
  }
  return result;
}

function hasValidIntercourtSchedule(group) {
  const groupPlayerIds = sortNumbers(new Set(group.flatMap((court) => [...court.team1, ...court.team2])));
  const schedule = INTERCOURT_SCHEDULES[groupPlayerIds.length];
  if (!schedule || group.length !== schedule.length) return false;
  const actualSignature = group
    .map((court) => matchupKey(court.team1, court.team2))
    .sort()
    .join(',');
  return permutations(groupPlayerIds)
    .some((orderedPlayerIds) => buildExpectedIntercourtSignature(orderedPlayerIds, schedule) === actualSignature);
}

function validateIntercourtCourts(courts) {
  const keys = courts.map((court) => `${court.courtNumber}_${court.matchupNumber}`);
  if (new Set(keys).size !== keys.length) {
    throw new Error('Intercourt court (courtNumber, matchupNumber) pairs must be unique.');
  }

  const playerCourtNumbers = new Map();
  const byCourtNumber = new Map();

  for (const court of courts) {
    const rowIds = [...court.team1, ...court.team2];
    if (new Set(rowIds).size !== 4) {
      throw new Error(`Sub-match on court ${court.courtNumber} matchup ${court.matchupNumber} must have 4 distinct players.`);
    }
    for (const playerId of rowIds) {
      const existingCourtNumber = playerCourtNumbers.get(playerId);
      if (existingCourtNumber != null && existingCourtNumber !== court.courtNumber) {
        throw new Error('An Intercourt player can only belong to one physical court in a live round.');
      }
      playerCourtNumbers.set(playerId, court.courtNumber);
    }
    byCourtNumber.set(court.courtNumber, [...(byCourtNumber.get(court.courtNumber) ?? []), court]);
  }

  for (const [courtNum, group] of byCourtNumber) {
    const groupPlayerIds = new Set(group.flatMap((court) => [...court.team1, ...court.team2]));
    const schedule = INTERCOURT_SCHEDULES[groupPlayerIds.size];
    if (!schedule) {
      throw new Error(`Court ${courtNum} must have a group of 4, 5, or 6 players.`);
    }
    if (group.length !== schedule.length) {
      throw new Error(`Court ${courtNum} must include ${schedule.length} sub-matchups for a ${groupPlayerIds.size}-player Intercourt group.`);
    }
    const matchupNumbers = sortNumbers(group.map((court) => court.matchupNumber));
    const expectedMatchupNumbers = Array.from({ length: group.length }, (_, idx) => idx + 1);
    if (matchupNumbers.some((value, idx) => value !== expectedMatchupNumbers[idx])) {
      throw new Error(`Court ${courtNum} must use consecutive matchup numbers from 1 to ${group.length}.`);
    }
    if (!hasValidIntercourtSchedule(group)) {
      throw new Error(`Court ${courtNum} does not match a valid Intercourt schedule for ${groupPlayerIds.size} players.`);
    }
  }

  return { physicalCourtCount: byCourtNumber.size };
}

module.exports = {
  INTERCOURT_SCHEDULES,
  hasValidIntercourtSchedule,
  validateIntercourtCourts,
};
