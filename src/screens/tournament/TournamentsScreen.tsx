import React, { useEffect, useMemo, useState } from 'react';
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
import { useAppStore } from '@/store/useAppStore';
import { useTournamentStore } from '@/store/tournamentStore';
import { componentChrome, isV2Colors, useTheme, type ThemeColors } from '@/theme/theme';
import type { TournamentStatus, TournamentSummary } from '@/db/database';
import { TournamentDetailScreen } from './TournamentDetailScreen';
import { deviceTimezone, formatTournamentWallDateTime } from './tournamentDetailShared';

const STATUS_LABELS: Record<TournamentStatus, string> = {
  draft: 'Draft',
  registration: 'Registration',
  active: 'Active',
  complete: 'Complete',
};

function formatTournamentDate(value: string | null, timezone: string | null) {
  return formatTournamentWallDateTime(value, timezone || deviceTimezone(), 'Date not set');
}

function TournamentRow({ tournament, onPress }: { tournament: TournamentSummary; onPress: () => void }) {
  const { theme } = useTheme();
  const themed = tournamentThemeStyles(theme.colors);
  return (
    <TouchableOpacity onPress={onPress} style={[styles.row, themed.row]}>
      <View style={styles.rowMain}>
        <View style={styles.rowTitleLine}>
          <Text style={[styles.rowTitle, themed.titleText]} numberOfLines={1}>{tournament.name}</Text>
          <Text style={[styles.statusBadge, themed.statusBadge]}>{STATUS_LABELS[tournament.status]}</Text>
        </View>
        <Text style={[styles.rowMeta, themed.mutedText]}>
          Starts {formatTournamentDate(tournament.startsAt, tournament.timezone)}
        </Text>
        <Text style={[styles.rowMeta, themed.mutedText]}>
          {tournament.divisionCount} division{tournament.divisionCount === 1 ? '' : 's'} - Rating impact {tournament.ratingImpact ? 'on' : 'off'}
        </Text>
      </View>
      <Text style={[styles.rowChevron, themed.mutedText]}>Open</Text>
    </TouchableOpacity>
  );
}

