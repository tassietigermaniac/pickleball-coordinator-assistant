#!/usr/bin/env node
// scripts/simulate-rounds.js
//
// Simulates 10 rounds per game type against the staging server and writes
// results to output/round-simulation-YYYY-MM-DD.xlsx
//
// Usage:  node scripts/simulate-rounds.js
// Env:    SIM_BASE          (default: http://localhost:3002)
//         ADMIN_PASSWORD    (required: the staging admin password; no default)
//         SIM_ROUNDS        (default: 10)

'use strict';

const path = require('path');
const fs   = require('fs');

let XLSX;
try { XLSX = require('xlsx'); }
catch { console.error('Run: npm install --save-dev xlsx'); process.exit(1); }

const {
  generateSkillMatchups,
  generateVarietyMatchups,
  generateDevelopmentMatchups,
  generateRatingMatchups,
  generateIntercourtMatchups,
  buildFreqMap,
} = require('../server/utils/matchups');

const BASE       = process.env.SIM_BASE       || 'http://localhost:3002';
const ADMIN_PASS = process.env.ADMIN_PASSWORD;
if (!ADMIN_PASS) {
  console.error('Set ADMIN_PASSWORD to the staging admin password before running the simulation.');
  process.exit(1);
}
const NUM_ROUNDS = Number(process.env.SIM_ROUNDS) || 10;
const NUM_COURTS = 4;
const OUTPUT_DIR = path.join(__dirname, '..', 'output');

// ── Players (17 = 4 courts of 4 + 1 rotating sit-out) ────────────────────────

const PLAYER_DEFS = [
  { name: 'Ace',    rating: 9.5 },
  { name: 'Blair',  rating: 8.5 },
  { name: 'Casey',  rating: 7.8 },
  { name: 'Drew',   rating: 7.2 },
  { name: 'Ellis',  rating: 6.8 },
  { name: 'Finley', rating: 6.3 },
  { name: 'Gray',   rating: 5.9 },
  { name: 'Harper', rating: 5.5 },
  { name: 'Ira',    rating: 5.1 },
  { name: 'Jesse',  rating: 4.7 },
  { name: 'Kay',    rating: 4.3 },
  { name: 'Lee',    rating: 3.9 },
  { name: 'Morgan', rating: 3.5 },
  { name: 'Noel',   rating: 3.1 },
  { name: 'Oakley', rating: 2.7 },
  { name: 'Peyton', rating: 2.3 },
  { name: 'Quinn',  rating: 4.9 }, // mid-pack extra — drives sit-out rotation
];

// ── HTTP helpers ──────────────────────────────────────────────────────────────

async function login(username, password) {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const body = await r.json();
  if (!r.ok) throw new Error(`Login failed: ${body.error}`);
  return body.token;
}

function authHeaders(token, clubId) {
  const h = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
  if (clubId) h['X-Club-Id'] = String(clubId);
  return h;
}

