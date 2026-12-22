import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { componentChrome, isV2Colors, useTheme, type ThemeColors } from '@/theme/theme';
import { DIVISION_FORMAT_LABELS, formatTournamentWallDateTime, STATUS_LABELS } from './tournamentDetailShared';
import type { DivisionFormat, TournamentStatus } from '@/db/database';

type PublicRegistration = {
  id: number;
  teamName: string | null;
  seed: number | null;
  status: string;
  player1Name: string | null;
  player2Name: string | null;
};

type PublicMatchSet = {
  matchId: number;
  setNumber: number;
  reg1Score: number;
  reg2Score: number;
  winnerId: number | null;
};

type PublicMatch = {
  id: number;
  stage: 'pool' | 'playoff' | 'final' | 'third_place';
  segmentName: string | null;
  roundNumber: number;
  position: number;
  isBye: number | boolean;
  courtNumber: number | null;
  status: 'pending' | 'in_progress' | 'complete' | 'cancelled';
  winnerId: number | null;
  scheduledAt: string | null;
  completedAt: string | null;
  team1Name: string | null;
  team2Name: string | null;
  reg1Id: number | null;
  reg2Id: number | null;
  reg1Seed: number | null;
  reg2Seed: number | null;
  team1player1Name: string | null;
  team1player2Name: string | null;
  team2player1Name: string | null;
  team2player2Name: string | null;
  sets: PublicMatchSet[];
};

type PublicDivision = {
  id: number;
  name: string;
  type: string;
  format: DivisionFormat;
  registrations: PublicRegistration[];
  matches: PublicMatch[];
};

type PublicTournament = {
  id: number;
  name: string;
  status: TournamentStatus;
  startsAt: string | null;
  endsAt: string | null;
  timezone: string | null;
  divisions: PublicDivision[];
};

function teamLabel(match: PublicMatch, slot: 1 | 2) {
  if (slot === 2 && !match.reg2Id) return 'Bye';
  const teamName = slot === 1 ? match.team1Name : match.team2Name;
  const seed = slot === 1 ? match.reg1Seed : match.reg2Seed;
  const p1 = slot === 1 ? match.team1player1Name : match.team2player1Name;
  const p2 = slot === 1 ? match.team1player2Name : match.team2player2Name;
  const id = slot === 1 ? match.reg1Id : match.reg2Id;
  const fallback = [p1, p2].filter(Boolean).join(' / ');
  const label = teamName?.trim() || fallback || `Team #${id}`;
  return seed ? `${seed}. ${label}` : label;
}

function registrationLabel(registration: PublicRegistration) {
  const fallback = [registration.player1Name, registration.player2Name].filter(Boolean).join(' / ');
  const label = registration.teamName?.trim() || fallback || `Team #${registration.id}`;
  return registration.seed ? `${registration.seed}. ${label}` : label;
}

function scoreText(match: PublicMatch) {
  if (!match.sets.length) return null;
  return match.sets.map((set) => `${set.reg1Score}-${set.reg2Score}`).join(', ');
}

function standingsFor(division: PublicDivision) {
  const rows = new Map(division.registrations.map((registration) => [registration.id, {
    ...registration,
    played: 0,
    wins: 0,
    losses: 0,
    pointsFor: 0,
    pointsAgainst: 0,
  }]));
  for (const match of division.matches) {
    if (match.stage !== 'pool' || match.status !== 'complete' || !match.reg1Id || !match.reg2Id) continue;
    const reg1 = rows.get(match.reg1Id);
    const reg2 = rows.get(match.reg2Id);
    if (!reg1 || !reg2) continue;
    reg1.played += 1;
    reg2.played += 1;
    if (match.winnerId === match.reg1Id) {
      reg1.wins += 1;
      reg2.losses += 1;
    } else if (match.winnerId === match.reg2Id) {
      reg2.wins += 1;
      reg1.losses += 1;
    }
    for (const set of match.sets) {
      reg1.pointsFor += set.reg1Score;
      reg1.pointsAgainst += set.reg2Score;
      reg2.pointsFor += set.reg2Score;
      reg2.pointsAgainst += set.reg1Score;
    }
  }
  return [...rows.values()]
    .filter((row) => row.played > 0)
    .sort((a, b) => (
      b.wins - a.wins ||
      (b.pointsFor - b.pointsAgainst) - (a.pointsFor - a.pointsAgainst) ||
      b.pointsFor - a.pointsFor ||
      (a.seed ?? Number.MAX_SAFE_INTEGER) - (b.seed ?? Number.MAX_SAFE_INTEGER) ||
      a.id - b.id
    ));
}

