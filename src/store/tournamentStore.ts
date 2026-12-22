import { create } from 'zustand';
import {
  listTournaments,
  getTournament,
  getTournamentBracket,
  createTournamentSegment as createTournamentSegmentApi,
  createTournament as createTournamentApi,
  deleteTournamentSegment as deleteTournamentSegmentApi,
  updateTournament as updateTournamentApi,
  updateTournamentSegment as updateTournamentSegmentApi,
  advanceTournamentStatus as advanceTournamentStatusApi,
  deleteTournament as deleteTournamentApi,
  generateTournamentMatches as generateTournamentMatchesApi,
  generatePublicToken as generatePublicTokenApi,
  revokePublicToken as revokePublicTokenApi,
  createDivision as createDivisionApi,
  updateDivision as updateDivisionApi,
  deleteDivision as deleteDivisionApi,
  addRegistration as addRegistrationApi,
  applyTournamentEventImport as applyTournamentEventImportApi,
  applyTournamentAttendeePartnerImport as applyTournamentAttendeePartnerImportApi,
  applyTournamentPlayerImport as applyTournamentPlayerImportApi,
  updateRegistration as updateRegistrationApi,
  removeRegistration as removeRegistrationApi,
  previewTournamentEventImport as previewTournamentEventImportApi,
  previewTournamentPlayerImport as previewTournamentPlayerImportApi,
  purgeTournamentImportedData as purgeTournamentImportedDataApi,
  progressTournamentDivision as progressTournamentDivisionApi,
  recordTournamentMatchScore as recordTournamentMatchScoreApi,
  updateTournamentMatchSchedule as updateTournamentMatchScheduleApi,
  type TournamentSummary,
  type TournamentDetail,
  type TournamentBracket,
  type TournamentGenerationSummary,
  type TournamentEventImportApplyResult,
  type TournamentEventImportPreview,
  type TournamentImportPurgeResult,
  type TournamentPlayerImportPreview,
  type TournamentPlayerImportApplyResult,
  type TournamentAttendeePartnerImportApplyResult,
  type TournamentSegmentPairing,
  type TournamentSegmentStage,
  type DivisionType,
  type DivisionFormat,
  type DivisionDrawMethod,
  type RegistrationStatus,
} from '@/db/database';

