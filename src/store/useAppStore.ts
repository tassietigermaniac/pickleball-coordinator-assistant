import { create } from 'zustand';
import { saveSessionPlayersInOrder, waitForSessionPlayerSaves, rememberSessionPlayers, prepareSessionPlayerSave, setFailedSessionPlayerDraft, failedSessionPlayerDraft } from '@/utils/sessionPlayerSaves';
import {
  getAllPlayers,
  insertPlayer,
  updatePlayerNameAndRating,
  checkPlayerPpaMembership as checkPlayerPpaMembershipApi,
  checkPlayerDupr as checkPlayerDuprApi,
  deletePlayer,
  insertMatch,
  getRecentMatches,
  deleteMatch,
  updateMatchResult,
  insertSession,
  getAllSessions,
  getActiveSession,
  setActiveSession,
  updateSessionName,
  updateSessionNotes,
  updateSessionPlanning,
  getSessionPlayers,
  updateSessionPlayers,
  refreshSessionOpenSports as refreshSessionOpenSportsApi,
  syncSessionOpenSportsPlanned as syncSessionOpenSportsPlannedApi,
  checkSessionDuprMinimum as checkSessionDuprMinimumApi,
  publishNextQueuedRound as publishNextQueuedRoundApi,
  deleteSession,
  joinActiveSession as joinActiveSessionApi,
  resetAllData,
  getAllClubs,
  getMyClubs,
  getFeatureFlags as getFeatureFlagsApi,
  listMessageThreads,
  getMessageThread,
  createDirectMessageThread,
  createSessionMessageThread,
  createClubAnnouncementThread,
  sendThreadMessage,
  markMessageThreadRead,
  getUnreadMessageCount,
  listNotifications,
  getUnreadNotificationCount,
  markNotificationRead as markNotificationReadApi,
  markAllNotificationsRead as markAllNotificationsReadApi,
  addUserClubMembership,
  removeUserClubMembership,
  createClubApi,
  renameClubApi,
  deleteClubApi,
  getPlanningState,
  savePlanningState as savePlanningStateApi,
  getCurrentUser,
  saveTourState,
  requestPasswordReset as requestPasswordResetApi,
  requestAccess as requestAccessApi,
  resetPasswordWithToken,
  updateAccountEmail as updateAccountEmailApi,
  resendAccountEmailVerification,
  emailPersonalStats,
  type Player,
  type PpaMembershipCheckResult,
  type DuprLookupResult,
  type MatchRow,
  type SessionWithCount,
  type SessionRow,
  type OpenSportsRefreshResult,
  type SessionOpenSportsSyncResult,
  type SessionDuprCheckResult,
  type SessionPlanningPayload,
  type RoundBoardResponse,
  type ClubRecord,
  type FeatureFlags,
  type MessageThread,
  type MessageParticipant,
  type MessageRow,
  type NotificationItem,
  type UserClubMembership,
  type GeneratedMatchupConfig,
  type PlanningStateSnapshot,
} from '@/db/database';
import {
  api,
  changeAuthPassword,
  setAuthToken,
  loadStoredToken,
  setUnauthorizedHandler,
  setClubId,
  loadStoredClubId,
} from '@/lib/api';
import type { AssignableUserRole, UserRole, TournamentRole } from '@/types/auth';
import { avoidRepeatSitOuts, generateSkillMatchups, generateVarietyMatchups } from '@/utils/matchups';

export type AuthUser = {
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
  clubs: UserClubMembership[];
  clubIds: number[];
};
export type UserRecord = {
  id: number;
  username: string;
  role: UserRole;
  tournamentRole: TournamentRole | null;
  clubId: number | null;
  linkedPlayerId: number | null;
  atpEnabled: boolean;
  createdAt: string;
  clubs?: UserClubMembership[];
  clubIds?: number[];
};

export type OpenSportsViewerAccountResult = {
  created: number;
  reset: number;
  skippedExisting: number;
  skippedUnavailable: number;
  message: string;
  accounts: { playerName: string; username: string; password: string }[];
  issues: { playerName: string; reason: string }[];
};

export type OpenSportsSyncResult = {
  added: string[];
  matched: string[];
  notFound: string[];
  availableCount: number;
  unavailableCount: number;
  viewerAccounts: OpenSportsViewerAccountResult | null;
};

function isAdminRole(role: UserRole | undefined): boolean {
  return role === 'admin' || role === 'superuser';
}

function storedNumericClubId(): number | null {
  const stored = loadStoredClubId();
  return typeof stored === 'number' ? stored : null;
}

function chooseUserClub(
  user: Pick<AuthUser, 'clubId'>,
  memberships: UserClubMembership[],
  preferredClubId: number | null,
): number | null {
  const membershipIds = new Set(memberships.map((club) => club.id));
  if (preferredClubId !== null && membershipIds.has(preferredClubId)) return preferredClubId;
  if (user.clubId !== null && membershipIds.has(user.clubId)) return user.clubId;
  return memberships[0]?.id ?? null;
}

