import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  RefreshControl,
  TouchableOpacity,
  TextInput,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { HintIcon } from '@/components/HintIcon';
import { useAppStore } from '@/store/useAppStore';
import {
  type Player,
  getPlayerMatchHistory,
  getHeadToHeadStats,
  getPartnerStats,
  getRecentMatchDetails,
  getPlayerAtps,
  setPlayerAtp,
  getAllPlayers,
  type PlayerMatchRow,
  type HeadToHeadStat,
  type PartnerStat,
  type MatchDetail,
} from '@/db/database';
import { pointWinPct } from '@/utils/validation';
import { formatServerDate, formatServerTime } from '@/utils/dates';
import { componentChrome, isV2Colors, useTheme, type ThemeColors } from '@/theme/theme';

// ---------------------------------------------------------------------------
// Player detail
// ---------------------------------------------------------------------------

function PlayerDetail({ player, onBack, isAtpEnabled }: { player: Player; onBack?: () => void; isAtpEnabled?: boolean }) {
  const { theme } = useTheme();
  const themed = statsThemeStyles(theme.colors);
  const [matches, setMatches] = useState<PlayerMatchRow[]>([]);
  const [h2h, setH2h] = useState<HeadToHeadStat[]>([]);
  const [partners, setPartners] = useState<PartnerStat[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [atpCounts, setAtpCounts] = useState<Record<number, number>>({});
  const [editingAtp, setEditingAtp] = useState<number | null>(null);
  const [atpInput, setAtpInput] = useState('');
  const [savingAtp, setSavingAtp] = useState(false);
  const [atpError, setAtpError] = useState<string | null>(null);

  useEffect(() => {
    setLoadError(false);
    Promise.all([
      getPlayerMatchHistory(player.id),
      getHeadToHeadStats(player.id, 5),
      getPartnerStats(player.id, 5),
      isAtpEnabled ? getPlayerAtps(player.id) : Promise.resolve([]),
    ]).then(([m, h, p, atps]) => {
      setMatches(m);
      setH2h(h);
      setPartners(p);
      if (isAtpEnabled) {
        const counts: Record<number, number> = {};
        atps.forEach((row) => { counts[row.matchId] = row.count; });
        setAtpCounts(counts);
      } else {
        setAtpCounts({});
      }
    }).catch(() => {
      setLoadError(true);
    }).finally(() => setLoading(false));
  }, [player.id, isAtpEnabled]);

  const winRate = (wins: number, losses: number) => {
    const total = wins + losses;
    return total === 0 ? '—' : `${Math.round((wins / total) * 100)}%`;
  };

  const formatDate = (iso: string) => {
    return formatServerDate(iso);
  };

  const gameTypeLabel = (gameType: PlayerMatchRow['gameType']) => {
    if (gameType === 'variety') return 'Variety';
    if (gameType === 'rating') return 'Rating';
    if (gameType === 'development') return 'Development';
    if (gameType === 'kotc') return 'KoTC';
    if (gameType === 'intercourt') return 'Intercourt';
    return 'Skill';
  };

  const saveAtpCount = async (matchId: number) => {
    const nextCount = Math.min(99, Math.max(0, parseInt(atpInput, 10) || 0));
    setSavingAtp(true);
    setAtpError(null);
    try {
      await setPlayerAtp(player.id, matchId, nextCount);
      setAtpCounts((counts) => {
        if (nextCount === 0) {
          const next = { ...counts };
          delete next[matchId];
          return next;
        }
        return { ...counts, [matchId]: nextCount };
      });
      setEditingAtp(null);
    } catch (err) {
      setAtpError(err instanceof Error ? err.message : 'Failed to save');
    } finally {
      setSavingAtp(false);
    }
  };

  if (loading) return <ActivityIndicator style={[styles.centred, themed.list]} color={theme.colors.primary} />;
  if (loadError) return (
    <View style={[styles.list, themed.list, styles.centred]}>
      <Text style={[styles.errorText, { color: theme.colors.danger }]}>Could not load player stats.</Text>
      <TouchableOpacity onPress={() => { setLoading(true); setLoadError(false); }} style={styles.retryBtn}>
        <Text style={[styles.retryBtnText, { color: theme.colors.primary }]}>Retry</Text>
      </TouchableOpacity>
    </View>
  );

  return (
    <ScrollView style={[styles.list, themed.list]} contentContainerStyle={styles.detailContent}>
      {/* Back + header */}
      {onBack && (
        <TouchableOpacity onPress={onBack} style={styles.backBtn}>
          <Text style={[styles.backText, themed.linkText]}>← Leaderboard</Text>
        </TouchableOpacity>
      )}

      <View style={styles.profileHeader}>
        <Text style={[styles.profileName, themed.profileName]}>{player.name}</Text>
        <Text style={[styles.profileRating, themed.ratingBadge]}>{player.rating.toFixed(1)}</Text>
      </View>
      <View style={styles.profileStats}>
        <StatPill label="Wins" value={String(player.wins)} />
        <StatPill label="Losses" value={String(player.losses)} />
        <StatPill label="Win %" value={winRate(player.wins, player.losses)} />
        <StatPill label="Pt Win %" value={pointWinPct(player.pointsWon, player.pointsLost)} />
        {isAtpEnabled && (
          <StatPill label="ATPs" value={String(Object.values(atpCounts).reduce((a, b) => a + b, 0))} />
        )}
      </View>

      {/* Head-to-head */}
      <Text style={[styles.sectionTitle, themed.sectionTitle]}>Top 5 Opponents</Text>
      {h2h.length === 0 ? (
        <Text style={[styles.empty, themed.mutedText]}>No opponent data yet.</Text>
      ) : (
        <View style={[styles.h2hTable, themed.card]}>
          <View style={[styles.h2hHeaderRow, themed.tableHeader]}>
            <Text style={[styles.h2hCell, themed.tableCell, styles.h2hName, styles.h2hHeader, themed.tableHeaderText]}>Opponent</Text>
            <Text style={[styles.h2hCell, themed.tableCell, styles.h2hHeader, themed.tableHeaderText]}>GP</Text>
            <Text style={[styles.h2hCell, themed.tableCell, styles.h2hHeader, themed.tableHeaderText]}>W</Text>
            <Text style={[styles.h2hCell, themed.tableCell, styles.h2hHeader, themed.tableHeaderText]}>L</Text>
            <Text style={[styles.h2hCell, themed.tableCell, styles.h2hHeader, themed.tableHeaderText]}>Pt%</Text>
            <Text style={[styles.h2hCell, themed.tableCell, styles.h2hHeader, themed.tableHeaderText]}>Win%</Text>
          </View>
          {h2h.map((s) => (
            <View key={s.opponentId} style={[styles.h2hRow, themed.row]}>
              <Text style={[styles.h2hCell, themed.tableCell, styles.h2hName]} numberOfLines={1}>{s.opponentName}</Text>
              <Text style={[styles.h2hCell, themed.tableCell]}>{s.matchesPlayed}</Text>
              <Text style={[styles.h2hCell, styles.winText]}>{s.wins}</Text>
              <Text style={[styles.h2hCell, styles.lossText]}>{s.losses}</Text>
              <Text style={[styles.h2hCell, themed.tableCell]}>{pointWinPct(s.pointsFor, s.pointsAgainst)}</Text>
              <Text style={[styles.h2hCell, themed.tableCell]}>{winRate(s.wins, s.losses)}</Text>
            </View>
          ))}
        </View>
      )}

      {/* Partner performance */}
      <Text style={[styles.sectionTitle, themed.sectionTitle]}>Best Partners</Text>
      {partners.length === 0 ? (
        <Text style={[styles.empty, themed.mutedText]}>No partner data yet.</Text>
      ) : (
        <View style={[styles.h2hTable, themed.card]}>
          <View style={[styles.h2hHeaderRow, themed.tableHeader]}>
            <Text style={[styles.h2hCell, themed.tableCell, styles.h2hName, styles.h2hHeader, themed.tableHeaderText]}>Partner</Text>
            <Text style={[styles.h2hCell, themed.tableCell, styles.h2hHeader, themed.tableHeaderText]}>GP</Text>
            <Text style={[styles.h2hCell, themed.tableCell, styles.h2hHeader, themed.tableHeaderText]}>W</Text>
            <Text style={[styles.h2hCell, themed.tableCell, styles.h2hHeader, themed.tableHeaderText]}>L</Text>
            <Text style={[styles.h2hCell, themed.tableCell, styles.h2hHeader, themed.tableHeaderText]}>Pt%</Text>
            <Text style={[styles.h2hCell, themed.tableCell, styles.h2hHeader, themed.tableHeaderText]}>Win%</Text>
          </View>
          {partners.map((s) => (
            <View key={s.partnerId} style={[styles.h2hRow, themed.row]}>
              <Text style={[styles.h2hCell, themed.tableCell, styles.h2hName]} numberOfLines={1}>{s.partnerName}</Text>
              <Text style={[styles.h2hCell, themed.tableCell]}>{s.matchesPlayed}</Text>
              <Text style={[styles.h2hCell, styles.winText]}>{s.wins}</Text>
              <Text style={[styles.h2hCell, styles.lossText]}>{s.losses}</Text>
              <Text style={[styles.h2hCell, themed.tableCell]}>{pointWinPct(s.pointsFor, s.pointsAgainst)}</Text>
              <Text style={[styles.h2hCell, themed.tableCell]}>{winRate(s.wins, s.losses)}</Text>
            </View>
          ))}
        </View>
      )}

      {/* Match history */}
      <Text style={[styles.sectionTitle, themed.sectionTitle]}>Match History</Text>
      {matches.length === 0 ? (
        <Text style={[styles.empty, themed.mutedText]}>No matches recorded yet.</Text>
      ) : (
        matches.map((m) => {
          const myScore = m.myTeam === 1 ? m.team1Score : m.team2Score;
          const theirScore = m.myTeam === 1 ? m.team2Score : m.team1Score;
          const won = myScore > theirScore;
          return (
            <View key={m.matchId} style={[styles.matchCard, themed.card]}>
              <View style={styles.matchCardTop}>
                <View style={[styles.resultBadge, won ? styles.resultWin : styles.resultLoss]}>
                  <Text style={styles.resultBadgeText}>{won ? 'W' : 'L'}</Text>
                </View>
                <Text style={[styles.matchScoreText, themed.tableCell]}>
                  <Text style={won ? styles.scoreWin : styles.scoreLoss}>{myScore}</Text>
                  {'–'}
                  <Text style={!won ? styles.scoreWin : styles.scoreLoss}>{theirScore}</Text>
                </Text>
                <Text style={[styles.matchDateText, themed.mutedText]}>{formatDate(m.playedAt)}</Text>
                {m.gameType !== 'skill' ? (
                  <Text style={styles.gameTypeTag}>{gameTypeLabel(m.gameType)}</Text>
                ) : null}
                {m.sessionName ? (
                  <Text style={styles.sessionTag}>{m.sessionName}</Text>
                ) : null}
              </View>
              <View style={styles.matchCardPlayers}>
                <View style={styles.matchPlayerGroup}>
                  <Text style={[styles.matchGroupLabel, themed.mutedText]}>With</Text>
                  <Text style={[styles.matchGroupNames, themed.tableCell]}>{m.teammates || '—'}</Text>
                </View>
                <View style={styles.matchPlayerGroup}>
                  <Text style={[styles.matchGroupLabel, themed.mutedText]}>Against</Text>
                  <Text style={[styles.matchGroupNames, themed.tableCell]}>{m.opponents || '—'}</Text>
                </View>
              </View>
              {isAtpEnabled && (
                editingAtp === m.matchId ? (
                  <View>
                    <View style={styles.atpEditRow}>
                      <Text style={styles.atpEditLabel}>ATPs:</Text>
                      <TextInput
                        style={[styles.atpInput, themed.card]}
                        value={atpInput}
                        onChangeText={(v) => { setAtpInput(v); setAtpError(null); }}
                        keyboardType="number-pad"
                        maxLength={2}
                        autoFocus
                        placeholder="0"
                        selectTextOnFocus
                      />
                      <TouchableOpacity
                        onPress={() => saveAtpCount(m.matchId)}
                        style={[styles.atpSaveBtn, savingAtp && { opacity: 0.6 }]}
                        disabled={savingAtp}
                      >
                        <Text style={styles.atpSaveBtnText}>Save</Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => { setEditingAtp(null); setAtpError(null); }} style={styles.atpCancelBtn}>
                        <Text style={styles.atpCancelBtnText}>✕</Text>
                      </TouchableOpacity>
                    </View>
                    {atpError && (
                      <Text style={[styles.atpErrorText, { color: theme.colors.danger }]}>{atpError}</Text>
                    )}
                  </View>
                ) : (
                  <TouchableOpacity
                    onPress={() => { setAtpInput(String(atpCounts[m.matchId] ?? 0)); setEditingAtp(m.matchId); }}
                    style={styles.atpBtn}
                  >
                    <Text style={styles.atpBtnText}>
                      {(atpCounts[m.matchId] ?? 0) > 0 ? `${atpCounts[m.matchId]} ATP` : 'Log ATP'}
                    </Text>
                  </TouchableOpacity>
                )
              )}
            </View>
          );
        })
      )}
    </ScrollView>
  );
}

