import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ScrollView,
  ActivityIndicator,
} from 'react-native';
import { useAppStore, type Court } from '@/store/useAppStore';
import { validateScore } from '@/utils/validation';
import { componentChrome, isV2Colors, useTheme, type ThemeColors } from '@/theme/theme';
import { getRoundBoard } from '@/db/database';
import { useFocusEffect } from '@react-navigation/native';

type CourtScore = { score1: string; score2: string; recorded: boolean; matchId: number | null };

function courtResultKey(court: Pick<Court, 'courtNumber' | 'matchupNumber'>): string {
  return court.matchupNumber ? `${court.courtNumber}-${court.matchupNumber}` : String(court.courtNumber);
}

function courtDisplayLabel(court: Pick<Court, 'courtNumber' | 'matchupNumber'>): string {
  return court.matchupNumber
    ? `Court ${court.courtNumber} - Matchup ${court.matchupNumber}`
    : `Court ${court.courtNumber}`;
}

function groupIntercourtCourts(courts: Court[]): { courtNumber: number; matchups: Court[] }[] {
  const groups = new Map<number, Court[]>();
  for (const court of courts) {
    groups.set(court.courtNumber, [...(groups.get(court.courtNumber) ?? []), court]);
  }
  return Array.from(groups.entries())
    .sort(([a], [b]) => a - b)
    .map(([courtNumber, matchups]) => ({
      courtNumber,
      matchups: [...matchups].sort((a, b) => (a.matchupNumber ?? 0) - (b.matchupNumber ?? 0)),
    }));
}

function buildInitialScores(courts: Court[]): Record<string, CourtScore> {
  const map: Record<string, CourtScore> = {};
  for (const c of courts) {
    map[courtResultKey(c)] = { score1: '', score2: '', recorded: false, matchId: null };
  }
  return map;
}