function defaultSessionName(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

export type AppMode = 'club' | 'tournament';
export type Team = [Player, Player];
export type GameType = 'skill' | 'variety' | 'rating' | 'development' | 'kotc' | 'intercourt';
export type Court = { team1: Team; team2: Team; courtNumber: number; matchupNumber?: number };
export type KotcCourtResult = { courtNumber: number; winnerIds: number[]; loserIds: number[] };
const TOUR_STEP_COUNT = 12;
const APP_MODE_STORAGE_KEY = 'pb_app_mode';

function appModeFromLocation(): AppMode | null {
  if (typeof window !== 'undefined' && window.location.pathname.startsWith('/tournament')) {
    return 'tournament';
  }
  if (typeof window !== 'undefined' && window.location.pathname === '/') {
    return 'club';
  }
  return null;
}

function readStoredAppMode(): AppMode {
  const locationMode = appModeFromLocation();
  if (locationMode) return locationMode;
  if (typeof localStorage === 'undefined') return 'club';
  return localStorage.getItem(APP_MODE_STORAGE_KEY) === 'tournament' ? 'tournament' : 'club';
}

function writeStoredAppMode(mode: AppMode) {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(APP_MODE_STORAGE_KEY, mode);
}

function serializePlanningState(state: {
  unavailablePlayerIds: Set<number>;
  generatedCourts: Court[] | null;
  generatedSittingOutIds: number[] | null;
  generatedConfig: GeneratedMatchupConfig | null;
  sitOutCounts: Record<number, number>;
  lastSitOutIds: number[] | null;
  sitOutsRecordedThisRound: boolean;
  matchupMode: GameType | null;
  matchupIsRanked: boolean;
  kotcResults: KotcCourtResult[] | null;
  kotcNumCourts: number | null;
  kotcPlayerCount: number | null;
  intercourtGroupSize: 4 | 5 | 6;
}): PlanningStateSnapshot {
  return {
    unavailablePlayerIds: Array.from(state.unavailablePlayerIds),
    generatedCourts: state.generatedCourts?.map((court) => ({
      team1: [court.team1[0].id, court.team1[1].id],
      team2: [court.team2[0].id, court.team2[1].id],
      courtNumber: court.courtNumber,
      ...(court.matchupNumber ? { matchupNumber: court.matchupNumber } : {}),
    })) ?? null,
    generatedSittingOutIds: state.generatedCourts ? state.generatedSittingOutIds : null,
    generatedConfig: state.generatedCourts ? state.generatedConfig : null,
    sitOutCounts: Object.fromEntries(
      Object.entries(state.sitOutCounts).map(([id, count]) => [String(id), count]),
    ),
    lastSitOutIds: state.lastSitOutIds,
    sitOutsRecordedThisRound: state.sitOutsRecordedThisRound,
    matchupMode: state.matchupMode,
    matchupIsRanked: state.matchupIsRanked,
    kotcResults: state.kotcResults,
    kotcNumCourts: state.kotcNumCourts,
    kotcPlayerCount: state.kotcPlayerCount,
    intercourtGroupSize: state.intercourtGroupSize,
  };
}

function hydratePlanningCourts(
  snapshots: PlanningStateSnapshot['generatedCourts'],
  players: Player[],
): Court[] | null {
  if (!snapshots) return null;
  const byId = new Map(players.map((p) => [p.id, p]));
  const courts: Court[] = [];
  for (const court of snapshots) {
    const team1 = court.team1.map((id) => byId.get(id));
    const team2 = court.team2.map((id) => byId.get(id));
    if (team1.length !== 2 || team2.length !== 2 || team1.some((p) => !p) || team2.some((p) => !p)) continue;
    courts.push({
      team1: team1 as Team,
      team2: team2 as Team,
      courtNumber: court.courtNumber,
      ...(court.matchupNumber ? { matchupNumber: court.matchupNumber } : {}),
    });
  }
  return courts.length > 0 ? courts : null;
}

interface AppState {
  players: Player[];
  recentMatches: MatchRow[];
  unavailablePlayerIds: Set<number>;
  generatedCourts: Court[] | null;
  generatedSittingOutIds: number[] | null;
  generatedConfig: GeneratedMatchupConfig | null;
  sitOutCounts: Record<number, number>;
  lastSitOutIds: number[] | null;
  sitOutsRecordedThisRound: boolean;
  sessions: SessionWithCount[];
  activeSession: SessionRow | null;
  isLoading: boolean;
  error: string | null;
  kotcResults: KotcCourtResult[] | null;
  kotcNumCourts: number | null;
  kotcPlayerCount: number | null;
  intercourtGroupSize: 4 | 5 | 6;
  matchupMode: GameType | null;
  matchupIsRanked: boolean;
  appMode: AppMode;
  featureFlags: FeatureFlags;
  messageThreads: MessageThread[];
  activeMessageThread: MessageThread | null;
  activeMessageParticipants: MessageParticipant[];
  activeThreadMessages: MessageRow[];
  messageThreadsCursor: string | null;
  activeThreadMessagesCursor: string | null;
  messageLoading: boolean;
  messageError: string | null;
  unreadMessageCount: number;
  notifications: NotificationItem[];
  notificationsCursor: string | null;
  notificationLoading: boolean;
  notificationError: string | null;
  unreadNotificationCount: number;
  tourStep: number | null;
  tourOffered: boolean;
  tourCompleted: boolean;
  setAppMode: (mode: AppMode) => void;
  syncAppModeFromLocation: () => void;
  loadFeatureFlags: () => Promise<void>;
  refreshUnreadCounts: () => Promise<void>;
  loadMessageThreads: (append?: boolean) => Promise<void>;
  openMessageThread: (threadId: number) => Promise<boolean>;
  startDirectMessage: (targetUserId: number) => Promise<void>;
  startSessionMessage: (sessionId: number) => Promise<void>;
  startClubAnnouncement: (title: string, body: string) => Promise<void>;
  sendMessage: (threadId: number, body: string) => Promise<void>;
  markThreadRead: (threadId: number) => Promise<void>;
  clearMessageError: () => void;
  loadNotifications: (append?: boolean) => Promise<void>;
  markNotificationRead: (id: number) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  clearNotificationError: () => void;
  setMatchupMode: (mode: GameType | null) => void;
  setMatchupIsRanked: (v: boolean) => void;
  setIntercourtGroupSize: (size: 4 | 5 | 6) => void;
  startTour: () => void;
  goToPreviousTourStep: () => void;
  advanceTour: () => void;
  skipTourStep: () => void;
  endTour: () => void;
  setTourOffered: (offered: boolean) => void;
  setTourCompleted: (completed: boolean) => void;
  loadPlanningState: () => Promise<void>;
  savePlanningState: () => Promise<void>;
  debugMode: boolean;
  toggleDebugMode: () => void;
  createDebugPlayers: () => Promise<void>;
  createNamedPlayers: (count: number, randomRatings: boolean) => Promise<void>;
  runDebugSimulation: () => Promise<void>;

  // Clubs
  clubs: ClubRecord[];
  selectedClubId: number | 'all';
  loadClubs: () => Promise<void>;
  loadMyClubs: () => Promise<void>;
  createClub: (name: string) => Promise<void>;
  renameClub: (id: number, name: string) => Promise<void>;
  deleteClub: (id: number) => Promise<void>;
  selectClub: (id: number | 'all') => void;

  // Auth
  authUser: AuthUser | null;
  login: (username: string, password: string) => Promise<void>;
  logout: () => void;
  initAuth: () => boolean;
  requestPasswordReset: (identifier: string) => Promise<void>;
  requestAccess: (payload: { name: string; email: string; club?: string; role?: string; message?: string }) => Promise<void>;
  resetPassword: (token: string, newPassword: string) => Promise<void>;
  refreshAuthUser: () => Promise<void>;
  listUsers: () => Promise<UserRecord[]>;
  createUser: (username: string, password: string, role: AssignableUserRole, clubId?: number | null) => Promise<void>;
  editUser: (id: number, updates: { username?: string; newPassword?: string; role?: AssignableUserRole; clubId?: number | null; linkedPlayerId?: number | null; atpEnabled?: boolean }) => Promise<void>;
  deleteUser: (id: number) => Promise<void>;
  addUserClub: (userId: number, clubId: number) => Promise<void>;
  removeUserClub: (userId: number, clubId: number) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  updateEmail: (email: string | null) => Promise<void>;
  resendEmailVerification: () => Promise<void>;
  emailMyStats: () => Promise<void>;

  loadPlayers: () => Promise<void>;
  addPlayer: (name: string, rating: number) => Promise<void>;
  editPlayer: (id: number, name: string, rating: number, ppaMembershipStatus?: Player['ppaMembershipStatus'], ppaMemberNumber?: string | null, dupr?: { duprStatus?: Player['duprStatus']; duprId?: string | null; duprSingles?: number | null; duprDoubles?: number | null }) => Promise<void>;
  checkPlayerPpaMembership: (id: number) => Promise<PpaMembershipCheckResult>;
  checkPlayerDupr: (id: number) => Promise<DuprLookupResult>;
  removePlayer: (id: number) => Promise<void>;
  toggleAvailability: (id: number) => void;
  saveAvailability: () => Promise<void>;
  loadLiveAvailability: () => Promise<void>;
  availabilitySavePending: number;
  availabilitySaveError: string | null;
  setAllAvailability: (available: boolean) => void;
  syncOpenSports: (attendeeNames: string[], options?: { createViewerAccounts?: boolean; resetViewerPasswords?: boolean }) => Promise<OpenSportsSyncResult>;
  createPlayerViewerAccount: (playerId: number) => Promise<{ username: string; password: string; message: string }>;
  setGeneratedCourts: (courts: Court[] | null, sittingOutIds?: number[], generatedConfig?: GeneratedMatchupConfig | null) => void;
  recordSitOuts: (playerIds: number[]) => void;
  clearRecordedSitOuts: () => void;
  resolveLastSitOutIds: (sessionId: number | null) => Promise<number[]>;
  resetSitOutCounts: () => void;
  resetRound: () => void;
  recordSitOutsForRound: () => void;

  loadSessions: () => Promise<void>;
  createSession: (name?: string, notes?: string, planning?: SessionPlanningPayload) => Promise<number | null>;
  renameSession: (id: number, name: string) => Promise<void>;
  editSessionNotes: (id: number, notes: string) => Promise<void>;
  editSessionPlanning: (id: number, planning: SessionPlanningPayload) => Promise<void>;
  loadSessionPlayerIds: (id: number) => Promise<number[]>;
  saveSessionPlayers: (id: number, playerIds: number[], previousPlayerIds?: number[]) => Promise<void>;
  applySessionPlayersToAvailability: (id: number) => Promise<number>;
  refreshSessionOpenSports: (id: number, url?: string | null) => Promise<OpenSportsRefreshResult | null>;
  syncSessionOpenSportsPlanned: (id: number, url?: string | null) => Promise<SessionOpenSportsSyncResult | null>;
  checkSessionDuprMinimum: (id: number, minimum?: number | null) => Promise<SessionDuprCheckResult | null>;
  publishNextQueuedRound: (id: number) => Promise<RoundBoardResponse | null>;
  activateSession: (id: number) => Promise<void>;
  deactivateSession: () => Promise<void>;
  joinActiveSession: (sessionId: number) => Promise<void>;
  removeSession: (id: number) => Promise<void>;

  loadRecentMatches: () => Promise<void>;
  recordResult: (
    team1: Player[],
    team2: Player[],
    team1Score: number,
    team2Score: number,
    courtNumber?: number | null,
    isRanked?: boolean,
    gameType?: GameType,
  ) => Promise<number | null>;
  undoMatch: (matchId: number) => Promise<void>;
  editMatchResult: (matchId: number, newTeam1Score: number, newTeam2Score: number) => Promise<void>;

  clearError: () => void;
  resetAll: (confirmation: string) => Promise<void>;

  startKotc: (numCourts: number, playerCount: number) => void;
  endKotc: () => void;
  recordKotcCourtResult: (courtNumber: number, winnerIds: number[], loserIds: number[]) => void;
  removeKotcCourtResult: (courtNumber: number) => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  players: [],
  recentMatches: [],
  unavailablePlayerIds: new Set<number>(),
  generatedCourts: null,
  generatedSittingOutIds: null,
  generatedConfig: null,
  sitOutCounts: {},
  lastSitOutIds: null,
  sitOutsRecordedThisRound: false,
  sessions: [],
  activeSession: null,
  isLoading: false,
  error: null,
  kotcResults: null,
  kotcNumCourts: null,
  kotcPlayerCount: null,
  intercourtGroupSize: 4,
  matchupMode: null,
  matchupIsRanked: true,
  appMode: readStoredAppMode(),
  featureFlags: { notificationsEnabled: false, messagingEnabled: false },
  messageThreads: [],
  activeMessageThread: null,
  activeMessageParticipants: [],
  activeThreadMessages: [],
  messageThreadsCursor: null,
  activeThreadMessagesCursor: null,
  messageLoading: false,
  messageError: null,
  unreadMessageCount: 0,
  notifications: [],
  notificationsCursor: null,
  notificationLoading: false,
  notificationError: null,
  unreadNotificationCount: 0,
  tourStep: null,
  tourOffered: false,
  tourCompleted: false,
  debugMode: false,
  authUser: null,
  clubs: [],
  selectedClubId: 'all',

  setAppMode: (mode) => {
    writeStoredAppMode(mode);
    if (typeof window !== 'undefined') {
      const nextPath = mode === 'tournament' ? '/tournament' : '/';
      if (window.location.pathname !== nextPath) {
        window.history.pushState({}, '', nextPath);
      }
    }
    set({ appMode: mode });
  },

  syncAppModeFromLocation: () => {
    const mode = appModeFromLocation();
    if (!mode) return;
    writeStoredAppMode(mode);
    set({ appMode: mode });
  },

  // ── Auth ────────────────────────────────────────────────────────────────────

  loadFeatureFlags: async () => {
    try {
      const featureFlags = await getFeatureFlagsApi();
      set({ featureFlags });
    } catch {
      set({ featureFlags: { notificationsEnabled: false, messagingEnabled: false } });
    }
  },

  refreshUnreadCounts: async () => {
    const { authUser, featureFlags } = get();
    if (!authUser) {
      set({ unreadMessageCount: 0, unreadNotificationCount: 0 });
      return;
    }
    const [messageResult, notificationResult] = await Promise.all([
      featureFlags.messagingEnabled
        ? getUnreadMessageCount().catch(() => null)
        : Promise.resolve({ count: 0 }),
      featureFlags.notificationsEnabled
        ? getUnreadNotificationCount().catch(() => null)
        : Promise.resolve({ count: 0 }),
    ]);
    set((state) => ({
      unreadMessageCount: messageResult ? messageResult.count : state.unreadMessageCount,
      unreadNotificationCount: notificationResult ? notificationResult.count : state.unreadNotificationCount,
    }));
  },

  loadMessageThreads: async (append = false) => {
    const cursor = append ? get().messageThreadsCursor ?? undefined : undefined;
    if (append && !cursor) return;
    set({ messageLoading: true, messageError: null });
    try {
      const page = await listMessageThreads(cursor);
      set((state) => ({
        messageThreads: append ? [...state.messageThreads, ...page.threads] : page.threads,
        messageThreadsCursor: page.nextCursor,
        messageLoading: false,
      }));
    } catch (err) {
      set({ messageLoading: false, messageError: errorMessage(err, 'Could not load messages.') });
    }
  },

  openMessageThread: async (threadId) => {
    set({ messageLoading: true, messageError: null });
    try {
      const page = await getMessageThread(threadId);
      set({
        activeMessageThread: page.thread,
        activeMessageParticipants: page.participants,
        activeThreadMessages: page.messages,
        activeThreadMessagesCursor: page.nextCursor,
        messageLoading: false,
      });
      await get().markThreadRead(threadId);
      return true;
    } catch (err) {
      set({ messageLoading: false, messageError: errorMessage(err, 'Could not open this conversation.') });
      return false;
    }
  },

  startDirectMessage: async (targetUserId) => {
    set({ messageLoading: true, messageError: null });
    try {
      const selectedClubId = get().selectedClubId;
      const result = await createDirectMessageThread(
        targetUserId,
        typeof selectedClubId === 'number' ? selectedClubId : undefined,
      );
      set((state) => ({
        messageThreads: [result.thread, ...state.messageThreads.filter((thread) => thread.id !== result.thread.id)],
        messageLoading: false,
      }));
      await get().openMessageThread(result.thread.id);
    } catch (err) {
      set({ messageLoading: false, messageError: errorMessage(err, 'Could not start that message.') });
    }
  },

  startSessionMessage: async (sessionId) => {
    set({ messageLoading: true, messageError: null });
    try {
      const result = await createSessionMessageThread(sessionId);
      set((state) => ({
        messageThreads: [result.thread, ...state.messageThreads.filter((thread) => thread.id !== result.thread.id)],
        messageLoading: false,
      }));
      await get().openMessageThread(result.thread.id);
    } catch (err) {
      set({ messageLoading: false, messageError: errorMessage(err, 'Could not open session chat.') });
    }
  },

  startClubAnnouncement: async (title, body) => {
    const text = body.trim();
    if (!text) return;
    set({ messageLoading: true, messageError: null });
    try {
      const selectedClubId = get().selectedClubId;
      const result = await createClubAnnouncementThread(
        title.trim(),
        text,
        typeof selectedClubId === 'number' ? selectedClubId : undefined,
      );
      set((state) => ({
        messageThreads: [result.thread, ...state.messageThreads.filter((thread) => thread.id !== result.thread.id)],
        messageLoading: false,
      }));
      await get().openMessageThread(result.thread.id);
    } catch (err) {
      set({ messageLoading: false, messageError: errorMessage(err, 'Could not send club announcement.') });
      throw err;
    }
  },

  sendMessage: async (threadId, body) => {
    const text = body.trim();
    if (!text) return;
    set({ messageLoading: true, messageError: null });
    try {
      const result = await sendThreadMessage(threadId, text);
      set((state) => {
        const updatedThread = state.activeMessageThread?.id === threadId
          ? { ...state.activeMessageThread, lastMessage: result.message, updatedAt: result.message.createdAt, unreadCount: 0 }
          : null;
        return {
          activeMessageThread: updatedThread ?? state.activeMessageThread,
          activeThreadMessages: state.activeMessageThread?.id === threadId
            ? [...state.activeThreadMessages, result.message]
            : state.activeThreadMessages,
          messageThreads: state.messageThreads.map((thread) => (
            thread.id === threadId
              ? { ...thread, lastMessage: result.message, updatedAt: result.message.createdAt, unreadCount: 0 }
              : thread
          )),
          messageLoading: false,
        };
      });
      await get().refreshUnreadCounts();
    } catch (err) {
      set({ messageLoading: false, messageError: errorMessage(err, 'Could not send message.') });
      throw err;
    }
  },

  markThreadRead: async (threadId) => {
    try {
      await markMessageThreadRead(threadId);
      const now = new Date().toISOString();
      set((state) => ({
        activeMessageThread: state.activeMessageThread?.id === threadId
          ? { ...state.activeMessageThread, lastReadAt: now, unreadCount: 0 }
          : state.activeMessageThread,
        messageThreads: state.messageThreads.map((thread) => (
          thread.id === threadId ? { ...thread, lastReadAt: now, unreadCount: 0 } : thread
        )),
        unreadMessageCount: Math.max(0, state.unreadMessageCount - (state.activeMessageThread?.id === threadId ? state.activeMessageThread.unreadCount : 0)),
      }));
      await get().refreshUnreadCounts();
    } catch {
      // Read receipts should not block opening a thread.
    }
  },

  clearMessageError: () => set({ messageError: null }),

  loadNotifications: async (append = false) => {
    const cursor = append ? get().notificationsCursor ?? undefined : undefined;
    if (append && !cursor) return;
    set({ notificationLoading: true, notificationError: null });
    try {
      const page = await listNotifications(cursor);
      set((state) => ({
        notifications: append ? [...state.notifications, ...page.notifications] : page.notifications,
        notificationsCursor: page.nextCursor,
        notificationLoading: false,
      }));
    } catch (err) {
      set({ notificationLoading: false, notificationError: errorMessage(err, 'Could not load notifications.') });
    }
  },

  markNotificationRead: async (id) => {
    try {
      await markNotificationReadApi(id);
      const now = new Date().toISOString();
      set((state) => ({
        notifications: state.notifications.map((notification) => (
          notification.id === id ? { ...notification, readAt: notification.readAt ?? now } : notification
        )),
        unreadNotificationCount: Math.max(
          0,
          state.unreadNotificationCount - (state.notifications.find((notification) => notification.id === id && !notification.readAt) ? 1 : 0),
        ),
      }));
    } catch (err) {
      set({ notificationError: errorMessage(err, 'Could not mark notification read.') });
    }
  },

  markAllNotificationsRead: async () => {
    set({ notificationLoading: true, notificationError: null });
    try {
      await markAllNotificationsReadApi();
      const now = new Date().toISOString();
      set((state) => ({
        notifications: state.notifications.map((notification) => ({ ...notification, readAt: notification.readAt ?? now })),
        unreadNotificationCount: 0,
        notificationLoading: false,
      }));
    } catch (err) {
      set({ notificationLoading: false, notificationError: errorMessage(err, 'Could not mark notifications read.') });
    }
  },

  clearNotificationError: () => set({ notificationError: null }),

  initAuth: () => {
    set({ appMode: readStoredAppMode() });
    const token = loadStoredToken();
    if (token) {
      try {
        const encoded = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
        const payload = JSON.parse(new TextDecoder().decode(bytes));
        if (payload.exp * 1000 > Date.now()) {
          set({
            authUser: {
              id: payload.id,
              username: payload.username,
              role: payload.role ?? 'coordinator',
              tournamentRole: payload.tournamentRole ?? null,
              clubId: payload.clubId ?? null,
              linkedPlayerId: payload.linkedPlayerId ?? null,
              email: payload.email ?? null,
              emailVerifiedAt: payload.emailVerifiedAt ?? null,
              tourOffered: Boolean(payload.tourOffered),
              tourCompleted: Boolean(payload.tourCompleted),
              atpEnabled: Boolean(payload.atpEnabled),
              clubs: [],
              clubIds: [],
            },
            tourOffered: Boolean(payload.tourOffered),
            tourCompleted: Boolean(payload.tourCompleted),
          });
          setUnauthorizedHandler(() => set({ authUser: null }));
          // Restore club selection for admin/superuser
          if (isAdminRole(payload.role)) {
            const storedClub = loadStoredClubId();
            set({ selectedClubId: storedClub ?? 'all' });
            setClubId(storedClub ?? 'all');
          } else {
            const selectedClub = storedNumericClubId() ?? payload.clubId ?? null;
            set({ selectedClubId: selectedClub ?? 'all' });
            setClubId(selectedClub);
          }
          return true;
        }
      } catch { /* invalid token */ }
      setAuthToken(null);
    }
    return false;
  },

  login: async (username, password) => {
    const { token, user } = await api.post<{ token: string; user: AuthUser }>(
      '/auth/login', { username, password },
    );
    setAuthToken(token);
    setUnauthorizedHandler(() => set({ authUser: null }));
    set({ appMode: readStoredAppMode() });
    if (isAdminRole(user.role)) {
      const storedClub = loadStoredClubId();
      set({
        authUser: {
          id: user.id,
          username: user.username,
          role: user.role,
          tournamentRole: user.tournamentRole ?? null,
          clubId: null,
          linkedPlayerId: user.linkedPlayerId ?? null,
          email: user.email ?? null,
          emailVerifiedAt: user.emailVerifiedAt ?? null,
          tourOffered: Boolean(user.tourOffered),
          tourCompleted: Boolean(user.tourCompleted),
          atpEnabled: Boolean(user.atpEnabled),
          clubs: [],
          clubIds: [],
        },
        selectedClubId: storedClub ?? 'all',
        tourOffered: Boolean(user.tourOffered),
        tourCompleted: Boolean(user.tourCompleted),
      });
      setClubId(storedClub ?? 'all');
    } else {
      const memberships = await getMyClubs();
      const selectedClub = chooseUserClub(user, memberships, storedNumericClubId());
      set({
        authUser: {
          id: user.id,
          username: user.username,
          role: user.role,
          tournamentRole: user.tournamentRole ?? null,
          clubId: user.clubId ?? null,
          linkedPlayerId: user.linkedPlayerId ?? null,
          email: user.email ?? null,
          emailVerifiedAt: user.emailVerifiedAt ?? null,
          tourOffered: Boolean(user.tourOffered),
          tourCompleted: Boolean(user.tourCompleted),
          atpEnabled: Boolean(user.atpEnabled),
          clubs: memberships,
          clubIds: memberships.map((club) => club.id),
        },
        clubs: memberships.map((club) => ({ ...club, memberCount: 0, createdAt: '' })),
        selectedClubId: selectedClub ?? 'all',
        tourOffered: Boolean(user.tourOffered),
        tourCompleted: Boolean(user.tourCompleted),
      });
      setClubId(selectedClub);
    }
  },

  logout: () => {
    setAuthToken(null);
    setClubId(null);
    writeStoredAppMode('club');
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/tournament')) {
      window.history.pushState({}, '', '/');
    }
    set({
      authUser: null,
      appMode: 'club',
      featureFlags: { notificationsEnabled: false, messagingEnabled: false },
      messageThreads: [],
      activeMessageThread: null,
      activeMessageParticipants: [],
      activeThreadMessages: [],
      messageThreadsCursor: null,
      activeThreadMessagesCursor: null,
      messageLoading: false,
      messageError: null,
      unreadMessageCount: 0,
      notifications: [],
      notificationsCursor: null,
      notificationLoading: false,
      notificationError: null,
      unreadNotificationCount: 0,
      tourStep: null,
      tourOffered: false,
      tourCompleted: false,
      players: [],
      recentMatches: [],
      sessions: [],
      activeSession: null,
      clubs: [],
      selectedClubId: 'all',
      unavailablePlayerIds: new Set(),
      generatedCourts: null,
      generatedSittingOutIds: null,
      generatedConfig: null,
      sitOutCounts: {},
      lastSitOutIds: null,
      sitOutsRecordedThisRound: false,
      kotcResults: null,
      kotcNumCourts: null,
      kotcPlayerCount: null,
      intercourtGroupSize: 4,
      matchupMode: null,
      matchupIsRanked: true,
    });
  },

  listUsers: async () => api.get<UserRecord[]>('/auth/users'),

  requestPasswordReset: async (identifier) => {
    await requestPasswordResetApi(identifier);
  },

  requestAccess: async (payload) => {
    await requestAccessApi(payload);
  },

  resetPassword: async (token, newPassword) => {
    await resetPasswordWithToken(token, newPassword);
  },

  refreshAuthUser: async () => {
    const user = await getCurrentUser();
    const memberships = isAdminRole(user.role) ? [] : await getMyClubs();
    const currentSelectedClubId = get().selectedClubId;
    const preferredClubId = typeof currentSelectedClubId === 'number'
      ? currentSelectedClubId
      : storedNumericClubId();
    const selectedClub = isAdminRole(user.role)
      ? currentSelectedClubId
      : chooseUserClub(user, memberships, preferredClubId);
    if (!isAdminRole(user.role)) setClubId(selectedClub);
    set((state) => ({
      authUser: state.authUser
        ? {
            ...state.authUser,
            username: user.username,
            role: user.role,
            tournamentRole: user.tournamentRole ?? null,
            clubId: (user.role === 'admin' || user.role === 'superuser') ? state.authUser.clubId : user.clubId,
            linkedPlayerId: user.linkedPlayerId,
            email: user.email,
            emailVerifiedAt: user.emailVerifiedAt,
            tourOffered: Boolean(user.tourOffered),
            tourCompleted: Boolean(user.tourCompleted),
            atpEnabled: Boolean(user.atpEnabled),
            clubs: isAdminRole(user.role) ? state.authUser.clubs : memberships,
            clubIds: isAdminRole(user.role) ? state.authUser.clubIds : memberships.map((club) => club.id),
          }
        : state.authUser,
      ...(isAdminRole(user.role) ? {} : {
        clubs: memberships.map((club) => ({ ...club, memberCount: 0, createdAt: '' })),
        selectedClubId: selectedClub ?? 'all',
      }),
      tourOffered: Boolean(user.tourOffered),
      tourCompleted: Boolean(user.tourCompleted),
    }));
  },

  startTour: () => {
    const state = get();
    const nextOffered = true;
    set({
      tourStep: 1,
      tourOffered: nextOffered,
      authUser: state.authUser
        ? { ...state.authUser, tourOffered: nextOffered }
        : state.authUser,
    });
    saveTourState(nextOffered, state.tourCompleted).catch(() => {});
  },

  goToPreviousTourStep: () => {
    set((state) => ({
      tourStep: state.tourStep == null ? null : Math.max(1, state.tourStep - 1),
    }));
  },

  advanceTour: () => {
    const state = get();
    if (state.tourStep == null) return;
    const nextStep = state.tourStep + 1;
    if (nextStep > TOUR_STEP_COUNT) {
      set({
        tourStep: null,
        tourCompleted: true,
        tourOffered: true,
        authUser: state.authUser
          ? { ...state.authUser, tourOffered: true, tourCompleted: true }
          : state.authUser,
      });
      saveTourState(true, true).catch(() => {});
      return;
    }
    set({ tourStep: nextStep });
  },

  skipTourStep: () => {
    get().advanceTour();
  },

  endTour: () => {
    const state = get();
    set({
      tourStep: null,
      tourOffered: true,
      authUser: state.authUser
        ? { ...state.authUser, tourOffered: true }
        : state.authUser,
    });
    saveTourState(true, state.tourCompleted).catch(() => {});
  },

  setTourOffered: (offered) => {
    const state = get();
    set({
      tourOffered: offered,
      authUser: state.authUser
        ? { ...state.authUser, tourOffered: offered }
        : state.authUser,
    });
    saveTourState(offered, state.tourCompleted).catch(() => {});
  },

  setTourCompleted: (completed) => {
    const state = get();
    set({
      tourCompleted: completed,
      authUser: state.authUser
        ? { ...state.authUser, tourCompleted: completed }
        : state.authUser,
    });
    saveTourState(state.tourOffered, completed).catch(() => {});
  },

  createUser: async (username, password, role, clubId = null) => {
    await api.post('/auth/users', { username, password, role, clubId });
  },

  editUser: async (id, updates) => {
    await api.put(`/auth/users/${id}`, updates);
  },

  deleteUser: async (id) => {
    await api.delete(`/auth/users/${id}`);
  },

  addUserClub: async (userId, clubId) => {
    await addUserClubMembership(userId, clubId);
  },

  removeUserClub: async (userId, clubId) => {
    await removeUserClubMembership(userId, clubId);
  },

  changePassword: changeAuthPassword,

  updateEmail: async (email) => {
    const user = await updateAccountEmailApi(email);
    set((state) => ({
      authUser: state.authUser
        ? { ...state.authUser, email: user.email, emailVerifiedAt: user.emailVerifiedAt }
        : state.authUser,
    }));
  },

  resendEmailVerification: async () => {
    await resendAccountEmailVerification();
  },

  emailMyStats: async () => {
    await emailPersonalStats();
  },

  // ── Clubs ───────────────────────────────────────────────────────────────────

  loadClubs: async () => {
    try {
      const clubs = await getAllClubs();
      const { selectedClubId } = get();
      if (selectedClubId !== 'all' && !clubs.some((club) => club.id === selectedClubId)) {
        setClubId('all');
        set({ clubs, selectedClubId: 'all' });
      } else {
        set({ clubs });
      }
    } catch { /* non-admin will get 403, ignore */ }
  },

  loadMyClubs: async () => {
    const { authUser, selectedClubId } = get();
    if (!authUser || isAdminRole(authUser.role)) return;
    const memberships = await getMyClubs();
    const selectedClub = chooseUserClub(
      authUser,
      memberships,
      selectedClubId === 'all' ? storedNumericClubId() : selectedClubId,
    );
    setClubId(selectedClub);
    set({
      authUser: {
        ...authUser,
        clubs: memberships,
        clubIds: memberships.map((club) => club.id),
      },
      clubs: memberships.map((club) => ({ ...club, memberCount: 0, createdAt: '' })),
      selectedClubId: selectedClub ?? 'all',
    });
  },

  createClub: async (name) => {
    await createClubApi(name);
    await get().loadClubs();
  },

  renameClub: async (id, name) => {
    await renameClubApi(id, name);
    await get().loadClubs();
  },

  deleteClub: async (id) => {
    await deleteClubApi(id);
    const { selectedClubId } = get();
    if (selectedClubId === id) {
      get().selectClub('all');
    }
    await get().loadClubs();
  },

  selectClub: (id) => {
    const { authUser } = get();
    if (authUser && !isAdminRole(authUser.role)) {
      if (id === 'all' || !authUser.clubIds.includes(id)) return;
    }
    set({ selectedClubId: id });
    setClubId(id);
    // Clear data so it reloads for the new club context
    set({
      players: [],
      sessions: [],
      activeSession: null,
      recentMatches: [],
      generatedCourts: null,
      generatedSittingOutIds: null,
      generatedConfig: null,
      sitOutCounts: {},
      lastSitOutIds: null,
      sitOutsRecordedThisRound: false,
      unavailablePlayerIds: new Set(),
      kotcResults: null,
      kotcNumCourts: null,
      kotcPlayerCount: null,
      intercourtGroupSize: 4,
      matchupMode: null,
      messageThreads: [],
      activeMessageThread: null,
      activeMessageParticipants: [],
      activeThreadMessages: [],
      messageThreadsCursor: null,
      activeThreadMessagesCursor: null,
      messageError: null,
      unreadMessageCount: 0,
      notifications: [],
      notificationsCursor: null,
      notificationError: null,
      unreadNotificationCount: 0,
    });
    // Reload
    get().loadPlayers().then(() => get().loadPlanningState()).catch(() => {});
    get().loadSessions().catch(() => {});
    get().refreshUnreadCounts().catch(() => {});
  },

  // ── Misc ────────────────────────────────────────────────────────────────────

  clearError: () => set({ error: null }),
  setMatchupMode: (mode) => {
    set({ matchupMode: mode });
    get().savePlanningState().catch(() => {});
  },
  setMatchupIsRanked: (v) => {
    set({ matchupIsRanked: v });
    get().savePlanningState().catch(() => {});
  },
  setIntercourtGroupSize: (size) => {
    set({ intercourtGroupSize: size });
    get().savePlanningState().catch(() => {});
  },
  loadPlanningState: async () => {
    const { authUser, selectedClubId } = get();
    if (!authUser || authUser.role === 'viewer' || ((authUser.role === 'admin' || authUser.role === 'superuser') && selectedClubId === 'all')) return;
    try {
      const state = await getPlanningState();
      const players = get().players.length > 0 ? get().players : await getAllPlayers();
      const playerIds = new Set(players.map((p) => p.id));
      const sitOutCounts: Record<number, number> = {};
      for (const [id, count] of Object.entries(state.sitOutCounts ?? {})) {
        const playerId = Number.parseInt(id, 10);
        if (playerIds.has(playerId)) sitOutCounts[playerId] = count;
      }
      set({
        unavailablePlayerIds: new Set(state.unavailablePlayerIds.filter((id) => playerIds.has(id))),
        generatedCourts: hydratePlanningCourts(state.generatedCourts, players),
        generatedSittingOutIds: state.generatedSittingOutIds
          ? state.generatedSittingOutIds.filter((id) => playerIds.has(id))
          : null,
        generatedConfig: state.generatedCourts ? state.generatedConfig ?? null : null,
        sitOutCounts,
        lastSitOutIds: state.lastSitOutIds?.filter((id) => playerIds.has(id)) ?? null,
        sitOutsRecordedThisRound: state.sitOutsRecordedThisRound,
        matchupMode: state.matchupMode,
        matchupIsRanked: state.matchupIsRanked,
        kotcResults: state.kotcResults,
        kotcNumCourts: state.kotcNumCourts,
        kotcPlayerCount: state.kotcPlayerCount,
        intercourtGroupSize: ([4, 5, 6] as const).includes(state.intercourtGroupSize as 4 | 5 | 6)
          ? (state.intercourtGroupSize as 4 | 5 | 6)
          : 4,
      });
    } catch (err) {
      set({ error: String(err) });
    }
  },
  savePlanningState: async () => {
    const state = get();
    if (!state.authUser || state.authUser.role === 'viewer' || ((state.authUser.role === 'admin' || state.authUser.role === 'superuser') && state.selectedClubId === 'all')) return;
    try {
      await savePlanningStateApi(serializePlanningState(state));
    } catch {
      // Planning state is non-critical; keep the UI responsive if the save races a logout or club switch.
    }
  },
  toggleDebugMode: () => set((s) => ({ debugMode: !s.debugMode })),

  createDebugPlayers: async () => {
    try {
      const used = new Set<string>();
      const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      while (used.size < 26) {
        const name = Array.from({ length: 3 }, () => letters[Math.floor(Math.random() * 26)]).join('');
        if (!used.has(name)) used.add(name);
      }
      for (const name of used) await insertPlayer(name, 5);
      await get().loadPlayers();
    } catch (err) {
      set({ error: String(err) });
    }
  },

  createNamedPlayers: async (count: number, randomRatings: boolean) => {
    const NAMES = [
      // Top 50 male
      'James', 'John', 'Robert', 'Michael', 'William', 'David', 'Richard', 'Joseph', 'Thomas', 'Charles',
      'Christopher', 'Daniel', 'Matthew', 'Anthony', 'Mark', 'Donald', 'Paul', 'Steven', 'Andrew', 'Kenneth',
      'Joshua', 'Kevin', 'Brian', 'George', 'Timothy', 'Ronald', 'Edward', 'Jason', 'Jeffrey', 'Ryan',
      'Jacob', 'Gary', 'Nicholas', 'Eric', 'Jonathan', 'Stephen', 'Larry', 'Justin', 'Scott', 'Brandon',
      'Benjamin', 'Samuel', 'Frank', 'Gregory', 'Raymond', 'Patrick', 'Alexander', 'Jack', 'Dennis', 'Peter',
      // Top 50 female
      'Mary', 'Patricia', 'Jennifer', 'Linda', 'Barbara', 'Elizabeth', 'Susan', 'Jessica', 'Sarah', 'Karen',
      'Lisa', 'Nancy', 'Betty', 'Margaret', 'Sandra', 'Ashley', 'Dorothy', 'Kimberly', 'Emily', 'Donna',
      'Michelle', 'Carol', 'Amanda', 'Melissa', 'Deborah', 'Stephanie', 'Rebecca', 'Sharon', 'Laura', 'Cynthia',
      'Kathleen', 'Amy', 'Angela', 'Shirley', 'Anna', 'Brenda', 'Pamela', 'Emma', 'Nicole', 'Helen',
      'Samantha', 'Katherine', 'Christine', 'Debra', 'Rachel', 'Carolyn', 'Janet', 'Catherine', 'Maria', 'Heather',
    ];
    try {
      const shuffled = [...NAMES].sort(() => Math.random() - 0.5);
      const selected = shuffled.slice(0, Math.min(count, NAMES.length));
      for (const name of selected) {
        const rating = randomRatings ? Math.round((1 + Math.random() * 9) * 10) / 10 : 5;
        await insertPlayer(name, rating);
      }
      await get().loadPlayers();
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  runDebugSimulation: async () => {
    set({ isLoading: true, error: null });
    try {
      const state = get();
      const mode = state.matchupMode ?? 'skill';

      if (mode === 'rating') throw new Error('Simulation does not support Rating Order mode — it requires manual sit-out selection. Switch to Skill or Variety first.');
      if (mode === 'kotc') throw new Error('Simulation does not support King of the Court mode. Switch to Skill or Variety first.');
      if (mode === 'development') throw new Error('Simulation does not support Development Mix mode. Switch to Skill or Variety first.');

      const availablePlayers = state.players.filter((p) => !state.unavailablePlayerIds.has(p.id));
      if (availablePlayers.length < 18) {
        throw new Error(`At least 18 available players are required. Currently ${availablePlayers.length} available.`);
      }

      // Use the first 18 available players for the simulation
      const simPlayers = availablePlayers.slice(0, 18);
      const isRanked = state.matchupIsRanked;
      const { activeSession } = state;
      const numCourts = Math.floor(simPlayers.length / 4);

      // Run 20 rounds
      for (let round = 0; round < 20; round++) {
        const sitOutCounts = avoidRepeatSitOuts(get().sitOutCounts, get().lastSitOutIds);
        const useVariety = mode === 'variety' || mode === 'intercourt';
        const { courts, sittingOut } = useVariety
          ? generateVarietyMatchups(simPlayers, sitOutCounts, new Map(), numCourts)
          : generateSkillMatchups(simPlayers, sitOutCounts, numCourts);

        set({ generatedCourts: courts, generatedSittingOutIds: sittingOut.map((p) => p.id), generatedConfig: null });
        if (sittingOut.length > 0) get().recordSitOuts(sittingOut.map((p) => p.id));

        for (const court of courts) {
          const s2 = Math.floor(Math.random() * 11);
          await get().recordResult(court.team1, court.team2, 11, s2, court.courtNumber, isRanked, mode === 'intercourt' ? 'variety' : mode);
        }
      }

      set({ generatedCourts: null, generatedSittingOutIds: null, generatedConfig: null, isLoading: false });
      await get().loadPlayers();
      await get().loadRecentMatches();
    } catch (err) {
      set({ error: String(err), isLoading: false });
      throw err;
    }
  },

  // ── KOTC ────────────────────────────────────────────────────────────────────

  startKotc: (numCourts, playerCount) =>
    {
      set({ kotcResults: [], kotcNumCourts: numCourts, kotcPlayerCount: playerCount });
      get().savePlanningState().catch(() => {});
    },

  endKotc: () =>
    {
      set({ kotcResults: null, kotcNumCourts: null, kotcPlayerCount: null, sitOutCounts: {} });
      get().savePlanningState().catch(() => {});
    },

  recordKotcCourtResult: (courtNumber, winnerIds, loserIds) =>
    {
      set((state) => {
        const existing = (state.kotcResults ?? []).filter((r) => r.courtNumber !== courtNumber);
        return { kotcResults: [...existing, { courtNumber, winnerIds, loserIds }] };
      });
      get().savePlanningState().catch(() => {});
    },

  removeKotcCourtResult: (courtNumber) =>
    {
      set((state) => ({
        kotcResults: (state.kotcResults ?? []).filter((r) => r.courtNumber !== courtNumber),
      }));
      get().savePlanningState().catch(() => {});
    },

  // ── Reset ───────────────────────────────────────────────────────────────────

  resetAll: async (confirmation) => {
    await resetAllData(confirmation);
    setClubId('all');
    set({
      players: [],
      recentMatches: [],
      clubs: [],
      selectedClubId: 'all',
      sessions: [],
      activeSession: null,
      generatedCourts: null,
      generatedSittingOutIds: null,
      generatedConfig: null,
      sitOutCounts: {},
      lastSitOutIds: null,
      sitOutsRecordedThisRound: false,
      unavailablePlayerIds: new Set(),
      kotcResults: null,
      kotcNumCourts: null,
      kotcPlayerCount: null,
      intercourtGroupSize: 4,
      matchupMode: null,
      matchupIsRanked: true,
      isLoading: false,
      error: null,
    });
  },

  setGeneratedCourts: (courts, sittingOutIds = [], generatedConfig = null) => {
    set({
      generatedCourts: courts,
      generatedSittingOutIds: courts ? sittingOutIds : null,
      generatedConfig: courts ? generatedConfig : null,
    });
    get().savePlanningState().catch(() => {});
  },

  recordSitOuts: (playerIds) => {
    set((state) => {
      const next = { ...state.sitOutCounts };
      for (const id of playerIds) next[id] = (next[id] ?? 0) + 1;
      return { sitOutCounts: next, lastSitOutIds: playerIds };
    });
    get().savePlanningState().catch(() => {});
  },

  // Once a round is published or queued, the session itself holds the latest sit-outs.
  clearRecordedSitOuts: () => {
    set({ lastSitOutIds: null });
    get().savePlanningState().catch(() => {});
  },

  // Who rested in the round before the one being generated. Rounds entered on the
  // Record tab are only known here; live and queued rounds come from the session.
  resolveLastSitOutIds: async (sessionId) => {
    const recorded = get().lastSitOutIds;
    if (recorded) return recorded;
    if (sessionId === null) return [];
    return (await getSessionPlayers(sessionId)).lastSitOutIds ?? [];
  },

  resetSitOutCounts: () => {
    set({ sitOutCounts: {} });
    get().savePlanningState().catch(() => {});
  },

  resetRound: () => {
    set({ sitOutsRecordedThisRound: false });
    get().savePlanningState().catch(() => {});
  },

  recordSitOutsForRound: () => {
    const { generatedCourts, generatedSittingOutIds, players, unavailablePlayerIds, sitOutsRecordedThisRound } = get();
    if (sitOutsRecordedThisRound || !generatedCourts) return;
    const sittingOutIds = generatedSittingOutIds !== null
      ? generatedSittingOutIds
      : (() => {
          const playingIds = new Set(
            generatedCourts.flatMap((c) => [...c.team1, ...c.team2].map((p) => p.id)),
          );
          return players
            .filter((p) => !unavailablePlayerIds.has(p.id) && !playingIds.has(p.id))
            .map((p) => p.id);
        })();
    get().recordSitOuts(sittingOutIds);
    set({ sitOutsRecordedThisRound: true });
    get().savePlanningState().catch(() => {});
  },

  // ── Sessions ─────────────────────────────────────────────────────────────────

  loadSessions: async () => {
    try {
      const [sessions, activeSession] = await Promise.all([getAllSessions(), getActiveSession()]);
      set((state) => ({ sessions, activeSession, ...(state.activeSession?.id !== activeSession?.id ? { sitOutCounts: {} } : {}),
        // On first load there is no previous session, so keep what was saved.
        ...(state.activeSession && state.activeSession.id !== activeSession?.id ? { lastSitOutIds: null } : {}) }));
    } catch (err) {
      set({ error: String(err) });
    }
  },

  createSession: async (name, notes = '', planning = {}) => {
    try {
      const sessionName = name ?? defaultSessionName();
      const id = await insertSession(sessionName, notes, planning);
      await get().loadSessions();
      return id;
    } catch (err) {
      set({ error: String(err) });
      return null;
    }
  },

  renameSession: async (id, name) => {
    try {
      await updateSessionName(id, name);
      await get().loadSessions();
    } catch (err) {
      set({ error: String(err) });
    }
  },

  editSessionNotes: async (id, notes) => {
    try {
      await updateSessionNotes(id, notes);
      await get().loadSessions();
    } catch (err) {
      set({ error: String(err) });
    }
  },

  activateSession: async (id) => {
    set({ error: null });
    try {
      await setActiveSession(id);
      set({ sitOutCounts: {}, lastSitOutIds: null });
      await get().loadSessions();
    } catch (err) {
      set({ error: String(err) });
    }
  },

  deactivateSession: async () => {
    set({ error: null });
    try {
      await setActiveSession(null);
      set({ sitOutCounts: {}, lastSitOutIds: null });
      await get().loadSessions();
    } catch (err) {
      set({ error: String(err) });
    }
  },

  joinActiveSession: async (sessionId) => {
    try {
      await joinActiveSessionApi(sessionId);
      await get().loadSessions();
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  removeSession: async (id) => {
    set({ error: null });
    try {
      await deleteSession(id);
      await get().loadSessions();
    } catch (err) {
      set({ error: String(err) });
    }
  },

  // ── Players ──────────────────────────────────────────────────────────────────

  loadLiveAvailability: async () => {
    const { activeSession, selectedClubId, unavailablePlayerIds, authUser } = get();
    if (!activeSession || authUser?.role === 'viewer') { set({ availabilitySaveError: null }); return; }
    try {
      await waitForSessionPlayerSaves(activeSession.id);
    } catch (err) {
      const draft = failedSessionPlayerDraft(activeSession.id);
      if (draft && get().activeSession?.id === activeSession.id && get().selectedClubId === selectedClubId) {
        set({ unavailablePlayerIds: new Set(get().players.filter((p) => !draft.includes(p.id)).map((p) => p.id)), availabilitySaveError: String(err) });
      }
      throw err;
    }
    const roster = await getSessionPlayers(activeSession.id);
    if (get().activeSession?.id !== activeSession.id || get().selectedClubId !== selectedClubId || get().unavailablePlayerIds !== unavailablePlayerIds) return;
    if (!roster.hasPublishedRound) { set({ availabilitySaveError: null }); return; }
    rememberSessionPlayers(activeSession.id, roster.playerIds);
    const ids = new Set(roster.playerIds);
    const sitOutCounts = roster.roundStatus === 'cancelled' ? {} : { ...get().sitOutCounts };
    for (const [id, count] of Object.entries(roster.sitOutCounts)) {
      const playerId = Number(id);
      sitOutCounts[playerId] = Math.max(sitOutCounts[playerId] ?? 0, count);
    }
    set({
      unavailablePlayerIds: new Set(get().players.filter((p) => !ids.has(p.id)).map((p) => p.id)),
      sitOutCounts,
      availabilitySaveError: null,
    });
  },

  saveAvailability: async () => {
    const { activeSession, selectedClubId, players, unavailablePlayerIds } = get();
    const ids = players.filter((p) => !unavailablePlayerIds.has(p.id)).map((p) => p.id);
    set((state) => ({ availabilitySavePending: state.availabilitySavePending + 1, availabilitySaveError: null }));
    try {
      if (activeSession) {
        await saveSessionPlayersInOrder(activeSession.id, async () => {
          if (get().selectedClubId !== selectedClubId) throw new Error('The club changed before player changes could be saved.');
          const result = await updateSessionPlayers(activeSession.id, ids, prepareSessionPlayerSave(activeSession.id, ids));
          rememberSessionPlayers(activeSession.id, ids);
          setFailedSessionPlayerDraft(activeSession.id, null);
          if (get().selectedClubId === selectedClubId && get().activeSession?.id === activeSession.id && get().unavailablePlayerIds === unavailablePlayerIds) {
            const savedIds = new Set(result.playerIds);
            set({ unavailablePlayerIds: new Set(get().players.filter((p) => !savedIds.has(p.id)).map((p) => p.id)) });
            rememberSessionPlayers(activeSession.id, result.playerIds);
          }
        });
      }
      await get().savePlanningState();
      if (get().activeSession?.id === activeSession?.id && get().selectedClubId === selectedClubId) set({ availabilitySaveError: null });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (activeSession) setFailedSessionPlayerDraft(activeSession.id, ids);
      if (get().activeSession?.id === activeSession?.id && get().selectedClubId === selectedClubId) set({ error: message, availabilitySaveError: message });
      throw err;
    } finally {
      set((state) => ({ availabilitySavePending: Math.max(0, state.availabilitySavePending - 1) }));
    }
  },

  availabilitySavePending: 0,
  availabilitySaveError: null,

  toggleAvailability: (id) => {
    set((state) => {
      const next = new Set(state.unavailablePlayerIds);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return { unavailablePlayerIds: next };
    });
    get().saveAvailability().catch(() => {});
  },

  setAllAvailability: (available) => {
    set((state) => ({
      unavailablePlayerIds: available
        ? new Set()
        : new Set(state.players.map((p) => p.id)),
    }));
    get().saveAvailability().catch(() => {});
  },

  syncOpenSports: async (attendeeNames, options = {}) => {
    const { authUser, selectedClubId } = get();
    if ((authUser?.role === 'admin' || authUser?.role === 'superuser') && selectedClubId === 'all') {
      throw new Error('Choose a specific club before syncing OpenSports attendees.');
    }

    // Guard: don't do anything if attendee list is empty
    if (attendeeNames.length === 0) {
      return { added: [], matched: [], notFound: [], availableCount: 0, unavailableCount: 0, viewerAccounts: null };
    }

    // Reload players to ensure we have the latest list
    await get().loadPlayers();
    const players = get().players;

    const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
    const nameMap = new Map(players.map((p) => [normalize(p.name), p.id]));

    const added: string[] = [];
    const matched: string[] = [];
    const notFound: string[] = [];

    // First pass: determine which names need to be added
    for (const name of attendeeNames) {
      if (nameMap.has(normalize(name))) {
        matched.push(name);
      } else {
        // Add with default rating 5
        try {
          await insertPlayer(name, 5);
          added.push(name);
        } catch (err) {
          const reason = err instanceof Error ? err.message : 'Could not add player';
          console.warn(`[OpenSports Sync] Could not add an attendee: ${reason}`);
          notFound.push(`${name} (${reason})`);
        }
      }
    }

    // Reload so newly added players have IDs
    await get().loadPlayers();
    const updatedPlayers = get().players;
    const updatedMap = new Map(updatedPlayers.map((p) => [normalize(p.name), p.id]));

    // Mark ALL players unavailable, then activate only attendees
    const allUnavailable = new Set(updatedPlayers.map((p) => p.id));
    for (const name of attendeeNames) {
      const id = updatedMap.get(normalize(name));
      if (id !== undefined) allUnavailable.delete(id);
    }

    const availableCount = updatedPlayers.length - allUnavailable.size;
    const unavailableCount = allUnavailable.size;

    set({ unavailablePlayerIds: allUnavailable });
    get().savePlanningState().catch(() => {});

    const viewerAccounts = options.createViewerAccounts || options.resetViewerPasswords
      ? await api.post<OpenSportsViewerAccountResult>('/opensports/viewer-accounts', {
        names: attendeeNames,
        createViewerAccounts: options.createViewerAccounts === true,
        resetViewerPasswords: options.resetViewerPasswords === true,
      })
      : null;

    return { added, matched, notFound, availableCount, unavailableCount, viewerAccounts };
  },

  editSessionPlanning: async (id, planning) => {
    try {
      await updateSessionPlanning(id, planning);
      await get().loadSessions();
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  loadSessionPlayerIds: async (id) => {
    await waitForSessionPlayerSaves(id);
    const result = await getSessionPlayers(id);
    rememberSessionPlayers(id, result.playerIds);
    return result.playerIds;
  },

  saveSessionPlayers: async (id, playerIds, previousPlayerIds) => {
    if (get().activeSession?.id === id) {
      const selectedIds = new Set(playerIds);
      set({ unavailablePlayerIds: new Set(get().players.filter((p) => !selectedIds.has(p.id)).map((p) => p.id)) });
    }
    try {
      await saveSessionPlayersInOrder(id, async () => {
        const result = await updateSessionPlayers(id, playerIds, prepareSessionPlayerSave(id, playerIds, previousPlayerIds));
        rememberSessionPlayers(id, result.playerIds);
        setFailedSessionPlayerDraft(id, null);
        if (get().activeSession?.id === id) {
          const savedIds = new Set(result.playerIds);
          set({ unavailablePlayerIds: new Set(get().players.filter((p) => !savedIds.has(p.id)).map((p) => p.id)) });
        }
      });
      if (get().activeSession?.id === id) {
        set({ availabilitySaveError: null });
        await get().savePlanningState();
      }
      await get().loadSessions();
    } catch (err) {
      setFailedSessionPlayerDraft(id, playerIds);
      if (get().activeSession?.id === id) set({ availabilitySaveError: err instanceof Error ? err.message : String(err) });
      set({ error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  },

  applySessionPlayersToAvailability: async (id) => {
    const result = await getSessionPlayers(id);
    if (result.playerIds.length === 0) return 0;
    await get().loadPlayers();
    const selectedIds = new Set(result.playerIds);
    set((state) => ({
      unavailablePlayerIds: new Set(state.players.filter((player) => !selectedIds.has(player.id)).map((player) => player.id)),
      generatedCourts: null,
      generatedSittingOutIds: null,
      generatedConfig: null,
      sitOutsRecordedThisRound: false,
    }));
    get().savePlanningState().catch(() => {});
    return result.playerIds.length;
  },

  refreshSessionOpenSports: async (id, url = null) => {
    try {
      const result = await refreshSessionOpenSportsApi(id, url);
      await get().loadSessions();
      return result;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  syncSessionOpenSportsPlanned: async (id, url = null) => {
    try {
      const result = await syncSessionOpenSportsPlannedApi(id, url);
      await Promise.all([get().loadPlayers(), get().loadSessions()]);
      return result;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  checkSessionDuprMinimum: async (id, minimum = null) => {
    try {
      return await checkSessionDuprMinimumApi(id, minimum);
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  publishNextQueuedRound: async (id) => {
    try {
      return await publishNextQueuedRoundApi(id);
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  createPlayerViewerAccount: async (playerId) => {
    return api.post<{ username: string; password: string; message: string }>(`/players/${playerId}/viewer-account`, {});
  },

  loadPlayers: async () => {
    set({ isLoading: true, error: null });
    try {
      const players = await getAllPlayers();
      set({ players, isLoading: false });
    } catch (err) {
      set({ error: String(err), isLoading: false });
    }
  },

  addPlayer: async (name, rating) => {
    set({ isLoading: true, error: null });
    try {
      // Saving below includes the new player. Start from the live session's own
      // roster, or a newly opened app would replace it with an old selection.
      await get().loadSessions();
      await get().loadLiveAvailability();
      await insertPlayer(name, rating);
      await get().loadPlayers();
      await get().saveAvailability();
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err), isLoading: false });
    }
  },

  editPlayer: async (id, name, rating, ppaMembershipStatus, ppaMemberNumber, dupr) => {
    set({ isLoading: true, error: null });
    try {
      await updatePlayerNameAndRating(id, name, rating, ppaMembershipStatus, ppaMemberNumber, dupr);
      await get().loadPlayers();
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err), isLoading: false });
    }
  },

  checkPlayerPpaMembership: async (id) => {
    const result = await checkPlayerPpaMembershipApi(id);
    if (result.status !== 'blocked') await get().loadPlayers();
    return result;
  },

  checkPlayerDupr: async (id) => {
    const result = await checkPlayerDuprApi(id);
    if (result.status !== 'blocked') await get().loadPlayers();
    return result;
  },

  removePlayer: async (id) => {
    set({ isLoading: true, error: null });
    try {
      await deletePlayer(id);
      await get().loadPlayers();
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err), isLoading: false });
    }
  },

  // ── Matches ──────────────────────────────────────────────────────────────────

  loadRecentMatches: async () => {
    set({ isLoading: true, error: null });
    try {
      const recentMatches = await getRecentMatches();
      set({ recentMatches, isLoading: false });
    } catch (err) {
      set({ error: String(err), isLoading: false });
    }
  },

  recordResult: async (team1, team2, team1Score, team2Score, courtNumber = null, isRanked = true, gameType = 'skill') => {
    set({ isLoading: true, error: null });
    try {
      const matchId = await insertMatch(
        team1Score,
        team2Score,
        team1.map((p) => ({ playerId: p.id })),
        team2.map((p) => ({ playerId: p.id })),
        get().activeSession?.id ?? null, courtNumber, isRanked, gameType,
      );

      await get().loadPlayers();
      await get().loadRecentMatches();
      return matchId;
    } catch (err) {
      set({ error: String(err), isLoading: false });
      return null;
    }
  },

  undoMatch: async (matchId) => {
    set({ isLoading: true, error: null });
    try {
      await deleteMatch(matchId);
      await get().loadPlayers();
      await get().loadRecentMatches();
    } catch (err) {
      set({ error: String(err), isLoading: false });
    }
  },

  editMatchResult: async (matchId, newTeam1Score, newTeam2Score) => {
    set({ isLoading: true, error: null });
    try {
      await updateMatchResult(matchId, newTeam1Score, newTeam2Score);
      await get().loadPlayers();
      await get().loadRecentMatches();
    } catch (err) {
      set({ error: String(err), isLoading: false });
    }
  },
}));