function winnerFor(division: PublicDivision) {
  const finalWinner = [...division.matches]
    .reverse()
    .find((match) => match.status === 'complete' && match.stage === 'final' && match.winnerId);
  if (!finalWinner) return null;
  return finalWinner.winnerId === finalWinner.reg1Id ? teamLabel(finalWinner, 1) : teamLabel(finalWinner, 2);
}

function currentPublicToken() {
  if (typeof window === 'undefined') return '';
  const match = window.location.pathname.match(/\/public\/tournament\/([^/]+)/);
  return match?.[1] ?? '';
}

export function PublicTournamentScreen() {
  const { theme } = useTheme();
  const themed = publicTournamentThemeStyles(theme.colors);
  const [token] = useState(currentPublicToken);
  const [tournament, setTournament] = useState<PublicTournament | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadTournament = async () => {
    if (!token) {
      setError('Tournament link is missing a token.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/public/tournament/${token}`);
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Tournament could not be loaded.');
      setTournament(body);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTournament();
  }, [token]);

  const divisionWinners = useMemo(() => (
    tournament?.divisions
      .map((division) => ({ division, winner: winnerFor(division) }))
      .filter((item) => item.winner) ?? []
  ), [tournament]);

  if (loading) {
    return (
      <View style={[styles.screen, themed.screen, styles.centered]}>
        <ActivityIndicator color={theme.colors.primary} />
      </View>
    );
  }

  if (error || !tournament) {
    return (
      <View style={[styles.screen, themed.screen, styles.centered]}>
        <Text style={[styles.emptyTitle, themed.titleText]}>Tournament unavailable</Text>
        <Text style={[styles.metaText, themed.mutedText]}>{error ?? 'This public link is no longer active.'}</Text>
      </View>
    );
  }

  return (
    <View style={[styles.screen, themed.screen]}>
      <View style={[styles.header, themed.header]}>
        <View style={styles.rowMain}>
          <Text style={[styles.heading, themed.titleText]}>{tournament.name}</Text>
          <Text style={[styles.metaText, themed.mutedText]}>
            {STATUS_LABELS[tournament.status]} tournament
            {tournament.startsAt ? ` - Starts ${formatTournamentWallDateTime(tournament.startsAt, tournament.timezone || undefined)}` : ''}
          </Text>
        </View>
        <TouchableOpacity onPress={loadTournament} style={[styles.secondaryButton, themed.secondaryButton]}>
          <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Refresh</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {tournament.divisions.length === 0 && (
          <View style={[styles.panel, themed.panel]}>
            <Text style={[styles.sectionTitle, themed.titleText]}>Divisions</Text>
            <Text style={[styles.metaText, themed.mutedText]}>No divisions have been published yet.</Text>
          </View>
        )}

        {divisionWinners.length > 0 && (
          <View style={[styles.panel, themed.panel]}>
            <Text style={[styles.sectionTitle, themed.titleText]}>Winners</Text>
            {divisionWinners.map(({ division, winner }) => (
              <Text key={division.id} style={[styles.metaText, themed.mutedText]}>{division.name}: {winner}</Text>
            ))}
          </View>
        )}

        {tournament.divisions.map((division) => {
          const standings = standingsFor(division);
          return (
            <View key={division.id} style={[styles.panel, themed.panel]}>
              <View style={styles.sectionHeader}>
                <View style={styles.rowMain}>
                  <Text style={[styles.sectionTitle, themed.titleText]}>{division.name}</Text>
                  <Text style={[styles.metaText, themed.mutedText]}>{DIVISION_FORMAT_LABELS[division.format]}</Text>
                </View>
              </View>

              {standings.length > 0 && (
                <View style={styles.subsection}>
                  <Text style={[styles.subTitle, themed.titleText]}>Standings</Text>
                  {standings.map((standing, index) => (
                    <Text key={standing.id} style={[styles.metaText, themed.mutedText]}>
                      {index + 1}. {registrationLabel(standing)} - {standing.wins}-{standing.losses}, PD {standing.pointsFor - standing.pointsAgainst}
                    </Text>
                  ))}
                </View>
              )}

              <View style={styles.subsection}>
                <Text style={[styles.subTitle, themed.titleText]}>Matches</Text>
                {division.matches.length === 0 ? (
                  <Text style={[styles.metaText, themed.mutedText]}>Matches have not been published yet.</Text>
                ) : (
                  division.matches.map((match) => {
                    const score = scoreText(match);
                    return (
                      <View key={match.id} style={[styles.matchRow, themed.softPanel]}>
                        <Text style={[styles.matchTitle, themed.titleText]}>
                          {match.segmentName ?? match.stage} Round {match.roundNumber} Match {match.position}
                        </Text>
                        <Text style={[styles.metaText, themed.mutedText]}>{teamLabel(match, 1)} vs {teamLabel(match, 2)}</Text>
                        <Text style={[styles.metaText, themed.mutedText]}>
                          {match.status}{score ? ` - ${score}` : ''}
                          {match.courtNumber ? ` - Court ${match.courtNumber}` : ''}
                          {match.scheduledAt ? ` - ${formatTournamentWallDateTime(match.scheduledAt, tournament.timezone || undefined)}` : ''}
                        </Text>
                        {match.winnerId && (
                          <Text style={[styles.metaText, themed.mutedText]}>
                            Winner: {match.winnerId === match.reg1Id ? teamLabel(match, 1) : teamLabel(match, 2)}
                          </Text>
                        )}
                      </View>
                    );
                  })
                )}
              </View>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f7faf5' },
  centered: { alignItems: 'center', justifyContent: 'center', padding: 24 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#d8e1d5',
    backgroundColor: '#fff',
  },
  content: { padding: 16, gap: 12 },
  panel: { borderWidth: 1, borderColor: '#d8e1d5', borderRadius: 8, padding: 14, backgroundColor: '#fff', gap: 10 },
  softPanel: { borderWidth: 1, borderColor: '#d8e1d5', borderRadius: 8, padding: 10, backgroundColor: '#fbfdf9' },
  heading: { fontSize: 22, fontWeight: '900', color: '#122216' },
  sectionTitle: { fontSize: 16, fontWeight: '900', color: '#122216' },
  subTitle: { fontSize: 14, fontWeight: '900', color: '#122216' },
  matchTitle: { fontSize: 13, fontWeight: '900', color: '#122216' },
  emptyTitle: { fontSize: 18, fontWeight: '900', color: '#122216', marginBottom: 8 },
  metaText: { fontSize: 12, lineHeight: 18, color: '#647064' },
  rowMain: { flex: 1 },
  sectionHeader: { flexDirection: 'row', gap: 10, alignItems: 'center', justifyContent: 'space-between' },
  subsection: { gap: 6 },
  matchRow: { gap: 3 },
  secondaryButton: { borderWidth: 1, borderColor: '#d8e1d5', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 9, alignItems: 'center' },
  secondaryButtonText: { fontSize: 13, fontWeight: '800', color: '#3f7c4d' },
});

function publicTournamentThemeStyles(colors: ThemeColors) {
  const chrome = componentChrome(colors);
  const isV2 = isV2Colors(colors);
  return StyleSheet.create({
    screen: { backgroundColor: colors.background },
    header: {
      backgroundColor: colors.surface,
      borderBottomColor: colors.border,
      ...(isV2 ? chrome.header : {}),
    },
    titleText: { color: colors.textStrong },
    mutedText: { color: colors.muted },
    panel: { backgroundColor: colors.surface, borderColor: colors.border, ...(isV2 ? chrome.card : {}) },
    softPanel: { backgroundColor: colors.surfaceAlt, borderColor: colors.border, ...(isV2 ? chrome.softCard : {}) },
    secondaryButton: { backgroundColor: colors.surface, borderColor: colors.border, ...(isV2 ? chrome.softCard : {}) },
    secondaryButtonText: { color: colors.primary },
  });
}