function StatPill({ label, value }: { label: string; value: string }) {
  const { theme } = useTheme();
  const themed = statsThemeStyles(theme.colors);
  return (
    <View style={[styles.statPill, themed.statPill]}>
      <Text style={[styles.statPillValue, themed.ratingBadge]}>{value}</Text>
      <Text style={[styles.statPillLabel, themed.mutedText]}>{label}</Text>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Leaderboard (main Stats screen)
// ---------------------------------------------------------------------------

const STATS_PLAYER_LIMIT = 500;

type StatsSortKey = 'rating' | 'pointWinPct' | 'matchWinPct' | 'matchesPlayed' | 'recentlyPlayed' | 'name';

const STATS_SORT_OPTIONS: Array<{ key: StatsSortKey; label: string }> = [
  { key: 'pointWinPct', label: 'Point Win %' },
  { key: 'matchWinPct', label: 'Match Win %' },
  { key: 'matchesPlayed', label: 'Matches Played' },
  { key: 'recentlyPlayed', label: 'Recently Played' },
  { key: 'rating', label: 'Rating' },
  { key: 'name', label: 'Alphabetical' },
];

function matchesPlayed(player: Player) {
  return player.wins + player.losses;
}

function pctValue(numerator: number, denominator: number) {
  return denominator <= 0 ? -1 : numerator / denominator;
}

function matchWinPctValue(player: Player) {
  return pctValue(player.wins, matchesPlayed(player));
}

function pointWinPctValue(player: Player) {
  return pctValue(player.pointsWon, player.pointsWon + player.pointsLost);
}

function recentPlayedValue(player: Player) {
  return player.lastPlayedAt ? Date.parse(player.lastPlayedAt) || 0 : 0;
}

function comparePlayersBySort(sortBy: StatsSortKey, a: Player, b: Player) {
  if (sortBy === 'pointWinPct') {
    return (
      pointWinPctValue(b) - pointWinPctValue(a) ||
      matchesPlayed(b) - matchesPlayed(a) ||
      b.rating - a.rating ||
      a.name.localeCompare(b.name)
    );
  }
  if (sortBy === 'matchWinPct') {
    return (
      matchWinPctValue(b) - matchWinPctValue(a) ||
      matchesPlayed(b) - matchesPlayed(a) ||
      pointWinPctValue(b) - pointWinPctValue(a) ||
      a.name.localeCompare(b.name)
    );
  }
  if (sortBy === 'matchesPlayed') {
    return (
      matchesPlayed(b) - matchesPlayed(a) ||
      matchWinPctValue(b) - matchWinPctValue(a) ||
      pointWinPctValue(b) - pointWinPctValue(a) ||
      a.name.localeCompare(b.name)
    );
  }
  if (sortBy === 'recentlyPlayed') {
    return (
      recentPlayedValue(b) - recentPlayedValue(a) ||
      matchesPlayed(b) - matchesPlayed(a) ||
      a.name.localeCompare(b.name)
    );
  }
  if (sortBy === 'name') return a.name.localeCompare(b.name);
  return b.rating - a.rating || a.name.localeCompare(b.name);
}

export function StatsScreen() {
  const { players, isLoading, loadPlayers, authUser, refreshAuthUser, tourStep, skipTourStep } = useAppStore();
  const { theme } = useTheme();
  const themed = statsThemeStyles(theme.colors);
  const [selectedPlayer, setSelectedPlayer] = useState<Player | null>(null);
  const [leaderboardPlayers, setLeaderboardPlayers] = useState<Player[]>([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null);
  const [richMatches, setRichMatches] = useState<MatchDetail[]>([]);
  const [richMatchesError, setRichMatchesError] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<StatsSortKey>('pointWinPct');
  const isAtpEnabled = Boolean(authUser?.atpEnabled);

  const loadLeaderboardPlayers = useCallback(async () => {
    if (authUser?.role === 'viewer') {
      setLeaderboardPlayers([]);
      setLeaderboardError(null);
      setLeaderboardLoading(false);
      return;
    }
    setLeaderboardLoading(true);
    setLeaderboardError(null);
    try {
      const data = await getAllPlayers({ limit: STATS_PLAYER_LIMIT, sort: sortBy });
      setLeaderboardPlayers(data);
    } catch (err) {
      setLeaderboardPlayers([]);
      setLeaderboardError(err instanceof Error ? err.message : String(err));
    } finally {
      setLeaderboardLoading(false);
    }
  }, [authUser?.role, sortBy]);

  const loadRichMatches = useCallback(async () => {
    if (authUser?.role === 'viewer') {
      setRichMatches([]);
      setRichMatchesError(null);
      return;
    }
    setRichMatchesError(null);
    try {
      const data = await getRecentMatchDetails(20);
      setRichMatches(data);
    } catch (err) {
      setRichMatches([]);
      setRichMatchesError(err instanceof Error ? err.message : String(err));
    }
  }, [authUser?.role]);

  useFocusEffect(useCallback(() => {
    if (authUser?.role === 'viewer') {
      loadPlayers();
      setRichMatches([]);
      setRichMatchesError(null);
    } else {
      loadLeaderboardPlayers();
      loadRichMatches();
    }
    refreshAuthUser();
  }, [authUser?.role, loadLeaderboardPlayers, loadPlayers, loadRichMatches, refreshAuthUser]));

  useFocusEffect(useCallback(() => {
    if (tourStep !== 11) {
      return undefined;
    }
    const timer = setTimeout(() => skipTourStep(), 3000);
    return () => clearTimeout(timer);
  }, [skipTourStep, tourStep]));

  const handleRefresh = () => {
    if (authUser?.role === 'viewer') {
      loadPlayers();
      setRichMatches([]);
      setRichMatchesError(null);
    } else {
      loadLeaderboardPlayers();
      loadRichMatches();
    }
    refreshAuthUser();
  };

  if (selectedPlayer) {
    return (
      <PlayerDetail
        player={selectedPlayer}
        onBack={() => setSelectedPlayer(null)}
        isAtpEnabled={isAtpEnabled}
      />
    );
  }

  if (authUser?.role === 'viewer') {
    if (!authUser.linkedPlayerId) {
      return (
        <View style={[styles.list, themed.list, styles.centred]}>
          <Text style={[styles.profileName, themed.profileName, { textAlign: 'center' }]}>Stats not set up</Text>
          <Text style={[styles.empty, themed.mutedText, { textAlign: 'center', paddingHorizontal: 32, marginTop: 8 }]}>
            Ask your coordinator or admin to link your account to a player to see your stats here.
          </Text>
        </View>
      );
    }
    const linkedPlayer = players.find((p) => p.id === authUser.linkedPlayerId) ?? null;
    if (!linkedPlayer) {
      return (
        <View style={[styles.list, themed.list, styles.centred]}>
          <Text style={[styles.profileName, themed.profileName, { textAlign: 'center' }]}>Stats not set up</Text>
          <Text style={[styles.empty, themed.mutedText, { textAlign: 'center', paddingHorizontal: 32, marginTop: 8 }]}>
            Ask your coordinator or admin to link your account to a player to see your stats here.
          </Text>
        </View>
      );
    }
    return <PlayerDetail player={linkedPlayer} isAtpEnabled={isAtpEnabled} />;
  }

  const sorted = [...leaderboardPlayers].sort((a, b) => comparePlayersBySort(sortBy, a, b));
  const refreshing = isLoading || leaderboardLoading;

  const winRate = (p: Player) => {
    const total = p.wins + p.losses;
    return total === 0 ? '—' : `${Math.round((p.wins / total) * 100)}%`;
  };

  return (
    <ScrollView
      style={[styles.list, themed.list]}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}
    >
      <View style={styles.sectionTitleRow}>
        <Text style={[styles.sectionTitle, themed.sectionTitle]}>Leaderboard</Text>
        <HintIcon
          title="Player rating"
          body="Ratings use an Elo-style system. Beating stronger opposition gains more, while losing to lower-rated opposition costs more."
        />
      </View>
      <View style={styles.sortPanel}>
        <Text style={[styles.sortLabel, themed.mutedText]}>Sort by</Text>
        <View style={styles.sortOptions}>
          {STATS_SORT_OPTIONS.map((option) => (
            <TouchableOpacity
              key={option.key}
              onPress={() => setSortBy(option.key)}
              style={[styles.sortButton, themed.sortButton, sortBy === option.key && themed.sortButtonActive]}
              accessibilityRole="button"
              accessibilityLabel={`Sort leaderboard by ${option.label}`}
            >
              <Text style={[styles.sortButtonText, themed.linkText, sortBy === option.key && styles.sortButtonTextActive]}>
                {option.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>
      {leaderboardPlayers.length >= STATS_PLAYER_LIMIT && (
        <Text style={[styles.limitNote, themed.mutedText]}>
          Showing first {STATS_PLAYER_LIMIT} players.
        </Text>
      )}
      {leaderboardError ? (
        <Text style={[styles.errorText, { color: theme.colors.danger, marginHorizontal: 16 }]}>
          Could not load leaderboard: {leaderboardError}
        </Text>
      ) : null}
      {sorted.length === 0 && !leaderboardLoading && !leaderboardError && (
        <Text style={[styles.empty, themed.mutedText]}>No players yet.</Text>
      )}
      {leaderboardLoading && <ActivityIndicator style={{ marginVertical: 16 }} />}
      {sorted.map((p, i) => (
        <TouchableOpacity
          key={p.id}
          style={[styles.leaderRow, themed.row]}
          onPress={() => setSelectedPlayer(p)}
          activeOpacity={0.7}
        >
          <Text style={[styles.rank, themed.mutedText]}>#{i + 1}</Text>
          <View style={styles.leaderInfo}>
            <Text style={[styles.leaderName, themed.linkText]}>{p.name}</Text>
            <Text style={[styles.leaderSub, themed.mutedText]}>
              Matches played: {matchesPlayed(p)}
            </Text>
            <Text style={[styles.leaderSub, themed.mutedText]}>
              Last played: {p.lastPlayedAt ? formatServerDate(p.lastPlayedAt) : 'Never'}
            </Text>
            <Text style={[styles.leaderSub, themed.mutedText]}>
              W {p.wins} / L {p.losses} · Win rate: {winRate(p)}
            </Text>
            <Text style={[styles.leaderSub, themed.mutedText]}>
              Pts: {p.pointsWon}W / {p.pointsLost}L · Pt Win: {pointWinPct(p.pointsWon, p.pointsLost)}
            </Text>
          </View>
          <Text style={[styles.ratingBadge, themed.ratingBadge]}>{p.rating.toFixed(1)}</Text>
        </TouchableOpacity>
      ))}

      <Text style={[styles.sectionTitle, themed.sectionTitle]}>Recent Matches</Text>
      {richMatchesError ? (
        <Text style={[styles.errorText, { color: theme.colors.danger, marginHorizontal: 16 }]}>
          Could not load recent matches: {richMatchesError}
        </Text>
      ) : null}
      {richMatches.length === 0 && !isLoading && !richMatchesError && (
        <Text style={[styles.empty, themed.mutedText]}>No matches recorded yet.</Text>
      )}
      {richMatches.map((m) => {
        const team1Names = m.team1Players.map((p) => p.playerName).join(' & ');
        const team2Names = m.team2Players.map((p) => p.playerName).join(' & ');
        const dateStr = formatServerDate(m.playedAt);
        const timeStr = formatServerTime(m.playedAt);
        return (
          <View key={m.matchId} style={[styles.richMatchCard, themed.card]}>
            <View style={styles.richMatchTop}>
              <Text style={[styles.richMatchScore, themed.tableCell]}>
                {m.team1Score} – {m.team2Score}
              </Text>
              <Text style={[styles.richMatchDateTime, themed.mutedText]}>{dateStr} · {timeStr}</Text>
            </View>
            <View style={styles.richMatchTeams}>
              <Text style={[styles.richTeamNames, themed.tableCell]} numberOfLines={1}>{team1Names}</Text>
              <Text style={[styles.richMatchVs, themed.mutedText]}>vs</Text>
              <Text style={[styles.richTeamNames, themed.tableCell]} numberOfLines={1}>{team2Names}</Text>
            </View>
            {m.sessionName ? (
              <Text style={[styles.richMatchSession, themed.mutedText]} numberOfLines={1}>📋 {m.sessionName}</Text>
            ) : null}
          </View>
        );
      })}
    </ScrollView>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: '#fff' },
  centred: { flex: 1, justifyContent: 'center', alignItems: 'center' },

  // Leaderboard
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: 16,
    backgroundColor: '#f5f5f5',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 8,
    backgroundColor: '#f5f5f5',
  },
  sortPanel: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 8,
  },
  sortLabel: { fontSize: 12, fontWeight: '800', color: '#777' },
  sortOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  sortButton: {
    borderWidth: 1,
    borderColor: '#d8e1d5',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  sortButtonText: { fontSize: 12, fontWeight: '800', color: '#1565c0' },
  sortButtonTextActive: { color: '#fff' },
  limitNote: {
    marginHorizontal: 16,
    marginBottom: 8,
    fontSize: 12,
    fontWeight: '700',
  },
  podiumCard: {
    marginHorizontal: 16,
    marginTop: 10,
    marginBottom: 12,
    borderWidth: 1,
    borderRadius: 18,
    padding: 16,
  },
  podiumLabel: {
    fontSize: 12,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.7,
    marginBottom: 14,
  },
  podiumRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 10,
  },
  podiumColumn: {
    flex: 1,
    minHeight: 116,
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 12,
    justifyContent: 'flex-end',
  },
  podiumColumnFeatured: {
    flex: 1.15,
    minHeight: 146,
    borderRadius: 18,
    paddingHorizontal: 12,
    paddingVertical: 14,
    justifyContent: 'flex-end',
    backgroundColor: '#2e7d32',
  },
  podiumFirst: { minHeight: 146 },
  podiumSecond: { minHeight: 118 },
  podiumThird: { minHeight: 102 },
  podiumSpacer: { flex: 1 },
  podiumPlace: {
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 8,
  },
  podiumPlaceFeatured: {
    color: '#dcead9',
  },
  podiumName: {
    fontSize: 15,
    fontWeight: '800',
    marginBottom: 4,
  },
  podiumNameFeatured: {
    fontSize: 16,
    fontWeight: '900',
    color: '#fff',
  },
  podiumRating: {
    fontSize: 20,
    fontWeight: '900',
  },
  podiumRatingFeatured: {
    color: '#fff',
  },
  leaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderColor: '#f0f0f0',
  },
  rank: { width: 32, fontWeight: '700', color: '#888' },
  leaderInfo: { flex: 1 },
  leaderName: { fontSize: 15, fontWeight: '600', color: '#1565c0' },
  leaderSub: { fontSize: 12, color: '#777', marginTop: 2 },
  ratingBadge: {
    fontSize: 18,
    fontWeight: '700',
    color: '#2e7d32',
    minWidth: 36,
    textAlign: 'right',
  },
  matchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderColor: '#f0f0f0',
  },
  matchScore: { fontSize: 15, fontWeight: '600' },
  matchDate: { fontSize: 13, color: '#999' },

  // Rich recent match cards
  richMatchCard: {
    marginHorizontal: 12,
    marginVertical: 5,
    borderWidth: 1,
    borderColor: '#e8e8e8',
    borderRadius: 10,
    padding: 12,
    backgroundColor: '#fafafa',
  },
  richMatchTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  richMatchScore: { fontSize: 17, fontWeight: '800', color: '#333' },
  richMatchDateTime: { fontSize: 12, color: '#999' },
  richMatchTeams: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  richTeamNames: { flex: 1, fontSize: 13, color: '#333' },
  richMatchVs: { fontSize: 12, fontWeight: '700', color: '#aaa' },
  richMatchSession: { fontSize: 12, color: '#777', marginTop: 2 },
  empty: { textAlign: 'center', color: '#aaa', marginVertical: 20 },

  // Player detail
  detailContent: { padding: 16, paddingBottom: 40 },
  backBtn: { marginBottom: 16 },
  backText: { color: '#1565c0', fontSize: 14, fontWeight: '600' },

  profileHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  profileName: { fontSize: 22, fontWeight: '800', color: '#1b5e20', flex: 1 },
  profileRating: { fontSize: 28, fontWeight: '900', color: '#2e7d32' },

  profileStats: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
    flexWrap: 'wrap',
  },
  statPill: {
    flex: 1,
    minWidth: 70,
    backgroundColor: '#f1f8f1',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  statPillValue: { fontSize: 16, fontWeight: '800', color: '#2e7d32' },
  statPillLabel: { fontSize: 11, color: '#666', marginTop: 2 },

  // Head-to-head table
  h2hTable: {
    borderWidth: 1,
    borderColor: '#e0e0e0',
    borderRadius: 8,
    overflow: 'hidden',
    marginBottom: 8,
  },
  h2hHeaderRow: {
    flexDirection: 'row',
    backgroundColor: '#f5f5f5',
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  h2hRow: {
    flexDirection: 'row',
    paddingVertical: 9,
    paddingHorizontal: 4,
    borderTopWidth: 1,
    borderColor: '#f0f0f0',
  },
  h2hCell: { flex: 1, textAlign: 'center', fontSize: 13, color: '#333' },
  h2hName: { flex: 2, textAlign: 'left', paddingLeft: 8 },
  h2hHeader: { fontWeight: '700', color: '#555' },
  winText: { color: '#2e7d32', fontWeight: '600' },
  lossText: { color: '#c62828', fontWeight: '600' },

  // Match history cards
  matchCard: {
    borderWidth: 1,
    borderColor: '#e8e8e8',
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
    backgroundColor: '#fafafa',
  },
  matchCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
    flexWrap: 'wrap',
  },
  resultBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resultWin: { backgroundColor: '#2e7d32' },
  resultLoss: { backgroundColor: '#c62828' },
  resultBadgeText: { color: '#fff', fontWeight: '800', fontSize: 13 },
  matchScoreText: { fontSize: 18, fontWeight: '800', color: '#333' },
  scoreWin: { color: '#2e7d32' },
  scoreLoss: { color: '#c62828' },
  matchDateText: { fontSize: 12, color: '#999', flex: 1, textAlign: 'right' },
  sessionTag: {
    fontSize: 11,
    color: '#2e7d32',
    fontWeight: '600',
    backgroundColor: '#e8f5e9',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  gameTypeTag: {
    fontSize: 11,
    color: '#6a1b9a',
    fontWeight: '600',
    backgroundColor: '#f3e5f5',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  matchCardPlayers: {
    flexDirection: 'row',
    gap: 12,
  },
  matchPlayerGroup: { flex: 1 },
  matchGroupLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#999',
    textTransform: 'uppercase',
    marginBottom: 2,
  },
  matchGroupNames: { fontSize: 13, color: '#333' },
  errorText: { fontSize: 15, textAlign: 'center', marginBottom: 12 },
  retryBtn: { paddingVertical: 8, paddingHorizontal: 20, borderRadius: 8, borderWidth: 1, borderColor: '#ccc' },
  retryBtnText: { fontWeight: '600', fontSize: 14 },

  // ATP easter egg
  atpBtn: { marginTop: 8, alignSelf: 'flex-start' },
  atpBtnText: { fontSize: 12, color: '#2e7d32', fontWeight: '600' },
  atpEditRow: { flexDirection: 'row', alignItems: 'center', marginTop: 8, gap: 6 },
  atpEditLabel: { fontSize: 13, color: '#2e7d32', fontWeight: '600' },
  atpInput: { borderWidth: 1, borderColor: '#ccc', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3, width: 52, fontSize: 15, textAlign: 'center' },
  atpSaveBtn: { backgroundColor: '#2e7d32', borderRadius: 6, paddingHorizontal: 12, paddingVertical: 5 },
  atpSaveBtnText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  atpCancelBtn: { borderWidth: 1, borderColor: '#ccc', borderRadius: 6, paddingHorizontal: 9, paddingVertical: 5 },
  atpCancelBtnText: { color: '#666', fontSize: 14 },
  atpErrorText: { fontSize: 12, marginTop: 4, paddingLeft: 2 },
});

function statsThemeStyles(colors: ThemeColors) {
  const chrome = componentChrome(colors);
  const isV2 = isV2Colors(colors);
  return StyleSheet.create({
    list: { backgroundColor: colors.background },
    sectionTitle: {
      color: colors.textStrong,
      backgroundColor: colors.surfaceAlt,
      ...(isV2 ? chrome.softCard : {}),
    },
    mutedText: { color: colors.muted },
    textStrong: { color: colors.textStrong },
    row: { borderColor: colors.border, ...(isV2 ? chrome.softCard : {}) },
    linkText: { color: colors.accent },
    sortButton: { backgroundColor: colors.surface, borderColor: colors.border, ...(isV2 ? chrome.softCard : {}) },
    sortButtonActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    profileName: { color: colors.primaryStrong },
    ratingBadge: { color: colors.primary },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      ...(isV2 ? chrome.card : {}),
    },
    podiumColumn: {
      backgroundColor: colors.surfaceAlt,
      borderColor: colors.border,
      ...(isV2 ? chrome.card : {}),
    },
    podiumColumnFeatured: {
      backgroundColor: isV2 ? colors.accent : colors.primary,
      borderColor: isV2 ? colors.border : colors.primary,
      ...(isV2 ? chrome.card : {}),
    },
    statPill: { backgroundColor: colors.primarySoft, ...(isV2 ? chrome.softCard : {}) },
    tableHeader: { backgroundColor: colors.surfaceAlt },
    tableHeaderText: { color: colors.textStrong },
    tableCell: { color: colors.text },
  });
}
