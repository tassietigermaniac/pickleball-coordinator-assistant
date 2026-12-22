import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useTournamentStore } from '@/store/tournamentStore';
import { useTheme } from '@/theme/theme';
import { formatServerDateTime } from '@/utils/dates';
import type { Registration, TournamentMatch, TournamentDetail, TournamentSegment, TournamentSegmentStage, TournamentStanding } from '@/db/database';
import { DIVISION_FORMAT_LABELS } from './tournamentDetailShared';
import { styles, tournamentDetailThemeStyles } from './tournamentDetailStyles';

const STAGE_LABELS: Record<TournamentMatch['stage'], string> = {
  pool: 'Pool',
  playoff: 'Playoff',
  final: 'Final',
  third_place: 'Third Place',
};

const SEGMENT_STAGES: TournamentSegmentStage[] = ['pool', 'playoff', 'final', 'third_place'];
const SCHEDULE_STATUSES: Array<'pending' | 'in_progress' | 'cancelled'> = ['pending', 'in_progress', 'cancelled'];

type ScoreRow = { reg1Score: string; reg2Score: string };

function registrationName(registration: Registration) {
  const fallback = [registration.player1Name, registration.player2Name].filter(Boolean).join(' / ');
  const label = registration.teamName?.trim() || fallback || `Team #${registration.id}`;
  return registration.seed ? `${registration.seed}. ${label}` : label;
}

function standingName(standing: TournamentStanding) {
  const fallback = [standing.player1Name, standing.player2Name].filter(Boolean).join(' / ');
  const label = standing.teamName?.trim() || fallback || `Team #${standing.registrationId}`;
  return standing.seed ? `${standing.seed}. ${label}` : label;
}

function matchTeamLabel(
  match: TournamentMatch,
  slot: 1 | 2,
) {
  if (slot === 2 && !match.reg2Id) return 'Bye';
  const teamName = slot === 1 ? match.reg1TeamName : match.reg2TeamName;
  const seed = slot === 1 ? match.reg1Seed : match.reg2Seed;
  const player1 = slot === 1 ? match.reg1Player1Name : match.reg2Player1Name;
  const player2 = slot === 1 ? match.reg1Player2Name : match.reg2Player2Name;
  const id = slot === 1 ? match.reg1Id : match.reg2Id;
  const fallback = [player1, player2].filter(Boolean).join(' / ');
  const label = teamName?.trim() || fallback || `Team #${id}`;
  return seed ? `${seed}. ${label}` : label;
}

function matchScoreSummary(match: TournamentMatch) {
  if (!match.sets?.length) return null;
  return match.sets.map((set) => `${set.reg1Score}-${set.reg2Score}`).join(', ');
}

function pairingMapText(segment: TournamentSegment) {
  if (!segment.pairingMap?.length) return '';
  return segment.pairingMap
    .map((pair) => `${pair.slot1}-${pair.slot2 ?? 'bye'}`)
    .join(', ');
}

function buildStandardPairingMap(count: number) {
  const pairs: string[] = [];
  let low = 1;
  let high = count;
  while (low < high) {
    pairs.push(`${low}-${high}`);
    low += 1;
    high -= 1;
  }
  if (low === high) pairs.push(`${low}-bye`);
  return pairs.join(', ');
}

function divisionWinnerLabel(matches: TournamentMatch[]) {
  const finalWinner = [...matches]
    .reverse()
    .find((match) => match.stage === 'final' && match.status === 'complete' && match.winnerId);
  if (!finalWinner) return null;
  return finalWinner.winnerId === finalWinner.reg1Id ? matchTeamLabel(finalWinner, 1) : matchTeamLabel(finalWinner, 2);
}

function operationsSummary(matches: TournamentMatch[]) {
  const playable = matches.filter((match) => !match.isBye);
  return {
    pending: playable.filter((match) => match.status === 'pending').length,
    unscheduled: playable.filter((match) => (
      match.status !== 'complete' &&
      match.status !== 'cancelled' &&
      !match.courtNumber &&
      !match.scheduledAt
    )).length,
    onCourt: playable.filter((match) => match.status === 'in_progress').length,
    complete: playable.filter((match) => match.status === 'complete').length,
    cancelled: playable.filter((match) => match.status === 'cancelled').length,
  };
}

function unresolvedMatchCount(matches: TournamentMatch[]) {
  return matches.filter((match) => !match.isBye && match.status !== 'complete' && match.status !== 'cancelled').length;
}