async function apiPost(url, body, token, clubId) {
  const r = await fetch(`${BASE}${url}`, {
    method: 'POST', headers: authHeaders(token, clubId), body: JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(`POST ${url} → ${r.status}: ${data.error ?? JSON.stringify(data)}`);
  return data;
}

async function apiPut(url, body, token, clubId) {
  const r = await fetch(`${BASE}${url}`, {
    method: 'PUT', headers: authHeaders(token, clubId), body: JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(`PUT ${url} → ${r.status}: ${data.error ?? JSON.stringify(data)}`);
  return data;
}

async function apiGet(url, token, clubId) {
  const r = await fetch(`${BASE}${url}`, { headers: authHeaders(token, clubId) });
  const data = await r.json();
  if (!r.ok) throw new Error(`GET ${url} → ${r.status}: ${data.error ?? JSON.stringify(data)}`);
  return data;
}

async function apiDelete(url, token, clubId) {
  const r = await fetch(`${BASE}${url}`, { method: 'DELETE', headers: authHeaders(token, clubId) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`DELETE ${url} → ${r.status}: ${data.error ?? JSON.stringify(data)}`);
  return data;
}

// ── Setup — create a fresh club + players for the simulation ─────────────────

async function setup(adminToken) {
  const tag  = Date.now();
  const club = await apiPost('/api/clubs', { name: `Sim Club ${tag}` }, adminToken);
  const clubId = club.id;

  const players = [];
  for (const def of PLAYER_DEFS) {
    const p = await apiPost('/api/players', { name: `${def.name}_${tag}`, rating: def.rating }, adminToken, clubId);
    players.push({ id: p.id, name: def.name, rating: def.rating });
  }

  return { clubId, players };
}

async function teardown(adminToken, clubId) {
  await apiDelete(`/api/clubs/${clubId}`, adminToken).catch(() => {});
}

// Re-fetch current ratings for all our players (Elo drifts across rounds)
async function refreshRatings(adminToken, clubId, players) {
  const all = await apiGet('/api/players', adminToken, clubId);
  const ratingMap = new Map(all.map((p) => [p.id, p.rating]));
  return players.map((p) => ({ ...p, rating: ratingMap.get(p.id) ?? p.rating }));
}

// ── Score simulation ──────────────────────────────────────────────────────────

// Higher-rated team wins 62% of the time; winner always reaches 11, loser 5–9.
function simulateScore(team1, team2) {
  const t1Avg = (team1[0].rating + team1[1].rating) / 2;
  const t2Avg = (team2[0].rating + team2[1].rating) / 2;
  const t1Wins = Math.random() < (t1Avg >= t2Avg ? 0.62 : 0.38);
  const loser  = Math.floor(Math.random() * 5) + 5; // 5–9
  return t1Wins
    ? { team1Score: 11, team2Score: loser, winner: 1 }
    : { team1Score: loser, team2Score: 11, winner: 2 };
}

// Record a single match via the API
async function recordMatch(adminToken, clubId, sessionId, court, score, gameType) {
  return apiPost('/api/matches', {
    team1: court.team1.map((p) => ({ playerId: p.id })),
    team2: court.team2.map((p) => ({ playerId: p.id })),
    team1Score: score.team1Score,
    team2Score: score.team2Score,
    sessionId,
    courtNumber: court.courtNumber,
    isRanked: true,
    gameType,
  }, adminToken, clubId);
}

// ── Opponent frequency tracking (mirrors server's loadOpponentFrequencies) ───

// Key format matches buildFreqMap: "smallerId_largerId"
function freqKey(a, b) {
  return a.id < b.id ? `${a.id}_${b.id}` : `${b.id}_${a.id}`;
}

function updateFreqMap(freqMap, courts) {
  for (const court of courts) {
    const all = [...court.team1, ...court.team2];
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const k = freqKey(all[i], all[j]);
        freqMap.set(k, (freqMap.get(k) ?? 0) + 1);
      }
    }
  }
}

// ── Note generation ───────────────────────────────────────────────────────────

function avg(ratings) { return ratings.reduce((a, b) => a + b, 0) / ratings.length; }
function fmt(n) { return n.toFixed(2); }
function fmtP(p) { return `${p.name}(${p.rating.toFixed(1)})`; }

function skillNote(court) {
  const t1 = avg(court.team1.map((p) => p.rating));
  const t2 = avg(court.team2.map((p) => p.rating));
  const diff = Math.abs(t1 - t2);
  const quality = diff < 0.3 ? '✓ Well balanced' : diff < 0.7 ? 'Acceptable balance' : '⚠ Notable imbalance';
  return `Skill-balanced. T1 avg ${fmt(t1)} vs T2 avg ${fmt(t2)} — diff ${fmt(diff)}. ${quality}. ` +
    `Snake-draft distributed players by rating; chose team split minimising cross-team rating gap.`;
}

function varietyNote(court, freqMap, roundNum) {
  const t1 = avg(court.team1.map((p) => p.rating));
  const t2 = avg(court.team2.map((p) => p.rating));

  const opponentPairs = [
    [court.team1[0], court.team2[0]], [court.team1[0], court.team2[1]],
    [court.team1[1], court.team2[0]], [court.team1[1], court.team2[1]],
  ];
  const opponentRepeats = opponentPairs.map(([a, b]) => freqMap.get(freqKey(a, b)) ?? 0);
  const totalOpRepeats = opponentRepeats.reduce((s, r) => s + r, 0);

  const partnerRepeat1 = freqMap.get(freqKey(court.team1[0], court.team1[1])) ?? 0;
  const partnerRepeat2 = freqMap.get(freqKey(court.team2[0], court.team2[1])) ?? 0;
  const totalPartnerRepeats = partnerRepeat1 + partnerRepeat2;

  const encounterDesc = roundNum === 1
    ? 'Round 1 — all pairings are fresh (no prior history)'
    : totalOpRepeats === 0
      ? 'Zero opponent repeats — completely fresh matchup'
      : `${totalOpRepeats} total prior opponent encounters; ${totalPartnerRepeats} partner repeats`;

  return `Variety. ${encounterDesc}. T1 avg ${fmt(t1)} vs T2 avg ${fmt(t2)} (diff ${fmt(Math.abs(t1 - t2))}). ` +
    `Algorithm: 120 random shuffles scored by repeat-encounter count; lowest score wins. ` +
    `Team split chosen to minimise same-team partner repeats, then minimise rating diff.`;
}

function developmentNote(court, skillGap, balanceMode) {
  const t1Spread = Math.abs(court.team1[0].rating - court.team1[1].rating);
  const t2Spread = Math.abs(court.team2[0].rating - court.team2[1].rating);
  const t1 = avg(court.team1.map((p) => p.rating));
  const t2 = avg(court.team2.map((p) => p.rating));
  const high1 = court.team1[0].rating >= court.team1[1].rating ? court.team1[0] : court.team1[1];
  const high2 = court.team2[0].rating >= court.team2[1].rating ? court.team2[0] : court.team2[1];
  return `Development mix (gap ≤${skillGap}, balance: ${balanceMode}). ` +
    `T1: ${fmtP(high1)} + partner — within-team spread ${fmt(t1Spread)}. ` +
    `T2: ${fmtP(high2)} + partner — within-team spread ${fmt(t2Spread)}. ` +
    `Cross-team diff ${fmt(Math.abs(t1 - t2))}. ` +
    `Algorithm: anchor each group on the highest-rated player, pull partners within skill gap; ` +
    `choose team split to maximise within-team spread while balancing cross-team totals.`;
}

function ratingNote(court, sortedAll) {
  const rankOf = (p) => sortedAll.findIndex((sp) => sp.id === p.id) + 1;
  const t1r = court.team1.map(rankOf);
  const t2r = court.team2.map(rankOf);
  const band = [Math.min(...t1r, ...t2r), Math.max(...t1r, ...t2r)];
  return `Rating order. Players ranked #${band[0]}–#${band[1]} overall. ` +
    `T1: #${t1r.join(', #')} (${court.team1.map((p) => p.rating.toFixed(1)).join(', ')}). ` +
    `T2: #${t2r.join(', #')} (${court.team2.map((p) => p.rating.toFixed(1)).join(', ')}). ` +
    `Algorithm: players sorted by rating → split into bands of 4 per court → teams randomised within each band.`;
}

function intercourtNote(court, groupSize, groupingMode, freqMap) {
  const totalMatchups = groupSize === 4 ? 3 : groupSize === 5 ? 5 : 8;
  const t1 = avg(court.team1.map((p) => p.rating));
  const t2 = avg(court.team2.map((p) => p.rating));
  const opRepeats = [
    [court.team1[0], court.team2[0]], [court.team1[0], court.team2[1]],
    [court.team1[1], court.team2[0]], [court.team1[1], court.team2[1]],
  ].reduce((s, [a, b]) => s + (freqMap.get(freqKey(a, b)) ?? 0), 0);
  return `Intercourt (${groupSize}-player group, ${groupingMode}). ` +
    `Matchup ${court.matchupNumber ?? '?'}/${totalMatchups} on Court ${court.courtNumber}. ` +
    `T1 avg ${fmt(t1)} vs T2 avg ${fmt(t2)} (diff ${fmt(Math.abs(t1 - t2))}). ` +
    `Prior encounters in this pairing: ${opRepeats}. ` +
    `Matchups ordered within the group to front-load fresher pairings.`;
}

function kotcNote(court, roundNum) {
  if (roundNum === 1) {
    return `Round 1 — initial seeding by skill (same algorithm as Skill mode). ` +
      `Court ${court.courtNumber} is ${court.courtNumber === 1 ? 'the TOP (king) court — highest-rated players' : court.courtNumber === NUM_COURTS ? 'the BOTTOM court — lowest-rated players' : `a middle court`}.`;
  }
  const moveDesc = court.courtNumber === 1
    ? `Court 1 winners retained (kings) face Court 2 winners (challengers moving up)`
    : court.courtNumber === NUM_COURTS
      ? `Court ${NUM_COURTS - 1} losers relegated down face Court ${NUM_COURTS} losers (both stayed at bottom)`
      : `Court ${court.courtNumber - 1} losers (relegated down) face Court ${court.courtNumber + 1} winners (promoted up)`;
  return `Round ${roundNum} — KoTC movement. ${moveDesc}. ` +
    `T1 avg ${fmt(avg(court.team1.map((p) => p.rating)))} vs T2 avg ${fmt(avg(court.team2.map((p) => p.rating)))}.`;
}

// ── Row builder ───────────────────────────────────────────────────────────────

function makeRow(roundNum, court, score, note, sitOutNames) {
  const t1Avg = avg(court.team1.map((p) => p.rating));
  const t2Avg = avg(court.team2.map((p) => p.rating));
  const winnerTeam = score.winner === 1 ? court.team1 : court.team2;
  return {
    Round:             roundNum,
    Court:             court.courtNumber,
    Matchup:           court.matchupNumber ?? 1,
    'Team 1':          court.team1.map(fmtP).join(' / '),
    'T1 Avg Rating':   fmt(t1Avg),
    'Team 2':          court.team2.map(fmtP).join(' / '),
    'T2 Avg Rating':   fmt(t2Avg),
    'Balance (diff)':  fmt(Math.abs(t1Avg - t2Avg)),
    Score:             `${score.team1Score} – ${score.team2Score}`,
    Winner:            winnerTeam.map((p) => p.name).join(' / '),
    'Sit-Outs':        sitOutNames || '—',
    'Generation Note': note,
  };
}

// ── Per-game-type simulators ──────────────────────────────────────────────────

async function simulateSkill(players, sessionId, adminToken, clubId) {
  const rows = [];
  let current = [...players];
  const sitOutCounts = {};

  for (let r = 1; r <= NUM_ROUNDS; r++) {
    const { courts, sittingOut } = generateSkillMatchups(current, sitOutCounts, NUM_COURTS);
    const sitNames = sittingOut.map((p) => fmtP(p)).join(', ') || '—';
    const scores = [];
    for (const court of courts) {
      const score = simulateScore(court.team1, court.team2);
      scores.push(score);
      await recordMatch(adminToken, clubId, sessionId, court, score, 'skill');
      rows.push(makeRow(r, court, score, skillNote(court), sitNames));
    }
    for (const p of sittingOut) sitOutCounts[p.id] = (sitOutCounts[p.id] ?? 0) + 1;
    current = await refreshRatings(adminToken, clubId, current);
  }
  return rows;
}

async function simulateVariety(players, sessionId, adminToken, clubId) {
  const rows = [];
  let current = [...players];
  const sitOutCounts = {};
  const freqMap = new Map();

  for (let r = 1; r <= NUM_ROUNDS; r++) {
    const { courts, sittingOut } = generateVarietyMatchups(current, sitOutCounts, freqMap, NUM_COURTS);
    const sitNames = sittingOut.map(fmtP).join(', ') || '—';
    for (const court of courts) {
      const score = simulateScore(court.team1, court.team2);
      await recordMatch(adminToken, clubId, sessionId, court, score, 'variety');
      rows.push(makeRow(r, court, score, varietyNote(court, freqMap, r), sitNames));
    }
    updateFreqMap(freqMap, courts);
    for (const p of sittingOut) sitOutCounts[p.id] = (sitOutCounts[p.id] ?? 0) + 1;
    current = await refreshRatings(adminToken, clubId, current);
  }
  return rows;
}

async function simulateDevelopment(players, sessionId, adminToken, clubId) {
  const rows = [];
  let current = [...players];
  const sitOutCounts = {};
  const SKILL_GAP = 4.0;
  const BALANCE_MODE = 'balanced';

  for (let r = 1; r <= NUM_ROUNDS; r++) {
    const { courts, sittingOut } = generateDevelopmentMatchups(current, sitOutCounts, SKILL_GAP, BALANCE_MODE, NUM_COURTS);
    const sitNames = sittingOut.map(fmtP).join(', ') || '—';
    for (const court of courts) {
      const score = simulateScore(court.team1, court.team2);
      await recordMatch(adminToken, clubId, sessionId, court, score, 'development');
      rows.push(makeRow(r, court, score, developmentNote(court, SKILL_GAP, BALANCE_MODE), sitNames));
    }
    for (const p of sittingOut) sitOutCounts[p.id] = (sitOutCounts[p.id] ?? 0) + 1;
    current = await refreshRatings(adminToken, clubId, current);
  }
  return rows;
}

async function simulateRating(players, sessionId, adminToken, clubId) {
  const rows = [];
  let current = [...players];
  const sitOutCounts = {};

  for (let r = 1; r <= NUM_ROUNDS; r++) {
    const sortedAll = [...current].sort((a, b) => b.rating - a.rating || a.name.localeCompare(b.name));
    const { courts, sittingOut } = generateRatingMatchups(current, sitOutCounts, NUM_COURTS);
    const sitNames = sittingOut.map(fmtP).join(', ') || '—';
    for (const court of courts) {
      const score = simulateScore(court.team1, court.team2);
      await recordMatch(adminToken, clubId, sessionId, court, score, 'rating');
      rows.push(makeRow(r, court, score, ratingNote(court, sortedAll), sitNames));
    }
    for (const p of sittingOut) sitOutCounts[p.id] = (sitOutCounts[p.id] ?? 0) + 1;
    current = await refreshRatings(adminToken, clubId, current);
  }
  return rows;
}

async function simulateIntercourt(players, sessionId, adminToken, clubId) {
  const rows = [];
  let current = [...players];
  const sitOutCounts = {};
  const freqMap = new Map();
  const GROUP_SIZE = 4;
  const GROUPING_MODE = 'random';

  for (let r = 1; r <= NUM_ROUNDS; r++) {
    const { courts, sittingOut } = generateIntercourtMatchups(
      current, sitOutCounts, freqMap, GROUPING_MODE, GROUP_SIZE, NUM_COURTS,
    );
    const sitNames = sittingOut.map(fmtP).join(', ') || '—';
    for (const court of courts) {
      const score = simulateScore(court.team1, court.team2);
      await recordMatch(adminToken, clubId, sessionId, court, score, 'intercourt');
      rows.push(makeRow(r, court, score, intercourtNote(court, GROUP_SIZE, GROUPING_MODE, freqMap), sitNames));
    }
    updateFreqMap(freqMap, courts);
    for (const p of sittingOut) sitOutCounts[p.id] = (sitOutCounts[p.id] ?? 0) + 1;
    current = await refreshRatings(adminToken, clubId, current);
  }
  return rows;
}

// KoTC: server just records matches; court-movement logic lives here.
function kotcInitialCourts(players) {
  // Seed round 1 with skill-balanced assignment then group by court
  const { courts } = generateSkillMatchups(players, {}, NUM_COURTS);
  return courts;
}

function applyKotcMovement(courts, scores) {
  // results[i]: { courtNumber, winners, losers }
  const results = courts.map((c, i) => ({
    courtNumber: c.courtNumber,
    winners: scores[i].winner === 1 ? c.team1 : c.team2,
    losers:  scores[i].winner === 1 ? c.team2 : c.team1,
  })).sort((a, b) => a.courtNumber - b.courtNumber);

  const n = results.length;
  return results.map((_, c) => {
    const team1 = c === 0          ? results[0].winners     : results[c - 1].losers;
    const team2 = c === 0          ? results[1].winners
                : c === n - 1      ? results[c].losers
                :                    results[c + 1].winners;
    return { team1, team2, courtNumber: c + 1 };
  });
}

async function simulateKotc(players, sessionId, adminToken, clubId) {
  const rows = [];
  let current = [...players];
  let courts = kotcInitialCourts(current);

  for (let r = 1; r <= NUM_ROUNDS; r++) {
    // Re-attach current ratings to the court player objects
    const ratingMap = new Map(current.map((p) => [p.id, p.rating]));
    courts = courts.map((c) => ({
      ...c,
      team1: c.team1.map((p) => ({ ...p, rating: ratingMap.get(p.id) ?? p.rating })),
      team2: c.team2.map((p) => ({ ...p, rating: ratingMap.get(p.id) ?? p.rating })),
    }));

    const scores = [];
    for (const court of courts) {
      const score = simulateScore(court.team1, court.team2);
      scores.push(score);
      await recordMatch(adminToken, clubId, sessionId, court, score, 'kotc');
      rows.push(makeRow(r, court, score, kotcNote(court, r), '—'));
    }
    courts = applyKotcMovement(courts, scores);
    current = await refreshRatings(adminToken, clubId, current);
  }
  return rows;
}

// ── README sheet data ─────────────────────────────────────────────────────────

function buildReadmeRows() {
  const date = new Date().toISOString().replace('T', ' ').substring(0, 19);
  return [
    ['Pickleball Matchup Algorithm Simulation', ''],
    [`Generated: ${date}`, ''],
    [`Config: ${PLAYER_DEFS.length} players · ${NUM_COURTS} courts · ${NUM_ROUNDS} rounds per game type`, ''],
    ['Server:', BASE],
    ['', ''],
    ['─── COLUMN GUIDE ───', ''],
    ['Round',            'Round number within the game type simulation (1–N)'],
    ['Court',            'Physical court number (1 = highest-rated, N = lowest)'],
    ['Matchup',          'Matchup number within a court group (Intercourt only; 1 for all others)'],
    ['Team 1',           'Player names and their Elo rating at time of round generation'],
    ['T1 Avg Rating',    'Average rating of Team 1'],
    ['Team 2',           'Player names and their Elo rating at time of round generation'],
    ['T2 Avg Rating',    'Average rating of Team 2'],
    ['Balance (diff)',   '|T1 Avg − T2 Avg| — lower means more evenly matched teams'],
    ['Score',            'Simulated result (winner always reaches 11; loser scores 5–9 randomly)'],
    ['Winner',           'Names of the winning team\'s players'],
    ['Sit-Outs',         'Players sitting out this round (same across all courts in a round)'],
    ['Generation Note',  'Why this matchup was generated — based on algorithm logic and prior history'],
    ['', ''],
    ['─── GAME MODE ALGORITHMS ───', ''],
    ['', ''],
    ['SKILL (Balanced)', ''],
    ['Goal',
      'Minimise the rating difference between the two teams on every court, giving the most competitive matches possible.'],
    ['How sit-outs work',
      'Players with the highest accumulated sit-out counts sit out first. Ties broken by lowest rating (lower-rated players sit out if tied).'],
    ['Algorithm step-by-step',
      '1. Determine how many players must sit out: total_players − courts × 4.\n' +
      '2. Sit out the players with the most accumulated sit-outs.\n' +
      '3. Sort remaining players by rating descending.\n' +
      '4. Distribute to courts using a snake-draft: players fill courts in order, reversing direction each "row" of 4.\n' +
      '   Example (4 courts): P1→C1, P2→C2, P3→C3, P4→C4, P5→C4, P6→C3, P7→C2, P8→C1, P9→C1...\n' +
      '   This ensures each court gets one top-end and one bottom-end player from its band.\n' +
      '5. For each 4-player group, evaluate all 3 possible 2v2 splits and pick the one with the smallest\n' +
      '   absolute difference between team average ratings.\n' +
      'Result: Higher-rated players are placed on lower-numbered courts. Teams within each court are balanced.'],
    ['What to look for in the sheet',
      'Watch the "Balance (diff)" column — Skill mode should produce the lowest average diff of any mode.\n' +
      'Notice that as Elo ratings drift (higher-rated players winning more often), the balance may shift.'],
    ['', ''],
    ['VARIETY (Max Variety)', ''],
    ['Goal',
      'Minimise repeated encounters across a session. Players should face different opponents and partners every round.'],
    ['How sit-outs work', 'Same as Skill — highest sit-out count sits out first.'],
    ['Algorithm step-by-step',
      '1. Sit out players with highest accumulated sit-out counts.\n' +
      '2. Build a frequency map of all player pairs that have shared a court (as partners or opponents).\n' +
      '3. Run 120 random shuffles of the remaining players, dividing them into groups of 4 for each court.\n' +
      '4. Score each shuffle by the total "repeat encounter" count for every pair within every group.\n' +
      '   (A "repeat encounter" is any two players who have shared a match before, regardless of team.)\n' +
      '5. Keep the shuffle with the lowest total score.\n' +
      '6. For each 4-player group, choose the team split that:\n' +
      '   a) First minimises repeat PARTNER pairings (people who have been on the same team before)\n' +
      '   b) Then, as a tiebreaker, minimises the rating difference between teams\n' +
      'Result: Players are paired with people they have not yet played with, making each round feel fresh.\n' +
      'Balance is a secondary concern — expect slightly higher "Balance (diff)" values than Skill mode.'],
    ['What to look for in the sheet',
      'Round 1 notes should say "all-new pairings." Later rounds should show increasing encounter counts.\n' +
      'With 17 players, by round 5 you should see some repeats appearing. The algorithm minimises them,\n' +
      'but cannot eliminate them entirely once everyone has played most combinations.'],
    ['', ''],
    ['DEVELOPMENT (Development Mix)', ''],
    ['Goal',
      'Mix skill levels within each team so that higher-rated players mentor lower-rated ones.\n' +
      'Each team has one stronger and one weaker player, but the two teams are balanced so matches are still competitive.'],
    ['How sit-outs work', 'Same as Skill — highest sit-out count sits out first.'],
    ['Algorithm step-by-step',
      '1. Sit out players with highest accumulated sit-out counts.\n' +
      '2. Sort players by rating descending.\n' +
      '3. For each court (in descending rating order), take the highest remaining player as the "anchor."\n' +
      '   Pull the next three players whose rating is within maxSkillGap of the anchor.\n' +
      '   If fewer than three players are within the gap, fall back to the nearest available players.\n' +
      '4. For each 4-player group, evaluate all 3 possible 2v2 splits:\n' +
      '   Score = (rating balance penalty) − (within-team spread bonus).\n' +
      '   In "balanced" mode: heavily penalise large differences in TEAM TOTALS (cross-team balance).\n' +
      '   In "random" mode: ignore cross-team balance, just maximise within-team skill spread.\n' +
      '5. Choose the split with the lowest score.\n' +
      'Result: Each team has one higher-rated and one lower-rated player (maximised within-team spread)\n' +
      'and the two teams have similar combined ratings (minimised cross-team difference).'],
    ['What to look for in the sheet',
      '"Within-team spread" in the Generation Note shows how mixed each team is — higher spread means\n' +
      'more developmental pairing. "Cross-team diff" should stay low despite the mixing.\n' +
      'Compare to Skill mode: average Balance should be similar, but individual spreads much higher.'],
    ['', ''],
    ['RATING ORDER', ''],
    ['Goal',
      'Replicate a structured ladder/tournament experience where players compete directly against\n' +
      'others at their rating level. No mixing of rating tiers across courts.'],
    ['How sit-outs work',
      'In "auto" mode: random fair selection among players with the highest sit-out counts\n' +
      '(randomised so the same player does not always sit out).\n' +
      'In "manual" mode: the organiser explicitly selects who sits out each round.'],
    ['Algorithm step-by-step',
      '1. Sort all players by rating descending.\n' +
      '2. Divide into consecutive bands of 4: [#1–#4] play on Court 1, [#5–#8] on Court 2, etc.\n' +
      '3. Within each 4-player band, randomly shuffle the four players into two teams of two.\n' +
      '   (Randomisation within the band means different partner combinations each round.)\n' +
      '4. Select sit-outs fairly using random weighted selection within the highest sit-out-count tier.\n' +
      'Result: The strongest players are always on Court 1. No mixing of tiers. Unlike Skill mode,\n' +
      'Court 1 vs Court 2 players never face each other — Rating mode is a strict ladder.'],
    ['What to look for in the sheet',
      'Court 1 should always have the 4 highest-rated players (check names vs. initial ratings).\n' +
      'Watch how Elo drifts affect court assignment over 10 rounds — strong players on Court 1\n' +
      'keep winning and their ratings diverge further from lower courts.'],
    ['', ''],
    ['INTERCOURT BATTLE', ''],
    ['Goal',
      'Every player in a court group plays every possible 2v2 combination within that group.\n' +
      'Maximises matchups per session — each physical court hosts multiple matches per "round."'],
    ['How sit-outs work', 'Same as Skill — highest sit-out count sits out first.'],
    ['Algorithm step-by-step',
      '1. Sit out players with highest accumulated sit-out counts.\n' +
      '2. Divide players into groups of groupSize (4, 5, or 6) per court:\n' +
      '   RANDOM grouping: run 80 random shuffles, pick grouping that minimises prior encounters within groups.\n' +
      '   SKILLED grouping: also adds a penalty for groups whose average rating deviates from the overall average\n' +
      '   (tries to make each court group equally skilled, not just randomised).\n' +
      '3. For each group, generate all possible matchup pairings:\n' +
      '   4-player group → 3 matchups (the only 3 ways to split 4 players into 2v2)\n' +
      '   5-player group → 5 matchups (a balanced schedule where each player plays 4 matches)\n' +
      '   6-player group → 8 matchups\n' +
      '4. Sort matchups within each group to front-load the pairs with fewest prior encounters\n' +
      '   (freshest pairings play first, most-repeated pairings play last).\n' +
      'Result: By the end of a session, every player has faced every other player in their court group.\n' +
      'This gives the most complete competitive picture of relative skill within each group.'],
    ['What to look for in the sheet',
      'For a 4-player group: Matchup 1/3, 2/3, and 3/3 cover all three 2v2 splits.\n' +
      'Generation Notes should show prior encounter counts increasing across rounds.\n' +
      'Notice that with "random" grouping the same players may be grouped together across rounds —\n' +
      'switch to "skilled" grouping (change GROUPING_MODE in the script) to see group redistribution.'],
    ['', ''],
    ['KING OF THE COURT (KoTC)', ''],
    ['Goal',
      'Winners advance to higher courts; consistent winners "reign" at the top court.\n' +
      'Skill sorting happens naturally through play rather than requiring prior rating knowledge.'],
    ['Important note',
      'KoTC is a FRONTEND-ONLY routing system. The server records individual matches with court numbers\n' +
      'but has no concept of "winners move up." The movement logic in this simulation replicates the\n' +
      'in-app KoTC behaviour exactly.'],
    ['Algorithm step-by-step',
      '1. Round 1: Players seeded to courts by skill-balanced algorithm (same as Skill mode).\n' +
      '   Court 1 gets the highest-rated players, Court 4 the lowest.\n' +
      '2. After each match, determine winners and losers for each court.\n' +
      '3. Apply movement rules:\n' +
      '   Court 1 (TOP): Winners STAY (they are the reigning "kings"). Losers move DOWN to Court 2.\n' +
      '   Court 4 (BOTTOM): Losers STAY. Winners move UP to Court 3.\n' +
      '   Middle courts: Winners move UP one court. Losers move DOWN one court.\n' +
      '4. New court compositions:\n' +
      '   Court 1: Court 1 winners (staying) vs Court 2 winners (promoted challengers)\n' +
      '   Court 2: Court 1 losers (relegated) vs Court 3 winners (promoted)\n' +
      '   Court 3: Court 2 losers (relegated) vs Court 4 winners (promoted)\n' +
      '   Court 4: Court 3 losers (relegated) vs Court 4 losers (staying at bottom)\n' +
      '5. Teams move as a unit — the winning pair moves up together, losing pair moves down together.\n' +
      'Result: Stronger pairs naturally converge on higher courts over several rounds. An upset\n' +
      'sends a strong team down and a weaker team up, keeping it exciting.'],
    ['What to look for in the sheet',
      'Watch player names migrating between court numbers across rounds.\n' +
      'After 4-5 rounds the top-rated players should be clustering on Court 1.\n' +
      'Upsets (lower-rated team wins) are visible when high-rated names appear on Court 2 or 3.\n' +
      'The Balance column should converge downward on Court 1 as the best teams self-select.'],
    ['', ''],
    ['─── SIMULATION PARAMETERS ───', ''],
    ['Players',     `${PLAYER_DEFS.length} (ratings: ${Math.min(...PLAYER_DEFS.map((p) => p.rating)).toFixed(1)}–${Math.max(...PLAYER_DEFS.map((p) => p.rating)).toFixed(1)})`],
    ['Courts',      NUM_COURTS],
    ['Rounds',      NUM_ROUNDS],
    ['Win probability', '62% for higher-rated team, 38% for lower-rated team'],
    ['Score format', 'Winner: 11 pts. Loser: 5–9 pts (random uniform)'],
    ['Ranking impact', 'All matches ranked (Elo updated after each match; scale K=1.0, range 1.0–10.0)'],
    ['Dev skill gap', '4.0 ratings (Development mode)'],
    ['Intercourt group size', '4 players (random grouping mode)'],
  ];
}

// ── Apply column widths ───────────────────────────────────────────────────────

function autoWidth(ws, rows) {
  if (!rows.length) return;
  const keys = Object.keys(rows[0]);
  ws['!cols'] = keys.map((k) => ({
    wch: Math.max(k.length, ...rows.map((r) => String(r[k] ?? '').length).slice(0, 5)),
  }));
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  console.log(`Connecting to ${BASE} …`);
  const adminToken = await login('admin', ADMIN_PASS);
  console.log('Logged in as admin.');

  const { clubId, players } = await setup(adminToken);
  console.log(`Created simulation club ${clubId} with ${players.length} players.`);

  const workbook = XLSX.utils.book_new();

  // README sheet
  const readmeRows = buildReadmeRows();
  const readmeWs = XLSX.utils.aoa_to_sheet(readmeRows);
  readmeWs['!cols'] = [{ wch: 28 }, { wch: 100 }];
  XLSX.utils.book_append_sheet(workbook, readmeWs, 'README');

  const SIMS = [
    { name: 'Skill',        fn: simulateSkill },
    { name: 'Variety',      fn: simulateVariety },
    { name: 'Development',  fn: simulateDevelopment },
    { name: 'Rating',       fn: simulateRating },
    { name: 'Intercourt',   fn: simulateIntercourt },
    { name: 'KoTC',         fn: simulateKotc },
  ];

  for (const { name, fn } of SIMS) {
    process.stdout.write(`  Simulating ${name.padEnd(14)} `);
    try {
      const sessionData = await apiPost('/api/sessions', { name: `Sim ${name}` }, adminToken, clubId);
      await apiPut(`/api/sessions/${sessionData.id}/activate`, {}, adminToken, clubId);

      const freshPlayers = await refreshRatings(adminToken, clubId, players);
      const rows = await fn(freshPlayers, sessionData.id, adminToken, clubId);

      await apiDelete('/api/sessions/active', adminToken, clubId).catch(() => {});

      const ws = XLSX.utils.json_to_sheet(rows);
      autoWidth(ws, rows);
      XLSX.utils.book_append_sheet(workbook, ws, name);

      console.log(`→ ${rows.length} rows`);
    } catch (err) {
      console.log(`→ ERROR: ${err.message}`);
    }
  }

  await teardown(adminToken, clubId);

  if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const dateStr = new Date().toISOString().split('T')[0];
  const outPath = path.join(OUTPUT_DIR, `round-simulation-${dateStr}.xlsx`);
  XLSX.writeFile(workbook, outPath);

  console.log(`\nDone! Written to ${outPath}`);
}

main().catch((err) => { console.error('\nFatal:', err.message); process.exit(1); });
