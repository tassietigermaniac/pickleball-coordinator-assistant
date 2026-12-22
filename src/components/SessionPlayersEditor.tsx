import React, { useCallback, useMemo, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { ActivityIndicator, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { TourHighlight } from '@/components/TourHighlight';
import { useAppStore } from '@/store/useAppStore';
import type { Player } from '@/db/database';
import { sanitiseText, validatePlayerName } from '@/utils/validation';
import { useTheme, type ThemeColors } from '@/theme/theme';

/** Rating given to a player added from the session editor. Shown as provisional until a coordinator sets it. */
export const NEW_PLAYER_RATING = 5;

type Props = {
  /** Opens the OpenSports import screen. Omit to hide the button. */
  onOpenSports?: () => void;
};

function courtsSummary(count: number): string {
  if (count < 4) return 'Need at least 4 players';
  const courts = Math.floor(count / 4);
  const sitting = count - courts * 4;
  return `${courts} court${courts === 1 ? '' : 's'} · ${sitting > 0 ? `${sitting} sit out` : 'nobody sits out'}`;
}

/**
 * The one place to choose who is playing in the current session.
 * Used by Games (guided setup, step 1) and Live (Manage players).
 * Selections save through the store, which preserves published rounds and
 * clears queued rounds on the server when participation changes.
 */
export function SessionPlayersEditor({ onOpenSports }: Props) {
  const {
    players, unavailablePlayerIds, toggleAvailability, setAllAvailability, addPlayer, clearError,
    activeSession, availabilitySavePending, availabilitySaveError, authUser, tourStep, advanceTour,
  } = useAppStore();
  const { theme } = useTheme();
  const colors = theme.colors;
  const themed = useMemo(() => editorThemeStyles(colors), [colors]);
  const isViewer = authUser?.role === 'viewer';
  const [search, setSearch] = useState('');
  const [confirmAddName, setConfirmAddName] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [rosterLoading, setRosterLoading] = useState(false);
  const [rosterLoadError, setRosterLoadError] = useState<string | null>(null);

  const refreshRoster = useCallback(async () => {
    setRosterLoadError(null);
    setRosterLoading(true);
    try {
      const store = useAppStore.getState();
      await Promise.all([store.loadPlayers(), store.loadSessions()]);
      await useAppStore.getState().loadLiveAvailability();
    } catch (err) {
      if (!useAppStore.getState().availabilitySaveError) setRosterLoadError(err instanceof Error ? err.message : String(err));
    } finally {
      setRosterLoading(false);
    }
  }, []);

  // Reload whenever the screen hosting the editor regains focus, so edits made
  // elsewhere (another tab, another coordinator, OpenSports sync) show up.
  useFocusEffect(useCallback(() => { void refreshRoster(); }, [refreshRoster]));

  const trimmed = search.trim();
  const needle = trimmed.toLowerCase();
  const matches = useMemo(
    () => players
      .filter((p) => p.name.toLowerCase().includes(needle))
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name)),
    [players, needle],
  );
  const playing = matches.filter((p) => !unavailablePlayerIds.has(p.id));
  const notPlaying = matches.filter((p) => unavailablePlayerIds.has(p.id));
  const playingCount = players.filter((p) => !unavailablePlayerIds.has(p.id)).length;
  const exactMatch = needle.length > 0 && players.some((p) => p.name.toLowerCase() === needle);
  const canOfferAdd = !isViewer && needle.length > 0 && !exactMatch;
  const controlsDisabled = isViewer || rosterLoading || !!rosterLoadError;
  const nextRoundNote = activeSession ? ' Changes apply from the next round.' : '';

  const toggle = (player: Player) => {
    const wasPlaying = !unavailablePlayerIds.has(player.id);
    toggleAvailability(player.id);
    setNotice(`${player.name} ${wasPlaying ? 'removed from' : 'added to'} this session.${nextRoundNote}`);
    if (tourStep === 4 && !wasPlaying) advanceTour();
  };

  const selectAll = (available: boolean) => {
    setAllAvailability(available);
    setNotice(available ? `Everyone is playing this session.${nextRoundNote}` : 'Nobody is selected. Tick the players who are here.');
    if (tourStep === 4 && available) advanceTour();
  };

  const startAdd = () => {
    setAddError(null);
    const cleanName = sanitiseText(trimmed);
    const nameError = validatePlayerName(cleanName);
    if (nameError) { setAddError(nameError); return; }
    setConfirmAddName(cleanName);
  };

  const confirmAdd = async () => {
    if (!confirmAddName || adding) return;
    const name = confirmAddName;
    if (players.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      setAddError('A player with that name already exists in this club.');
      setConfirmAddName(null);
      return;
    }
    setAdding(true);
    setAddError(null);
    try {
      await addPlayer(name, NEW_PLAYER_RATING);
      const storeError = useAppStore.getState().error;
      if (storeError) {
        setAddError(storeError);
        clearError();
        return;
      }
      setSearch('');
      setConfirmAddName(null);
      setNotice(`${name} added to the club and to this session.${nextRoundNote} Their rating starts at ${NEW_PLAYER_RATING.toFixed(1)} until you set it on the Players tab.`);
    } finally {
      setAdding(false);
    }
  };

  const renderRow = (player: Player, selected: boolean) => (
    <TouchableOpacity
      key={player.id}
      onPress={() => toggle(player)}
      disabled={controlsDisabled}
      style={[styles.row, selected ? themed.rowSelected : themed.rowIdle, controlsDisabled && styles.disabled]}
      accessibilityRole="checkbox"
      aria-checked={selected}
      accessibilityLabel={`Include ${player.name} in session`}
      accessibilityState={{ checked: selected, disabled: controlsDisabled }}
    >
      <View style={[styles.checkbox, selected ? themed.checkboxOn : themed.checkboxOff]}>
        {selected ? <Text style={styles.checkmark}>✓</Text> : null}
      </View>
      <Text style={[styles.rowName, selected ? themed.textStrong : themed.textMuted]} numberOfLines={1}>{player.name}</Text>
      <Text style={[styles.rowRating, themed.textMuted]}>{player.rating.toFixed(1)}</Text>
    </TouchableOpacity>
  );

  return (
    <View style={styles.container}>
      <View style={styles.summaryRow}>
        <Text style={[styles.summaryCount, themed.textStrong]} accessibilityLiveRegion="polite">
          {playingCount} playing this session
          <Text style={[styles.summaryOf, themed.textMuted]}> of {players.length}</Text>
        </Text>
        <Text style={[styles.summaryCourts, themed.primaryText]}>{courtsSummary(playingCount)}</Text>
      </View>

      {!isViewer ? (
        <View style={styles.actionRow}>
          {onOpenSports ? (
            <TouchableOpacity style={[styles.actionButton, themed.primaryButton]} onPress={onOpenSports} accessibilityRole="button">
              <Text style={styles.primaryButtonText}>Sync from OpenSports</Text>
            </TouchableOpacity>
          ) : null}
          <TourHighlight step={4}>
            <TouchableOpacity style={[styles.actionButton, themed.secondaryButton, controlsDisabled && styles.disabled]} disabled={controlsDisabled} onPress={() => selectAll(true)} accessibilityRole="button">
              <Text style={[styles.secondaryButtonText, themed.primaryText]}>Select all</Text>
            </TouchableOpacity>
          </TourHighlight>
          <TouchableOpacity style={[styles.actionButton, themed.secondaryButton, controlsDisabled && styles.disabled]} disabled={controlsDisabled} onPress={() => selectAll(false)} accessibilityRole="button">
            <Text style={[styles.secondaryButtonText, themed.primaryText]}>Clear all</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <TextInput
        style={[styles.search, themed.input]}
        value={search}
        onChangeText={(text) => { setSearch(text); setConfirmAddName(null); setAddError(null); }}
        placeholder="Find a player"
        placeholderTextColor={colors.mutedSubtle}
        accessibilityLabel="Find a player"
        editable={!adding}
        autoCorrect={false}
        maxLength={50}
      />

      {rosterLoading ? <Text style={[styles.statusText, themed.textMuted]}>Loading session players...</Text> : null}
      {rosterLoadError ? (
        <TouchableOpacity accessibilityRole="button" onPress={() => void refreshRoster()} style={[styles.banner, themed.errorBanner]}>
          <Text style={[styles.bannerText, themed.errorText]}>Could not load session players. Retry loading players.</Text>
        </TouchableOpacity>
      ) : null}
      {availabilitySavePending > 0 ? <Text style={[styles.statusText, themed.textMuted]} accessibilityLiveRegion="polite">Saving session players...</Text> : null}
      {availabilitySaveError ? (
        <View style={[styles.banner, themed.errorBanner]}>
          <Text style={[styles.bannerText, themed.errorText]}>Player changes have not been saved: {availabilitySaveError}</Text>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Retry saving session players"
            disabled={availabilitySavePending > 0}
            onPress={() => { void useAppStore.getState().saveAvailability().catch(() => {}); }}
          >
            <Text style={[styles.bannerLink, themed.errorText]}>Retry saving session players</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      {notice && !availabilitySaveError ? (
        <View style={[styles.banner, themed.noticeBanner]}>
          <Text style={[styles.bannerText, themed.primaryText]} accessibilityLiveRegion="polite">{notice}</Text>
        </View>
      ) : null}

      {canOfferAdd ? (
        <View style={[styles.addCard, themed.addCard]}>
          {confirmAddName ? (
            <>
              <Text style={[styles.addText, themed.textStrong]}>
                Add "{confirmAddName}" as a new club player and mark them as playing?
              </Text>
              <Text style={[styles.addHint, themed.textMuted]}>
                Their rating starts at {NEW_PLAYER_RATING.toFixed(1)} (provisional, not a DUPR rating). You can change it on the Players tab.
              </Text>
              <View style={styles.addButtons}>
                <TouchableOpacity style={[styles.actionButton, themed.primaryButton, adding && styles.disabled]} disabled={adding} onPress={() => void confirmAdd()} accessibilityRole="button">
                  {adding ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryButtonText}>Add and mark playing</Text>}
                </TouchableOpacity>
                <TouchableOpacity style={[styles.actionButton, themed.secondaryButton]} disabled={adding} onPress={() => setConfirmAddName(null)} accessibilityRole="button">
                  <Text style={[styles.secondaryButtonText, themed.primaryText]}>Cancel</Text>
                </TouchableOpacity>
              </View>
            </>
          ) : (
            <>
              <Text style={[styles.addText, themed.textMuted]}>
                {matches.length > 0
                  ? `Not one of the players above? New people usually arrive through OpenSports sync.`
                  : `Nobody called "${trimmed}" is on the club roster. New people usually arrive through OpenSports sync.`}
              </Text>
              <TouchableOpacity style={[styles.actionButton, themed.secondaryButton]} onPress={startAdd} accessibilityRole="button">
                <Text style={[styles.secondaryButtonText, themed.primaryText]}>+ Add new player "{trimmed}"</Text>
              </TouchableOpacity>
            </>
          )}
          {addError ? <Text style={[styles.addHint, themed.errorText]}>{addError}</Text> : null}
        </View>
      ) : null}

      {playing.length > 0 ? (
        <Text style={[styles.sectionTitle, themed.primaryText]}>Playing this session · {playing.length}</Text>
      ) : null}
      {playing.map((player) => renderRow(player, true))}

      {notPlaying.length > 0 ? (
        <Text style={[styles.sectionTitle, themed.textMuted]}>Not playing · {notPlaying.length}</Text>
      ) : null}
      {notPlaying.map((player) => renderRow(player, false))}

      {players.length === 0 && !rosterLoading ? (
        <Text style={[styles.statusText, themed.textMuted]}>
          No players in this club yet. Sync from OpenSports, or type a name above to add someone.
        </Text>
      ) : null}
    </View>
  );
}

function editorThemeStyles(colors: ThemeColors) {
  return StyleSheet.create({
    textStrong: { color: colors.textStrong },
    textMuted: { color: colors.muted },
    primaryText: { color: colors.primaryStrong },
    primaryButton: { backgroundColor: colors.primary, borderColor: colors.primary },
    secondaryButton: { backgroundColor: colors.surface, borderColor: colors.border },
    input: { backgroundColor: colors.input, borderColor: colors.border, color: colors.textStrong },
    rowSelected: { backgroundColor: colors.surface, borderColor: colors.primary },
    rowIdle: { backgroundColor: colors.surfaceAlt, borderColor: colors.border },
    checkboxOn: { backgroundColor: colors.primary, borderColor: colors.primary },
    checkboxOff: { backgroundColor: colors.input, borderColor: colors.mutedSubtle },
    noticeBanner: { backgroundColor: colors.primarySoft, borderColor: colors.primarySoft },
    errorBanner: { backgroundColor: colors.dangerSoft, borderColor: colors.danger },
    errorText: { color: colors.danger },
    addCard: { backgroundColor: colors.surface, borderColor: colors.mutedSubtle },
  });
}

const styles = StyleSheet.create({
  container: { gap: 8 },
  summaryRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', gap: 6 },
  summaryCount: { fontSize: 16, fontWeight: '800' },
  summaryOf: { fontSize: 14, fontWeight: '500' },
  summaryCourts: { fontSize: 14, fontWeight: '700' },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  actionButton: { minHeight: 44, paddingHorizontal: 14, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  primaryButtonText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  secondaryButtonText: { fontWeight: '700', fontSize: 14 },
  search: { minHeight: 44, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, fontSize: 15 },
  statusText: { fontSize: 13 },
  banner: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, gap: 4 },
  bannerText: { fontSize: 13, lineHeight: 18 },
  bannerLink: { fontSize: 13, fontWeight: '700', textDecorationLine: 'underline' },
  addCard: { borderWidth: 1, borderStyle: 'dashed', borderRadius: 12, padding: 12, gap: 8 },
  addText: { fontSize: 14, lineHeight: 20 },
  addHint: { fontSize: 13, lineHeight: 18 },
  addButtons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  sectionTitle: { marginTop: 8, fontSize: 12, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 50, paddingHorizontal: 12, paddingVertical: 6, borderWidth: 1, borderRadius: 12 },
  checkbox: { width: 24, height: 24, borderRadius: 7, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  checkmark: { color: '#fff', fontWeight: '900', fontSize: 14 },
  rowName: { flex: 1, fontSize: 15, fontWeight: '600' },
  rowRating: { fontSize: 13, fontWeight: '600' },
  disabled: { opacity: 0.5 },
});