function progressionStatus(
  matches: TournamentMatch[],
  nextProgressSegment: TournamentSegment | undefined,
  divisionWinner: string | null,
) {
  const unresolved = unresolvedMatchCount(matches);
  if (nextProgressSegment) {
    if (matches.length === 0) {
      return {
        title: 'Progression: Generate matches first',
        detail: `${nextProgressSegment.name} will unlock after earlier matches are generated and resolved.`,
      };
    }
    if (unresolved > 0) {
      return {
        title: 'Progression: Blocked',
        detail: `${unresolved} generated match${unresolved === 1 ? '' : 'es'} still need a result or cancellation before ${nextProgressSegment.name}.`,
      };
    }
    return {
      title: `Progression: Ready to advance ${nextProgressSegment.name}`,
      detail: 'All generated matches feeding the next segment are resolved.',
    };
  }
  if (matches.length === 0) {
    return {
      title: 'Progression: Not started',
      detail: 'Generate matches when the division entries and structure are ready.',
    };
  }
  if (unresolved > 0) {
    return {
      title: 'Progression: In progress',
      detail: `${unresolved} generated match${unresolved === 1 ? '' : 'es'} still need a result or cancellation.`,
    };
  }
  return {
    title: divisionWinner ? 'Progression: Division complete' : 'Progression: All generated matches resolved',
    detail: divisionWinner ? `${divisionWinner} is the recorded winner.` : 'No additional segment is waiting to be generated.',
  };
}

