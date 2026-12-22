/**
 * database.ts — API client layer
 */
import { api } from '@/lib/api';
import type { UserRole, TournamentRole } from '@/types/auth';

export type FeatureFlags = {
  notificationsEnabled: boolean;
  messagingEnabled: boolean;
};

export async function initDatabase(): Promise<void> {
  // Nothing to initialise locally — the server owns the database.
}

export async function getFeatureFlags(): Promise<FeatureFlags> {
  return api.get<FeatureFlags>('/features');
}

// ---------------------------------------------------------------------------
// Messaging
// ---------------------------------------------------------------------------

export type MessageThreadType = 'direct' | 'session' | 'club_announcement';

export type MessageSummary = {
  id: number;
  senderUserId: number | null;
  senderUsername: string | null;
  body: string;
  createdAt: string;
};

export type MessageThread = {
  id: number;
  type: MessageThreadType;
  clubId: number;
  sessionId: number | null;
  title: string | null;
  createdByUserId: number | null;
  createdAt: string;
  updatedAt: string;
  lastReadAt: string | null;
  unreadCount: number;
  lastMessage: MessageSummary | null;
};

export type MessageParticipant = {
  userId: number;
  username: string;
  role: string;
  lastReadAt: string | null;
  mutedAt: string | null;
  createdAt: string;
};

export type MessageRow = MessageSummary & {
  threadId: number;
  editedAt: string | null;
  deletedAt: string | null;
};

export type MessageThreadsPage = {
  threads: MessageThread[];
  nextCursor: string | null;
};

export type MessageThreadPage = {
  thread: MessageThread;
  participants: MessageParticipant[];
  messages: MessageRow[];
  nextCursor: string | null;
};

export async function listMessageThreads(cursor?: string): Promise<MessageThreadsPage> {
  return api.get<MessageThreadsPage>(cursor ? `/messages/threads?cursor=${encodeURIComponent(cursor)}` : '/messages/threads');
}

export async function getMessageThread(threadId: number, cursor?: string): Promise<MessageThreadPage> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  return api.get<MessageThreadPage>(`/messages/threads/${threadId}${query}`);
}

export async function createDirectMessageThread(targetUserId: number, clubId?: number): Promise<{ thread: MessageThread }> {
  return api.post<{ thread: MessageThread }>('/messages/threads/direct', { targetUserId, clubId });
}

export async function createSessionMessageThread(sessionId: number): Promise<{ thread: MessageThread; addedParticipants: number }> {
  return api.post<{ thread: MessageThread; addedParticipants: number }>('/messages/threads/session', { sessionId });
}

export async function createClubAnnouncementThread(
  title: string,
  body: string,
  clubId?: number,
): Promise<{ thread: MessageThread; message: MessageRow; participantCount: number }> {
  return api.post<{ thread: MessageThread; message: MessageRow; participantCount: number }>(
    '/messages/threads/club-announcement',
    { title, body, clubId },
  );
}

export async function sendThreadMessage(threadId: number, body: string): Promise<{ message: MessageRow }> {
  return api.post<{ message: MessageRow }>(`/messages/threads/${threadId}/messages`, { body });
}

export async function markMessageThreadRead(threadId: number): Promise<void> {
  await api.put(`/messages/threads/${threadId}/read`, {});
}

