import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, Alert, TextInput, ActivityIndicator, RefreshControl } from 'react-native';
import { useAppStore } from '@/store/useAppStore';
import { getAllMatchDetails, type MatchDetail } from '@/db/database';
import { validateScore } from '@/utils/validation';
import { formatServerDateTime } from '@/utils/dates';
import { useTheme } from '@/theme/theme';
import { styles, moreThemeStyles } from './moreStyles';
import { MoreScreenSurface, MoreSubHeader } from './MoreShared';

type EditingMatch = { matchId: number; score1: string; score2: string; gameType: MatchDetail['gameType'] };

// ---------------------------------------------------------------------------

export function MatchHistoryView({ onBack }: { onBack: () => void }) {
  const { editMatchResult, undoMatch, authUser } = useAppStore();
  const { theme } = useTheme();
  const themed = moreThemeStyles(theme.colors);
  const isViewer = authUser?.role === 'viewer';
  const [matches, setMatches] = useState<MatchDetail[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [editingMatch, setEditingMatch] = useState<EditingMatch | null>(null);
  const [pendingDeleteMatchId, setPendingDeleteMatchId] = useState<number | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const loadMatches = useCallback(async () => {
    try {
      const data = await getAllMatchDetails();
      setMatches(data);
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    loadMatches().finally(() => setLoading(false));
  }, []);

  const handleRefresh = async () => {
    setRefreshing(true);
    await loadMatches();
    setRefreshing(false);
  };

  const handleDelete = async (match: MatchDetail) => {
    if (pendingDeleteMatchId === match.matchId) {
      setDeletingId(match.matchId);
      try {
        await undoMatch(match.matchId);
        setPendingDeleteMatchId(null);
        await loadMatches();
      } catch {
        Alert.alert('Error', 'Could not delete the match. Please try again.');
      } finally {
        setDeletingId(null);
      }
      return;
    }
    setEditingMatch(null);
    setPendingDeleteMatchId(match.matchId);
  };

  const handleEditSave = async () => {
    if (!editingMatch || savingEdit) return;
    const s1 = parseInt(editingMatch.score1, 10);
    const s2 = parseInt(editingMatch.score2, 10);
    const e1 = validateScore(s1);
    const e2 = validateScore(s2);
    if (e1 || e2) {
      Alert.alert('Invalid scores', 'Scores must be whole numbers between 0 and 99.');
      return;
    }
    if (s1 === s2 && editingMatch.gameType !== 'variety') {
      Alert.alert('Invalid scores', 'Scores cannot be equal unless this is a Variety draw.');
      return;
    }
    setSavingEdit(true);
    try {
      await editMatchResult(editingMatch.matchId, s1, s2);
      setEditingMatch(null);
      await loadMatches();
    } catch {
      Alert.alert('Error', 'Could not save the updated score. Please try again.');
    } finally {
      setSavingEdit(false);
    }
  };

  const formatDate = (playedAt: string) => {
    return formatServerDateTime(playedAt);
  };

  const formatPlayerLine = (
    player: MatchDetail['team1Players'][number],
    isRanked: number,
  ) => {
    if (!isRanked || player.ratingBefore == null) return player.playerName;
    const after = player.ratingBefore + player.ratingDelta;
    const delta = player.ratingDelta >= 0 ? `+${player.ratingDelta.toFixed(2)}` : player.ratingDelta.toFixed(2);
    return `${player.playerName} (${player.ratingBefore.toFixed(2)} -> ${after.toFixed(2)}, ${delta})`;
  };

  if (loading) return <ActivityIndicator style={styles.centred} />;
  if (loadError) return (
    <MoreScreenSurface>
      <MoreSubHeader title="Match History" onBack={onBack} />
      <View style={styles.centredPad}>
        <Text style={[styles.errorText, { color: theme.colors.danger }]}>Could not load match history.</Text>
        <TouchableOpacity onPress={() => { setLoadError(false); setLoading(true); loadMatches().finally(() => setLoading(false)); }} style={styles.retryBtn}>
          <Text style={styles.retryBtnText}>Retry</Text>
        </TouchableOpacity>
      </View>
    </MoreScreenSurface>
  );

  return (
    <MoreScreenSurface>
      <MoreSubHeader title="Match History" onBack={onBack} />

      <ScrollView
        contentContainerStyle={[styles.listContent, themed.listContent]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}
        keyboardShouldPersistTaps="handled"
      >
        {matches.length === 0 && (
          <Text style={[styles.empty, themed.emptyText]}>No matches recorded yet.</Text>
        )}

        {matches.map((match) => {
          const isEditing = editingMatch?.matchId === match.matchId;
          const team1Won = match.team1Score > match.team2Score;
          const team2Won = match.team2Score > match.team1Score;

          return (
            <View key={match.matchId} style={[styles.matchCard, themed.card]}>
              <View style={styles.matchCardHeader}>
                <Text style={[styles.matchDate, themed.mutedText]}>{formatDate(match.playedAt)}</Text>
                <View style={styles.matchCardBadges}>
                  {match.courtNumber != null && (
                    <Text style={styles.courtTag}>Court {match.courtNumber}</Text>
                  )}
                  {match.gameType === 'variety' && (
                    <Text style={styles.gameTypeTag}>🔀 Variety</Text>
                  )}
                  {match.gameType === 'rating' && (
                    <Text style={styles.gameTypeTag}>Rating</Text>
                  )}
                  {match.gameType === 'development' && (
                    <Text style={styles.gameTypeTag}>Development</Text>
                  )}
                  {match.gameType === 'kotc' && (
                    <Text style={styles.gameTypeTag}>👑 KoTC</Text>
                  )}
                  {match.gameType === 'intercourt' && (
                    <Text style={styles.gameTypeTag}>Intercourt</Text>
                  )}
                  {match.isRanked === 0 && (
                    <Text style={styles.warmupTag}>Unranked</Text>
                  )}
                  {match.sessionName && (
                    <Text style={styles.sessionTag}>{match.sessionName}</Text>
                  )}
                </View>
              </View>

              {isEditing ? (
                <View style={styles.editRow}>
                  <TextInput
                    style={[styles.scoreInput, themed.input]}
                    value={editingMatch.score1}
                    onChangeText={(v) => setEditingMatch((e) => e ? { ...e, score1: v } : e)}
                    keyboardType="number-pad"
                    maxLength={2}
                    placeholder="T1"
                  />
                  <Text style={[styles.scoreSep, themed.mutedText]}>–</Text>
                  <TextInput
                    style={[styles.scoreInput, themed.input]}
                    value={editingMatch.score2}
                    onChangeText={(v) => setEditingMatch((e) => e ? { ...e, score2: v } : e)}
                    keyboardType="number-pad"
                    maxLength={2}
                    placeholder="T2"
                  />
                  <TouchableOpacity onPress={handleEditSave} style={[styles.saveBtn, savingEdit && styles.btnDisabled]} disabled={savingEdit}>
                    <Text style={styles.saveBtnText}>{savingEdit ? '…' : 'Save'}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => setEditingMatch(null)} style={styles.cancelBtn}>
                    <Text style={styles.cancelBtnText}>✕</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={styles.scoreRow}>
                  <Text style={[styles.score, team1Won && styles.scoreWin]}>
                    {match.team1Score}
                  </Text>
                  <Text style={[styles.scoreDash, themed.mutedText]}>–</Text>
                  <Text style={[styles.score, team2Won && styles.scoreWin]}>
                    {match.team2Score}
                  </Text>
                  {!isViewer && (
                    <View style={styles.matchActions}>
                      <TouchableOpacity
                        onPress={() => {
                          setPendingDeleteMatchId(null);
                          setEditingMatch({
                            matchId: match.matchId,
                            score1: String(match.team1Score),
                            score2: String(match.team2Score),
                            gameType: match.gameType,
                          });
                        }}
                        style={styles.actionBtn}
                      >
                        <Text style={styles.editText}>✎</Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => handleDelete(match)} style={styles.actionBtn}>
                        <Text style={styles.deleteText}>🗑</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              )}

              {pendingDeleteMatchId === match.matchId && (
                <View style={styles.inlineDeleteBox}>
                  <Text style={[styles.inlineDeleteText, { color: theme.colors.danger }]}>
                    Delete this match and reverse player stats?
                  </Text>
                  <View style={styles.inlineDeleteButtons}>
                    <TouchableOpacity onPress={() => handleDelete(match)} style={[styles.inlineDeleteConfirmBtn, deletingId === match.matchId && styles.btnDisabled]} disabled={deletingId === match.matchId}>
                      <Text style={styles.inlineDeleteConfirmText}>{deletingId === match.matchId ? '…' : 'Delete'}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => setPendingDeleteMatchId(null)} style={styles.inlineDeleteCancelBtn} disabled={deletingId === match.matchId}>
                      <Text style={styles.inlineDeleteCancelText}>Cancel</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              <View style={styles.teamsRow}>
                <View style={styles.teamCol}>
                  <Text style={[styles.teamLabel, themed.sectionLabel]}>Team 1</Text>
                  {match.team1Players.map((p) => (
                    <Text key={p.playerId} style={[styles.playerName, themed.menuItemTitle]}>{formatPlayerLine(p, match.isRanked)}</Text>
                  ))}
                </View>
                <View style={styles.teamDivider} />
                <View style={styles.teamCol}>
                  <Text style={[styles.teamLabel, themed.sectionLabel]}>Team 2</Text>
                  {match.team2Players.map((p) => (
                    <Text key={p.playerId} style={[styles.playerName, themed.menuItemTitle]}>{formatPlayerLine(p, match.isRanked)}</Text>
                  ))}
                </View>
              </View>
            </View>
          );
        })}
      </ScrollView>
    </MoreScreenSurface>
  );
}

// ---------------------------------------------------------------------------
// Match Audit Log
