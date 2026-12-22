import type {
  Division,
  DivisionDrawMethod,
  DivisionFormat,
  DivisionType,
  Player,
  Registration,
  RegistrationStatus,
  TournamentStatus,
} from '@/db/database';

export const STATUS_LABELS: Record<TournamentStatus, string> = {
  draft: 'Draft',
  registration: 'Registration',
  active: 'Active',
  complete: 'Complete',
};

export const STATUS_NEXT: Partial<Record<TournamentStatus, TournamentStatus>> = {
  draft: 'registration',
  registration: 'active',
  active: 'complete',
};

export const DIVISION_TYPE_LABELS: Record<DivisionType, string> = {
  singles: 'Singles',
  doubles: 'Doubles',
  mixed_doubles: 'Mixed Doubles',
};

export const DIVISION_FORMAT_LABELS: Record<DivisionFormat, string> = {
  round_robin: 'Round Robin',
  pool_playoff: 'Pool Playoff',
  single_elim: 'Single Elim',
};

export const DIVISION_DRAW_METHOD_LABELS: Record<DivisionDrawMethod, string> = {
  random: 'Random Draw',
  seeded: 'Seeded/Rating Draw',
};

export const DIVISION_TYPES = Object.keys(DIVISION_TYPE_LABELS) as DivisionType[];
export const DIVISION_FORMATS = Object.keys(DIVISION_FORMAT_LABELS) as DivisionFormat[];
export const DIVISION_DRAW_METHODS = Object.keys(DIVISION_DRAW_METHOD_LABELS) as DivisionDrawMethod[];

export const REGISTRATION_STATUS_LABELS: Record<RegistrationStatus, string> = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  waitlisted: 'Waitlisted',
  withdrawn: 'Withdrawn',
};

export const REGISTRATION_STATUSES = Object.keys(REGISTRATION_STATUS_LABELS) as RegistrationStatus[];

const WALL_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/;

export function deviceTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function formatTournamentWallDateTime(value: string | null | undefined, timezone?: string | null, fallback = 'Not set') {
  if (!value) return fallback;
  const match = String(value).match(WALL_DATE_TIME);
  if (!match) return String(value);
  const displayTimezone = timezone || deviceTimezone();
  const [, year, month, day, hour, minute] = match;
  const date = new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
  const dateText = date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const timeText = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return `${dateText} ${timeText} ${displayTimezone}`;
}

export function formatDate(value: string | null | undefined, timezone?: string | null) {
  return formatTournamentWallDateTime(value, timezone || deviceTimezone());
}

export function cleanNullable(value: string) {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function publicTournamentUrl(token: string) {
  const origin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  return `${origin}/public/tournament/${token}`;
}

export function publicTournamentApiUrl(token: string) {
  const origin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  return `${origin}/api/public/tournament/${token}`;
}

export function divisionScoringLabel(division: Division) {
  const setsLabel = division.maxSets === 1 ? '1 set' : `best of ${division.maxSets}`;
  return `${division.pointsToWin} points, ${setsLabel}, ${division.winByTwo ? 'win by 2' : 'no win by 2'}`;
}

export function playerLabel(playerId: number | null | undefined, playersById: Map<number, Player>) {
  if (!playerId) return null;
  return playersById.get(playerId)?.name ?? `Player #${playerId}`;
}

export function registrationLabel(registration: Registration, playersById: Map<number, Player>) {
  if (registration.teamName?.trim()) return registration.teamName;
  const player1 = registration.player1Name ?? playerLabel(registration.player1Id, playersById);
  const player2 = registration.player2Name ?? playerLabel(registration.player2Id, playersById);
  return [player1, player2].filter(Boolean).join(' / ') || 'Unnamed team';
}