export async function getUnreadMessageCount(): Promise<{ count: number }> {
  return api.get<{ count: number }>('/messages/unread-count');
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

export type NotificationItem = {
  id: number;
  userId: number;
  clubId: number | null;
  type: string;
  title: string;
  body: string;
  entityType: string | null;
  entityId: number | null;
  metadata: Record<string, unknown>;
  readAt: string | null;
  createdAt: string;
};

export type NotificationsPage = {
  notifications: NotificationItem[];
  nextCursor: string | null;
};

export async function listNotifications(cursor?: string): Promise<NotificationsPage> {
  return api.get<NotificationsPage>(cursor ? `/notifications?cursor=${encodeURIComponent(cursor)}` : '/notifications');
}

export async function getUnreadNotificationCount(): Promise<{ count: number }> {
  return api.get<{ count: number }>('/notifications/unread-count');
}

export async function markNotificationRead(id: number): Promise<void> {
  await api.put(`/notifications/${id}/read`, {});
}

export async function markAllNotificationsRead(): Promise<{ updated: number }> {
  return api.put<{ updated: number }>('/notifications/read-all', {});
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

export type SessionRow = {
  id: number;
  name: string;
  notes: string;
  isActive: number;
  ownerUserId: number | null;
  ownerUsername: string | null;
  clubId: number | null;
  scheduledAt: string | null;
  opensportsUrl: string | null;
  opensportsTitle: string | null;
  opensportsStart: string | null;
  opensportsAttendeeCount: number | null;
  opensportsWaitlistCount: number | null;
  opensportsLastSyncAt: string | null;
  opensportsSnapshotJson: string | null;
  duprMinimum: number | null;
  createdAt: string;
};

export type SessionWithCount = SessionRow & { matchCount: number; selectedPlayerCount: number };

export type SessionPlayerStat = {
  playerId: number;
  playerName: string;
  wins: number;
  losses: number;
  totalRatingDelta: number;
  pointsWon: number;
  pointsLost: number;
};

export type SessionPlanningPayload = {
  scheduledAt?: string | null;
  opensportsUrl?: string | null;
  duprMinimum?: number | null;
};

export type OpenSportsAttendee = { name: string; firstName: string; lastName: string; userID: number | null };

export type OpenSportsEventSnapshot = {
  title: string | null;
  start: string | null;
  attendeeCount: number;
  waitlistCount: number;
  attendees: OpenSportsAttendee[];
};

export type OpenSportsRefreshResult = {
  event: OpenSportsEventSnapshot;
  changes: {
    added: string[];
    removed: string[];
    attendeeDelta: number;
    waitlistDelta: number;
  };
  lastSyncAt: string;
};

export type SessionOpenSportsSyncResult = OpenSportsRefreshResult & {
  attendeeCount: number;
  plannedCount: number;
  playerIds: number[];
  added: string[];
  matched: string[];
  failed: { name: string; error: string }[];
};

export type DuprCheckPlayer = {
  attendeeName: string;
  playerId: number;
  playerName: string;
  duprStatus: Player['duprStatus'];
  duprSingles: number | null;
  duprDoubles: number | null;
  duprRating: number | null;
  duprCheckedAt: string | null;
  meetsMinimum: boolean;
};

export type SessionDuprCheckResult = {
  minimum: number;
  checked: DuprCheckPlayer[];
  belowMinimum: DuprCheckPlayer[];
  missingRating: DuprCheckPlayer[];
  missingPlayer: { attendeeName: string }[];
};

export async function insertSession(name: string, notes = '', planning: SessionPlanningPayload = {}): Promise<number> {
  const { id } = await api.post<{ id: number }>('/sessions', { name, notes, ...planning });
  return id;
}

export async function getAllSessions(): Promise<SessionWithCount[]> {
  return api.get<SessionWithCount[]>('/sessions');
}

export async function getActiveSession(): Promise<SessionRow | null> {
  return api.get<SessionRow | null>('/sessions/active');
}

export async function setActiveSession(id: number | null): Promise<void> {
  if (id === null) {
    await api.delete('/sessions/active');
  } else {
    await api.put(`/sessions/${id}/activate`, {});
  }
}

export async function updateSessionName(id: number, name: string): Promise<void> {
  await api.put(`/sessions/${id}/name`, { name });
}

export async function updateSessionNotes(id: number, notes: string): Promise<void> {
  await api.put(`/sessions/${id}/notes`, { notes });
}

export async function updateSessionPlanning(id: number, planning: SessionPlanningPayload): Promise<void> {
  await api.put(`/sessions/${id}/planning`, planning);
}

export async function getSessionPlayers(id: number): Promise<{ playerIds: number[]; players: Player[]; hasPublishedRound: boolean; roundStatus: 'open' | 'complete' | 'cancelled' | null; sitOutCounts: Record<number, number>; lastSitOutIds: number[] | null }> {
  return api.get(`/sessions/${id}/players`);
}

export async function updateSessionPlayers(id: number, playerIds: number[], previousPlayerIds?: number[]): Promise<{ ok: true; playerIds: number[]; count: number }> {
  return api.put<{ ok: true; playerIds: number[]; count: number }>(`/sessions/${id}/players`, { playerIds, previousPlayerIds });
}

export async function refreshSessionOpenSports(id: number, url?: string | null): Promise<OpenSportsRefreshResult> {
  return api.post<OpenSportsRefreshResult>(`/sessions/${id}/opensports/refresh`, { url });
}

export async function syncSessionOpenSportsPlanned(id: number, url?: string | null): Promise<SessionOpenSportsSyncResult> {
  return api.post<SessionOpenSportsSyncResult>(`/sessions/${id}/opensports/sync-planned`, { url });
}

export async function checkSessionDuprMinimum(id: number, minimum?: number | null): Promise<SessionDuprCheckResult> {
  const query = minimum == null ? '' : `?minimum=${encodeURIComponent(String(minimum))}`;
  return api.get<SessionDuprCheckResult>(`/sessions/${id}/dupr-check${query}`);
}

export async function deleteSession(id: number): Promise<void> {
  await api.delete(`/sessions/${id}`);
}

export async function joinActiveSession(id: number): Promise<void> {
  await api.put(`/sessions/${id}/join-active`, {});
}

export async function getMatchesBySession(sessionId: number): Promise<MatchRow[]> {
  return api.get<MatchRow[]>(`/sessions/${sessionId}/matches`);
}

// A game from a round finished with "Next matchup": who played whom, no result.
export type UnrecordedGame = {
  courtId: number;
  roundId: number;
  roundNumber: number;
  gameType: RoundBoardRound['gameType'];
  courtNumber: number;
  playedAt: string;
  team1Players: { playerId: number; playerName: string }[];
  team2Players: { playerId: number; playerName: string }[];
};

export async function getSessionUnrecordedGames(sessionId: number): Promise<UnrecordedGame[]> {
  return api.get<UnrecordedGame[]>(`/sessions/${sessionId}/unrecorded-games`);
}

export async function getSessionStats(sessionId: number): Promise<SessionPlayerStat[]> {
  return api.get<SessionPlayerStat[]>(`/sessions/${sessionId}/stats`);
}

// ---------------------------------------------------------------------------
// Live rounds
// ---------------------------------------------------------------------------

export type RoundBoardPlayer = {
  id: number;
  name: string;
  rating: number;
};

export type RatingNextPlayer = RoundBoardPlayer & {
  sitOutCount: number;
  satOutLastRound: boolean;
};

export type RoundBoardCourt = {
  id: number;
  courtNumber: number;
  matchupNumber?: number;
  status: 'pending' | 'pending_approval' | 'submitted';
  team1Score: number | null;
  team2Score: number | null;
  finalMatchId: number | null;
  submittedByUserId: number | null;
  submittedByPlayerId: number | null;
  submittedAt: string | null;
  team1: [RoundBoardPlayer, RoundBoardPlayer];
  team2: [RoundBoardPlayer, RoundBoardPlayer];
};

export type RoundBoardRound = {
  id: number;
  sessionId: number;
  roundNumber: number;
  status: 'open' | 'complete' | 'cancelled';
  gameType: 'skill' | 'variety' | 'rating' | 'development' | 'kotc' | 'intercourt';
  isRanked: number;
  autoGenerateNext: number;
  scoreApprovalRequired: number;
  ratingSitOutMode: 'auto' | 'manual' | null;
  fixedPairIds: [number, number][];
  generationPlayerIds: number[];
  createdAt: string;
  completedAt: string | null;
  submittedCourts: number;
  totalCourts: number;
  courts: RoundBoardCourt[];
  sittingOut: RoundBoardPlayer[];
};

export type RoundBoardSession = {
  id: number;
  name: string;
  ownerUserId: number | null;
  ownerUsername: string | null;
};

export type RoundBoardResponse = {
  status: 'none' | 'open' | 'rating_manual_pending';
  session: RoundBoardSession | null;
  round: RoundBoardRound | null;
  ratingNext?: {
    activePlayers: RatingNextPlayer[];
    requiredSitOutCount: number;
    completedRoundId: number;
  } | null;
  ratingNextError?: string | null;
};

export type MyRoundResponse = {
  status: 'none' | 'open' | 'assigned' | 'sitting_out' | 'not_in_round' | 'no_player_linked';
  session: RoundBoardSession | null;
  round: RoundBoardRound | null;
  assignment: RoundBoardCourt | null;
};

export type PublishRoundPayload = {
  courts: {
    courtNumber: number;
    matchupNumber?: number;
    team1: [number, number];
    team2: [number, number];
  }[];
  sittingOutIds: number[];
  gameType: 'skill' | 'variety' | 'rating' | 'development' | 'kotc' | 'intercourt';
  isRanked: boolean;
  autoGenerateNext: boolean;
  scoreApprovalRequired?: boolean;
  generationSettings: {
    activePlayerIds: number[];
    sitOutCounts: Record<string, number>;
    courtCount: number;
    developmentSkillGap?: number;
    developmentBalanceMode?: 'balanced' | 'random';
    ratingSitOutMode?: 'auto' | 'manual';
    fixedPairIds?: [number, number][];
    intercourtGroupingMode?: 'random' | 'skilled';
    intercourtGroupSize?: 4 | 5 | 6;
  };
};

export type QueuedRound = {
  id: number;
  sessionId: number;
  queueOrder: number;
  status: 'queued' | 'published' | 'cancelled';
  gameType: 'skill' | 'variety' | 'rating' | 'development' | 'kotc' | 'intercourt';
  isRanked: number;
  scoreApprovalRequired: number;
  createdAt: string;
  publishedAt: string | null;
  publishedRoundId: number | null;
  courts: RoundBoardCourt[];
  sittingOut: RoundBoardPlayer[];
};

export async function getRoundBoard(): Promise<RoundBoardResponse> {
  return api.get<RoundBoardResponse>('/sessions/active/round-board');
}

export async function getMyRound(): Promise<MyRoundResponse> {
  return api.get<MyRoundResponse>('/sessions/active/my-round');
}

export async function publishRound(sessionId: number, payload: PublishRoundPayload): Promise<RoundBoardResponse> {
  return api.post<RoundBoardResponse>(`/sessions/${sessionId}/rounds`, payload);
}

export async function listQueuedRounds(sessionId: number): Promise<QueuedRound[]> {
  return api.get<QueuedRound[]>(`/sessions/${sessionId}/queued-rounds`);
}

export async function queueRound(sessionId: number, payload: PublishRoundPayload): Promise<{ ok: true; queuedRound: QueuedRound }> {
  return api.post<{ ok: true; queuedRound: QueuedRound }>(`/sessions/${sessionId}/queued-rounds`, payload);
}

export async function publishNextQueuedRound(sessionId: number): Promise<RoundBoardResponse> {
  return api.post<RoundBoardResponse>(`/sessions/${sessionId}/queued-rounds/publish-next`, {});
}

export async function submitMyScore(courtId: number, myScore: number, opponentScore: number): Promise<{ ok: boolean; completed: boolean; nextRoundId: number | null }> {
  return api.put(`/session-round-courts/${courtId}/my-score`, { myScore, opponentScore });
}

export async function submitCoordinatorScore(courtId: number, team1Score: number, team2Score: number): Promise<{ ok: boolean; completed: boolean; nextRoundId: number | null }> {
  return api.put(`/session-round-courts/${courtId}/score`, { team1Score, team2Score });
}

export async function toggleAutoGenerate(roundId: number, autoGenerateNext: boolean): Promise<void> {
  await api.put(`/session-rounds/${roundId}/auto-generate`, { autoGenerateNext });
}

export async function toggleScoreApproval(roundId: number, scoreApprovalRequired: boolean): Promise<void> {
  await api.put(`/session-rounds/${roundId}/score-approval`, { scoreApprovalRequired });
}

export async function generateRatingNextRound(roundId: number, sitOutIds: number[]): Promise<RoundBoardResponse> {
  return api.post<RoundBoardResponse>(`/session-rounds/${roundId}/rating-next`, { sitOutIds });
}

// Moves to the next round without recording results. Sit-outs and pairings are remembered.
export async function skipToNextMatchup(roundId: number, discardScores: boolean): Promise<{ ok: boolean; nextRoundId: number }> {
  return api.post(`/session-rounds/${roundId}/next-matchup`, { discardScores });
}

export async function cancelLiveRound(roundId: number): Promise<void> {
  await api.post(`/session-rounds/${roundId}/cancel`, {});
}

// ---------------------------------------------------------------------------
// Players
// ---------------------------------------------------------------------------

export type Player = {
  id: number;
  name: string;
  rating: number;
  wins: number;
  losses: number;
  pointsWon: number;
  pointsLost: number;
  ppaMembershipStatus: 'unknown' | 'current' | 'expired' | 'not_found';
  ppaMemberNumber: string | null;
  ppaMembershipCheckedAt: string | null;
  duprStatus: 'unknown' | 'current' | 'not_found' | 'blocked';
  duprId: string | null;
  duprSingles: number | null;
  duprDoubles: number | null;
  duprCheckedAt: string | null;
  clubId: number | null;
  createdAt: string;
  lastPlayedAt: string | null;
};

export type PlayerListOptions = {
  limit?: number;
  sort?: 'name' | 'rating' | 'pointWinPct' | 'matchWinPct' | 'matchesPlayed' | 'recentlyPlayed';
};

export async function getAllPlayers(options: PlayerListOptions = {}): Promise<Player[]> {
  const params = new URLSearchParams();
  if (options.limit && Number.isFinite(options.limit)) {
    params.set('limit', String(Math.max(1, Math.floor(options.limit))));
  }
  if (options.sort) {
    params.set('sort', options.sort);
  }
  const query = params.toString();
  return api.get<Player[]>(query ? `/players?${query}` : '/players');
}

export async function updateRoundLockedPairs(roundId: number, fixedPairIds: [number, number][], expectedFixedPairIds: [number, number][]): Promise<void> {
  await api.put(`/session-rounds/${roundId}/locked-pairs`, { fixedPairIds, expectedFixedPairIds });
}

export async function insertPlayer(name: string, rating: number): Promise<number> {
  const { id } = await api.post<{ id: number }>('/players', { name, rating });
  return id;
}

export async function updatePlayerRating(
  id: number,
  rating: number,
  wins: number,
  losses: number,
  pointsWon: number,
  pointsLost: number,
): Promise<void> {
  await api.put(`/players/${id}/stats`, { rating, wins, losses, pointsWon, pointsLost });
}

export async function updatePlayerNameAndRating(
  id: number,
  name: string,
  rating: number,
  ppaMembershipStatus?: Player['ppaMembershipStatus'],
  ppaMemberNumber?: string | null,
  dupr?: {
    duprStatus?: Player['duprStatus'];
    duprId?: string | null;
    duprSingles?: number | null;
    duprDoubles?: number | null;
  },
): Promise<void> {
  await api.put(`/players/${id}`, {
    name,
    rating,
    ...(ppaMembershipStatus ? { ppaMembershipStatus } : {}),
    ...(ppaMemberNumber !== undefined ? { ppaMemberNumber } : {}),
    ...(dupr?.duprStatus ? { duprStatus: dupr.duprStatus } : {}),
    ...(dupr && Object.prototype.hasOwnProperty.call(dupr, 'duprId') ? { duprId: dupr.duprId } : {}),
    ...(dupr && Object.prototype.hasOwnProperty.call(dupr, 'duprSingles') ? { duprSingles: dupr.duprSingles } : {}),
    ...(dupr && Object.prototype.hasOwnProperty.call(dupr, 'duprDoubles') ? { duprDoubles: dupr.duprDoubles } : {}),
  });
}

export type PpaMembershipCheckResult = {
  status: Player['ppaMembershipStatus'] | 'blocked';
  memberNumber: string | null;
  checkedAt: string | null;
  finderUrl: string;
  matches: { displayName: string; memberNumber: string }[];
  message: string;
};

export async function checkPlayerPpaMembership(id: number): Promise<PpaMembershipCheckResult> {
  return api.post<PpaMembershipCheckResult>(`/players/${id}/ppa-membership/check`, {});
}

export type DuprLookupResult = {
  status: Player['duprStatus'];
  duprId: string | null;
  duprSingles: number | null;
  duprDoubles: number | null;
  checkedAt: string | null;
  searchUrl: string;
  message: string;
};

export async function checkPlayerDupr(id: number): Promise<DuprLookupResult> {
  return api.post<DuprLookupResult>(`/players/${id}/dupr/check`, {});
}

export async function deletePlayer(id: number): Promise<void> {
  await api.delete(`/players/${id}`);
}

// ---------------------------------------------------------------------------
// Matches
// ---------------------------------------------------------------------------

export type MatchRow = {
  id: number;
  team1Score: number;
  team2Score: number;
  playedAt: string;
  sessionId: number | null;
  courtNumber: number | null;
  isRanked: number; // 1 = ranked, 0 = unranked
  gameType: 'skill' | 'variety' | 'rating' | 'development' | 'kotc' | 'intercourt';
};

export type MatchPlayerRow = {
  matchId: number;
  playerId: number;
  team: 1 | 2;
  ratingDelta: number;
};

export type PlanningCourtSnapshot = {
  team1: [number, number];
  team2: [number, number];
  courtNumber: number;
  matchupNumber?: number;
};

export type GeneratedMatchupConfig = {
  mode: 'skill' | 'variety' | 'rating' | 'development' | 'kotc' | 'intercourt';
  availablePlayerIds: number[];
  courtCount: number;
  developmentSkillGap?: number | null;
  developmentBalanceMode?: 'balanced' | 'random' | null;
  ratingSitOutMode?: 'auto' | 'manual' | null;
  ratingManualSitOutIds?: number[] | null;
  fixedPairIds?: [number, number][] | null;
  intercourtGroupingMode?: 'random' | 'skilled' | null;
  intercourtGroupSize?: 4 | 5 | 6 | null;
};

export type PlanningStateSnapshot = {
  unavailablePlayerIds: number[];
  generatedCourts: PlanningCourtSnapshot[] | null;
  generatedSittingOutIds: number[] | null;
  generatedConfig: GeneratedMatchupConfig | null;
  sitOutCounts: Record<string, number>;
  lastSitOutIds?: number[] | null;
  sitOutsRecordedThisRound: boolean;
  matchupMode: 'skill' | 'variety' | 'rating' | 'development' | 'kotc' | 'intercourt' | null;
  matchupIsRanked: boolean;
  kotcResults: { courtNumber: number; winnerIds: number[]; loserIds: number[] }[] | null;
  kotcNumCourts: number | null;
  kotcPlayerCount: number | null;
  intercourtGroupSize?: 4 | 5 | 6 | null;
};

export async function insertMatch(
  team1Score: number,
  team2Score: number,
  team1: { playerId: number; ratingDelta?: number }[],
  team2: { playerId: number; ratingDelta?: number }[],
  sessionId: number | null = null,
  courtNumber: number | null = null,
  isRanked = true,
  gameType: 'skill' | 'variety' | 'rating' | 'development' | 'kotc' | 'intercourt' = 'skill',
): Promise<number> {
  const { id } = await api.post<{ id: number }>('/matches', {
    team1Score, team2Score, team1, team2, sessionId, courtNumber, isRanked, gameType,
  });
  return id;
}

export async function getRecentMatches(limit = 20): Promise<MatchRow[]> {
  return api.get<MatchRow[]>(`/matches?limit=${limit}`);
}

export async function getMatchById(id: number): Promise<MatchRow | null> {
  return api.get<MatchRow | null>(`/matches/${id}`);
}

export async function deleteMatch(id: number): Promise<void> {
  await api.delete(`/matches/${id}`);
}

export async function updateMatchResult(id: number, team1Score: number, team2Score: number): Promise<void> {
  await api.put(`/matches/${id}`, { team1Score, team2Score });
}

export async function getMatchPlayers(matchId: number): Promise<MatchPlayerRow[]> {
  return api.get<MatchPlayerRow[]>(`/matches/${matchId}/players`);
}

export async function getPlanningState(): Promise<PlanningStateSnapshot> {
  return api.get<PlanningStateSnapshot>('/planning-state');
}

export async function savePlanningState(state: PlanningStateSnapshot): Promise<PlanningStateSnapshot> {
  return api.put<PlanningStateSnapshot>('/planning-state', state);
}

// ---------------------------------------------------------------------------
// Match history
// ---------------------------------------------------------------------------

export type MatchDetail = {
  matchId: number;
  team1Score: number;
  team2Score: number;
  playedAt: string;
  sessionId: number | null;
  sessionName: string | null;
  courtNumber: number | null;
  isRanked: number;
  gameType: 'skill' | 'variety' | 'rating' | 'development' | 'kotc' | 'intercourt';
  team1Players: { playerId: number; playerName: string; ratingBefore: number | null; ratingDelta: number }[];
  team2Players: { playerId: number; playerName: string; ratingBefore: number | null; ratingDelta: number }[];
};

export type MatchAuditSnapshot = {
  matchId: number;
  team1Score: number;
  team2Score: number;
  sessionId: number | null;
  sessionName: string | null;
  courtNumber: number | null;
  isRanked: number;
  gameType: 'skill' | 'variety' | 'rating' | 'development' | 'kotc' | 'intercourt';
  clubId: number | null;
  playedAt: string;
  players: { playerId: number; playerName: string; team: 1 | 2; ratingBefore: number | null; ratingDelta: number }[];
};

export type MatchAuditEvent = {
  id: number;
  matchId: number | null;
  clubId: number | null;
  actorUserId: number | null;
  actorUsername: string;
  action: 'create' | 'edit' | 'delete';
  before: MatchAuditSnapshot | null;
  after: MatchAuditSnapshot | null;
  createdAt: string;
};

export async function getAllMatchDetails(): Promise<MatchDetail[]> {
  return api.get<MatchDetail[]>('/matches/details');
}

export async function getRecentMatchDetails(limit = 20): Promise<MatchDetail[]> {
  return api.get<MatchDetail[]>(`/matches/details?limit=${limit}`);
}

export async function getMatchAuditEvents(limit = 100): Promise<MatchAuditEvent[]> {
  return api.get<MatchAuditEvent[]>(`/matches/audit?limit=${limit}`);
}

export async function getSessionMatchDetails(sessionId: number): Promise<MatchDetail[]> {
  const all = await api.get<MatchDetail[]>('/matches/details');
  return all.filter((m) => m.sessionId === sessionId);
}

export async function resetAllData(confirmation: string): Promise<void> {
  await api.delete('/admin/reset', { confirmation });
}

export type DataHealthIssue = {
  severity: 'error' | 'warning';
  code: string;
  title: string;
  detail: string;
  entityType: string | null;
  entityId: number | null;
};

export type DataHealthReport = {
  checkedAt: string;
  scope: 'all' | 'club';
  clubId: number | null;
  counts: {
    players: number;
    matches: number;
    sessions: number;
    planningStates: number;
  };
  issueCount: number;
  errorCount: number;
  warningCount: number;
  issues: DataHealthIssue[];
};

export async function getDataHealthReport(): Promise<DataHealthReport> {
  return api.get<DataHealthReport>('/admin/data-health');
}

// ---------------------------------------------------------------------------
// Player profile queries
// ---------------------------------------------------------------------------

export type PlayerMatchRow = {
  matchId: number;
  team1Score: number;
  team2Score: number;
  playedAt: string;
  sessionName: string | null;
  courtNumber: number | null;
  isRanked: number;
  gameType: 'skill' | 'variety' | 'rating' | 'development' | 'kotc' | 'intercourt';
  myTeam: number;
  teammates: string;
  opponents: string;
};

export async function getPlayerMatchHistory(playerId: number): Promise<PlayerMatchRow[]> {
  return api.get<PlayerMatchRow[]>(`/players/${playerId}/history`);
}

export type PlayerAtpRow = {
  matchId: number;
  count: number;
  updatedAt: string;
};

export async function getPlayerAtps(playerId: number): Promise<PlayerAtpRow[]> {
  return api.get<PlayerAtpRow[]>(`/players/${playerId}/atps`);
}

export async function setPlayerAtp(playerId: number, matchId: number, count: number): Promise<void> {
  await api.put(`/players/${playerId}/atps/${matchId}`, { count });
}

export type HeadToHeadStat = {
  opponentId: number;
  opponentName: string;
  matchesPlayed: number;
  wins: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
};

export async function getHeadToHeadStats(playerId: number, limit = 5): Promise<HeadToHeadStat[]> {
  return api.get<HeadToHeadStat[]>(`/players/${playerId}/headtohead?limit=${limit}`);
}

export type PartnerStat = {
  partnerId: number;
  partnerName: string;
  matchesPlayed: number;
  wins: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
};

export async function getPartnerStats(playerId: number, limit = 5): Promise<PartnerStat[]> {
  return api.get<PartnerStat[]>(`/players/${playerId}/partners?limit=${limit}`);
}

export type OpponentFrequency = {
  playerId1: number;
  playerId2: number;
  count: number;
  opponentCount?: number;
  partnerCount?: number;
  recentPartnerCount?: number;
  recentOpponentCount?: number;
};

export async function getSessionOpponentFrequencies(sessionId: number): Promise<OpponentFrequency[]> {
  return api.get<OpponentFrequency[]>(`/sessions/${sessionId}/opponent-frequencies`);
}

// ---------------------------------------------------------------------------
// Clubs
// ---------------------------------------------------------------------------

export type ClubRecord = {
  id: number;
  name: string;
  memberCount: number;
  createdAt: string;
};

export type UserClubMembership = {
  id: number;
  name: string;
};

export async function getAllClubs(): Promise<ClubRecord[]> {
  return api.get<ClubRecord[]>('/clubs');
}

export async function getMyClubs(): Promise<UserClubMembership[]> {
  return api.get<UserClubMembership[]>('/auth/me/clubs');
}

export type UserClubMembershipUpdate = {
  ok: true;
  clubs: UserClubMembership[];
  clubIds: number[];
};

export async function addUserClubMembership(userId: number, clubId: number): Promise<UserClubMembershipUpdate> {
  return api.post<UserClubMembershipUpdate>(`/auth/users/${userId}/clubs/${clubId}`, {});
}

export async function removeUserClubMembership(userId: number, clubId: number): Promise<UserClubMembershipUpdate> {
  return api.delete<UserClubMembershipUpdate>(`/auth/users/${userId}/clubs/${clubId}`);
}

export async function createClubApi(name: string): Promise<number> {
  const { id } = await api.post<{ id: number }>('/clubs', { name });
  return id;
}

export async function renameClubApi(id: number, name: string): Promise<void> {
  await api.put(`/clubs/${id}`, { name });
}

export async function deleteClubApi(id: number): Promise<void> {
  await api.delete(`/clubs/${id}`);
}

// ── Bug reports ──────────────────────────────────────────────────────────────

export type BugReportArea = 'General' | 'Players' | 'Matchup' | 'Sessions' | 'Record Result' | 'Stats' | 'More' | 'Other';
export type BugReportStatus = 'open' | 'acknowledged' | 'resolved';
export type BugReportType = 'bug' | 'feature';

export type BugReport = {
  id: number;
  userId: number;
  username: string;
  clubId: number | null;
  area: BugReportArea;
  description: string;
  status: BugReportStatus;
  type: BugReportType;
  createdAt: string;
};

export async function submitBugReport(area: BugReportArea, description: string): Promise<number> {
  const { id } = await api.post<{ id: number }>('/bug-reports', { area, description, type: 'bug' });
  return id;
}

export async function submitFeatureRequest(description: string): Promise<number> {
  const { id } = await api.post<{ id: number }>('/bug-reports', { area: 'General', description, type: 'feature' });
  return id;
}

export async function getBugReports(): Promise<BugReport[]> {
  return api.get<BugReport[]>('/bug-reports');
}

export async function updateBugReportStatus(id: number, status: BugReportStatus): Promise<void> {
  await api.put(`/bug-reports/${id}/status`, { status });
}

// ---------------------------------------------------------------------------
// Account email and password reset
// ---------------------------------------------------------------------------

export type PublicAuthUser = {
  id: number;
  username: string;
  role: UserRole;
  tournamentRole: TournamentRole | null;
  clubId: number | null;
  linkedPlayerId: number | null;
  email: string | null;
  emailVerifiedAt: string | null;
  tourOffered: boolean;
  tourCompleted: boolean;
  atpEnabled: boolean;
};

export async function requestPasswordReset(identifier: string): Promise<void> {
  await api.post('/auth/forgot-password', { identifier });
}

export type AccessRequestPayload = {
  name: string;
  email: string;
  club?: string;
  role?: string;
  message?: string;
};

export async function requestAccess(payload: AccessRequestPayload): Promise<void> {
  await api.post('/auth/access-request', payload);
}

export async function getCurrentUser(): Promise<PublicAuthUser> {
  return api.get<PublicAuthUser>('/auth/me');
}

export async function saveTourState(tourOffered: boolean, tourCompleted: boolean): Promise<void> {
  await api.put('/auth/tour-state', { tourOffered, tourCompleted });
}

export async function resetPasswordWithToken(token: string, newPassword: string): Promise<void> {
  await api.post('/auth/reset-password', { token, newPassword });
}

export async function updateAccountEmail(email: string | null): Promise<PublicAuthUser> {
  const { user } = await api.put<{ user: PublicAuthUser; verificationSent: boolean }>('/account/email', { email });
  return user;
}

export async function resendAccountEmailVerification(): Promise<void> {
  await api.post('/account/email/resend-verification', {});
}

export async function emailPersonalStats(): Promise<void> {
  await api.post('/account/email/personal-stats', {});
}

// ── Tournament types ─────────────────────────────────────────────────────────

export type TournamentStatus = 'draft' | 'registration' | 'active' | 'complete';
export type DivisionType = 'singles' | 'doubles' | 'mixed_doubles';
export type DivisionFormat = 'round_robin' | 'pool_playoff' | 'single_elim';
export type DivisionDrawMethod = 'random' | 'seeded';
export type RegistrationStatus = 'pending' | 'confirmed' | 'waitlisted' | 'withdrawn';

export type TournamentSummary = {
  id: number;
  name: string;
  status: TournamentStatus;
  ratingImpact: boolean;
  notes: string;
  publicToken: string | null;
  createdByUserId: number | null;
  createdByUsername: string | null;
  createdAt: string;
  startsAt: string | null;
  endsAt: string | null;
  timezone: string | null;
  divisionCount: number;
};

export type Division = {
  id: number;
  tournamentId: number;
  name: string;
  type: DivisionType;
  format: DivisionFormat;
  drawMethod: DivisionDrawMethod;
  pointsToWin: number;
  winByTwo: boolean;
  maxSets: number;
  setsToWin: number;
  status: TournamentStatus;
  sortOrder: number;
  startsAt: string | null;
  venue: string | null;
  eventCost: number | null;
  maxEntrants: number | null;
  sourceImportCode: string | null;
  sourceThirdPartyCode: string | null;
  sourceEventTitle: string | null;
  importedAt: string | null;
};

export type Registration = {
  id: number;
  tournamentId: number;
  divisionId: number;
  player1Id: number | null;
  player2Id: number | null;
  user1Id: number | null;
  user2Id: number | null;
  player1Name: string | null;
  player2Name: string | null;
  user1Username: string | null;
  user2Username: string | null;
  teamName: string | null;
  seed: number | null;
  status: RegistrationStatus;
  createdAt: string;
};

export type TournamentDetail = TournamentSummary & {
  divisions: (Division & { registrations: Registration[] })[];
};

export type TournamentPool = {
  id: number;
  divisionId: number;
  name: string;
  roundNumber: number;
  members: Registration[];
};

export type TournamentSegmentStage = 'pool' | 'playoff' | 'final' | 'third_place';

export type TournamentSegmentPairing = {
  slot1: number;
  slot2: number | null;
};

export type TournamentSegment = {
  id: number;
  divisionId: number;
  name: string;
  stage: TournamentSegmentStage;
  roundNumber: number;
  sortOrder: number;
  pointsToWin: number;
  winByTwo: boolean;
  maxSets: number;
  setsToWin: number;
  qualifierCount: number | null;
  pairingMap: TournamentSegmentPairing[] | null;
  createdAt: string;
};

export type TournamentMatchSet = {
  id: number;
  matchId: number;
  setNumber: number;
  reg1Score: number;
  reg2Score: number;
  winnerId: number;
};

export type TournamentStanding = Registration & {
  registrationId: number;
  played: number;
  wins: number;
  losses: number;
  setsWon: number;
  setsLost: number;
  pointsFor: number;
  pointsAgainst: number;
  setDiff: number;
  pointDiff: number;
  rank: number;
};

export type TournamentMatch = {
  id: number;
  tournamentId: number;
  divisionId: number;
  segmentId: number | null;
  poolId: number | null;
  stage: TournamentSegmentStage;
  roundNumber: number;
  position: number;
  reg1Id: number | null;
  reg2Id: number | null;
  isBye: boolean;
  winnerId: number | null;
  courtNumber: number | null;
  status: 'pending' | 'in_progress' | 'complete' | 'cancelled';
  pointsToWin: number;
  winByTwo: boolean;
  maxSets: number;
  setsToWin: number;
  scheduledAt: string | null;
  completedAt: string | null;
  createdAt: string;
  segmentName: string | null;
  segmentSortOrder: number | null;
  reg1TeamName: string | null;
  reg1Seed: number | null;
  reg1Player1Name: string | null;
  reg1Player2Name: string | null;
  reg2TeamName: string | null;
  reg2Seed: number | null;
  reg2Player1Name: string | null;
  reg2Player2Name: string | null;
  sets: TournamentMatchSet[];
};

export type TournamentBracketDivision = Division & {
  segments: TournamentSegment[];
  pools: (TournamentPool & { standings: TournamentStanding[] })[];
  matches: TournamentMatch[];
  standings: TournamentStanding[];
};

export type TournamentBracket = {
  tournamentId: number;
  divisions: TournamentBracketDivision[];
};

export type TournamentGenerationSummary = {
  divisionId: number;
  divisionName: string;
  format: DivisionFormat;
  confirmedCount: number;
  poolCount: number;
  matchCount: number;
};

export type TournamentEventImportAction = 'create' | 'update' | 'blocked' | 'skip' | 'error';

export type TournamentEventImportMappedDivision = {
  name: string;
  type: DivisionType;
  format: DivisionFormat;
  drawMethod: DivisionDrawMethod;
  pointsToWin: number;
  winByTwo: boolean;
  maxSets: number;
  setsToWin: number;
  sortOrder: number;
  startsAt: string | null;
  venue: string | null;
  eventCost: number | null;
  maxEntrants: number | null;
  sourceImportCode: string | null;
  sourceThirdPartyCode: string | null;
};

export type TournamentEventImportItem = {
  rowNumber: number;
  title: string;
  action: TournamentEventImportAction;
  reason: string;
  existingDivisionId: number | null;
  warnings: string[];
  mapped: TournamentEventImportMappedDivision;
};

export type TournamentEventImportPreview = {
  ok: true;
  rowCount: number;
  candidateCount: number;
  skippedInactive: number;
  duplicateCount: number;
  createCount: number;
  updateCount: number;
  blockedCount: number;
  errorCount: number;
  warningCount: number;
  warnings: string[];
  items: TournamentEventImportItem[];
};

export type TournamentEventImportApplyResult = TournamentEventImportPreview & {
  applied: {
    created: number;
    updated: number;
    skipped: number;
    blocked: number;
  };
};

export type TournamentPlayerImportPlayerStatus = 'matched_player' | 'new_player' | 'ambiguous_player' | 'missing_name';
export type TournamentPlayerImportRegistrationAction =
  | 'propose'
  | 'unmatched_event'
  | 'ambiguous_event'
  | 'ambiguous_player'
  | 'duplicate_registration'
  | 'already_registered'
  | 'error';

export type TournamentPlayerImportItem = {
  rowNumber: number;
  playerName: string;
  playerStatus: TournamentPlayerImportPlayerStatus;
  matchedPlayerId: number | null;
  matchedPlayerCount: number;
  eventCount: number;
  privateFieldCount: number;
  privateFields: string[];
  ratingFieldCount: number;
  warnings: string[];
};

export type TournamentPlayerImportRegistrationPreview = {
  rowNumber: number;
  playerName: string;
  playerStatus: TournamentPlayerImportPlayerStatus;
  matchedPlayerId: number | null;
  eventColumn: string;
  eventName: string;
  action: TournamentPlayerImportRegistrationAction;
  reason: string;
  matchedDivisionId: number | null;
  matchedDivisionName: string | null;
  matchedDivisionType: DivisionType | null;
  candidateDivisions: Array<{
    id: number;
    name: string;
    type: DivisionType;
    startsAt: string | null;
    venue: string | null;
    registrationCount: number;
  }>;
  privateFieldCount: number;
  ratingFieldCount: number;
  warnings: string[];
};

export type TournamentPlayerImportPreview = {
  ok: true;
  rowCount: number;
  playerCount: number;
  matchedPlayerCount: number;
  newPlayerCount: number;
  ambiguousPlayerCount: number;
  missingNameCount: number;
  registrationCount: number;
  proposedRegistrationCount: number;
  unmatchedEventCount: number;
  ambiguousEventCount: number;
  duplicateRegistrationCount: number;
  alreadyRegisteredCount: number;
  partnerResolutionCount: number;
  privateFieldCount: number;
  warningCount: number;
  warnings: string[];
  items: TournamentPlayerImportItem[];
  registrations: TournamentPlayerImportRegistrationPreview[];
};

export type TournamentImportPurgeResult = {
  ok: true;
  purged: {
    divisions: number;
    registrations: number;
    matches: number;
    matchSets: number;
    pools: number;
    poolMembers: number;
    segments: number;
  };
};

export type TournamentPlayerImportApplyResult = TournamentPlayerImportPreview & {
  applied: {
    createdPlayers: number;
    createdRegistrations: number;
    skippedExisting: number;
    skippedDuplicate: number;
    skippedOverflow: number;
    needsPartnerResolution: number;
    createdViewerAccounts: number;
    skippedExistingViewerAccounts: number;
    skippedViewerAccounts: number;
    viewerAccountIssues: { playerName: string; reason: string }[];
    viewerLoginMessage: string;
  };
};

export type TournamentAttendeePartnerImportApplyResult = {
  ok: true;
  applied: {
    parsedEntries: number;
    pairCount: number;
    pairedTeams: number;
    createdPlayers: number;
    createdRegistrations: number;
    mergedRegistrations: number;
    skippedExisting: number;
    skippedMissingDivision: number;
    skippedDuplicate: number;
  };
};

// ── Tournament API client functions ──────────────────────────────────────────

export async function listTournaments(): Promise<TournamentSummary[]> {
  return api.get<TournamentSummary[]>('/tournaments');
}

export async function getTournament(id: number): Promise<TournamentDetail> {
  return api.get<TournamentDetail>(`/tournaments/${id}`);
}

export async function getTournamentBracket(id: number): Promise<TournamentBracket> {
  return api.get<TournamentBracket>(`/tournaments/${id}/bracket`);
}

export async function generateTournamentMatches(
  id: number,
  divisionId?: number,
): Promise<{ ok: true; divisions: TournamentGenerationSummary[] }> {
  return api.post<{ ok: true; divisions: TournamentGenerationSummary[] }>(
    `/tournaments/${id}/generate`,
    divisionId ? { divisionId } : {},
  );
}

export async function previewTournamentEventImport(
  tournamentId: number,
  csvText: string,
  options?: { includeInactive?: boolean },
): Promise<TournamentEventImportPreview> {
  return api.post<TournamentEventImportPreview>(`/tournaments/${tournamentId}/import/events/preview`, {
    csvText,
    includeInactive: options?.includeInactive === true,
  });
}

export async function applyTournamentEventImport(
  tournamentId: number,
  csvText: string,
  options?: { includeInactive?: boolean },
): Promise<TournamentEventImportApplyResult> {
  return api.post<TournamentEventImportApplyResult>(`/tournaments/${tournamentId}/import/events/apply`, {
    csvText,
    includeInactive: options?.includeInactive === true,
  });
}

export async function previewTournamentPlayerImport(
  tournamentId: number,
  text: string,
): Promise<TournamentPlayerImportPreview> {
  return api.post<TournamentPlayerImportPreview>(`/tournaments/${tournamentId}/import/players/preview`, { text });
}

export async function applyTournamentPlayerImport(
  tournamentId: number,
  text: string,
  options?: { createViewerAccounts?: boolean },
): Promise<TournamentPlayerImportApplyResult> {
  return api.post<TournamentPlayerImportApplyResult>(`/tournaments/${tournamentId}/import/players/apply`, {
    text,
    createViewerAccounts: options?.createViewerAccounts === true,
  });
}

export async function applyTournamentAttendeePartnerImport(
  tournamentId: number,
  text: string,
): Promise<TournamentAttendeePartnerImportApplyResult> {
  return api.post<TournamentAttendeePartnerImportApplyResult>(`/tournaments/${tournamentId}/import/attendee-partners/apply`, { text });
}

export async function purgeTournamentImportedData(
  tournamentId: number,
  confirmation: string,
): Promise<TournamentImportPurgeResult> {
  return api.post<TournamentImportPurgeResult>(`/tournaments/${tournamentId}/imports/purge`, { confirmation });
}

export async function recordTournamentMatchScore(
  tournamentId: number,
  matchId: number,
  sets: Array<{ reg1Score: number; reg2Score: number }>,
  options?: { confirmDownstreamImpact?: boolean },
): Promise<{ ok: true; winnerId: number; sets: TournamentMatchSet[]; downstreamCleared?: number }> {
  return api.put<{ ok: true; winnerId: number; sets: TournamentMatchSet[]; downstreamCleared?: number }>(
    `/tournaments/${tournamentId}/matches/${matchId}/score`,
    { sets, confirmDownstreamImpact: options?.confirmDownstreamImpact },
  );
}

export async function updateTournamentMatchSchedule(
  tournamentId: number,
  matchId: number,
  data: {
    courtNumber?: number | null;
    scheduledAt?: string | null;
    status?: 'pending' | 'in_progress' | 'cancelled';
  },
): Promise<void> {
  await api.put(`/tournaments/${tournamentId}/matches/${matchId}/schedule`, data);
}

export async function progressTournamentDivision(
  tournamentId: number,
  divisionId: number,
): Promise<{ ok: true; segmentId: number; segmentName: string; matchCount: number }> {
  return api.post<{ ok: true; segmentId: number; segmentName: string; matchCount: number }>(
    `/tournaments/${tournamentId}/divisions/${divisionId}/progress`,
    {},
  );
}

export async function createTournamentSegment(
  tournamentId: number,
  divisionId: number,
  data: {
    name: string;
    stage?: TournamentSegmentStage;
    roundNumber?: number;
    sortOrder?: number;
    pointsToWin?: number;
    winByTwo?: boolean;
    maxSets?: number;
    setsToWin?: number;
    qualifierCount?: number | null;
    pairingMap?: string | TournamentSegmentPairing[] | null;
  },
): Promise<{ id: number }> {
  return api.post<{ id: number }>(`/tournaments/${tournamentId}/divisions/${divisionId}/segments`, data);
}

export async function updateTournamentSegment(
  tournamentId: number,
  divisionId: number,
  segmentId: number,
  data: Partial<{
    name: string;
    stage: TournamentSegmentStage;
    roundNumber: number;
    sortOrder: number;
    pointsToWin: number;
    winByTwo: boolean;
    maxSets: number;
    setsToWin: number;
    qualifierCount: number | null;
    pairingMap: string | TournamentSegmentPairing[] | null;
  }>,
): Promise<void> {
  await api.put(`/tournaments/${tournamentId}/divisions/${divisionId}/segments/${segmentId}`, data);
}

export async function deleteTournamentSegment(
  tournamentId: number,
  divisionId: number,
  segmentId: number,
): Promise<void> {
  await api.delete(`/tournaments/${tournamentId}/divisions/${divisionId}/segments/${segmentId}`);
}

export async function createTournament(data: {
  name: string; notes?: string; startsAt?: string | null; endsAt?: string | null; timezone?: string; ratingImpact?: boolean;
}): Promise<{ id: number }> {
  return api.post<{ id: number }>('/tournaments', data);
}

export async function updateTournament(id: number, data: {
  name?: string; notes?: string; startsAt?: string | null; endsAt?: string | null; timezone?: string; ratingImpact?: boolean;
}): Promise<void> {
  await api.put(`/tournaments/${id}`, data);
}

export async function advanceTournamentStatus(id: number): Promise<{ status: TournamentStatus }> {
  return api.put<{ status: TournamentStatus }>(`/tournaments/${id}/status`, {});
}

export async function deleteTournament(id: number): Promise<void> {
  await api.delete(`/tournaments/${id}`);
}

export async function generatePublicToken(id: number): Promise<{ publicToken: string }> {
  return api.post<{ publicToken: string }>(`/tournaments/${id}/share`, {});
}

export async function revokePublicToken(id: number): Promise<void> {
  await api.delete(`/tournaments/${id}/share`);
}

export async function createDivision(tournamentId: number, data: {
  name: string; type?: DivisionType; format?: DivisionFormat;
  drawMethod?: DivisionDrawMethod; pointsToWin?: number; winByTwo?: boolean;
  maxSets?: number; setsToWin?: number; sortOrder?: number;
  startsAt?: string | null; venue?: string | null; eventCost?: number | null; maxEntrants?: number | null;
}): Promise<{ id: number }> {
  return api.post<{ id: number }>(`/tournaments/${tournamentId}/divisions`, data);
}

export async function updateDivision(tournamentId: number, divisionId: number, data: Partial<{
  name: string; type: DivisionType; format: DivisionFormat; drawMethod: DivisionDrawMethod;
  pointsToWin: number; winByTwo: boolean; maxSets: number; setsToWin: number; sortOrder: number;
  startsAt: string | null; venue: string | null; eventCost: number | null; maxEntrants: number | null;
}>): Promise<void> {
  await api.put(`/tournaments/${tournamentId}/divisions/${divisionId}`, data);
}

export async function deleteDivision(tournamentId: number, divisionId: number): Promise<void> {
  await api.delete(`/tournaments/${tournamentId}/divisions/${divisionId}`);
}

export async function addRegistration(tournamentId: number, data: {
  divisionId: number; player1Id?: number | null; player2Id?: number | null;
  user1Id?: number | null; user2Id?: number | null; teamName?: string;
  status?: RegistrationStatus; seed?: number | null;
}): Promise<{ id: number; status: RegistrationStatus }> {
  return api.post<{ id: number; status: RegistrationStatus }>(`/tournaments/${tournamentId}/registrations`, data);
}

export async function updateRegistration(tournamentId: number, regId: number, data: {
  status?: RegistrationStatus; seed?: number | null; teamName?: string;
  player1Id?: number | null; player2Id?: number | null;
}): Promise<void> {
  await api.put(`/tournaments/${tournamentId}/registrations/${regId}`, data);
}

export async function removeRegistration(tournamentId: number, regId: number): Promise<void> {
  await api.delete(`/tournaments/${tournamentId}/registrations/${regId}`);
}

export async function setUserTournamentRole(
  userId: number, tournamentRole: 'organiser' | 'participant' | null
): Promise<void> {
  await api.put(`/auth/users/${userId}/tournament-role`, { tournamentRole });
}