export function TournamentsScreen() {
  const { theme } = useTheme();
  const themed = tournamentThemeStyles(theme.colors);
  const authUser = useAppStore((state) => state.authUser);
  const setAppMode = useAppStore((state) => state.setAppMode);
  const {
    tournaments,
    isLoading,
    error,
    loadTournaments,
    createTournament,
    clearError,
  } = useTournamentStore();
  const [refreshing, setRefreshing] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [selectedTournamentId, setSelectedTournamentId] = useState<number | null>(null);

  const canOrganise = useMemo(
    () => authUser?.role === 'admin' || authUser?.role === 'superuser' || authUser?.tournamentRole === 'organiser',
    [authUser?.role, authUser?.tournamentRole],
  );

  useEffect(() => {
    loadTournaments();
  }, [loadTournaments]);

  const refresh = async () => {
    setRefreshing(true);
    await loadTournaments();
    setRefreshing(false);
  };

  const handleCreate = async () => {
    if (!name.trim()) return;
    setSaving(true);
    const id = await createTournament({
      name: name.trim(),
      notes: notes.trim(),
      timezone: deviceTimezone(),
      ratingImpact: false,
    });
    if (id !== null) {
      setName('');
      setNotes('');
      setShowCreate(false);
      setSelectedTournamentId(id);
    }
    setSaving(false);
  };

  if (selectedTournamentId !== null) {
    return (
      <TournamentDetailScreen
        tournamentId={selectedTournamentId}
        onBack={() => {
          setSelectedTournamentId(null);
          loadTournaments();
        }}
      />
    );
  }

  return (
    <View style={[styles.screen, themed.screen]}>
      <View style={[styles.header, themed.header]}>
        <View style={styles.headerText}>
          <Text style={[styles.heading, themed.titleText]}>Tournaments</Text>
          <Text style={[styles.subheading, themed.mutedText]}>
            Create, register, and run tournament events from a separate mode.
          </Text>
        </View>
        <TouchableOpacity onPress={() => setAppMode('club')} style={[styles.modeButton, themed.secondaryButton]}>
          <Text style={[styles.modeButtonText, themed.secondaryButtonText]}>Club Mode</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      >
        {error && (
          <View style={[styles.errorBox, themed.errorBox]}>
            <Text style={[styles.errorText, themed.errorText]}>{error}</Text>
            <TouchableOpacity onPress={clearError} style={styles.errorDismiss}>
              <Text style={[styles.errorDismissText, themed.errorText]}>Dismiss</Text>
            </TouchableOpacity>
          </View>
        )}

        {canOrganise && (
          <View style={[styles.createPanel, themed.panel]}>
            {showCreate ? (
              <>
                <Text style={[styles.sectionTitle, themed.titleText]}>New Tournament</Text>
                <TextInput
                  style={[styles.input, themed.input]}
                  value={name}
                  onChangeText={setName}
                  placeholder="Tournament name"
                  placeholderTextColor={theme.colors.mutedSubtle}
                  editable={!saving}
                />
                <TextInput
                  style={[styles.input, styles.notesInput, themed.input]}
                  value={notes}
                  onChangeText={setNotes}
                  placeholder="Notes"
                  placeholderTextColor={theme.colors.mutedSubtle}
                  multiline
                  editable={!saving}
                />
                <View style={styles.buttonRow}>
                  <TouchableOpacity
                    onPress={handleCreate}
                    disabled={!name.trim() || saving}
                    style={[styles.primaryButton, themed.primaryButton, (!name.trim() || saving) && styles.disabled]}
                  >
                    {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryButtonText}>Create Draft</Text>}
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => { setShowCreate(false); setName(''); setNotes(''); }}
                    disabled={saving}
                    style={[styles.cancelButton, themed.secondaryButton]}
                  >
                    <Text style={[styles.cancelButtonText, themed.secondaryButtonText]}>Cancel</Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : (
              <View style={styles.createSummary}>
                <View style={styles.rowMain}>
                  <Text style={[styles.sectionTitle, themed.titleText]}>Tournament Control</Text>
                  <Text style={[styles.rowMeta, themed.mutedText]}>Draft new events here. Brackets, scores, and registrations will build from this mode.</Text>
                </View>
                <TouchableOpacity onPress={() => setShowCreate(true)} style={[styles.primaryButton, themed.primaryButton]}>
                  <Text style={styles.primaryButtonText}>New Tournament</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        )}

        {isLoading && tournaments.length === 0 ? (
          <ActivityIndicator style={styles.loading} color={theme.colors.primary} />
        ) : tournaments.length === 0 ? (
          <View style={[styles.emptyPanel, themed.panel]}>
            <Text style={[styles.emptyTitle, themed.titleText]}>No tournaments yet</Text>
            <Text style={[styles.emptyBody, themed.mutedText]}>
              Tournament mode is ready. Create the first draft when the event details are set.
            </Text>
          </View>
        ) : (
          <View style={styles.list}>
            {tournaments.map((tournament) => (
              <TournamentRow
                key={tournament.id}
                tournament={tournament}
                onPress={() => setSelectedTournamentId(tournament.id)}
              />
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f7faf5' },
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
  headerText: { flex: 1 },
  heading: { fontSize: 22, fontWeight: '900', color: '#122216' },
  subheading: { fontSize: 13, lineHeight: 18, color: '#647064', marginTop: 2 },
  content: { padding: 16, gap: 12 },
  createPanel: { borderWidth: 1, borderColor: '#d8e1d5', borderRadius: 8, padding: 14, backgroundColor: '#fff' },
  createSummary: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sectionTitle: { fontSize: 16, fontWeight: '900', color: '#122216', marginBottom: 4 },
  input: {
    borderWidth: 1,
    borderColor: '#d8e1d5',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: '#243127',
    backgroundColor: '#fff',
    marginTop: 8,
  },
  notesInput: { minHeight: 82, textAlignVertical: 'top' },
  buttonRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  primaryButton: { backgroundColor: '#3f7c4d', borderRadius: 8, paddingHorizontal: 14, paddingVertical: 11, alignItems: 'center' },
  primaryButtonText: { color: '#fff', fontSize: 14, fontWeight: '800' },
  cancelButton: { borderWidth: 1, borderColor: '#d8e1d5', borderRadius: 8, paddingHorizontal: 14, paddingVertical: 11, alignItems: 'center' },
  cancelButtonText: { fontSize: 14, fontWeight: '800', color: '#3f7c4d' },
  modeButton: { borderWidth: 1, borderColor: '#d8e1d5', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 9 },
  modeButtonText: { fontSize: 13, fontWeight: '800', color: '#3f7c4d' },
  disabled: { opacity: 0.55 },
  list: { gap: 10 },
  row: { borderWidth: 1, borderColor: '#d8e1d5', borderRadius: 8, padding: 14, backgroundColor: '#fff' },
  rowChevron: { fontSize: 12, fontWeight: '900', color: '#647064', marginTop: 8 },
  rowMain: { flex: 1 },
  rowTitleLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowTitle: { flex: 1, fontSize: 16, fontWeight: '900', color: '#122216' },
  rowMeta: { fontSize: 12, lineHeight: 18, color: '#647064' },
  statusBadge: {
    overflow: 'hidden',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 4,
    backgroundColor: '#e8f1e5',
    color: '#214f2d',
    fontSize: 11,
    fontWeight: '900',
  },
  loading: { marginTop: 36 },
  emptyPanel: { borderWidth: 1, borderColor: '#d8e1d5', borderRadius: 8, padding: 18, backgroundColor: '#fff' },
  emptyTitle: { fontSize: 18, fontWeight: '900', color: '#122216', marginBottom: 6 },
  emptyBody: { fontSize: 13, lineHeight: 19, color: '#647064' },
  errorBox: { borderRadius: 8, padding: 12, backgroundColor: '#ffebee', gap: 8 },
  errorText: { color: '#c62828', fontSize: 13, fontWeight: '700' },
  errorDismiss: { alignSelf: 'flex-start' },
  errorDismissText: { fontSize: 13, fontWeight: '900' },
});

function tournamentThemeStyles(colors: ThemeColors) {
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
    panel: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      ...(isV2 ? chrome.card : {}),
    },
    row: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      ...(isV2 ? chrome.card : {}),
    },
    statusBadge: {
      backgroundColor: colors.primarySoft,
      color: colors.primaryStrong,
    },
    input: {
      backgroundColor: colors.input,
      borderColor: colors.border,
      color: colors.text,
      ...(isV2 ? chrome.input : {}),
    },
    primaryButton: {
      backgroundColor: colors.primary,
      ...(isV2 ? chrome.button : {}),
    },
    secondaryButton: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      ...(isV2 ? chrome.softCard : {}),
    },
    secondaryButtonText: { color: colors.primary },
    errorBox: { backgroundColor: colors.dangerSoft },
    errorText: { color: colors.danger },
  });
}