type TournamentStore = {
  tournaments: TournamentSummary[];
  activeTournament: TournamentDetail | null;
  activeBracket: TournamentBracket | null;
  isLoading: boolean;
  error: string | null;

  loadTournaments: () => Promise<void>;
  loadTournament: (id: number) => Promise<void>;
  loadBracket: (id: number) => Promise<void>;
  createTournament: (data: {
    name: string; notes?: string; startsAt?: string | null;
    endsAt?: string | null; timezone?: string; ratingImpact?: boolean;
  }) => Promise<number | null>;
  updateTournament: (id: number, data: {
    name?: string; notes?: string; startsAt?: string | null;
    endsAt?: string | null; timezone?: string; ratingImpact?: boolean;
  }) => Promise<boolean>;
  advanceTournamentStatus: (id: number) => Promise<boolean>;
  deleteTournament: (id: number) => Promise<boolean>;
  generatePublicToken: (id: number) => Promise<string | null>;
  revokePublicToken: (id: number) => Promise<void>;

  createDivision: (tournamentId: number, data: {
    name: string; type?: DivisionType; format?: DivisionFormat;
    drawMethod?: DivisionDrawMethod;
    pointsToWin?: number; winByTwo?: boolean; maxSets?: number;
    setsToWin?: number; sortOrder?: number;
    startsAt?: string | null; venue?: string | null; eventCost?: number | null; maxEntrants?: number | null;
  }) => Promise<boolean>;
  updateDivision: (tournamentId: number, divisionId: number, data: Partial<{
    name: string; type: DivisionType; format: DivisionFormat; drawMethod: DivisionDrawMethod;
    pointsToWin: number; winByTwo: boolean; maxSets: number; setsToWin: number; sortOrder: number;
    startsAt: string | null; venue: string | null; eventCost: number | null; maxEntrants: number | null;
  }>) => Promise<boolean>;
  deleteDivision: (tournamentId: number, divisionId: number) => Promise<boolean>;

  addRegistration: (tournamentId: number, data: {
    divisionId: number; player1Id?: number | null; player2Id?: number | null;
    user1Id?: number | null; user2Id?: number | null; teamName?: string;
    status?: RegistrationStatus; seed?: number | null;
  }) => Promise<boolean>;
  updateRegistration: (tournamentId: number, regId: number, data: {
    status?: RegistrationStatus; seed?: number | null; teamName?: string;
    player1Id?: number | null; player2Id?: number | null;
  }) => Promise<boolean>;
  removeRegistration: (tournamentId: number, regId: number) => Promise<boolean>;
  previewEventImport: (
    tournamentId: number,
    csvText: string,
    options?: { includeInactive?: boolean },
  ) => Promise<TournamentEventImportPreview | null>;
  applyEventImport: (
    tournamentId: number,
    csvText: string,
    options?: { includeInactive?: boolean },
  ) => Promise<TournamentEventImportApplyResult | null>;
  previewPlayerImport: (
    tournamentId: number,
    text: string,
  ) => Promise<TournamentPlayerImportPreview | null>;
  applyPlayerImport: (
    tournamentId: number,
    text: string,
    options?: { createViewerAccounts?: boolean },
  ) => Promise<TournamentPlayerImportApplyResult | null>;
  applyAttendeePartnerImport: (
    tournamentId: number,
    text: string,
  ) => Promise<TournamentAttendeePartnerImportApplyResult | null>;
  purgeImportedData: (
    tournamentId: number,
    confirmation: string,
  ) => Promise<TournamentImportPurgeResult | null>;
  generateMatches: (tournamentId: number, divisionId?: number) => Promise<TournamentGenerationSummary[] | null>;
  createSegment: (tournamentId: number, divisionId: number, data: {
    name: string; stage?: TournamentSegmentStage; roundNumber?: number; sortOrder?: number;
    pointsToWin?: number; winByTwo?: boolean; maxSets?: number; setsToWin?: number;
    qualifierCount?: number | null; pairingMap?: string | TournamentSegmentPairing[] | null;
  }) => Promise<boolean>;
  updateSegment: (tournamentId: number, divisionId: number, segmentId: number, data: Partial<{
    name: string; stage: TournamentSegmentStage; roundNumber: number; sortOrder: number;
    pointsToWin: number; winByTwo: boolean; maxSets: number; setsToWin: number;
    qualifierCount: number | null; pairingMap: string | TournamentSegmentPairing[] | null;
  }>) => Promise<boolean>;
  deleteSegment: (tournamentId: number, divisionId: number, segmentId: number) => Promise<boolean>;
  recordMatchScore: (
    tournamentId: number,
    matchId: number,
    sets: Array<{ reg1Score: number; reg2Score: number }>,
    options?: { confirmDownstreamImpact?: boolean },
  ) => Promise<boolean>;
  updateMatchSchedule: (
    tournamentId: number,
    matchId: number,
    data: { courtNumber?: number | null; scheduledAt?: string | null; status?: 'pending' | 'in_progress' | 'cancelled' },
  ) => Promise<boolean>;
  progressDivision: (tournamentId: number, divisionId: number) => Promise<boolean>;

  clearError: () => void;
};