export function RecordResultScreen() {
  const {
    generatedCourts, isLoading, recordResult, undoMatch,
    setGeneratedCourts, activeSession, kotcResults, recordKotcCourtResult,
    removeKotcCourtResult, matchupMode, debugMode, authUser, matchupIsRanked,
    recordSitOutsForRound,
  } = useAppStore();
  const isViewer = authUser?.role === 'viewer';
  const kotcActive = kotcResults !== null;
  const { theme } = useTheme();
  const themed = recordThemeStyles(theme.colors);

  const [scores, setScores] = useState<Record<string, CourtScore>>({});
  const [submitting, setSubmitting] = useState<string | null>(null);
  const [confirmEditKey, setConfirmEditKey] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [liveRoundOpen, setLiveRoundOpen] = useState(false);
  const [courtErrors, setCourtErrors] = useState<Record<string, string>>({});

  const refreshLiveRoundStatus = useCallback(async () => {
    if (isViewer) {
      setLiveRoundOpen(false);
      return;
    }
    try {
      const board = await getRoundBoard();
      setLiveRoundOpen(board.status === 'open' && board.round?.status === 'open');
    } catch {
      setLiveRoundOpen(false);
    }
  }, [isViewer]);

  useFocusEffect(useCallback(() => {
    refreshLiveRoundStatus();
  }, [refreshLiveRoundStatus]));

  // Reset score state whenever the set of courts changes
  useEffect(() => {
    setScores(generatedCourts ? buildInitialScores(generatedCourts) : {});
    setCourtErrors({});
  }, [generatedCourts]);

  const setCourtError = (key: string, msg: string | null) => {
    setCourtErrors((prev) => {
      if (msg === null) {
        if (!prev[key]) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      }
      return { ...prev, [key]: msg };
    });
  };

  const updateScore = (court: Court, field: 'score1' | 'score2', value: string) => {
    const key = courtResultKey(court);
    setScores((prev) => ({
      ...prev,
      [key]: { ...prev[key], [field]: value },
    }));
    setCourtError(key, null);
  };

  const handleRecord = async (court: Court) => {
    if (liveRoundOpen) {
      Alert.alert('Live round active', 'Use the Live tab to review or update player-entered scores. The Record tab is paused so results are not recorded twice.');
      return;
    }
    const key = courtResultKey(court);
    if (submitting === key) return;
    const label = courtDisplayLabel(court);
    const entry = scores[key] ?? { score1: '', score2: '', recorded: false, matchId: null };
    const s1 = parseInt(entry.score1, 10);
    const s2 = parseInt(entry.score2, 10);

    const e1 = validateScore(s1);
    const e2 = validateScore(s2);
    if (e1) { setCourtError(key, `Team 1: ${e1}`); return; }
    if (e2) { setCourtError(key, `Team 2: ${e2}`); return; }
    if (matchupMode === 'intercourt' && s1 === 0 && s2 === 0) {
      setScores((prev) => ({
        ...prev,
        [key]: { score1: '0', score2: '0', recorded: true, matchId: null },
      }));
      return;
    }
    if (s1 === s2 && matchupMode !== 'variety') {
      setCourtError(key, 'Scores cannot be equal unless this is a Variety draw or an Intercourt skip with 0-0.');
      return;
    }

    setCourtError(key, null);
    recordSitOutsForRound();
    setSubmitting(key);
    try {
      const matchId = await recordResult(court.team1, court.team2, s1, s2, court.courtNumber, matchupMode === 'kotc' ? true : matchupIsRanked, matchupMode ?? 'skill');

      if (matchId == null) {
        const storeErr = useAppStore.getState().error;
        setCourtError(key, storeErr ?? 'Failed to record result.');
        return;
      }

      if (kotcActive) {
        const team1Won = s1 > s2;
        recordKotcCourtResult(
          court.courtNumber,
          (team1Won ? court.team1 : court.team2).map((p) => p.id),
          (team1Won ? court.team2 : court.team1).map((p) => p.id),
        );
      }

      setScores((prev) => ({
        ...prev,
        [key]: { ...prev[key], recorded: true, matchId },
      }));
    } finally {
      setSubmitting(null);
    }
  };

  const handleEdit = (court: Court) => {
    const key = courtResultKey(court);
    const entry = scores[key];
    if (!entry?.recorded) return;

    if (!entry.matchId) {
      setScores((prev) => ({
        ...prev,
        [key]: { score1: entry.score1, score2: entry.score2, recorded: false, matchId: null },
      }));
      return;
    }

    setConfirmEditKey(key);
  };

  const doEdit = async (court: Court) => {
    const key = courtResultKey(court);
    const entry = scores[key];
    if (!entry?.matchId) return;
    setConfirmEditKey(null);
    await undoMatch(entry.matchId);
    if (kotcActive) removeKotcCourtResult(court.courtNumber);
    setScores((prev) => ({
      ...prev,
      [key]: { score1: entry.score1, score2: entry.score2, recorded: false, matchId: null },
    }));
  };

  const handleFillResults = async () => {
    if (!generatedCourts) return;
    if (liveRoundOpen) {
      Alert.alert('Live round active', 'Use the Live tab to review or update player-entered scores. The Record tab is paused so results are not recorded twice.');
      return;
    }
    const filled: Record<string, CourtScore> = {};
    for (const court of generatedCourts) {
      const s2 = Math.floor(Math.random() * 11);
      filled[courtResultKey(court)] = { score1: '11', score2: String(s2), recorded: false, matchId: null };
    }
    setScores(filled);
    recordSitOutsForRound();

    for (const court of generatedCourts) {
      const key = courtResultKey(court);
      const s1 = parseInt(filled[key].score1, 10);
      const s2 = parseInt(filled[key].score2, 10);
      if (matchupMode === 'intercourt' && s1 === 0 && s2 === 0) {
        setScores((prev) => ({ ...prev, [key]: { score1: '0', score2: '0', recorded: true, matchId: null } }));
        continue;
      }
      const matchId = await recordResult(court.team1, court.team2, s1, s2, court.courtNumber, matchupMode === 'kotc' ? true : matchupIsRanked, matchupMode ?? 'skill');
      if (kotcActive) {
        const team1Won = s1 > s2;
        recordKotcCourtResult(
          court.courtNumber,
          (team1Won ? court.team1 : court.team2).map((p) => p.id),
          (team1Won ? court.team2 : court.team1).map((p) => p.id),
        );
      }
      setScores((prev) => ({
        ...prev,
        [key]: { ...prev[key], recorded: true, matchId: matchId ?? null },
      }));
    }

    setGeneratedCourts(null);
  };

  const handleClearMatchups = () => {
    setConfirmClear(true);
  };

  if (!generatedCourts || generatedCourts.length === 0) {
    return (
      <View style={[styles.emptyContainer, themed.container]}>
        <Text style={[styles.emptyText, themed.textStrong]}>No matchups generated yet.</Text>
        <Text style={[styles.emptyHint, themed.mutedText]}>
          Go to the Matchup tab to generate courts, then come back here to record scores.
        </Text>
      </View>
    );
  }

  const sessionBanner = activeSession
    ? {
        text: `Session: ${activeSession.name}${activeSession.ownerUsername ? ` - Created by: ${activeSession.ownerUsername}` : ''}`,
        active: true,
      }
    : { text: 'No active session — matches won\'t be linked to a session', active: false };

  const physicalCourtCount = new Set(generatedCourts.map((c) => c.courtNumber)).size;
  const allRecorded = generatedCourts.every((c) => scores[courtResultKey(c)]?.recorded);
  const recordInputsDisabled = liveRoundOpen;

  const renderResultMatchup = (court: Court, grouped = false, matchupIdx = 0) => {
    const key = courtResultKey(court);
    const entry = scores[key] ?? { score1: '', score2: '', recorded: false, matchId: null };
    const recorded = entry.recorded;
    const skipped = matchupMode === 'intercourt' && recorded && !entry.matchId && entry.score1 === '0' && entry.score2 === '0';
    const label = courtDisplayLabel(court);
    const title = grouped ? `Matchup ${court.matchupNumber}` : label;

    return (
      <View
        key={key}
        style={grouped
          ? [
            styles.intercourtMatchupSection,
            matchupIdx > 0 && styles.intercourtMatchupDivider,
            matchupIdx > 0 && themed.divider,
            recorded && styles.intercourtMatchupSectionDone,
            recorded && themed.doneCard,
          ]
          : [styles.courtCard, themed.card, recorded && [styles.courtCardDone, themed.doneCard]]}
      >
        <View style={styles.courtHeader}>
          <Text style={[styles.courtLabel, themed.titleText, grouped && styles.intercourtMatchupLabel]}>{title}</Text>
          {recorded ? (
            <View style={styles.recordedRow}>
              <Text style={[styles.recordedBadge, themed.primaryText]}>{skipped ? 'Skipped' : '✓ Recorded'}</Text>
              {!isViewer && (
                confirmEditKey === key ? (
                  <View style={styles.editConfirmRow}>
                    <Text style={[styles.editConfirmLabel, themed.mutedText]}>Reverse ratings?</Text>
                    <TouchableOpacity onPress={() => doEdit(court)} style={styles.editConfirmBtn}>
                      <Text style={styles.editConfirmBtnText}>Confirm</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => setConfirmEditKey(null)} style={styles.editConfirmCancelBtn}>
                      <Text style={[styles.editConfirmCancelText, themed.mutedText]}>Cancel</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <TouchableOpacity onPress={() => handleEdit(court)} style={styles.editButton}>
                    <Text style={styles.editButtonText}>Edit</Text>
                  </TouchableOpacity>
                )
              )}
            </View>
          ) : null}
        </View>

        <View style={styles.matchupRow}>
          <View style={styles.teamBlock}>
            <Text style={[styles.teamLabel, themed.primaryText]}>Team 1</Text>
            {court.team1.map((p) => (
              <Text key={p.id} style={[styles.playerName, themed.bodyText]}>{p.name}</Text>
            ))}
          </View>

          {!isViewer && (
            <View style={styles.scoresBlock}>
              <TextInput
                style={[styles.scoreInput, themed.input, recorded && styles.scoreInputDone, recorded && themed.doneInput]}
                value={entry.score1}
                onChangeText={(v) => updateScore(court, 'score1', v)}
                keyboardType="number-pad"
                maxLength={2}
                placeholder="0"
                editable={!recorded && !recordInputsDisabled}
              />
              <Text style={[styles.scoreDash, themed.mutedText]}>–</Text>
              <TextInput
                style={[styles.scoreInput, themed.input, recorded && styles.scoreInputDone, recorded && themed.doneInput]}
                value={entry.score2}
                onChangeText={(v) => updateScore(court, 'score2', v)}
                keyboardType="number-pad"
                maxLength={2}
                placeholder="0"
                editable={!recorded && !recordInputsDisabled}
              />
            </View>
          )}

          <View style={[styles.teamBlock, styles.teamBlockRight]}>
            <Text style={[styles.teamLabel, styles.teamLabelRight, themed.primaryText]}>Team 2</Text>
            {court.team2.map((p) => (
              <Text key={p.id} style={[styles.playerName, styles.playerNameRight, themed.bodyText]}>{p.name}</Text>
            ))}
          </View>
        </View>

        {!isViewer && !recordInputsDisabled && !recorded && (
          isLoading || submitting === courtResultKey(court) ? (
            <ActivityIndicator style={styles.loader} />
          ) : (
            <>
              {courtErrors[key] ? (
                <Text style={styles.courtError}>{courtErrors[key]}</Text>
              ) : null}
              <TouchableOpacity style={styles.recordButton} onPress={() => handleRecord(court)}>
                <Text style={styles.recordButtonText}>Record {label}</Text>
              </TouchableOpacity>
            </>
          )
        )}
      </View>
    );
  };

  return (
    <ScrollView contentContainerStyle={[styles.container, themed.container]}>
      <View style={[styles.sessionBanner, themed.sessionBanner, !sessionBanner.active && styles.sessionBannerInactive, !sessionBanner.active && themed.inactiveBanner]}>
        <Text style={[styles.sessionBannerText, themed.primaryText, !sessionBanner.active && styles.sessionBannerTextInactive, !sessionBanner.active && themed.mutedText]}>
          {sessionBanner.text}
        </Text>
      </View>
      <View style={styles.header}>
        <View>
          <Text style={[styles.headerTitle, themed.titleText]}>
            {physicalCourtCount} Court{physicalCourtCount !== 1 ? 's' : ''}
            {matchupMode === 'intercourt' ? ` · ${generatedCourts.length} Matchups` : ''}
          </Text>
          {matchupMode && (
            <Text style={[styles.gameTypeLabel, themed.mutedText]}>
              {matchupMode === 'kotc' ? '👑 King of the Court'
                : matchupMode === 'variety' ? '🔀 Max Variety'
                : matchupMode === 'rating' ? 'Rating Order'
                : matchupMode === 'development' ? 'Development Mix'
                : matchupMode === 'intercourt' ? 'Intercourt Battle'
                : '⚖️ Skill Balanced'}
              {matchupMode !== 'kotc' && (matchupIsRanked ? '  ·  Ranked' : '  ·  Unranked')}
            </Text>
          )}
        </View>
        {!isViewer && (
          <View style={styles.headerActions}>
            {debugMode && !liveRoundOpen && (
              <TouchableOpacity style={styles.fillButton} onPress={handleFillResults}>
                <Text style={styles.fillButtonText}>Fill Results</Text>
              </TouchableOpacity>
            )}
            {confirmClear ? (
              <View style={styles.clearConfirmRow}>
                <TouchableOpacity onPress={() => { setGeneratedCourts(null); setConfirmClear(false); }}>
                  <Text style={[styles.clearConfirmYes, { color: theme.colors.danger }]}>Yes, clear</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setConfirmClear(false)}>
                  <Text style={[styles.clearConfirmCancel, themed.mutedText]}>Cancel</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity onPress={handleClearMatchups}>
                <Text style={[styles.clearText, { color: theme.colors.danger }]}>Clear</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>

      {!isViewer && liveRoundOpen && (
        <View style={[styles.liveRoundNotice, themed.warningBox]}>
          <Text style={[styles.liveRoundNoticeText, themed.warningText]}>
            Live round is active. Player-entered scores are managed on the Live tab; this Record tab is paused to avoid duplicate match records.
          </Text>
        </View>
      )}

      {matchupMode === 'intercourt'
        ? groupIntercourtCourts(generatedCourts).map((group) => (
          <View key={group.courtNumber} style={[styles.intercourtCourtGroup, themed.card]}>
            <Text style={[styles.intercourtCourtTitle, themed.titleText]}>Court {group.courtNumber}</Text>
            {group.matchups.map((court, matchupIdx) => renderResultMatchup(court, true, matchupIdx))}
          </View>
        ))
        : generatedCourts.map((court) => renderResultMatchup(court))}

      {!isViewer && allRecorded && (
        <TouchableOpacity style={styles.clearAllButton} onPress={() => setGeneratedCourts(null)}>
          <Text style={styles.clearAllButtonText}>All Done — Clear Matchups</Text>
        </TouchableOpacity>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  sessionBanner: {
    backgroundColor: '#e8f5e9',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderColor: '#c8e6c9',
  },
  sessionBannerInactive: { backgroundColor: '#fafafa', borderColor: '#eee' },
  sessionBannerText: { fontSize: 12, color: '#2e7d32', fontWeight: '600' },
  sessionBannerTextInactive: { color: '#aaa', fontWeight: '400' },
  courtError: { color: '#c62828', fontSize: 13, fontWeight: '600', marginTop: 10, textAlign: 'center' },
  emptyContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, backgroundColor: '#fff' },
  emptyText: { fontSize: 17, fontWeight: '700', color: '#555', marginBottom: 12 },
  emptyHint: { fontSize: 14, color: '#aaa', textAlign: 'center', lineHeight: 22 },
  container: { padding: 16, backgroundColor: '#fff', flexGrow: 1 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  fillButton: {
    backgroundColor: '#f57f17',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  fillButtonText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  headerTitle: { fontSize: 18, fontWeight: '800', color: '#1b5e20' },
  gameTypeLabel: { fontSize: 12, color: '#888', marginTop: 2 },
  clearText: { fontSize: 14, color: '#c62828' },
  courtCard: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 18,
    padding: 16,
    marginBottom: 16,
    backgroundColor: '#fff',
  },
  courtCardDone: { backgroundColor: '#f1f8f1', borderColor: '#a5d6a7' },
  courtHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  courtLabel: { fontSize: 16, fontWeight: '800', color: '#1b5e20' },
  intercourtCourtGroup: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 18,
    padding: 16,
    marginBottom: 16,
    backgroundColor: '#fff',
  },
  intercourtCourtTitle: { fontSize: 18, fontWeight: '900', color: '#1b5e20', marginBottom: 4 },
  intercourtMatchupSection: { paddingTop: 10, paddingBottom: 12, borderRadius: 10 },
  intercourtMatchupSectionDone: { backgroundColor: '#f1f8f1', paddingHorizontal: 8 },
  intercourtMatchupDivider: { borderTopWidth: 1, borderTopColor: '#e0e0e0', marginTop: 2 },
  intercourtMatchupLabel: { fontSize: 14 },
  recordedRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  recordedBadge: { fontSize: 13, fontWeight: '700', color: '#2e7d32' },
  editButton: {
    borderWidth: 1,
    borderColor: '#1565c0',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  editButtonText: { fontSize: 12, fontWeight: '700', color: '#1565c0' },
  editConfirmRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  editConfirmLabel: { fontSize: 11, color: '#777' },
  editConfirmBtn: {
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    backgroundColor: '#c62828',
  },
  editConfirmBtnText: { fontSize: 12, fontWeight: '700', color: '#fff' },
  editConfirmCancelBtn: {
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: '#ccc',
  },
  editConfirmCancelText: { fontSize: 12, color: '#777' },
  clearConfirmRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  clearConfirmYes: { fontSize: 14, fontWeight: '700' },
  clearConfirmCancel: { fontSize: 14 },
  matchupRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  teamBlock: { flex: 1 },
  teamBlockRight: { alignItems: 'flex-end' },
  teamLabel: { fontSize: 12, fontWeight: '700', color: '#2e7d32', marginBottom: 4 },
  teamLabelRight: { textAlign: 'right' },
  playerName: { fontSize: 14, color: '#333', marginBottom: 2 },
  playerNameRight: { textAlign: 'right' },
  scoresBlock: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  scoreInput: {
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 14,
    width: 48,
    height: 48,
    textAlign: 'center',
    fontSize: 22,
    fontWeight: '700',
  },
  scoreInputDone: { backgroundColor: '#f5f5f5', color: '#888', borderColor: '#ddd' },
  scoreDash: { fontSize: 20, fontWeight: '300', color: '#999' },
  recordButton: {
    backgroundColor: '#2e7d32',
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 14,
  },
  recordButtonText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  loader: { marginTop: 14 },
  clearAllButton: {
    backgroundColor: '#1b5e20',
    borderRadius: 14,
    padding: 16,
    alignItems: 'center',
    marginTop: 8,
  },
  clearAllButtonText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  liveRoundNotice: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    marginBottom: 14,
  },
  liveRoundNoticeText: { fontSize: 13, fontWeight: '700', lineHeight: 18 },
});

function recordThemeStyles(colors: ThemeColors) {
  const chrome = componentChrome(colors);
  const isV2 = isV2Colors(colors);
  return StyleSheet.create({
    container: { backgroundColor: colors.background },
    textStrong: { color: colors.textStrong },
    mutedText: { color: colors.muted },
    bodyText: { color: colors.text },
    titleText: { color: colors.primaryStrong },
    primaryText: { color: colors.primary },
    sessionBanner: {
      backgroundColor: colors.primarySoft,
      borderColor: colors.border,
      ...(isV2 ? chrome.card : {}),
    },
    inactiveBanner: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      ...(isV2 ? chrome.card : {}),
    },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      ...(isV2 ? chrome.card : {}),
    },
    doneCard: {
      backgroundColor: isV2 ? colors.accentSoft : colors.primarySoft,
      borderColor: isV2 ? colors.border : colors.primary,
      ...(isV2 ? chrome.card : {}),
    },
    input: {
      backgroundColor: colors.input,
      borderColor: colors.border,
      color: colors.text,
      ...(isV2 ? chrome.input : {}),
    },
    divider: { borderTopColor: colors.border },
    doneInput: {
      backgroundColor: colors.surfaceAlt,
      borderColor: colors.border,
      color: colors.muted,
      ...(isV2 ? chrome.input : {}),
    },
    warningBox: {
      backgroundColor: colors.warningSoft,
      borderColor: colors.warning,
      ...(isV2 ? chrome.card : {}),
    },
    warningText: { color: colors.warning },
  });
}