export function TournamentBracketPanel({
  tournament,
  canGenerate,
}: {
  tournament: TournamentDetail;
  canGenerate: boolean;
}) {
  const { theme } = useTheme();
  const themed = tournamentDetailThemeStyles(theme.colors);
  const activeBracket = useTournamentStore((state) => state.activeBracket);
  const loadBracket = useTournamentStore((state) => state.loadBracket);
  const generateMatches = useTournamentStore((state) => state.generateMatches);
  const createSegment = useTournamentStore((state) => state.createSegment);
  const updateSegment = useTournamentStore((state) => state.updateSegment);
  const deleteSegment = useTournamentStore((state) => state.deleteSegment);
  const recordMatchScore = useTournamentStore((state) => state.recordMatchScore);
  const updateMatchSchedule = useTournamentStore((state) => state.updateMatchSchedule);
  const progressDivision = useTournamentStore((state) => state.progressDivision);
  const [generatingDivisionId, setGeneratingDivisionId] = useState<number | 'all' | null>(null);
  const [progressingDivisionId, setProgressingDivisionId] = useState<number | null>(null);
  const [segmentDivisionId, setSegmentDivisionId] = useState<number | null>(null);
  const [editingSegmentId, setEditingSegmentId] = useState<number | null>(null);
  const [segmentName, setSegmentName] = useState('');
  const [segmentStage, setSegmentStage] = useState<TournamentSegmentStage>('pool');
  const [segmentRoundNumber, setSegmentRoundNumber] = useState('1');
  const [segmentSortOrder, setSegmentSortOrder] = useState('0');
  const [segmentPointsToWin, setSegmentPointsToWin] = useState('11');
  const [segmentWinByTwo, setSegmentWinByTwo] = useState(true);
  const [segmentMaxSets, setSegmentMaxSets] = useState('1');
  const [segmentSetsToWin, setSegmentSetsToWin] = useState('1');
  const [segmentQualifierCount, setSegmentQualifierCount] = useState('');
  const [segmentPairingMap, setSegmentPairingMap] = useState('');
  const [segmentSaving, setSegmentSaving] = useState(false);
  const [segmentError, setSegmentError] = useState<string | null>(null);
  const [scoreMatchId, setScoreMatchId] = useState<number | null>(null);
  const [scoreRows, setScoreRows] = useState<ScoreRow[]>([]);
  const [scoreSaving, setScoreSaving] = useState(false);
  const [scoreError, setScoreError] = useState<string | null>(null);
  const [downstreamWarningMatchId, setDownstreamWarningMatchId] = useState<number | null>(null);
  const [scheduleMatchId, setScheduleMatchId] = useState<number | null>(null);
  const [scheduleCourtNumber, setScheduleCourtNumber] = useState('');
  const [scheduleScheduledAt, setScheduleScheduledAt] = useState('');
  const [scheduleStatus, setScheduleStatus] = useState<'pending' | 'in_progress' | 'cancelled'>('pending');
  const [scheduleSaving, setScheduleSaving] = useState(false);
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const [progressError, setProgressError] = useState<{ divisionId: number; message: string } | null>(null);

  const bracket = activeBracket?.tournamentId === tournament.id ? activeBracket : null;
  const bracketDivisions = useMemo(
    () => new Map((bracket?.divisions ?? []).map((division) => [division.id, division])),
    [bracket?.divisions],
  );

  useEffect(() => {
    loadBracket(tournament.id);
  }, [loadBracket, tournament.id]);

  const generate = async (divisionId?: number) => {
    setGeneratingDivisionId(divisionId ?? 'all');
    await generateMatches(tournament.id, divisionId);
    setGeneratingDivisionId(null);
  };

  const advanceDivision = async (divisionId: number) => {
    setProgressingDivisionId(divisionId);
    setProgressError(null);
    const ok = await progressDivision(tournament.id, divisionId);
    if (!ok) {
      setProgressError({
        divisionId,
        message: 'Unable to advance yet. Check that the prior segment has all scores recorded.',
      });
    }
    setProgressingDivisionId(null);
  };

  const resetSegmentForm = () => {
    setSegmentDivisionId(null);
    setEditingSegmentId(null);
    setSegmentName('');
    setSegmentStage('pool');
    setSegmentRoundNumber('1');
    setSegmentSortOrder('0');
    setSegmentPointsToWin('11');
    setSegmentWinByTwo(true);
    setSegmentMaxSets('1');
    setSegmentSetsToWin('1');
    setSegmentQualifierCount('');
    setSegmentPairingMap('');
    setSegmentError(null);
  };

  const startCreateSegment = (divisionId: number, nextSortOrder: number) => {
    resetSegmentForm();
    setSegmentDivisionId(divisionId);
    setSegmentSortOrder(String(nextSortOrder));
  };

  const startEditSegment = (segment: TournamentSegment) => {
    setSegmentDivisionId(segment.divisionId);
    setEditingSegmentId(segment.id);
    setSegmentName(segment.name);
    setSegmentStage(segment.stage);
    setSegmentRoundNumber(String(segment.roundNumber));
    setSegmentSortOrder(String(segment.sortOrder));
    setSegmentPointsToWin(String(segment.pointsToWin));
    setSegmentWinByTwo(Boolean(segment.winByTwo));
    setSegmentMaxSets(String(segment.maxSets));
    setSegmentSetsToWin(String(segment.setsToWin));
    setSegmentQualifierCount(segment.qualifierCount ? String(segment.qualifierCount) : '');
    setSegmentPairingMap(pairingMapText(segment));
    setSegmentError(null);
  };

  const saveSegment = async () => {
    if (!segmentDivisionId) return;
    const parsedRound = Number(segmentRoundNumber);
    const parsedSort = Number(segmentSortOrder);
    const parsedPoints = Number(segmentPointsToWin);
    const parsedMaxSets = Number(segmentMaxSets);
    const parsedSetsToWin = Number(segmentSetsToWin);
    const parsedQualifierCount = segmentQualifierCount.trim() ? Number(segmentQualifierCount) : null;
    if (!segmentName.trim()) {
      setSegmentError('Segment name is required.');
      return;
    }
    if (![parsedRound, parsedSort, parsedPoints, parsedMaxSets, parsedSetsToWin].every(Number.isInteger) || (parsedQualifierCount !== null && !Number.isInteger(parsedQualifierCount))) {
      setSegmentError('Segment numbers must be whole numbers.');
      return;
    }
    if (parsedRound <= 0 || parsedPoints <= 0 || parsedMaxSets <= 0 || parsedSetsToWin <= 0 || parsedSort < 0 || (parsedQualifierCount !== null && parsedQualifierCount <= 0)) {
      setSegmentError('Segment numbers must be positive, with sort order zero or higher.');
      return;
    }
    if (parsedSetsToWin > parsedMaxSets) {
      setSegmentError('Sets to win cannot be greater than max sets.');
      return;
    }

    setSegmentSaving(true);
    const payload = {
      name: segmentName.trim(),
      stage: segmentStage,
      roundNumber: parsedRound,
      sortOrder: parsedSort,
      pointsToWin: parsedPoints,
      winByTwo: segmentWinByTwo,
      maxSets: parsedMaxSets,
      setsToWin: parsedSetsToWin,
      qualifierCount: parsedQualifierCount,
      pairingMap: segmentPairingMap.trim() || null,
    };
    const ok = editingSegmentId
      ? await updateSegment(tournament.id, segmentDivisionId, editingSegmentId, payload)
      : await createSegment(tournament.id, segmentDivisionId, payload);
    setSegmentSaving(false);
    if (ok) {
      resetSegmentForm();
    } else {
      setSegmentError(useTournamentStore.getState().error || 'Segment could not be saved.');
    }
  };

  const applyStandardPairings = () => {
    const parsedQualifierCount = Number(segmentQualifierCount);
    if (!Number.isInteger(parsedQualifierCount) || parsedQualifierCount <= 1) {
      setSegmentError('Enter a qualifier count before building standard pairings.');
      return;
    }
    setSegmentPairingMap(buildStandardPairingMap(parsedQualifierCount));
    setSegmentError(null);
  };

  const startScoreEntry = (match: TournamentMatch) => {
    const rows = Array.from({ length: Math.max(1, match.maxSets) }, (_, index) => {
      const existing = match.sets?.[index];
      return {
        reg1Score: existing ? String(existing.reg1Score) : '',
        reg2Score: existing ? String(existing.reg2Score) : '',
      };
    });
    setScoreMatchId(match.id);
    setScoreRows(rows);
    setScoreError(null);
    setDownstreamWarningMatchId(null);
  };

  const startScheduleEntry = (match: TournamentMatch) => {
    setScheduleMatchId(match.id);
    setScheduleCourtNumber(match.courtNumber ? String(match.courtNumber) : '');
    setScheduleScheduledAt(match.scheduledAt ?? '');
    setScheduleStatus(match.status === 'in_progress' || match.status === 'cancelled' ? match.status : 'pending');
    setScheduleError(null);
  };

  const saveSchedule = async (match: TournamentMatch) => {
    const courtNumber = scheduleCourtNumber.trim() ? Number(scheduleCourtNumber) : null;
    if (courtNumber !== null && (!Number.isInteger(courtNumber) || courtNumber <= 0)) {
      setScheduleError('Court must be a positive whole number.');
      return;
    }
    setScheduleSaving(true);
    const ok = await updateMatchSchedule(tournament.id, match.id, {
      courtNumber,
      scheduledAt: scheduleScheduledAt.trim() || null,
      status: scheduleStatus,
    });
    setScheduleSaving(false);
    if (ok) {
      setScheduleMatchId(null);
      setScheduleCourtNumber('');
      setScheduleScheduledAt('');
      setScheduleStatus('pending');
      setScheduleError(null);
    } else {
      setScheduleError(useTournamentStore.getState().error || 'Match schedule could not be saved.');
    }
  };

  const updateScoreRow = (index: number, field: keyof ScoreRow, value: string) => {
    setScoreRows((rows) => rows.map((row, rowIndex) => (
      rowIndex === index ? { ...row, [field]: value } : row
    )));
  };

  const saveScore = async (match: TournamentMatch, confirmDownstreamImpact = false) => {
    const enteredRows = scoreRows.filter((row) => row.reg1Score.trim() || row.reg2Score.trim());
    if (enteredRows.length === 0) {
      setScoreError('Enter at least one set score.');
      return;
    }
    const sets = enteredRows.map((row) => ({
      reg1Score: Number(row.reg1Score),
      reg2Score: Number(row.reg2Score),
    }));
    if (sets.some((set) => !Number.isInteger(set.reg1Score) || !Number.isInteger(set.reg2Score))) {
      setScoreError('Set scores must be whole numbers.');
      return;
    }
    if (sets.some((set) => set.reg1Score < 0 || set.reg2Score < 0)) {
      setScoreError('Set scores cannot be negative.');
      return;
    }

    setScoreSaving(true);
    const ok = await recordMatchScore(tournament.id, match.id, sets, { confirmDownstreamImpact });
    setScoreSaving(false);
    if (ok) {
      setScoreMatchId(null);
      setScoreRows([]);
      setScoreError(null);
      setDownstreamWarningMatchId(null);
    } else {
      const storeError = useTournamentStore.getState().error ?? '';
      if (storeError.includes('invalidate downstream')) {
        setScoreError('Changing this score will clear pending downstream matches. Save and rebuild only if you want to regenerate the affected later rounds.');
        setDownstreamWarningMatchId(match.id);
      } else {
        setScoreError(storeError || 'Score could not be saved. Check the set scores match this segment scoring format.');
        setDownstreamWarningMatchId(null);
      }
    }
  };

  const renderStandings = (title: string, standings: TournamentStanding[]) => {
    if (standings.length === 0 || standings.every((standing) => standing.played === 0)) return null;
    return (
      <View style={styles.segmentList}>
        <Text style={[styles.shareTitle, themed.titleText]}>{title}</Text>
        {standings.map((standing) => (
          <Text key={`${title}-${standing.registrationId}`} style={[styles.metaText, themed.mutedText]}>
            {standing.rank}. {standingName(standing)} - {standing.wins}-{standing.losses}, SD {standing.setDiff}, PD {standing.pointDiff}
          </Text>
        ))}
      </View>
    );
  };

  return (
    <View style={[styles.panel, themed.panel]}>
      <View style={styles.sectionHeader}>
        <Text style={[styles.sectionTitle, themed.titleText]}>Bracket / Matches</Text>
        {canGenerate && tournament.divisions.length > 0 && (
          <TouchableOpacity
            onPress={() => generate()}
            disabled={generatingDivisionId !== null}
            style={[styles.compactButton, themed.secondaryButton, generatingDivisionId !== null && styles.disabled]}
          >
            <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Generate All</Text>
          </TouchableOpacity>
        )}
      </View>

      {tournament.divisions.length === 0 ? (
        <Text style={[styles.metaText, themed.mutedText]}>Create a division before generating matches.</Text>
      ) : (
        tournament.divisions.map((division) => {
          const bracketDivision = bracketDivisions.get(division.id);
          const matches = bracketDivision?.matches ?? [];
          const pools = bracketDivision?.pools ?? [];
          const segments = bracketDivision?.segments ?? [];
          const nextSortOrder = segments.length > 0 ? Math.max(...segments.map((segment) => segment.sortOrder)) + 10 : 0;
          const nextProgressSegment = segments.find((segment) =>
            segment.stage !== 'pool' && matches.every((match) => match.segmentId !== segment.id)
          );
          const divisionWinner = divisionWinnerLabel(matches);
          const summary = operationsSummary(matches);
          const progressStatus = progressionStatus(matches, nextProgressSegment, divisionWinner);
          return (
            <View key={`bracket-${division.id}`} style={[styles.divisionCard, themed.divisionCard]}>
              <View style={styles.sectionHeader}>
                <View style={styles.rowMain}>
                  <Text style={[styles.divisionName, themed.titleText]}>{division.name}</Text>
                  <Text style={[styles.metaText, themed.mutedText]}>
                    {DIVISION_FORMAT_LABELS[division.format]} - {matches.length} match{matches.length === 1 ? '' : 'es'}
                  </Text>
                </View>
                {canGenerate && (
                  <View style={styles.divisionActions}>
                    {nextProgressSegment && matches.length > 0 && (
                      <TouchableOpacity
                        onPress={() => advanceDivision(division.id)}
                        disabled={progressingDivisionId !== null}
                        style={[styles.miniButton, themed.secondaryButton, progressingDivisionId !== null && styles.disabled]}
                      >
                        {progressingDivisionId === division.id ? (
                          <ActivityIndicator color={theme.colors.primary} />
                        ) : (
                          <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>
                            Advance
                          </Text>
                        )}
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity
                      onPress={() => generate(division.id)}
                      disabled={generatingDivisionId !== null}
                      style={[styles.miniButton, themed.secondaryButton, generatingDivisionId !== null && styles.disabled]}
                    >
                      {generatingDivisionId === division.id ? (
                        <ActivityIndicator color={theme.colors.primary} />
                      ) : (
                        <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>
                          {matches.length > 0 ? 'Regenerate' : 'Generate'}
                        </Text>
                      )}
                    </TouchableOpacity>
                  </View>
                )}
              </View>
              {progressError?.divisionId === division.id && progressingDivisionId === null && (
                <Text style={[styles.errorText, themed.errorText]}>{progressError.message}</Text>
              )}
              <View style={[styles.shareBox, themed.shareBox]}>
                <Text style={[styles.shareTitle, themed.titleText]}>Operations</Text>
                <View style={styles.statusLine}>
                  <Text style={[styles.statusBadge, themed.statusBadge]}>Pending: {summary.pending}</Text>
                  <Text style={[styles.statusBadge, themed.statusBadge]}>Unscheduled: {summary.unscheduled}</Text>
                  <Text style={[styles.statusBadge, themed.statusBadge]}>On court: {summary.onCourt}</Text>
                  <Text style={[styles.statusBadge, themed.statusBadge]}>Complete: {summary.complete}</Text>
                  <Text style={[styles.statusBadge, themed.statusBadge]}>Cancelled: {summary.cancelled}</Text>
                </View>
                <Text style={[styles.metaText, themed.mutedText]}>{progressStatus.title}</Text>
                <Text style={[styles.metaText, themed.mutedText]}>{progressStatus.detail}</Text>
              </View>
              {divisionWinner && (
                <View style={[styles.shareBox, themed.shareBox]}>
                  <Text style={[styles.shareTitle, themed.titleText]}>Winner</Text>
                  <Text style={[styles.metaText, themed.mutedText]}>{divisionWinner}</Text>
                </View>
              )}

              <View style={styles.segmentList}>
                <View style={styles.sectionHeader}>
                  <Text style={[styles.shareTitle, themed.titleText]}>Structure</Text>
                  {canGenerate && (
                    <TouchableOpacity
                      onPress={() => startCreateSegment(division.id, nextSortOrder)}
                      disabled={segmentSaving}
                      style={[styles.miniButton, themed.secondaryButton, segmentSaving && styles.disabled]}
                    >
                      <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Add Segment</Text>
                    </TouchableOpacity>
                  )}
                </View>
                {segments.length === 0 ? (
                  <Text style={[styles.metaText, themed.mutedText]}>No structure segments yet.</Text>
                ) : (
                  segments.map((segment) => (
                    <View key={segment.id} style={[styles.segmentCard, themed.shareBox]}>
                      <View style={styles.sectionHeader}>
                        <View style={styles.rowMain}>
                          <Text style={[styles.registrationName, themed.titleText]}>{segment.name}</Text>
                          <Text style={[styles.metaText, themed.mutedText]}>
                            {STAGE_LABELS[segment.stage]} round {segment.roundNumber} - {segment.pointsToWin} points, {segment.maxSets === 1 ? '1 set' : `best of ${segment.maxSets}`}, {segment.setsToWin} to win{segment.qualifierCount ? `, top ${segment.qualifierCount}` : ''}
                          </Text>
                          {segment.pairingMap?.length ? (
                            <Text style={[styles.metaText, themed.mutedText]}>
                              Pairings: {pairingMapText(segment)}
                            </Text>
                          ) : null}
                        </View>
                        {canGenerate && (
                          <View style={styles.divisionActions}>
                            <TouchableOpacity
                              onPress={() => startEditSegment(segment)}
                              disabled={segmentSaving}
                              style={[styles.miniButton, themed.secondaryButton, segmentSaving && styles.disabled]}
                            >
                              <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Edit</Text>
                            </TouchableOpacity>
                            {matches.every((match) => match.segmentId !== segment.id) && (
                              <TouchableOpacity
                                onPress={() => deleteSegment(tournament.id, division.id, segment.id)}
                                disabled={segmentSaving}
                                style={[styles.miniButton, themed.dangerOutlineButton, segmentSaving && styles.disabled]}
                              >
                                <Text style={[styles.secondaryButtonText, themed.dangerOutlineText]}>Delete</Text>
                              </TouchableOpacity>
                            )}
                          </View>
                        )}
                      </View>
                    </View>
                  ))
                )}
              </View>

              {segmentDivisionId === division.id && canGenerate && (
                <View style={[styles.divisionForm, themed.divisionForm]}>
                  <Text style={[styles.shareTitle, themed.titleText]}>
                    {editingSegmentId ? 'Edit Segment' : 'New Segment'}
                  </Text>
                  {segmentError && <Text style={[styles.errorText, themed.errorText]}>{segmentError}</Text>}
                  <TextInput
                    style={[styles.input, themed.input]}
                    value={segmentName}
                    onChangeText={setSegmentName}
                    placeholder="Segment name"
                    placeholderTextColor={theme.colors.mutedSubtle}
                    editable={!segmentSaving}
                  />
                  <View style={styles.optionGroup}>
                    <Text style={[styles.optionLabel, themed.mutedText]}>Stage</Text>
                    <View style={styles.optionRow}>
                      {SEGMENT_STAGES.map((stage) => (
                        <TouchableOpacity
                          key={stage}
                          onPress={() => setSegmentStage(stage)}
                          disabled={segmentSaving}
                          style={[styles.optionButton, themed.optionButton, segmentStage === stage && themed.optionButtonActive]}
                        >
                          <Text style={[styles.optionButtonText, themed.secondaryButtonText, segmentStage === stage && styles.optionButtonTextActive]}>
                            {STAGE_LABELS[stage]}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>
                  <View style={styles.numberRow}>
                    <TextInput
                      style={[styles.input, styles.numberInput, themed.input]}
                      value={segmentRoundNumber}
                      onChangeText={setSegmentRoundNumber}
                      placeholder="Round"
                      placeholderTextColor={theme.colors.mutedSubtle}
                      keyboardType="number-pad"
                      editable={!segmentSaving}
                    />
                    <TextInput
                      style={[styles.input, styles.numberInput, themed.input]}
                      value={segmentSortOrder}
                      onChangeText={setSegmentSortOrder}
                      placeholder="Sort"
                      placeholderTextColor={theme.colors.mutedSubtle}
                      keyboardType="number-pad"
                      editable={!segmentSaving}
                    />
                    <TextInput
                      style={[styles.input, styles.numberInput, themed.input]}
                      value={segmentPointsToWin}
                      onChangeText={setSegmentPointsToWin}
                      placeholder="Points"
                      placeholderTextColor={theme.colors.mutedSubtle}
                      keyboardType="number-pad"
                      editable={!segmentSaving}
                    />
                  </View>
                  <View style={styles.numberRow}>
                    <TextInput
                      style={[styles.input, styles.numberInput, themed.input]}
                      value={segmentMaxSets}
                      onChangeText={setSegmentMaxSets}
                      placeholder="Max sets"
                      placeholderTextColor={theme.colors.mutedSubtle}
                      keyboardType="number-pad"
                      editable={!segmentSaving}
                    />
                    <TextInput
                      style={[styles.input, styles.numberInput, themed.input]}
                      value={segmentSetsToWin}
                      onChangeText={setSegmentSetsToWin}
                      placeholder="Sets to win"
                      placeholderTextColor={theme.colors.mutedSubtle}
                      keyboardType="number-pad"
                      editable={!segmentSaving}
                    />
                    <TextInput
                      style={[styles.input, styles.numberInput, themed.input]}
                      value={segmentQualifierCount}
                      onChangeText={setSegmentQualifierCount}
                      placeholder="Qualifiers"
                      placeholderTextColor={theme.colors.mutedSubtle}
                      keyboardType="number-pad"
                      editable={!segmentSaving}
                    />
                  </View>
                  <TextInput
                    style={[styles.input, themed.input]}
                    value={segmentPairingMap}
                    onChangeText={setSegmentPairingMap}
                    placeholder="Pairings, e.g. 1-4, 2-3"
                    placeholderTextColor={theme.colors.mutedSubtle}
                    editable={!segmentSaving}
                  />
                  <View style={styles.buttonRow}>
                    <TouchableOpacity
                      onPress={applyStandardPairings}
                      disabled={segmentSaving}
                      style={[styles.cancelButton, themed.secondaryButton, segmentSaving && styles.disabled]}
                    >
                      <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Build Standard Pairings</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => setSegmentPairingMap('')}
                      disabled={segmentSaving}
                      style={[styles.cancelButton, themed.secondaryButton, segmentSaving && styles.disabled]}
                    >
                      <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Clear Pairings</Text>
                    </TouchableOpacity>
                  </View>
                  <TouchableOpacity
                    onPress={() => setSegmentWinByTwo((v) => !v)}
                    disabled={segmentSaving}
                    style={[styles.toggleRow, themed.toggleRow, segmentWinByTwo && themed.toggleRowActive]}
                  >
                    <View style={[styles.toggleTrack, segmentWinByTwo && styles.toggleTrackOn]}>
                      <View style={[styles.toggleThumb, segmentWinByTwo && styles.toggleThumbOn]} />
                    </View>
                    <View style={styles.rowMain}>
                      <Text style={[styles.toggleTitle, themed.titleText]}>Win by 2</Text>
                      <Text style={[styles.metaText, themed.mutedText]}>Apply this scoring rule to generated pending matches in this segment.</Text>
                    </View>
                  </TouchableOpacity>
                  <View style={styles.buttonRow}>
                    <TouchableOpacity
                      onPress={saveSegment}
                      disabled={segmentSaving}
                      style={[styles.primaryButton, styles.flexButton, themed.primaryButton, segmentSaving && styles.disabled]}
                    >
                      {segmentSaving ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryButtonText}>Save Segment</Text>}
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={resetSegmentForm}
                      disabled={segmentSaving}
                      style={[styles.cancelButton, themed.secondaryButton]}
                    >
                      <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Cancel</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {pools.length > 0 && (
                <View style={styles.poolList}>
                  {pools.map((pool) => (
                    <View key={pool.id} style={[styles.poolCard, themed.shareBox]}>
                      <Text style={[styles.shareTitle, themed.titleText]}>{pool.name}</Text>
                      {pool.members.map((member) => (
                        <Text key={member.id} style={[styles.metaText, themed.mutedText]}>
                          {registrationName(member)}
                        </Text>
                      ))}
                      {renderStandings(`${pool.name} Standings`, pool.standings)}
                    </View>
                  ))}
                </View>
              )}
              {pools.length === 0 && renderStandings('Standings', bracketDivision?.standings ?? [])}

              {matches.length === 0 ? (
                <Text style={[styles.metaText, themed.mutedText]}>
                  No generated matches yet.
                </Text>
              ) : (
                matches.map((match) => {
                  const scoreSummary = matchScoreSummary(match);
                  const canScoreMatch = canGenerate && match.status !== 'cancelled' && !match.isBye && Boolean(match.reg1Id && match.reg2Id);
                  const canScheduleMatch = canGenerate && match.status !== 'complete';
                  return (
                    <View key={match.id} style={[styles.matchCard, themed.shareBox]}>
                      <View style={styles.sectionHeader}>
                        <View style={styles.rowMain}>
                          <Text style={[styles.registrationName, themed.titleText]}>
                            {match.segmentName ?? STAGE_LABELS[match.stage]} Round {match.roundNumber} Match {match.position}
                          </Text>
                          <Text style={[styles.metaText, themed.mutedText]}>
                            {match.pointsToWin} points, {match.maxSets === 1 ? '1 set' : `best of ${match.maxSets}`}, {match.setsToWin} to win
                          </Text>
                        </View>
                        {(canScoreMatch || canScheduleMatch) && (
                          <View style={styles.divisionActions}>
                            {canScheduleMatch && (
                              <TouchableOpacity
                                onPress={() => startScheduleEntry(match)}
                                disabled={scheduleSaving}
                                accessibilityRole="button"
                                accessibilityLabel={`Schedule ${match.segmentName ?? STAGE_LABELS[match.stage]} Round ${match.roundNumber} Match ${match.position}`}
                                style={[styles.miniButton, themed.secondaryButton, scheduleSaving && styles.disabled]}
                              >
                                <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Schedule</Text>
                              </TouchableOpacity>
                            )}
                            {canScoreMatch && (
                              <TouchableOpacity
                                onPress={() => startScoreEntry(match)}
                                disabled={scoreSaving}
                                style={[styles.miniButton, themed.secondaryButton, scoreSaving && styles.disabled]}
                              >
                                <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>
                                  {match.status === 'complete' ? 'Edit Score' : 'Record Score'}
                                </Text>
                              </TouchableOpacity>
                            )}
                          </View>
                        )}
                      </View>
                      <Text style={[styles.metaText, themed.mutedText]}>
                        {matchTeamLabel(match, 1)} vs {matchTeamLabel(match, 2)}
                      </Text>
                      <Text style={[styles.metaText, themed.mutedText]}>
                        {match.isBye ? 'Bye advanced automatically' : match.status}
                        {scoreSummary ? ` - ${scoreSummary}` : ''}
                        {match.courtNumber ? ` - Court ${match.courtNumber}` : ''}
                        {match.scheduledAt ? ` - ${formatServerDateTime(match.scheduledAt)}` : ''}
                      </Text>
                      {match.status === 'complete' && match.winnerId && (
                        <Text style={[styles.metaText, themed.mutedText]}>
                          Winner: {match.winnerId === match.reg1Id ? matchTeamLabel(match, 1) : matchTeamLabel(match, 2)}
                        </Text>
                      )}

                      {scheduleMatchId === match.id && (
                        <View style={[styles.divisionForm, themed.divisionForm]}>
                          <Text style={[styles.shareTitle, themed.titleText]}>Schedule Match</Text>
                          {scheduleError && <Text style={[styles.errorText, themed.errorText]}>{scheduleError}</Text>}
                          <View style={styles.numberRow}>
                            <TextInput
                              style={[styles.input, styles.numberInput, themed.input]}
                              value={scheduleCourtNumber}
                              onChangeText={setScheduleCourtNumber}
                              placeholder="Court"
                              placeholderTextColor={theme.colors.mutedSubtle}
                              keyboardType="number-pad"
                              editable={!scheduleSaving}
                            />
                            <TextInput
                              style={[styles.input, styles.numberInput, themed.input]}
                              value={scheduleScheduledAt}
                              onChangeText={setScheduleScheduledAt}
                              placeholder="Scheduled time"
                              placeholderTextColor={theme.colors.mutedSubtle}
                              editable={!scheduleSaving}
                            />
                          </View>
                          <View style={styles.optionRow}>
                            {SCHEDULE_STATUSES.map((status) => (
                              <TouchableOpacity
                                key={status}
                                onPress={() => setScheduleStatus(status)}
                                disabled={scheduleSaving}
                                style={[styles.optionButton, themed.optionButton, scheduleStatus === status && themed.optionButtonActive]}
                              >
                                <Text style={[styles.optionButtonText, themed.secondaryButtonText, scheduleStatus === status && styles.optionButtonTextActive]}>
                                  {status === 'in_progress' ? 'On Court' : status}
                                </Text>
                              </TouchableOpacity>
                            ))}
                          </View>
                          <View style={styles.buttonRow}>
                            <TouchableOpacity
                              onPress={() => saveSchedule(match)}
                              disabled={scheduleSaving}
                              style={[styles.primaryButton, styles.flexButton, themed.primaryButton, scheduleSaving && styles.disabled]}
                            >
                              {scheduleSaving ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryButtonText}>Save Schedule</Text>}
                            </TouchableOpacity>
                            <TouchableOpacity
                              onPress={() => setScheduleMatchId(null)}
                              disabled={scheduleSaving}
                              style={[styles.cancelButton, themed.secondaryButton]}
                            >
                              <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Cancel</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      )}

                      {scoreMatchId === match.id && (
                        <View style={[styles.divisionForm, themed.divisionForm]}>
                          <Text style={[styles.shareTitle, themed.titleText]}>
                            {match.status === 'complete' ? 'Edit Score' : 'Record Score'}
                          </Text>
                          {scoreError && <Text style={[styles.errorText, themed.errorText]}>{scoreError}</Text>}
                          {scoreRows.map((row, index) => (
                            <View key={`score-${match.id}-${index}`} style={styles.numberRow}>
                              <Text style={[styles.optionLabel, themed.mutedText]}>Set {index + 1}</Text>
                              <TextInput
                                style={[styles.input, styles.numberInput, themed.input]}
                                value={row.reg1Score}
                                onChangeText={(value) => updateScoreRow(index, 'reg1Score', value)}
                                placeholder={matchTeamLabel(match, 1)}
                                placeholderTextColor={theme.colors.mutedSubtle}
                                keyboardType="number-pad"
                                editable={!scoreSaving}
                              />
                              <TextInput
                                style={[styles.input, styles.numberInput, themed.input]}
                                value={row.reg2Score}
                                onChangeText={(value) => updateScoreRow(index, 'reg2Score', value)}
                                placeholder={matchTeamLabel(match, 2)}
                                placeholderTextColor={theme.colors.mutedSubtle}
                                keyboardType="number-pad"
                                editable={!scoreSaving}
                              />
                            </View>
                          ))}
                          <View style={styles.buttonRow}>
                            <TouchableOpacity
                              onPress={() => saveScore(match)}
                              disabled={scoreSaving}
                              style={[styles.primaryButton, styles.flexButton, themed.primaryButton, scoreSaving && styles.disabled]}
                            >
                              {scoreSaving ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryButtonText}>Save Score</Text>}
                            </TouchableOpacity>
                            {downstreamWarningMatchId === match.id && (
                              <TouchableOpacity
                                onPress={() => saveScore(match, true)}
                                disabled={scoreSaving}
                                style={[styles.cancelButton, themed.dangerOutlineButton, scoreSaving && styles.disabled]}
                              >
                                <Text style={[styles.secondaryButtonText, themed.dangerOutlineText]}>Save and Rebuild</Text>
                              </TouchableOpacity>
                            )}
                            <TouchableOpacity
                              onPress={() => setScoreMatchId(null)}
                              disabled={scoreSaving}
                              style={[styles.cancelButton, themed.secondaryButton]}
                            >
                              <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Cancel</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      )}
                    </View>
                  );
                })
              )}
            </View>
          );
        })
      )}
    </View>
  );
}
