import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { HintIcon } from '@/components/HintIcon';
import { SessionPlayersEditor } from '@/components/SessionPlayersEditor';
import { LiveLockedPairsEditor } from '@/components/LiveLockedPairsEditor';
import { waitForLockedPairSave } from '@/utils/lockedPairSaves';
import { waitForSessionPlayerSaves } from '@/utils/sessionPlayerSaves';
import { TourHighlight } from '@/components/TourHighlight';
import {
  cancelLiveRound,
  generateRatingNextRound,
  getMyRound,
  getRoundBoard,
  skipToNextMatchup,
  submitCoordinatorScore,
  submitMyScore,
  toggleAutoGenerate,
  toggleScoreApproval,
  type MyRoundResponse,
  type RatingNextPlayer,
  type RoundBoardCourt,
  type RoundBoardResponse,
} from '@/db/database';
import type { RootTabParamList } from '@/navigation/AppNavigator';
import { useAppStore } from '@/store/useAppStore';
import { componentChrome, isV2Colors, useTheme, type ThemeColors } from '@/theme/theme';

function names(players: { name: string }[]): string {
  return players.map((player) => player.name).join(' & ');
}

function scoreText(court: RoundBoardCourt): string {
  if (court.team1Score == null || court.team2Score == null) return 'No score yet';
  return `${court.team1Score} - ${court.team2Score}`;
}

function parseScoreInput(value: string): number | null {
  const score = Number.parseInt(value, 10);
  return Number.isInteger(score) && score >= 0 && score <= 99 ? score : null;
}

function viewerTeam(court: RoundBoardCourt, linkedPlayerId: number | null | undefined): 1 | 2 | null {
  if (!linkedPlayerId) return null;
  if (court.team1.some((player) => player.id === linkedPlayerId)) return 1;
  if (court.team2.some((player) => player.id === linkedPlayerId)) return 2;
  return null;
}

function isLinkedToCourt(court: RoundBoardCourt, linkedPlayerId: number | null | undefined): boolean {
  return viewerTeam(court, linkedPlayerId) !== null;
}

