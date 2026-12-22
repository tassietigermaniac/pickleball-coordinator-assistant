import React, { useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, ActivityIndicator, Alert } from 'react-native';
import { useAppStore } from '@/store/useAppStore';
import { getSessionStats, getAllMatchDetails, type SessionWithCount, type MatchDetail } from '@/db/database';
import { pointWinPct } from '@/utils/validation';
import { useTheme } from '@/theme/theme';
import { styles, moreThemeStyles } from './moreStyles';
import { MoreScreenSurface, MoreSubHeader } from './MoreShared';

// ---------------------------------------------------------------------------

function escapeCsv(value: string | number): string {
  const str = String(value);
  return str.includes(',') || str.includes('"') || str.includes('\n')
    ? `"${str.replace(/"/g, '""')}"`
    : str;
}

function buildRow(cells: (string | number)[]): string {
  return cells.map(escapeCsv).join(',');
}

function downloadFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function ExportView({ onBack }: { onBack: () => void }) {
  const { players, sessions } = useAppStore();
  const { theme } = useTheme();
  const themed = moreThemeStyles(theme.colors);
  const [exporting, setExporting] = useState(false);

  const handleExportAllPlayers = async () => {
    setExporting(true);
    try {
      const winRate = (wins: number, losses: number) => {
        const total = wins + losses;
        return total === 0 ? '—' : `${Math.round((wins / total) * 100)}%`;
      };

      const rows = [
        buildRow(['Name', 'Rating', 'Wins', 'Losses', 'Win %', 'Points Won', 'Points Lost', 'Point Win %']),
        ...players.map((p) =>
          buildRow([
            p.name,
            p.rating.toFixed(1),
            p.wins,
            p.losses,
            winRate(p.wins, p.losses),
            p.pointsWon,
            p.pointsLost,
            pointWinPct(p.pointsWon, p.pointsLost),
          ]),
        ),
      ];

      const date = new Date().toISOString().slice(0, 10);
      downloadFile(`pickleball-players-${date}.csv`, rows.join('\n'));
    } catch {
      Alert.alert('Export failed', 'Could not export player stats.');
    } finally {
      setExporting(false);
    }
  };

  const handleExportSession = async (session: SessionWithCount) => {
    setExporting(true);
    try {
      const stats = await getSessionStats(session.id);

      const winRate = (wins: number, losses: number) => {
        const total = wins + losses;
        return total === 0 ? '—' : `${Math.round((wins / total) * 100)}%`;
      };

      const rows = [
        buildRow([`Session: ${session.name}`]),
        buildRow(['Player', 'Wins', 'Losses', 'Win %', 'Points For', 'Points Against', 'Point Win %', 'Rating Change']),
        ...stats.map((s) =>
          buildRow([
            s.playerName,
            s.wins,
            s.losses,
            winRate(s.wins, s.losses),
            s.pointsWon,
            s.pointsLost,
            pointWinPct(s.pointsWon, s.pointsLost),
            (s.totalRatingDelta >= 0 ? '+' : '') + s.totalRatingDelta.toFixed(2),
          ]),
        ),
      ];

      const safeName = session.name.replace(/[^a-zA-Z0-9-_]/g, '_').slice(0, 40);
      downloadFile(`pickleball-session-${safeName}.csv`, rows.join('\n'));
    } catch {
      Alert.alert('Export failed', 'Could not export session stats.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <MoreScreenSurface>
      <MoreSubHeader title="Export Data" onBack={onBack} />

      <ScrollView contentContainerStyle={[styles.listContent, themed.listContent]}>
        {exporting && (
          <ActivityIndicator style={{ marginBottom: 16 }} />
        )}

        <Text style={[styles.exportSectionLabel, themed.sectionLabel]}>All Players</Text>
        <TouchableOpacity
          style={[styles.exportItem, themed.card]}
          onPress={handleExportAllPlayers}
          disabled={exporting || players.length === 0}
        >
          <Text style={styles.exportItemIcon}>👥</Text>
          <View style={styles.exportItemText}>
            <Text style={[styles.exportItemTitle, themed.menuItemTitle]}>All Player Stats</Text>
            <Text style={[styles.exportItemSub, themed.menuItemSub]}>
              {players.length} player{players.length !== 1 ? 's' : ''} · Rating, W/L, points
            </Text>
          </View>
          <Text style={[styles.exportChevron, { color: theme.colors.primary }]}>↓</Text>
        </TouchableOpacity>

        <Text style={[styles.exportSectionLabel, themed.sectionLabel, { marginTop: 24 }]}>By Session</Text>
        {sessions.length === 0 ? (
          <Text style={[styles.empty, themed.emptyText]}>No sessions yet.</Text>
        ) : (
          sessions.map((session) => (
            <TouchableOpacity
              key={session.id}
              style={[styles.exportItem, themed.card]}
              onPress={() => handleExportSession(session)}
              disabled={exporting || session.matchCount === 0}
            >
              <Text style={styles.exportItemIcon}>📅</Text>
              <View style={styles.exportItemText}>
                <Text style={[styles.exportItemTitle, themed.menuItemTitle]}>{session.name}</Text>
                <Text style={[styles.exportItemSub, themed.menuItemSub]}>
                  {session.matchCount} match{session.matchCount !== 1 ? 'es' : ''}
                  {session.matchCount === 0 ? ' — no data to export' : ''}
                </Text>
              </View>
              {session.matchCount > 0 && <Text style={[styles.exportChevron, { color: theme.colors.primary }]}>↓</Text>}
            </TouchableOpacity>
          ))
        )}
      </ScrollView>
    </MoreScreenSurface>
  );
}

// ---------------------------------------------------------------------------
// More menu hub