export const useTournamentStore = create<TournamentStore>((set, get) => ({
  tournaments: [],
  activeTournament: null,
  activeBracket: null,
  isLoading: false,
  error: null,

  clearError: () => set({ error: null }),

  loadTournaments: async () => {
    set({ isLoading: true, error: null });
    try {
      const tournaments = await listTournaments();
      set({ tournaments, isLoading: false });
    } catch (err) {
      set({ isLoading: false, error: err instanceof Error ? err.message : String(err) });
    }
  },

  loadTournament: async (id) => {
    set({ isLoading: true, error: null });
    try {
      const activeTournament = await getTournament(id);
      set({ activeTournament, isLoading: false });
    } catch (err) {
      set({ isLoading: false, error: err instanceof Error ? err.message : String(err) });
    }
  },

  loadBracket: async (id) => {
    set({ error: null });
    try {
      const activeBracket = await getTournamentBracket(id);
      set({ activeBracket });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  createTournament: async (data) => {
    set({ error: null });
    try {
      const { id } = await createTournamentApi(data);
      await get().loadTournaments();
      return id;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  updateTournament: async (id, data) => {
    set({ error: null });
    try {
      await updateTournamentApi(id, data);
      await get().loadTournament(id);
      await get().loadTournaments();
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  advanceTournamentStatus: async (id) => {
    set({ error: null });
    try {
      await advanceTournamentStatusApi(id);
      await get().loadTournament(id);
      await get().loadTournaments();
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  deleteTournament: async (id) => {
    set({ error: null });
    try {
      await deleteTournamentApi(id);
      set(state => ({
        tournaments: state.tournaments.filter(t => t.id !== id),
        activeTournament: state.activeTournament?.id === id ? null : state.activeTournament,
      }));
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  generatePublicToken: async (id) => {
    set({ error: null });
    try {
      const { publicToken } = await generatePublicTokenApi(id);
      set(state => ({
        tournaments: state.tournaments.map(t => t.id === id ? { ...t, publicToken } : t),
        activeTournament: state.activeTournament?.id === id
          ? { ...state.activeTournament, publicToken }
          : state.activeTournament,
      }));
      return publicToken;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  revokePublicToken: async (id) => {
    set({ error: null });
    try {
      await revokePublicTokenApi(id);
      set(state => ({
        tournaments: state.tournaments.map(t => t.id === id ? { ...t, publicToken: null } : t),
        activeTournament: state.activeTournament?.id === id
          ? { ...state.activeTournament, publicToken: null }
          : state.activeTournament,
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  createDivision: async (tournamentId, data) => {
    set({ error: null });
    try {
      await createDivisionApi(tournamentId, data);
      await get().loadTournament(tournamentId);
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  updateDivision: async (tournamentId, divisionId, data) => {
    set({ error: null });
    try {
      await updateDivisionApi(tournamentId, divisionId, data);
      await get().loadTournament(tournamentId);
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  deleteDivision: async (tournamentId, divisionId) => {
    set({ error: null });
    try {
      await deleteDivisionApi(tournamentId, divisionId);
      await get().loadTournament(tournamentId);
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  addRegistration: async (tournamentId, data) => {
    set({ error: null });
    try {
      await addRegistrationApi(tournamentId, data);
      await get().loadTournament(tournamentId);
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  updateRegistration: async (tournamentId, regId, data) => {
    set({ error: null });
    try {
      await updateRegistrationApi(tournamentId, regId, data);
      await get().loadTournament(tournamentId);
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  removeRegistration: async (tournamentId, regId) => {
    set({ error: null });
    try {
      await removeRegistrationApi(tournamentId, regId);
      await get().loadTournament(tournamentId);
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  previewEventImport: async (tournamentId, csvText, options) => {
    set({ error: null });
    try {
      return await previewTournamentEventImportApi(tournamentId, csvText, options);
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  applyEventImport: async (tournamentId, csvText, options) => {
    set({ error: null });
    try {
      const result = await applyTournamentEventImportApi(tournamentId, csvText, options);
      await get().loadTournament(tournamentId);
      await get().loadBracket(tournamentId);
      return result;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  previewPlayerImport: async (tournamentId, text) => {
    set({ error: null });
    try {
      return await previewTournamentPlayerImportApi(tournamentId, text);
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  applyPlayerImport: async (tournamentId, text, options) => {
    set({ error: null });
    try {
      const result = await applyTournamentPlayerImportApi(tournamentId, text, options);
      await get().loadTournament(tournamentId);
      await get().loadBracket(tournamentId);
      return result;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  applyAttendeePartnerImport: async (tournamentId, text) => {
    set({ error: null });
    try {
      const result = await applyTournamentAttendeePartnerImportApi(tournamentId, text);
      await get().loadTournament(tournamentId);
      await get().loadBracket(tournamentId);
      return result;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  purgeImportedData: async (tournamentId, confirmation) => {
    set({ error: null });
    try {
      const result = await purgeTournamentImportedDataApi(tournamentId, confirmation);
      await get().loadTournament(tournamentId);
      await get().loadBracket(tournamentId);
      return result;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  generateMatches: async (tournamentId, divisionId) => {
    set({ error: null });
    try {
      const result = await generateTournamentMatchesApi(tournamentId, divisionId);
      await get().loadBracket(tournamentId);
      return result.divisions;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  createSegment: async (tournamentId, divisionId, data) => {
    set({ error: null });
    try {
      await createTournamentSegmentApi(tournamentId, divisionId, data);
      await get().loadBracket(tournamentId);
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  updateSegment: async (tournamentId, divisionId, segmentId, data) => {
    set({ error: null });
    try {
      await updateTournamentSegmentApi(tournamentId, divisionId, segmentId, data);
      await get().loadBracket(tournamentId);
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  deleteSegment: async (tournamentId, divisionId, segmentId) => {
    set({ error: null });
    try {
      await deleteTournamentSegmentApi(tournamentId, divisionId, segmentId);
      await get().loadBracket(tournamentId);
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  recordMatchScore: async (tournamentId, matchId, sets, options) => {
    set({ error: null });
    try {
      await recordTournamentMatchScoreApi(tournamentId, matchId, sets, options);
      await get().loadBracket(tournamentId);
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  updateMatchSchedule: async (tournamentId, matchId, data) => {
    set({ error: null });
    try {
      await updateTournamentMatchScheduleApi(tournamentId, matchId, data);
      await get().loadBracket(tournamentId);
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  progressDivision: async (tournamentId, divisionId) => {
    set({ error: null });
    try {
      await progressTournamentDivisionApi(tournamentId, divisionId);
      await get().loadBracket(tournamentId);
      return true;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },
}));