function formatLastRefresh(value: Date | null): string {
  if (!value) return 'Waiting for first refresh';
  return `Last refreshed ${value.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}

function ScoreInputs({
  court,
  mode,
  linkedPlayerId,
  onSubmit,
  disabled,
  submitLabel = 'Submit Score',
  isIntercourt,
  allowDraws,
}: {
  court: RoundBoardCourt;
  mode: 'viewer' | 'coordinator';
  linkedPlayerId?: number | null;
  onSubmit: (a: number, b: number) => Promise<void>;
  disabled?: boolean;
  submitLabel?: string;
  isIntercourt?: boolean;
  allowDraws?: boolean;
}) {
  const { theme } = useTheme();
  const themed = liveThemeStyles(theme.colors);
  const team = viewerTeam(court, linkedPlayerId);
  const leftScore = mode === 'viewer' && team === 2 ? court.team2Score : court.team1Score;
  const rightScore = mode === 'viewer' && team === 2 ? court.team1Score : court.team2Score;
  const [left, setLeft] = useState(leftScore == null ? '' : String(leftScore));
  const [right, setRight] = useState(rightScore == null ? '' : String(rightScore));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const leftLabel = mode === 'viewer' ? 'Your score' : 'Team 1';
  const rightLabel = mode === 'viewer' ? 'Their score' : 'Team 2';

  useEffect(() => {
    setLeft(leftScore == null ? '' : String(leftScore));
    setRight(rightScore == null ? '' : String(rightScore));
  }, [court.id, leftScore, rightScore]);

  const handleSubmit = async () => {
    const a = parseScoreInput(left);
    const b = parseScoreInput(right);
    if (a === null || b === null) {
      setError('Enter scores from 0 to 99.');
      return;
    }
    if (a === b && !allowDraws && !(a === 0 && isIntercourt)) {
      setError('Scores cannot be equal.');
      return;
    }
    if (mode === 'viewer' && !team) {
      setError('This is not your court.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSubmit(a, b);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit score.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.scoreBox}>
      <View style={styles.scoreRow}>
        <View style={styles.scoreField}>
          <Text style={[styles.fieldLabel, themed.mutedText]}>{leftLabel}</Text>
          <TextInput
            value={left}
            onChangeText={setLeft}
            keyboardType="number-pad"
            maxLength={2}
            style={[styles.scoreInput, themed.input]}
            editable={!disabled && !saving}
          />
        </View>
        <Text style={[styles.scoreDash, themed.mutedText]}>-</Text>
        <View style={styles.scoreField}>
          <Text style={[styles.fieldLabel, themed.mutedText]}>{rightLabel}</Text>
          <TextInput
            value={right}
            onChangeText={setRight}
            keyboardType="number-pad"
            maxLength={2}
            style={[styles.scoreInput, themed.input]}
            editable={!disabled && !saving}
          />
        </View>
      </View>
      {error && <Text style={[styles.errorText, themed.dangerText]}>{error}</Text>}
      <TouchableOpacity
        onPress={handleSubmit}
        disabled={disabled || saving}
        style={[styles.primaryButton, themed.primaryButton, (disabled || saving) && styles.disabledButton]}
      >
        <Text style={styles.primaryButtonText}>{saving ? 'Submitting...' : submitLabel}</Text>
      </TouchableOpacity>
    </View>
  );
}

function IntercourtPhysicalCourtCard({
  courtNumber,
  matchups,
  viewer,
  linkedPlayerId,
  onSubmitViewer,
  onSubmitCoordinator,
  allowDraws,
  submittedNoticeCourtIds,
  onAcknowledgeSubmission,
}: {
  courtNumber: number;
  matchups: RoundBoardCourt[];
  viewer?: boolean;
  linkedPlayerId?: number | null;
  onSubmitViewer?: (courtId: number, myScore: number, opponentScore: number) => Promise<void>;
  onSubmitCoordinator?: (courtId: number, team1Score: number, team2Score: number) => Promise<void>;
  allowDraws?: boolean;
  submittedNoticeCourtIds?: Set<number>;
  onAcknowledgeSubmission?: (courtId: number) => void;
}) {
  const { theme } = useTheme();
  const themed = liveThemeStyles(theme.colors);
  const [editingMatchupIds, setEditingMatchupIds] = useState<Set<number>>(new Set());
  const allSubmitted = matchups.every((m) => m.status === 'submitted');
  const hasPendingApproval = matchups.some((m) => m.status === 'pending_approval');
  const matchupRevision = matchups
    .map((m) => `${m.id}:${m.status}:${m.team1Score ?? ''}:${m.team2Score ?? ''}`)
    .join('|');

  useEffect(() => {
    setEditingMatchupIds(new Set());
  }, [matchupRevision]);

  return (
    <View style={[styles.card, themed.card]}>
      <View style={styles.cardHeader}>
        <Text style={[styles.courtTitle, themed.titleText]}>Court {courtNumber}</Text>
        <Text style={[styles.statusPill, allSubmitted ? themed.successPill : themed.warningPill]}>
          {allSubmitted ? 'Complete' : hasPendingApproval ? 'Needs Approval' : 'In Progress'}
        </Text>
      </View>
      {matchups.map((matchup) => {
        const isMyMatchup = linkedPlayerId != null &&
          [...matchup.team1, ...matchup.team2].some((p) => p.id === linkedPlayerId);
        const viewerCanSubmit = Boolean(viewer && isMyMatchup && onSubmitViewer);
        const editingScore = editingMatchupIds.has(matchup.id);
        const handleViewerSubmit = async (myScore: number, opponentScore: number) => {
          if (!onSubmitViewer) return;
          await onSubmitViewer(matchup.id, myScore, opponentScore);
          setEditingMatchupIds((current) => {
            const next = new Set(current);
            next.delete(matchup.id);
            return next;
          });
        };
        return (
          <View key={matchup.id} style={[styles.subMatchRow, themed.subMatchRow]}>
            <Text style={[styles.subMatchLabel, themed.mutedText]}>
              Matchup {matchup.matchupNumber ?? matchups.indexOf(matchup) + 1}
              {isMyMatchup ? ' (You)' : ''}
            </Text>
            <Text style={[styles.matchText, themed.bodyText]}>
              {matchup.team1.map((p) => p.name).join(' & ')}
            </Text>
            <Text style={[styles.vs, themed.mutedText]}>vs</Text>
            <Text style={[styles.matchText, themed.bodyText]}>
              {matchup.team2.map((p) => p.name).join(' & ')}
            </Text>
            {matchup.status !== 'pending' && (
              <Text style={[styles.currentScore, matchup.status === 'submitted' ? themed.successText : themed.warningText]}>
                {matchup.status === 'pending_approval' ? 'Pending approval: ' : ''}
                {matchup.team1Score} - {matchup.team2Score}
              </Text>
            )}
            {viewer && matchup.status === 'pending_approval' && isMyMatchup && (
              <View style={[styles.noticeCard, themed.warningBox]}>
                <Text style={[styles.noticeText, themed.warningText]}>
                  {submittedNoticeCourtIds?.has(matchup.id)
                    ? 'Score submitted. A coordinator will approve it before the next matchup or round proceeds. You can edit it until then.'
                    : 'A score has already been submitted for this matchup. Use Edit Score if it needs correcting.'}
                </Text>
                {submittedNoticeCourtIds?.has(matchup.id) && onAcknowledgeSubmission ? (
                  <TouchableOpacity
                    onPress={() => onAcknowledgeSubmission(matchup.id)}
                    style={[styles.ackButton, themed.secondaryButton]}
                  >
                    <Text style={[styles.secondaryButtonText, themed.primaryText]}>Got it</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            )}
            {viewerCanSubmit && matchup.status !== 'pending' && !editingScore && (
              <TouchableOpacity
                onPress={() => setEditingMatchupIds((current) => new Set(current).add(matchup.id))}
                style={[styles.secondaryButton, styles.editScoreButton, themed.secondaryButton]}
              >
                <Text style={[styles.secondaryButtonText, themed.primaryText]}>Edit Score</Text>
              </TouchableOpacity>
            )}
            {viewerCanSubmit && (matchup.status === 'pending' || editingScore) && (
              <ScoreInputs
                court={matchup}
                mode="viewer"
                linkedPlayerId={linkedPlayerId}
                isIntercourt
                allowDraws={allowDraws}
                submitLabel={matchup.status === 'pending' ? 'Submit Score' : 'Update Score'}
                onSubmit={handleViewerSubmit}
              />
            )}
            {matchup.status === 'pending' && !viewer && onSubmitCoordinator && (
              <ScoreInputs
                court={matchup}
                mode="coordinator"
                isIntercourt
                allowDraws={allowDraws}
                onSubmit={(team1Score, team2Score) => onSubmitCoordinator(matchup.id, team1Score, team2Score)}
              />
            )}
            {matchup.status !== 'pending' && !viewer && onSubmitCoordinator && (
              <ScoreInputs
                court={matchup}
                mode="coordinator"
                isIntercourt
                allowDraws={allowDraws}
                submitLabel={matchup.status === 'pending_approval' ? 'Approve Score' : 'Update Score'}
                onSubmit={(team1Score, team2Score) => onSubmitCoordinator(matchup.id, team1Score, team2Score)}
              />
            )}
          </View>
        );
      })}
    </View>
  );
}

function CourtCard({
  court,
  viewer,
  linkedPlayerId,
  onSubmitViewer,
  onSubmitCoordinator,
  allowDraws,
  recentlySubmitted,
  onAcknowledgeSubmission,
}: {
  court: RoundBoardCourt;
  viewer?: boolean;
  linkedPlayerId?: number | null;
  onSubmitViewer?: (courtId: number, myScore: number, opponentScore: number) => Promise<void>;
  onSubmitCoordinator?: (courtId: number, team1Score: number, team2Score: number) => Promise<void>;
  allowDraws?: boolean;
  recentlySubmitted?: boolean;
  onAcknowledgeSubmission?: (courtId: number) => void;
}) {
  const { theme } = useTheme();
  const themed = liveThemeStyles(theme.colors);
  const [viewerEditing, setViewerEditing] = useState(false);
  const submitted = court.status === 'submitted';
  const pendingApproval = court.status === 'pending_approval';
  const team = viewerTeam(court, linkedPlayerId);
  const myTeam = team === 1 ? court.team1 : court.team2;
  const opponents = team === 1 ? court.team2 : court.team1;
  const viewerCanSubmit = Boolean(viewer && onSubmitViewer && team);

  useEffect(() => {
    setViewerEditing(false);
  }, [court.id, court.status, court.team1Score, court.team2Score]);

  const handleViewerSubmit = async (myScore: number, opponentScore: number) => {
    if (!onSubmitViewer) return;
    await onSubmitViewer(court.id, myScore, opponentScore);
    setViewerEditing(false);
  };

  return (
    <View style={[styles.card, themed.card]}>
      <View style={styles.cardHeader}>
        <Text style={[styles.courtTitle, themed.titleText]}>Court {court.courtNumber}</Text>
        <Text style={[styles.statusPill, submitted ? themed.successPill : themed.warningPill]}>
          {submitted ? 'Submitted' : pendingApproval ? 'Needs Approval' : 'Waiting'}
        </Text>
      </View>
      {viewer && team ? (
        <>
          <Text style={[styles.label, themed.mutedText]}>Your team</Text>
          <Text style={[styles.matchText, themed.bodyText]}>{names(myTeam)}</Text>
          <Text style={[styles.label, themed.mutedText]}>Against</Text>
          <Text style={[styles.matchText, themed.bodyText]}>{names(opponents)}</Text>
        </>
      ) : (
        <>
          <Text style={[styles.matchText, themed.bodyText]}>{names(court.team1)}</Text>
          <Text style={[styles.vs, themed.mutedText]}>vs</Text>
          <Text style={[styles.matchText, themed.bodyText]}>{names(court.team2)}</Text>
        </>
      )}
      <Text style={[styles.currentScore, submitted ? themed.successText : pendingApproval ? themed.warningText : themed.mutedText]}>
        {pendingApproval ? `Pending approval: ${scoreText(court)}` : scoreText(court)}
      </Text>
      {viewer && pendingApproval && (
        <View style={[styles.noticeCard, themed.warningBox]}>
          <Text style={[styles.noticeText, themed.warningText]}>
            {recentlySubmitted
              ? 'Score submitted. A coordinator will approve it before the next round is generated. You can edit it until then.'
              : 'A score has already been submitted for this court. Use Edit Score if it needs correcting.'}
          </Text>
          {recentlySubmitted && onAcknowledgeSubmission ? (
            <TouchableOpacity
              onPress={() => onAcknowledgeSubmission(court.id)}
              style={[styles.ackButton, themed.secondaryButton]}
            >
              <Text style={[styles.secondaryButtonText, themed.primaryText]}>Got it</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      )}
      {viewerCanSubmit && court.status !== 'pending' && !viewerEditing && (
        <TouchableOpacity
          onPress={() => setViewerEditing(true)}
          style={[styles.secondaryButton, styles.editScoreButton, themed.secondaryButton]}
        >
          <Text style={[styles.secondaryButtonText, themed.primaryText]}>Edit Score</Text>
        </TouchableOpacity>
      )}
      {viewerCanSubmit && (court.status === 'pending' || viewerEditing) && (
        <ScoreInputs
          court={court}
          mode="viewer"
          linkedPlayerId={linkedPlayerId}
          allowDraws={allowDraws}
          submitLabel={court.status === 'pending' ? 'Submit Score' : 'Update Score'}
          onSubmit={handleViewerSubmit}
        />
      )}
      {!viewer && onSubmitCoordinator && court.status === 'pending' && (
        <ScoreInputs
          court={court}
          mode="coordinator"
          allowDraws={allowDraws}
          onSubmit={(team1Score, team2Score) => onSubmitCoordinator(court.id, team1Score, team2Score)}
        />
      )}
      {!viewer && onSubmitCoordinator && court.status !== 'pending' && (
        <ScoreInputs
          court={court}
          mode="coordinator"
          allowDraws={allowDraws}
          submitLabel={pendingApproval ? 'Approve Score' : 'Update Score'}
          onSubmit={(team1Score, team2Score) => onSubmitCoordinator(court.id, team1Score, team2Score)}
        />
      )}
    </View>
  );
}

function RatingManualPicker({
  players,
  requiredCount,
  selectedIds,
  onToggle,
  onSubmit,
  saving,
  error,
}: {
  players: RatingNextPlayer[];
  requiredCount: number;
  selectedIds: Set<number>;
  onToggle: (playerId: number) => void;
  onSubmit: () => Promise<void>;
  saving: boolean;
  error: string | null;
}) {
  const { theme } = useTheme();
  const themed = liveThemeStyles(theme.colors);
  const selectedCount = selectedIds.size;
  const canSubmit = selectedCount === requiredCount && !saving;
  return (
    <View style={[styles.card, themed.warningBox]}>
      <Text style={[styles.courtTitle, themed.warningText]}>Choose next sit-outs</Text>
      <Text style={[styles.noticeText, themed.warningText]}>
        Select {requiredCount} player{requiredCount === 1 ? '' : 's'} to sit out before generating the next Rating round.
        Selected {selectedCount}/{requiredCount}.
      </Text>
      <View style={styles.manualPlayerList}>
        {players.map((player) => {
          const selected = selectedIds.has(player.id);
          return (
            <TouchableOpacity
              key={player.id}
              onPress={() => onToggle(player.id)}
              disabled={!selected && selectedCount >= requiredCount}
              style={[styles.manualPlayerRow, themed.card, selected && themed.selectedCard, !selected && selectedCount >= requiredCount && styles.disabledButton]}
            >
              <Text style={[styles.manualPlayerName, themed.bodyText]}>{player.name}</Text>
              <Text style={[styles.manualPlayerMeta, themed.mutedText]}>
                Rating {player.rating.toFixed(1)} · {player.sitOutCount} sit-out{player.sitOutCount === 1 ? '' : 's'}{player.satOutLastRound ? ' · Sat out last round' : ''} · {selected ? 'Sitting out' : 'Playing'}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
      {error && <Text style={[styles.errorText, themed.dangerText]}>{error}</Text>}
      <TouchableOpacity
        onPress={onSubmit}
        disabled={!canSubmit}
        style={[styles.primaryButton, themed.primaryButton, !canSubmit && styles.disabledButton]}
      >
        <Text style={styles.primaryButtonText}>{saving ? 'Generating...' : 'Generate Next Rating Round'}</Text>
      </TouchableOpacity>
    </View>
  );
}

export function LiveScreen() {
  const { theme } = useTheme();
  const themed = liveThemeStyles(theme.colors);
  const navigation = useNavigation<BottomTabNavigationProp<RootTabParamList>>();
  const route = useRoute<any>();
  const { authUser, players, loadPlayers, tourStep, advanceTour, refreshAuthUser, activeSession } = useAppStore();
  const [managingPlayers, setManagingPlayers] = useState(false);
  const isViewer = authUser?.role === 'viewer';
  const [board, setBoard] = useState<RoundBoardResponse | MyRoundResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [manualSitOutIds, setManualSitOutIds] = useState<Set<number>>(new Set());
  const [manualSaving, setManualSaving] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);
  const [publishToast, setPublishToast] = useState(false);
  const [submittedNoticeCourtIds, setSubmittedNoticeCourtIds] = useState<Set<number>>(new Set());
  const [lastLoadedAt, setLastLoadedAt] = useState<Date | null>(null);
  const [nextMatchupSaving, setNextMatchupSaving] = useState(false);
  const [confirmNextMatchupId, setConfirmNextMatchupId] = useState<number | null>(null);
  const lockedPairsSave = useRef<Promise<void>>(Promise.resolve());
  const [lockedPairsSaving, setLockedPairsSaving] = useState(false);
  const trackLockedPairsSave = (pending: Promise<void>) => {
    lockedPairsSave.current = pending;
    setLockedPairsSaving(true);
    const settled = () => { if (lockedPairsSave.current === pending) setLockedPairsSaving(false); };
    pending.then(settled, settled);
  };

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      setBoard(isViewer ? await getMyRound() : await getRoundBoard());
      setLastLoadedAt(new Date());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load live round.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [isViewer]);

  useFocusEffect(useCallback(() => {
    let active = true;
    load();
    const timer = setInterval(() => {
      if (active) load(true);
    }, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [load]));

  useFocusEffect(useCallback(() => {
    refreshAuthUser().catch(() => {});
    if (authUser?.linkedPlayerId) {
      loadPlayers().catch(() => {});
    }
  }, [authUser?.linkedPlayerId, loadPlayers, refreshAuthUser]));

  useFocusEffect(useCallback(() => {
    if (!route.params?.showPublishToast) {
      return undefined;
    }
    navigation.setParams({ showPublishToast: undefined });
    setPublishToast(true);
    const timer = setTimeout(() => setPublishToast(false), 2500);
    return () => clearTimeout(timer);
  }, [navigation, route.params?.showPublishToast]));

  const round = board?.round ?? null;
  useEffect(() => {
    lockedPairsSave.current = Promise.resolve();
    setLockedPairsSaving(false);
  }, [round?.sessionId]);
  const assigned = 'assignment' in (board ?? {}) ? (board as MyRoundResponse).assignment : null;
  const ratingNext = !isViewer && board && 'ratingNext' in board ? (board as RoundBoardResponse).ratingNext : undefined;
  const ratingNextError = !isViewer && board && 'ratingNextError' in board ? (board as RoundBoardResponse).ratingNextError : null;
  const progressLabel = round?.gameType === 'intercourt' ? 'matchups' : 'courts';
  const progress = round ? `${round.submittedCourts} of ${round.totalCourts} ${progressLabel} submitted` : '';
  const progressPct = (round && round.totalCourts > 0
    ? `${Math.round((round.submittedCourts / round.totalCourts) * 100)}%`
    : '0%') as `${number}%`;
  const roundPlayerCount = round
    ? new Set([
        ...round.courts.flatMap((court) => [...court.team1, ...court.team2].map((player) => player.id)),
        ...round.sittingOut.map((player) => player.id),
      ]).size
    : 0;
  const sittingOutCount = round?.sittingOut.length ?? 0;
  const scoredCourtCount = round?.courts.filter((court) => court.status !== 'pending').length ?? 0;
  const pendingApprovalCount = round?.courts.filter((court) => court.status === 'pending_approval').length ?? 0;
  const isManualRating = round?.gameType === 'rating' && round.ratingSitOutMode === 'manual';
  const supportsAutoGenerate = board?.status === 'open' && !isManualRating && (round?.gameType === 'skill' || round?.gameType === 'variety' || round?.gameType === 'development' || round?.gameType === 'rating' || round?.gameType === 'intercourt');
  const canEditScores = board?.status === 'open';
  const allowDraws = round?.gameType === 'variety';
  const linkedAssignment = !isViewer && round && authUser?.linkedPlayerId
    ? round.courts.find((court) => isLinkedToCourt(court, authUser.linkedPlayerId))
    : null;
  const hasLinkedPlayer = Boolean(authUser?.linkedPlayerId);
  const linkedPlayerName = authUser?.linkedPlayerId
    ? players.find((player) => player.id === authUser.linkedPlayerId)?.name
      ?? round?.courts.flatMap((court) => [...court.team1, ...court.team2]).find((player) => player.id === authUser.linkedPlayerId)?.name
      ?? round?.sittingOut.find((player) => player.id === authUser.linkedPlayerId)?.name
      ?? null
    : null;
  const managerNeedsPlayerLink = !isViewer && !hasLinkedPlayer;

  useEffect(() => {
    setManualSitOutIds(new Set());
    setManualError(null);
  }, [ratingNext?.completedRoundId]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await load(true);
  };

  const handleViewerSubmit = async (courtId: number, myScore: number, opponentScore: number) => {
    if (round) await waitForSessionPlayerSaves(round.sessionId);
    if (round) await waitForLockedPairSave(round.sessionId);
    await submitMyScore(courtId, myScore, opponentScore);
    setSubmittedNoticeCourtIds((prev) => new Set(prev).add(courtId));
    if (tourStep === 10) {
      advanceTour();
    }
    await load(true);
  };

  const handleCoordinatorSubmit = async (courtId: number, team1Score: number, team2Score: number) => {
    if (round) await waitForSessionPlayerSaves(round.sessionId);
    if (round) await waitForLockedPairSave(round.sessionId);
    await submitCoordinatorScore(courtId, team1Score, team2Score);
    if (tourStep === 10) {
      advanceTour();
    }
    await load(true);
  };

  const handleNextMatchup = async (discardScores = false) => {
    if (!round || !allowDraws || nextMatchupSaving) return;
    if (scoredCourtCount > 0 && !discardScores) {
      setConfirmNextMatchupId(round.id);
      return;
    }
    setNextMatchupSaving(true);
    setConfirmNextMatchupId(null);
    setError(null);
    try {
      await waitForSessionPlayerSaves(round.sessionId);
      await waitForLockedPairSave(round.sessionId);
      await skipToNextMatchup(round.id, discardScores);
      await load(true);
    } catch (err) {
      // Refresh first: load() clears the error, and a score may have just arrived.
      await load(true);
      setError(err instanceof Error ? err.message : 'Could not create the next matchup.');
    } finally {
      setNextMatchupSaving(false);
    }
  };

  const handleToggleAuto = async () => {
    if (!round) return;
    await toggleAutoGenerate(round.id, !round.autoGenerateNext);
    if (tourStep === 9) {
      advanceTour();
    }
    await load(true);
  };

  const handleToggleScoreApproval = async () => {
    if (!round) return;
    await toggleScoreApproval(round.id, !round.scoreApprovalRequired);
    await load(true);
  };

  const handleAcknowledgeSubmission = (courtId: number) => {
    setSubmittedNoticeCourtIds((prev) => {
      const next = new Set(prev);
      next.delete(courtId);
      return next;
    });
  };

  const handleCancel = async () => {
    if (!round) return;
    if (!confirmCancel) {
      setConfirmCancel(true);
      return;
    }
    await cancelLiveRound(round.id);
    setConfirmCancel(false);
    await load(true);
  };

  const handleToggleManualSitOut = (playerId: number) => {
    const requiredCount = ratingNext?.requiredSitOutCount ?? 0;
    setManualSitOutIds((prev) => {
      const next = new Set(prev);
      if (next.has(playerId)) {
        next.delete(playerId);
      } else if (next.size < requiredCount) {
        next.add(playerId);
      }
      return next;
    });
  };

  const handleGenerateRatingNext = async () => {
    if (!ratingNext) return;
    if (manualSitOutIds.size !== ratingNext.requiredSitOutCount) {
      setManualError(`Select exactly ${ratingNext.requiredSitOutCount} player${ratingNext.requiredSitOutCount === 1 ? '' : 's'} to sit out.`);
      return;
    }
    setManualSaving(true);
    setManualError(null);
    try {
      if (board?.session) await waitForSessionPlayerSaves(board.session.id);
      await generateRatingNextRound(ratingNext.completedRoundId, Array.from(manualSitOutIds));
      await load(true);
    } catch (err) {
      setManualError(err instanceof Error ? err.message : 'Could not generate the next Rating round.');
    } finally {
      setManualSaving(false);
    }
  };

  const viewerMessage = useMemo(() => {
    if (!isViewer || !board) return null;
    if (board.status === 'no_player_linked') return 'Your account is not linked to a player yet.';
    if (board.status === 'sitting_out') return "You're sitting out this round. You'll be back on court next round.";
    if (board.status === 'not_in_round') return 'You are not listed in this live round.';
    if (board.status === 'none') return 'No live round has been published yet.';
    return null;
  }, [board, isViewer]);

  if (loading && !board) {
    return (
      <View style={[styles.center, themed.container]}>
        <ActivityIndicator color={theme.colors.primary} />
        <Text style={[styles.loadingText, themed.mutedText]}>Loading live round...</Text>
      </View>
    );
  }

  return (
    <ScrollView
      contentContainerStyle={[styles.container, themed.container]}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}
    >
      {publishToast && (
        <View style={[styles.publishToast, { backgroundColor: theme.colors.primary }]}>
          <Text style={styles.publishToastText}>Round published - now on Live screen</Text>
        </View>
      )}
      {round?.gameType === 'variety' && !isViewer && canEditScores && (
        <LiveLockedPairsEditor key={round.sessionId} round={round} onSaved={() => load(true)} onPendingSave={trackLockedPairsSave} />
      )}
      <View style={styles.header}>
        <View style={styles.headerTitle}>
          <Text style={[styles.eyebrow, themed.mutedText]}>Live session</Text>
          <Text style={[styles.title, themed.titleText]} numberOfLines={1}>
            {board?.session?.name ?? 'No active round'}
          </Text>
        </View>
        {round && !isViewer && canEditScores && (
          <View style={styles.headerActions}>
            {allowDraws && (
              <View style={styles.headerActionRow}>
                <TouchableOpacity
                  onPress={() => handleNextMatchup()}
                  disabled={nextMatchupSaving || lockedPairsSaving}
                  style={[styles.secondaryButton, themed.secondaryButton, nextMatchupSaving && styles.disabledButton]}
                  accessibilityRole="button"
                  accessibilityLabel="Next matchup without recording results"
                >
                  <Text style={[styles.secondaryButtonText, themed.primaryText]}>
                    {nextMatchupSaving ? 'Creating...' : 'Next Matchup'}
                  </Text>
                </TouchableOpacity>
                <HintIcon
                  title="Next matchup"
                  body="Moves to the next round without recording results. The games still appear in the session's match list as “No result recorded”, so you can see who played who, and the app remembers who sat out. Nothing is added to anyone's scores, stats or rating."
                />
              </View>
            )}
            {supportsAutoGenerate && (
              <TourHighlight step={9}>
                <View style={styles.headerActionRow}>
                  <TouchableOpacity onPress={handleToggleAuto} style={[styles.secondaryButton, themed.secondaryButton]}>
                    <Text style={[styles.secondaryButtonText, themed.primaryText]}>
                      Auto-gen {round.autoGenerateNext ? 'On' : 'Off'}
                    </Text>
                  </TouchableOpacity>
                  <HintIcon
                    title="Auto-generate"
                    body="When enabled, the app prepares the next round automatically as soon as every court score has been submitted."
                  />
                </View>
              </TourHighlight>
            )}
            <View style={styles.headerActionRow}>
              <TouchableOpacity onPress={handleToggleScoreApproval} style={[styles.secondaryButton, themed.secondaryButton]}>
                <Text style={[styles.secondaryButtonText, themed.primaryText]}>
                  Score approval {round.scoreApprovalRequired ? 'On' : 'Off'}
                </Text>
              </TouchableOpacity>
              <HintIcon
                title="Score approval"
                body="When enabled, player-submitted scores wait for coordinator approval before the round can complete or auto-generate."
              />
            </View>
          </View>
        )}
      </View>

      {error && <Text style={[styles.errorBanner, themed.dangerBox]}>{error}</Text>}

      {round && confirmNextMatchupId === round.id && (
        <View style={[styles.noticeCard, themed.warningBox]}>
          <Text style={[styles.noticeText, themed.warningText]}>
            {scoredCourtCount === 1 ? '1 court already has a score.' : `${scoredCourtCount} courts already have scores.`} Next Matchup will not record any results from this round.
          </Text>
          <View style={styles.emptyActions}>
            <TouchableOpacity
              onPress={() => handleNextMatchup(true)}
              style={[styles.primaryButton, themed.primaryButton, styles.emptyActionButton]}
              accessibilityRole="button"
              accessibilityLabel="Continue without recording scores"
            >
              <Text style={styles.primaryButtonText}>Continue without recording</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setConfirmNextMatchupId(null)}
              style={[styles.secondaryButton, themed.secondaryButton, styles.emptyActionButton]}
              accessibilityRole="button"
              accessibilityLabel="Keep scoring this round"
            >
              <Text style={[styles.secondaryButtonText, themed.primaryText]}>Keep scoring</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      <View style={[styles.statusCard, themed.card]}>
        <View style={styles.statusHeader}>
          <View style={styles.statusHeaderText}>
            <Text style={[styles.statusEyebrow, themed.mutedText]}>Live readiness</Text>
            <Text style={[styles.statusTitle, themed.titleText]}>
              {round ? 'Live round is open' : 'No round is live yet'}
            </Text>
          </View>
          <TouchableOpacity
            onPress={handleRefresh}
            style={[styles.refreshButton, themed.secondaryButton]}
            accessibilityRole="button"
            accessibilityLabel="Refresh live status"
          >
            <Text style={[styles.refreshButtonText, themed.primaryText]}>Refresh</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.statusGrid}>
          <View style={styles.statusItem}>
            <Text style={[styles.statusItemLabel, themed.mutedText]}>Session</Text>
            <Text style={[styles.statusItemValue, themed.bodyText]}>
              {board?.session
                ? `${board.session.name}${board.session.ownerUsername ? ` - ${board.session.ownerUsername}` : ''}`
                : 'No active session'}
            </Text>
          </View>
          <View style={styles.statusItem}>
            <Text style={[styles.statusItemLabel, themed.mutedText]}>Round</Text>
            <Text style={[styles.statusItemValue, themed.bodyText]}>
              {round ? `Scoring progress: ${progress}` : 'Publish from Matchup when games are ready'}
            </Text>
          </View>
          {!isViewer && (
            <>
              <View style={styles.statusItem}>
                <Text style={[styles.statusItemLabel, themed.mutedText]}>Selected players</Text>
                <Text style={[styles.statusItemValue, themed.bodyText]}>
                  {round ? `${roundPlayerCount} in round${sittingOutCount > 0 ? `, ${sittingOutCount} sitting out` : ''}` : 'No live selection yet'}
                </Text>
              </View>
              <View style={styles.statusItem}>
                <Text style={[styles.statusItemLabel, themed.mutedText]}>Pending approvals</Text>
                <Text style={[styles.statusItemValue, pendingApprovalCount > 0 ? themed.warningText : themed.bodyText]}>
                  {round ? `${pendingApprovalCount} score${pendingApprovalCount === 1 ? '' : 's'}` : 'None'}
                </Text>
              </View>
              <View style={styles.statusItem}>
                <Text style={[styles.statusItemLabel, themed.mutedText]}>Auto-generate</Text>
                <Text style={[styles.statusItemValue, themed.bodyText]}>
                  {round ? (supportsAutoGenerate ? (round.autoGenerateNext ? 'On' : 'Off') : 'Not available for this round') : 'Choose after publishing'}
                </Text>
              </View>
              <View style={styles.statusItem}>
                <Text style={[styles.statusItemLabel, themed.mutedText]}>Score approval</Text>
                <Text style={[styles.statusItemValue, themed.bodyText]}>
                  {round ? (round.scoreApprovalRequired ? 'On' : 'Off') : 'Choose after publishing'}
                </Text>
              </View>
              <View style={styles.statusItem}>
                <Text style={[styles.statusItemLabel, themed.mutedText]}>Player link</Text>
                <Text style={[styles.statusItemValue, hasLinkedPlayer ? themed.successText : themed.warningText]}>
                  {linkedPlayerName ? `Linked to player: ${linkedPlayerName}` : hasLinkedPlayer ? `Linked to player ID ${authUser?.linkedPlayerId}` : 'No linked player'}
                </Text>
              </View>
            </>
          )}
          <View style={styles.statusItem}>
            <Text style={[styles.statusItemLabel, themed.mutedText]}>Sync</Text>
            <Text style={[styles.statusItemValue, themed.bodyText]}>{formatLastRefresh(lastLoadedAt)}</Text>
          </View>
        </View>
      </View>

      {managerNeedsPlayerLink && (
        <View style={[styles.noticeCard, themed.warningBox]}>
          <Text style={[styles.noticeText, themed.warningText]}>
            This account is not linked to a player yet. Coordinator controls still work, but a personal court will not appear here until an admin links the account in More &gt; Manage Users.
          </Text>
        </View>
      )}

      {!isViewer && activeSession ? (
        <View style={[styles.card, themed.card, managePlayersStyles.card]}>
          <View style={managePlayersStyles.header}>
            <Text style={[styles.courtTitle, themed.titleText]}>Session players</Text>
            <TouchableOpacity
              onPress={() => {
                if (managingPlayers) void load(true);
                setManagingPlayers((open) => !open);
              }}
              style={[styles.secondaryButton, themed.secondaryButton]}
              accessibilityRole="button"
            >
              <Text style={[styles.secondaryButtonText, themed.primaryText]}>{managingPlayers ? 'Done' : 'Manage players'}</Text>
            </TouchableOpacity>
          </View>
          {managingPlayers ? (
            <>
              <Text style={[styles.noticeText, themed.mutedText]}>
                Changes apply from the next round. The current round's courts and scores stay as they are, and any queued rounds are cleared so they can be regenerated.
              </Text>
              <SessionPlayersEditor
                onOpenSports={authUser?.role === 'viewer' ? undefined : () => navigation.navigate('More', { openView: 'opensports' })}
              />
            </>
          ) : (
            <Text style={[styles.noticeText, themed.mutedText]}>Add late arrivals or remove people who have left.</Text>
          )}
        </View>
      ) : null}

      {!round ? (
        <View style={[styles.emptyCard, themed.card]}>
          <Text style={[styles.emptyTitle, themed.titleText]}>{viewerMessage ?? 'No live round is open.'}</Text>
          <Text style={[styles.emptySub, themed.mutedText]}>
            {isViewer
              ? 'Your games will appear here as soon as a coordinator publishes the next round.'
              : 'Generate or review games in Matchup, then publish them to Live when the room is ready.'}
          </Text>
          {!isViewer && (
            <View style={styles.emptyActions}>
              <TouchableOpacity
                onPress={() => navigation.navigate('Matchup')}
                style={[styles.primaryButton, themed.primaryButton, styles.emptyActionButton]}
                accessibilityRole="button"
                accessibilityLabel="Go to Matchup to publish a live round"
              >
                <Text style={styles.primaryButtonText}>Go to Matchup</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => navigation.navigate('Sessions')}
                style={[styles.secondaryButton, themed.secondaryButton, styles.emptyActionButton]}
                accessibilityRole="button"
                accessibilityLabel="Open Sessions to choose an active session"
              >
                <Text style={[styles.secondaryButtonText, themed.primaryText]}>Open Sessions</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      ) : (
        <>
          <View style={[styles.progressCard, themed.cardAlt]}>
            <View style={styles.progressRow}>
              <View style={styles.progressLabelRow}>
                <Text style={[styles.progressText, themed.bodyText]}>Round {round.roundNumber}</Text>
                <HintIcon
                  title="Live scoring"
                  body="Published rounds appear here so coordinators and linked viewers can submit scores without using the Record tab."
                />
              </View>
              <Text style={[styles.progressText, themed.primaryText]}>{progress}</Text>
            </View>
            <View style={[styles.progressTrack, themed.progressTrack]}>
              <View style={[styles.progressFill, themed.progressFill, { width: progressPct }]} />
            </View>
          </View>

          {viewerMessage && (
            <View style={[styles.noticeCard, themed.warningBox]}>
              <Text style={[styles.noticeText, themed.warningText]}>{viewerMessage}</Text>
            </View>
          )}

          {ratingNextError && (
            <View style={[styles.noticeCard, themed.dangerBox]}>
              <Text style={[styles.noticeText, themed.dangerText]}>{ratingNextError}</Text>
            </View>
          )}

          {ratingNext && (
            <RatingManualPicker
              players={ratingNext.activePlayers}
              requiredCount={ratingNext.requiredSitOutCount}
              selectedIds={manualSitOutIds}
              onToggle={handleToggleManualSitOut}
              onSubmit={handleGenerateRatingNext}
              saving={manualSaving}
              error={manualError}
            />
          )}

          {!isViewer && linkedAssignment && round.gameType === 'intercourt' && (
            <View style={styles.personalAssignment}>
              <Text style={[styles.sectionLabel, themed.primaryText]}>Your court</Text>
              <IntercourtPhysicalCourtCard
                courtNumber={linkedAssignment.courtNumber}
                matchups={round.courts
                  .filter((c) => c.courtNumber === linkedAssignment.courtNumber)
                  .sort((a, b) => (a.matchupNumber ?? 0) - (b.matchupNumber ?? 0))}
                viewer
                linkedPlayerId={authUser?.linkedPlayerId}
                onSubmitViewer={handleViewerSubmit}
                allowDraws={allowDraws}
                submittedNoticeCourtIds={submittedNoticeCourtIds}
                onAcknowledgeSubmission={handleAcknowledgeSubmission}
              />
            </View>
          )}

          {!isViewer && linkedAssignment && round.gameType !== 'intercourt' && (
            <View style={styles.personalAssignment}>
              <Text style={[styles.sectionLabel, themed.primaryText]}>Your court</Text>
              <CourtCard
                court={linkedAssignment}
                viewer
                linkedPlayerId={authUser?.linkedPlayerId}
                onSubmitViewer={handleViewerSubmit}
                allowDraws={allowDraws}
                recentlySubmitted={submittedNoticeCourtIds.has(linkedAssignment.id)}
                onAcknowledgeSubmission={handleAcknowledgeSubmission}
              />
            </View>
          )}

          {isViewer && assigned && round.gameType === 'intercourt' ? (
            <IntercourtPhysicalCourtCard
              courtNumber={assigned.courtNumber}
              matchups={round.courts
                .filter((c) => c.courtNumber === assigned.courtNumber)
                .sort((a, b) => (a.matchupNumber ?? 0) - (b.matchupNumber ?? 0))}
              viewer
              linkedPlayerId={authUser?.linkedPlayerId}
              onSubmitViewer={handleViewerSubmit}
              allowDraws={allowDraws}
              submittedNoticeCourtIds={submittedNoticeCourtIds}
              onAcknowledgeSubmission={handleAcknowledgeSubmission}
            />
          ) : isViewer && assigned ? (
            <CourtCard
              court={assigned}
              viewer
              linkedPlayerId={authUser?.linkedPlayerId}
              onSubmitViewer={handleViewerSubmit}
              allowDraws={allowDraws}
              recentlySubmitted={submittedNoticeCourtIds.has(assigned.id)}
              onAcknowledgeSubmission={handleAcknowledgeSubmission}
            />
          ) : round.gameType === 'intercourt' ? (
            (() => {
              const groups = new Map<number, RoundBoardCourt[]>();
              for (const court of round.courts) {
                groups.set(court.courtNumber, [...(groups.get(court.courtNumber) ?? []), court]);
              }
              return Array.from(groups.entries())
                .sort(([a], [b]) => a - b)
                .map(([courtNumber, matchups], index) => {
                  const card = (
                    <IntercourtPhysicalCourtCard
                      key={courtNumber}
                      courtNumber={courtNumber}
                      matchups={matchups.sort((a, b) => (a.matchupNumber ?? 0) - (b.matchupNumber ?? 0))}
                      onSubmitCoordinator={canEditScores ? handleCoordinatorSubmit : undefined}
                      allowDraws={allowDraws}
                    />
                  );
                  return index === 0 ? <TourHighlight key={`tour-${courtNumber}`} step={10}>{card}</TourHighlight> : card;
                });
            })()
          ) : (
            round.courts.map((court, index) => {
              const card = (
                <CourtCard
                  key={court.id}
                  court={court}
                  linkedPlayerId={authUser?.linkedPlayerId}
                  onSubmitCoordinator={!isViewer && canEditScores ? handleCoordinatorSubmit : undefined}
                  allowDraws={allowDraws}
                  recentlySubmitted={submittedNoticeCourtIds.has(court.id)}
                  onAcknowledgeSubmission={handleAcknowledgeSubmission}
                />
              );
              return index === 0 ? <TourHighlight key={`tour-${court.id}`} step={10}>{card}</TourHighlight> : card;
            })
          )}

          {round.sittingOut.length > 0 && (
            <View style={[styles.card, themed.card]}>
              <Text style={[styles.courtTitle, themed.titleText]}>Sitting out</Text>
              <Text style={[styles.matchText, themed.bodyText]}>{names(round.sittingOut)}</Text>
            </View>
          )}

          {!isViewer && canEditScores && (
            <TouchableOpacity onPress={handleCancel} style={[styles.cancelButton, themed.cancelButton]}>
              <Text style={[styles.cancelText, themed.dangerText]}>
                {confirmCancel ? 'Tap again to cancel round' : 'Cancel Round'}
              </Text>
            </TouchableOpacity>
          )}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, padding: 18, gap: 14 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  loadingText: { marginTop: 10, fontSize: 14 },
  publishToast: {
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  publishToastText: { color: '#fff', fontWeight: '800', fontSize: 14 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 },
  headerTitle: { flex: 1, minWidth: 0 },
  headerActions: { gap: 8, alignItems: 'flex-end', flexShrink: 0 },
  headerActionRow: { flexDirection: 'row', alignItems: 'center' },
  eyebrow: { fontSize: 12, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.7 },
  title: { fontSize: 28, fontWeight: '900', lineHeight: 32 },
  card: { borderWidth: 1, borderRadius: 18, padding: 18, gap: 10 },
  statusCard: { borderWidth: 1, borderRadius: 18, padding: 16, gap: 14 },
  statusHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  statusHeaderText: { flex: 1, minWidth: 0 },
  statusEyebrow: { fontSize: 11, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 0 },
  statusTitle: { fontSize: 18, fontWeight: '900', lineHeight: 23 },
  statusGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  statusItem: { flexGrow: 1, flexBasis: '45%', minWidth: 140, gap: 3 },
  statusItemLabel: { fontSize: 11, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 0 },
  statusItemValue: { fontSize: 13, fontWeight: '800', lineHeight: 18 },
  refreshButton: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10 },
  refreshButtonText: { fontSize: 13, fontWeight: '900' },
  emptyCard: { borderWidth: 1, borderRadius: 18, padding: 24, gap: 8 },
  emptyTitle: { fontSize: 18, fontWeight: '800' },
  emptySub: { fontSize: 14, lineHeight: 20 },
  emptyActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 6 },
  emptyActionButton: { flexGrow: 1, minWidth: 150, paddingHorizontal: 12 },
  progressCard: { borderWidth: 1, borderRadius: 18, padding: 16, gap: 10 },
  progressRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' },
  progressLabelRow: { flexDirection: 'row', alignItems: 'center' },
  progressText: { fontSize: 14, fontWeight: '800' },
  progressTrack: { height: 8, borderRadius: 4, overflow: 'hidden' },
  progressFill: { height: 8, borderRadius: 4 },
  noticeCard: { borderWidth: 1, borderRadius: 16, padding: 14 },
  noticeText: { fontSize: 14, fontWeight: '700', lineHeight: 20 },
  personalAssignment: { gap: 8 },
  sectionLabel: { fontSize: 12, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 0.7 },
  manualPlayerList: { gap: 8 },
  manualPlayerRow: { borderWidth: 1, borderRadius: 14, padding: 12, gap: 3 },
  manualPlayerName: { fontSize: 15, fontWeight: '900' },
  manualPlayerMeta: { fontSize: 12, fontWeight: '700' },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  courtTitle: { fontSize: 18, fontWeight: '900' },
  statusPill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, overflow: 'hidden', fontSize: 12, fontWeight: '900' },
  label: { marginTop: 6, fontSize: 11, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 0 },
  matchText: { fontSize: 16, fontWeight: '700', lineHeight: 22 },
  vs: { fontSize: 12, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0 },
  currentScore: { marginTop: 4, fontSize: 15, fontWeight: '900' },
  scoreBox: { marginTop: 8, gap: 10 },
  scoreRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 10 },
  scoreField: { flex: 1, gap: 4 },
  fieldLabel: { fontSize: 12, fontWeight: '800' },
  scoreInput: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, fontSize: 22, fontWeight: '900', textAlign: 'center' },
  scoreDash: { paddingBottom: 12, fontSize: 20, fontWeight: '900' },
  primaryButton: { borderRadius: 14, paddingVertical: 14, alignItems: 'center' },
  primaryButtonText: { color: '#fff', fontSize: 15, fontWeight: '900' },
  secondaryButton: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10 },
  secondaryButtonText: { fontSize: 13, fontWeight: '900' },
  ackButton: { borderWidth: 1, borderRadius: 12, paddingVertical: 10, alignItems: 'center' },
  editScoreButton: { alignItems: 'center', marginTop: 8 },
  disabledButton: { opacity: 0.5 },
  cancelButton: { borderWidth: 1, borderRadius: 14, paddingVertical: 12, alignItems: 'center' },
  cancelText: { fontSize: 14, fontWeight: '900' },
  errorText: { fontSize: 13, fontWeight: '700' },
  errorBanner: { borderWidth: 1, borderRadius: 8, padding: 12, fontSize: 14, fontWeight: '700' },
  subMatchRow: {
    borderTopWidth: 1,
    borderTopColor: 'rgba(0,0,0,0.08)',
    paddingTop: 8,
    marginTop: 8,
  },
  subMatchLabel: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 4,
  },
});

function liveThemeStyles(colors: ThemeColors) {
  const chrome = componentChrome(colors);
  const isV2 = isV2Colors(colors);
  return StyleSheet.create({
    container: { backgroundColor: colors.background },
    card: { backgroundColor: colors.surface, borderColor: colors.border, ...(isV2 ? chrome.card : {}) },
    selectedCard: {
      backgroundColor: isV2 ? colors.accentSoft : colors.primarySoft,
      borderColor: isV2 ? colors.border : colors.primary,
      ...(isV2 ? chrome.button : {}),
    },
    cardAlt: { backgroundColor: colors.surfaceAlt, borderColor: colors.border, ...(isV2 ? chrome.card : {}) },
    titleText: { color: colors.textStrong },
    bodyText: { color: colors.text },
    mutedText: { color: colors.muted },
    primaryText: { color: colors.primary },
    successText: { color: colors.primaryStrong },
    dangerText: { color: colors.danger },
    warningText: { color: colors.warning },
    input: { backgroundColor: colors.input, borderColor: colors.border, color: colors.textStrong, ...(isV2 ? chrome.input : {}) },
    primaryButton: { backgroundColor: colors.primary, ...(isV2 ? chrome.button : {}) },
    secondaryButton: { backgroundColor: colors.primarySoft, borderColor: isV2 ? colors.border : colors.primary, ...(isV2 ? chrome.button : {}) },
    cancelButton: { backgroundColor: colors.dangerSoft, borderColor: colors.danger, ...(isV2 ? chrome.button : {}) },
    successPill: { backgroundColor: colors.primarySoft, color: colors.primaryStrong, ...(isV2 ? chrome.pill : {}) },
    warningPill: { backgroundColor: colors.warningSoft, color: colors.warning, ...(isV2 ? chrome.pill : {}) },
    warningBox: { backgroundColor: colors.warningSoft, borderColor: colors.warning, ...(isV2 ? chrome.card : {}) },
    dangerBox: { backgroundColor: colors.dangerSoft, borderColor: colors.danger, color: colors.danger, ...(isV2 ? chrome.card : {}) },
    progressTrack: { backgroundColor: colors.border },
    progressFill: { backgroundColor: colors.primary },
    subMatchRow: { borderTopColor: colors.border },
  });
}

const managePlayersStyles = StyleSheet.create({
  card: { gap: 10 },
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
});
