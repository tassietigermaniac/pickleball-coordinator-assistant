import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ActivityIndicator,
  Platform,
  Linking,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { ClubChooser, useNeedsClubChoice } from '@/components/ClubChooser';
import { TourHighlight } from '@/components/TourHighlight';
import { useAppStore } from '@/store/useAppStore';
import { validatePlayerName, validateRating, sanitiseText, pointWinPct } from '@/utils/validation';
import { componentChrome, isV2Colors, useTheme, type ThemeColors } from '@/theme/theme';

type PpaMembershipStatus = 'unknown' | 'current' | 'expired' | 'not_found';
type DuprStatus = 'unknown' | 'current' | 'not_found' | 'blocked';
type EditingState = {
  id: number;
  name: string;
  rating: string;
  ppaMembershipStatus: PpaMembershipStatus;
  ppaMemberNumber: string;
  duprStatus: DuprStatus;
  duprId: string;
  duprSingles: string;
  duprDoubles: string;
} | null;
type SortMode = 'alpha' | 'skill' | 'winpct' | 'recent';

const PPA_MEMBER_FINDER_URL = 'https://www.revolutionise.com.au/pickleballaus/member-finder/';
const DUPR_PLAYER_SEARCH_URL = 'https://dashboard.dupr.com/dashboard/browse/players';
const PPA_STATUS_OPTIONS: { value: PpaMembershipStatus; label: string; shortLabel: string }[] = [
  { value: 'current', label: 'Current', shortLabel: 'PPA current' },
  { value: 'expired', label: 'Expired', shortLabel: 'PPA expired' },
  { value: 'not_found', label: 'Not found', shortLabel: 'PPA not found' },
  { value: 'unknown', label: 'Unknown', shortLabel: 'PPA unknown' },
];

function ppaStatusOption(status: PpaMembershipStatus | null | undefined) {
  return PPA_STATUS_OPTIONS.find((option) => option.value === status) ?? PPA_STATUS_OPTIONS[PPA_STATUS_OPTIONS.length - 1];
}

function ppaFinderUrlForName(playerName: string) {
  const cleanName = playerName.trim().replace(/\s+/g, ' ');
  const parts = cleanName.split(' ').filter(Boolean);
  if (parts.length < 2) return PPA_MEMBER_FINDER_URL;
  const params = new URLSearchParams({
    firstname: parts[0],
    surname: parts[parts.length - 1],
  });
  return `${PPA_MEMBER_FINDER_URL}?${params.toString()}`;
}

function comparePlayersBySortMode(sortMode: SortMode, a: { name: string; rating: number; lastPlayedAt?: string | null; wins: number; losses: number }, b: { name: string; rating: number; lastPlayedAt?: string | null; wins: number; losses: number }) {
  if (sortMode === 'alpha') return a.name.localeCompare(b.name);
  if (sortMode === 'skill') return b.rating - a.rating || a.name.localeCompare(b.name);
  if (sortMode === 'recent') {
    // Players who have never played go to the bottom of their selected/unselected group.
    if (!a.lastPlayedAt && !b.lastPlayedAt) return a.name.localeCompare(b.name);
    if (!a.lastPlayedAt) return 1;
    if (!b.lastPlayedAt) return -1;
    return b.lastPlayedAt.localeCompare(a.lastPlayedAt) || a.name.localeCompare(b.name);
  }
  // winpct: players with no games go to the bottom of their selected/unselected group.
  const pctA = a.wins + a.losses > 0 ? a.wins / (a.wins + a.losses) : -1;
  const pctB = b.wins + b.losses > 0 ? b.wins / (b.wins + b.losses) : -1;
  return pctB - pctA || a.name.localeCompare(b.name);
}

export function PlayersScreen() {
  const {
    players, isLoading, error, loadPlayers, addPlayer, editPlayer,
    removePlayer, clearError,
    authUser, tourStep, advanceTour, createPlayerViewerAccount, checkPlayerPpaMembership, checkPlayerDupr,
  } = useAppStore();
  const navigation = useNavigation<any>();
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const isViewer = authUser?.role === 'viewer';
  const needsClubChoice = useNeedsClubChoice();
  const { theme } = useTheme();
  const colors = theme.colors;
  const themed = playerThemeStyles(colors);

  const [name, setName] = useState('');
  const [rating, setRating] = useState('5');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<EditingState>(null);
  const [search, setSearch] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('alpha');
  const [rosterLoading, setRosterLoading] = useState(false);
  const [rosterLoadError, setRosterLoadError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [viewerLoginMessage, setViewerLoginMessage] = useState<string | null>(null);
  const [viewerLoginCopied, setViewerLoginCopied] = useState(false);
  const [creatingViewerLoginId, setCreatingViewerLoginId] = useState<number | null>(null);
  const [checkingPpaPlayerId, setCheckingPpaPlayerId] = useState<number | null>(null);
  const [checkingDuprPlayerId, setCheckingDuprPlayerId] = useState<number | null>(null);
  const [ppaCheckMessage, setPpaCheckMessage] = useState<string | null>(null);
  const [duprCheckMessage, setDuprCheckMessage] = useState<string | null>(null);
  const trimmedSearch = search.trim();
  const visiblePlayers = useMemo(() => {
    const needle = trimmedSearch.toLowerCase();
    return players
      .filter((p) => p.name.toLowerCase().includes(needle))
      .slice()
      .sort((a, b) => comparePlayersBySortMode(sortMode, a, b));
  }, [players, sortMode, trimmedSearch]);

  const emptyTitle = trimmedSearch ? 'No players match that search.' : 'No players in this club yet.';
  const emptyDetail = trimmedSearch
    ? 'Clear the search field to see the full roster.'
    : isViewer
      ? 'A coordinator can add players for this club.'
      : 'Add players above or sync them from OpenSports. Choose who is playing on Games, in Session players.';

  const refreshRoster = useCallback(async () => {
    setFormError(null);
    setRosterLoadError(null);
    setRosterLoading(true);
    try {
      await loadPlayers();
    } catch (err) {
      setRosterLoadError(err instanceof Error ? err.message : String(err));
    } finally { setRosterLoading(false); }
  }, []);
  useFocusEffect(useCallback(() => { void refreshRoster(); }, [refreshRoster]));

  useEffect(() => {
    if (error) {
      // On native, use Alert; on web, show inline since window.alert can be unreliable
      if (Platform.OS !== 'web') {
        Alert.alert('Error', error, [{ text: 'OK', onPress: clearError }]);
      } else {
        setFormError(error);
        clearError();
      }
    }
  }, [error]);

  const handleAdd = async () => {
    if (adding) return;
    setFormError(null);
    const cleanName = sanitiseText(name);
    const nameError = validatePlayerName(cleanName);
    if (nameError) { setFormError(nameError); return; }

    const ratingNum = parseFloat(rating);
    const ratingError = validateRating(ratingNum);
    if (ratingError) { setFormError(ratingError); return; }

    // Client-side duplicate check
    const duplicate = players.some(
      (p) => p.name.toLowerCase() === cleanName.toLowerCase()
    );
    if (duplicate) { setFormError('A player with that name already exists in this club.'); return; }

    setAdding(true);
    try {
      await addPlayer(cleanName, ratingNum);
      setName('');
      setRating('5');
      if (tourStep === 3) advanceTour();
    } finally { setAdding(false); }
  };

  const handleEditSave = async () => {
    if (!editing) return;
    setEditError(null);

    const cleanName = sanitiseText(editing.name);
    const nameError = validatePlayerName(cleanName);
    if (nameError) { setEditError(nameError); return; }

    const ratingNum = parseFloat(editing.rating);
    const ratingError = validateRating(ratingNum);
    if (ratingError) { setEditError(ratingError); return; }

    // Client-side duplicate check (exclude current player)
    const duplicate = players.some(
      (p) => p.id !== editing.id && p.name.toLowerCase() === cleanName.toLowerCase()
    );
    if (duplicate) { setEditError('A player with that name already exists in this club.'); return; }

    const duprSingles = editing.duprSingles.trim() ? Number.parseFloat(editing.duprSingles) : null;
    const duprDoubles = editing.duprDoubles.trim() ? Number.parseFloat(editing.duprDoubles) : null;
    if ((duprSingles !== null && validateRating(duprSingles)) || (duprDoubles !== null && validateRating(duprDoubles))) {
      setEditError('DUPR ratings must be between 1 and 10.');
      return;
    }

    await editPlayer(
      editing.id,
      cleanName,
      ratingNum,
      editing.ppaMembershipStatus,
      sanitiseText(editing.ppaMemberNumber) || null,
      {
        duprStatus: editing.duprStatus,
        duprId: sanitiseText(editing.duprId) || null,
        duprSingles,
        duprDoubles,
      },
    );
    setEditing(null);
    setEditError(null);
  };

  const openPpaMemberFinder = async () => {
    try {
      await Linking.openURL(ppaFinderUrlForName(editing?.name ?? ''));
    } catch {
      setEditError('Could not open the PPA member finder.');
    }
  };

  const openDuprFinder = async () => {
    try {
      const url = new URL(DUPR_PLAYER_SEARCH_URL);
      const cleanName = editing?.name.trim();
      if (cleanName) url.searchParams.set('query', cleanName);
      await Linking.openURL(url.toString());
    } catch {
      setEditError('Could not open the DUPR player search.');
    }
  };

  const handleCheckPpaMembership = async () => {
    if (!editing) return;
    setEditError(null);
    setPpaCheckMessage(null);
    setCheckingPpaPlayerId(editing.id);
    try {
      const result = await checkPlayerPpaMembership(editing.id);
      if (result.status === 'blocked') {
        setEditError(result.message);
        return;
      }
      setEditing({
        ...editing,
        ppaMembershipStatus: result.status,
        ppaMemberNumber: result.memberNumber ?? '',
      });
      setPpaCheckMessage(result.message);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : String(err));
    } finally {
      setCheckingPpaPlayerId(null);
    }
  };

  const handleCheckDupr = async () => {
    if (!editing) return;
    setEditError(null);
    setDuprCheckMessage(null);
    setCheckingDuprPlayerId(editing.id);
    try {
      const result = await checkPlayerDupr(editing.id);
      setDuprCheckMessage(result.message);
      if (result.status === 'blocked') return;
      setEditing({
        ...editing,
        duprStatus: result.status,
        duprId: result.duprId ?? '',
        duprSingles: result.duprSingles == null ? '' : String(result.duprSingles),
        duprDoubles: result.duprDoubles == null ? '' : String(result.duprDoubles),
      });
    } catch (err) {
      setEditError(err instanceof Error ? err.message : String(err));
    } finally {
      setCheckingDuprPlayerId(null);
    }
  };

  const handleDelete = async (id: number) => {
    setConfirmDeleteId(null);
    await removePlayer(id);
    if (!useAppStore.getState().error) setEditing(null);
  };

  const handleCreateViewerLogin = async (playerId: number) => {
    setEditError(null);
    setViewerLoginMessage(null);
    setViewerLoginCopied(false);
    setCreatingViewerLoginId(playerId);
    try {
      const result = await createPlayerViewerAccount(playerId);
      setViewerLoginMessage(result.message);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingViewerLoginId(null);
    }
  };

  const copyViewerLoginMessage = async () => {
    if (!viewerLoginMessage || Platform.OS !== 'web') return;
    try {
      await navigator.clipboard.writeText(viewerLoginMessage);
      setViewerLoginCopied(true);
    } catch {
      setEditError('Could not copy the login message. Select and copy it manually from the box.');
    }
  };

  return (
    <View style={[styles.container, themed.container]}>
      <View style={[styles.pageHeader, themed.pageHeader]}>
        <Text style={[styles.pageEyebrow, themed.pageEyebrow]}>Squad</Text>
        <Text style={[styles.pageTitle, themed.pageTitle]}>Players</Text>
        <Text style={[styles.pageIntro, themed.mutedText]}>
          Your club roster: ratings, DUPR and logins.
        </Text>
        {!isViewer ? (
          <TouchableOpacity
            onPress={() => navigation.navigate('CreateGames', { openSessionPlayers: true })}
            accessibilityRole="button"
          >
            <Text style={[styles.pageIntro, themed.selectAllText]}>Choose who is playing this session in Games › Session players</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {!isViewer && needsClubChoice && (
        <ClubChooser purpose="add players" style={styles.clubChooser} />
      )}

      {!isViewer && !needsClubChoice && (
        <View>
          <View style={[styles.form, themed.form]}>
            <Text style={[styles.formTitle, themed.formTitle]}>Add a new player</Text>
            <View style={styles.formRow}>
              <View style={styles.nameField}>
                <Text style={[styles.fieldLabel, themed.mutedText]}>Name</Text>
                <TextInput
                  style={[styles.input, themed.input]}
                  placeholder="Player name"
                  accessibilityLabel="New player name"
                  editable={!adding}
                  placeholderTextColor={colors.mutedSubtle}
                  value={name}
                  onChangeText={(t) => { setName(t); setFormError(null); }}
                  onSubmitEditing={() => { void handleAdd(); }}
                  returnKeyType="done"
                  maxLength={50}
                />
              </View>
              <View style={styles.ratingField}>
                <Text style={[styles.fieldLabel, themed.mutedText]}>Rating (1–10)</Text>
                <TextInput
                  style={[styles.input, themed.input]}
                  placeholder="Rating"
                  accessibilityLabel="New player rating, 1 to 10"
                  editable={!adding}
                  value={rating}
                  onChangeText={(t) => { setRating(t); setFormError(null); }}
                  onSubmitEditing={() => { void handleAdd(); }}
                  placeholderTextColor={colors.mutedSubtle}
                  keyboardType="decimal-pad"
                  maxLength={4}
                />
              </View>
              <TourHighlight step={3}>
                <TouchableOpacity
                  style={[styles.addButton, themed.primaryButton, (isLoading || adding) && styles.addButtonDisabled]}
                  onPress={handleAdd}
                  disabled={isLoading || adding}
                  accessibilityRole="button"
                  accessibilityLabel="Add player"
                >
                  <Text style={styles.addButtonText}>{adding ? 'Adding…' : '+ Add player'}</Text>
                </TouchableOpacity>
              </TourHighlight>
            </View>
          </View>
          {formError != null && (
            <View style={[styles.formErrorBox, themed.formErrorBox]}>
              <Text style={[styles.formErrorText, themed.formErrorText]}>{formError}</Text>
            </View>
          )}
        </View>
      )}

      <View style={[styles.searchContainer, themed.searchContainer]}>
        <TextInput
          style={[styles.searchInput, themed.input]}
          placeholder="Search players..."
          placeholderTextColor={colors.mutedSubtle}
          value={search}
          onChangeText={setSearch}
          clearButtonMode="while-editing"
          autoCorrect={false}
        />
      </View>

      <View style={[styles.sortRow, themed.sortRow]}>
        <Text style={[styles.sortLabel, themed.mutedText]}>Sort:</Text>

        <TouchableOpacity
          style={[styles.sortButton, themed.sortButton, sortMode === 'alpha' && [styles.sortButtonActive, themed.sortButtonActive]]}
          onPress={() => setSortMode('alpha')}
        >
          <Text style={[styles.sortButtonText, themed.sortButtonText, sortMode === 'alpha' && styles.sortButtonTextActive]}>
            A–Z
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.sortButton, themed.sortButton, sortMode === 'skill' && [styles.sortButtonActive, themed.sortButtonActive]]}
          onPress={() => setSortMode('skill')}
        >
          <Text style={[styles.sortButtonText, themed.sortButtonText, sortMode === 'skill' && styles.sortButtonTextActive]}>
            Skill
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.sortButton, themed.sortButton, sortMode === 'winpct' && [styles.sortButtonActive, themed.sortButtonActive]]}
          onPress={() => setSortMode('winpct')}
        >
          <Text style={[styles.sortButtonText, themed.sortButtonText, sortMode === 'winpct' && styles.sortButtonTextActive]}>
            Win %
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.sortButton, themed.sortButton, sortMode === 'recent' && [styles.sortButtonActive, themed.sortButtonActive]]}
          onPress={() => setSortMode('recent')}
        >
          <Text style={[styles.sortButtonText, themed.sortButtonText, sortMode === 'recent' && styles.sortButtonTextActive]}>
            Recent
          </Text>
        </TouchableOpacity>
      </View>

      {rosterLoadError ? (
        <TouchableOpacity accessibilityRole="button" onPress={() => void refreshRoster()} style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
          <Text style={themed.selectAllText}>Could not load players. Retry loading players.</Text>
        </TouchableOpacity>
      ) : null}

      {isLoading ? (
        <ActivityIndicator style={styles.loader} />
      ) : (
        <FlatList
          data={visiblePlayers}
          keyExtractor={(p) => String(p.id)}
          renderItem={({ item }) => {
            const isEditing = !isViewer && editing?.id === item.id;

            if (isEditing) {
              return (
                <View>
                  <View style={[styles.editRow, themed.editRow]}>
                    <TextInput
                      style={[styles.input, themed.input, styles.editNameInput]}
                      value={editing!.name}
                      onChangeText={(t) => { setEditing({ ...editing!, name: t }); setEditError(null); }}
                      maxLength={50}
                      autoFocus
                    />
                    <TextInput
                      style={[styles.input, themed.input, styles.ratingInput]}
                      value={editing!.rating}
                      onChangeText={(t) => { setEditing({ ...editing!, rating: t }); setEditError(null); }}
                      keyboardType="decimal-pad"
                      maxLength={4}
                    />
                    <TouchableOpacity style={[styles.saveButton, themed.primaryButton]} onPress={handleEditSave}>
                      <Text style={styles.saveButtonText}>Save</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.cancelButton} onPress={() => { setEditing(null); setEditError(null); setViewerLoginMessage(null); setPpaCheckMessage(null); setDuprCheckMessage(null); }}>
                      <Text style={styles.cancelButtonText}>✕</Text>
                    </TouchableOpacity>
                  </View>
                  <View style={[styles.ppaEditPanel, themed.editRow]}>
                    <View style={styles.ppaEditHeader}>
                      <Text style={[styles.ppaEditTitle, themed.playerName]}>PPA membership</Text>
                      <View style={styles.ppaEditActions}>
                        <TouchableOpacity
                          style={[styles.finderButton, themed.selectAllButton, checkingPpaPlayerId === item.id && styles.disabledButton]}
                          onPress={handleCheckPpaMembership}
                          disabled={checkingPpaPlayerId === item.id}
                        >
                          {checkingPpaPlayerId === item.id
                            ? <ActivityIndicator color={colors.primary} />
                            : <Text style={[styles.finderButtonText, themed.selectAllText]}>Check by name</Text>
                          }
                        </TouchableOpacity>
                        <TouchableOpacity style={[styles.finderButton, themed.selectAllButton]} onPress={openPpaMemberFinder}>
                          <Text style={[styles.finderButtonText, themed.selectAllText]}>Open finder</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                    <View style={styles.ppaStatusRow}>
                      {PPA_STATUS_OPTIONS.map((option) => (
                        <TouchableOpacity
                          key={option.value}
                          style={[
                            styles.ppaStatusButton,
                            themed.sortButton,
                            editing!.ppaMembershipStatus === option.value && [styles.ppaStatusButtonActive, themed.sortButtonActive],
                          ]}
                          onPress={() => { setEditing({ ...editing!, ppaMembershipStatus: option.value }); setEditError(null); }}
                        >
                          <Text
                            style={[
                              styles.ppaStatusButtonText,
                              themed.sortButtonText,
                              editing!.ppaMembershipStatus === option.value && styles.sortButtonTextActive,
                            ]}
                          >
                            {option.label}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                    <TextInput
                      style={[styles.input, themed.input, styles.memberNumberInput]}
                      placeholder="PPA member number (optional)"
                      placeholderTextColor={colors.mutedSubtle}
                      value={editing!.ppaMemberNumber}
                      onChangeText={(t) => { setEditing({ ...editing!, ppaMemberNumber: t }); setEditError(null); }}
                      maxLength={80}
                    />
                    {ppaCheckMessage ? (
                      <Text style={[styles.ppaCheckMessage, themed.playerSub]}>{ppaCheckMessage}</Text>
                    ) : null}
                  </View>
                  <View style={[styles.ppaEditPanel, themed.editRow]}>
                    <View style={styles.ppaEditHeader}>
                      <Text style={[styles.ppaEditTitle, themed.playerName]}>DUPR rating</Text>
                      <View style={styles.ppaEditActions}>
                        <TouchableOpacity
                          style={[styles.finderButton, themed.selectAllButton, checkingDuprPlayerId === item.id && styles.disabledButton]}
                          onPress={handleCheckDupr}
                          disabled={checkingDuprPlayerId === item.id}
                        >
                          {checkingDuprPlayerId === item.id
                            ? <ActivityIndicator color={colors.primary} />
                            : <Text style={[styles.finderButtonText, themed.selectAllText]}>Check</Text>
                          }
                        </TouchableOpacity>
                        <TouchableOpacity style={[styles.finderButton, themed.selectAllButton]} onPress={openDuprFinder}>
                          <Text style={[styles.finderButtonText, themed.selectAllText]}>Open DUPR</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                    <View style={styles.duprInputRow}>
                      <TextInput
                        style={[styles.input, themed.input, styles.duprRatingInput]}
                        placeholder="Doubles"
                        placeholderTextColor={colors.mutedSubtle}
                        value={editing!.duprDoubles}
                        onChangeText={(t) => { setEditing({ ...editing!, duprDoubles: t, duprStatus: t.trim() ? 'current' : editing!.duprStatus }); setEditError(null); }}
                        keyboardType="decimal-pad"
                        maxLength={5}
                      />
                      <TextInput
                        style={[styles.input, themed.input, styles.duprRatingInput]}
                        placeholder="Singles"
                        placeholderTextColor={colors.mutedSubtle}
                        value={editing!.duprSingles}
                        onChangeText={(t) => { setEditing({ ...editing!, duprSingles: t, duprStatus: t.trim() ? 'current' : editing!.duprStatus }); setEditError(null); }}
                        keyboardType="decimal-pad"
                        maxLength={5}
                      />
                    </View>
                    <TextInput
                      style={[styles.input, themed.input, styles.memberNumberInput]}
                      placeholder="DUPR ID (optional)"
                      placeholderTextColor={colors.mutedSubtle}
                      value={editing!.duprId}
                      onChangeText={(t) => { setEditing({ ...editing!, duprId: t }); setEditError(null); }}
                      maxLength={80}
                    />
                    {duprCheckMessage ? (
                      <Text style={[styles.ppaCheckMessage, themed.playerSub]}>{duprCheckMessage}</Text>
                    ) : null}
                  </View>
                  <View style={[styles.viewerLoginPanel, themed.editRow]}>
                    <TouchableOpacity
                      style={[styles.createLoginButton, themed.selectAllButton, creatingViewerLoginId === item.id && styles.disabledButton]}
                      onPress={() => handleCreateViewerLogin(item.id)}
                      disabled={creatingViewerLoginId === item.id}
                    >
                      {creatingViewerLoginId === item.id
                        ? <ActivityIndicator color={colors.primary} />
                        : <Text style={[styles.createLoginButtonText, themed.selectAllText]}>Create Viewer Login</Text>
                      }
                    </TouchableOpacity>
                    {viewerLoginMessage && (
                      <>
                        <TextInput
                          style={[styles.loginMessageInput, themed.input]}
                          value={viewerLoginMessage}
                          onChangeText={() => undefined}
                          multiline
                          editable={false}
                        />
                        {Platform.OS === 'web' && (
                          <TouchableOpacity style={[styles.createLoginButton, themed.selectAllButton]} onPress={copyViewerLoginMessage}>
                            <Text style={[styles.createLoginButtonText, themed.selectAllText]}>
                              {viewerLoginCopied ? 'Copied' : 'Copy Login Message'}
                            </Text>
                          </TouchableOpacity>
                        )}
                      </>
                    )}
                  </View>
                  <View style={[styles.viewerLoginPanel, themed.editRow]}>
                    {confirmDeleteId === item.id ? (
                      <View style={[styles.formErrorBox, themed.formErrorBox, styles.deleteConfirmBox]}>
                        <Text style={[styles.formErrorText, themed.formErrorText]}>
                          Delete {item.name} from the club? This cannot be undone. Players with recorded matches cannot be deleted.
                        </Text>
                        <View style={styles.deleteConfirmButtons}>
                          <TouchableOpacity
                            style={styles.deleteConfirmButton}
                            onPress={() => void handleDelete(item.id)}
                            accessibilityRole="button"
                            accessibilityLabel={`Confirm delete ${item.name}`}
                          >
                            <Text style={styles.deleteConfirmButtonText}>Delete</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[styles.deleteCancelButton, themed.selectAllButton]}
                            onPress={() => setConfirmDeleteId(null)}
                            accessibilityRole="button"
                          >
                            <Text style={[styles.createLoginButtonText, themed.selectAllText]}>Cancel</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    ) : (
                      <TouchableOpacity
                        style={[styles.createLoginButton, themed.selectAllButton]}
                        onPress={() => setConfirmDeleteId(item.id)}
                        accessibilityRole="button"
                        accessibilityLabel={`Delete ${item.name}`}
                      >
                        <Text style={[styles.createLoginButtonText, styles.deleteText]}>Delete player</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                  {editError != null && (
                    <View style={[styles.formErrorBox, themed.formErrorBox]}>
                      <Text style={[styles.formErrorText, themed.formErrorText]}>{editError}</Text>
                    </View>
                  )}
                </View>
              );
            }

            const ppaOption = ppaStatusOption(item.ppaMembershipStatus);
            return (
              <View style={[styles.row, themed.row]}>
                <View style={styles.rowTouchable}>
                  <View style={styles.rowInfo}>
                    <View style={styles.nameLine}>
                      <Text style={[styles.playerName, themed.playerName]}>
                        {item.name}
                      </Text>
                      <View
                        style={[
                          styles.ppaBadge,
                          themed.ppaBadge,
                          ppaOption.value === 'current' && styles.ppaBadge_current,
                          ppaOption.value === 'expired' && styles.ppaBadge_expired,
                          ppaOption.value === 'not_found' && styles.ppaBadge_not_found,
                          ppaOption.value === 'unknown' && styles.ppaBadge_unknown,
                        ]}
                      >
                        <Text style={[styles.ppaBadgeText, themed.ppaBadgeText]}>{ppaOption.shortLabel}</Text>
                      </View>
                    </View>
                    <Text style={[styles.playerSub, themed.playerSub]}>
                      Rating: {item.rating.toFixed(1)} · W {item.wins} / L {item.losses}
                    </Text>
                    <Text style={[styles.playerSub, themed.playerSub]}>
                      DUPR: {item.duprDoubles != null ? item.duprDoubles.toFixed(2) : item.duprSingles != null ? `${item.duprSingles.toFixed(2)} singles` : 'unknown'}
                    </Text>
                    <Text style={[styles.playerSub, themed.playerSub]}>
                      Pts: {item.pointsWon}W / {item.pointsLost}L · Pt Win: {pointWinPct(item.pointsWon, item.pointsLost)}
                    </Text>
                  </View>
                </View>
                {!isViewer && (
                  <>
                    <TouchableOpacity
                      onPress={() => {
                        setConfirmDeleteId(null);
                        setEditing({
                          id: item.id,
                          name: item.name,
                          rating: String(item.rating),
                          ppaMembershipStatus: item.ppaMembershipStatus ?? 'unknown',
                          ppaMemberNumber: item.ppaMemberNumber ?? '',
                          duprStatus: item.duprStatus ?? 'unknown',
                          duprId: item.duprId ?? '',
                          duprSingles: item.duprSingles == null ? '' : String(item.duprSingles),
                          duprDoubles: item.duprDoubles == null ? '' : String(item.duprDoubles),
                        });
                        setViewerLoginMessage(null);
                        setViewerLoginCopied(false);
                        setPpaCheckMessage(null);
                        setDuprCheckMessage(null);
                      }}
                      style={styles.iconButton}
                      accessibilityRole="button"
                      accessibilityLabel={`Edit ${item.name}`}
                    >
                      <Text style={styles.editText}>✎</Text>
                    </TouchableOpacity>
                  </>
                )}
              </View>
            );
          }}
          ListEmptyComponent={(
            <View style={[styles.emptyCard, themed.emptyCard]}>
              <Text style={[styles.emptyTitle, themed.playerName]}>{emptyTitle}</Text>
              <Text style={[styles.emptyDetail, themed.mutedText]}>{emptyDetail}</Text>
            </View>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },
  pageHeader: {
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 14,
  },
  pageEyebrow: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.7,
    textTransform: 'uppercase',
    marginBottom: 6,
  },
  pageTitle: {
    fontSize: 28,
    fontWeight: '900',
    marginBottom: 8,
  },
  pageIntro: {
    fontSize: 14,
    lineHeight: 21,
  },
  form: {
    padding: 14,
    marginHorizontal: 18,
    marginBottom: 12,
    gap: 8,
    borderBottomWidth: 1,
    borderColor: '#eee',
    borderRadius: 16,
  },
  input: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
  },
  ratingInput: { flex: 0, width: 80 },
  clubChooser: { marginHorizontal: 18 },
  formTitle: { fontSize: 16, fontWeight: '800' },
  // Keep the name, rating and button together so Add sits right beside the
  // name box even on very wide screens; wraps onto a new line on phones.
  formRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-end',
    gap: 10,
    maxWidth: 640,
  },
  nameField: { flexGrow: 1, flexBasis: 220, maxWidth: 360, gap: 4 },
  ratingField: { width: 110, gap: 4 },
  fieldLabel: { fontSize: 12, fontWeight: '600' },
  addButton: {
    backgroundColor: '#2e7d32',
    borderRadius: 8,
    paddingHorizontal: 18,
    minHeight: 40,
    justifyContent: 'center',
  },
  addButtonDisabled: { opacity: 0.6 },
  addButtonText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  loader: { marginTop: 40 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    marginHorizontal: 18,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#f0f0f0',
    borderRadius: 16,
  },
  editRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginHorizontal: 18,
    marginBottom: 10,
    gap: 6,
    borderWidth: 1,
    borderColor: '#f0f0f0',
    backgroundColor: '#f9fff9',
    borderRadius: 16,
  },
  editNameInput: { flex: 1 },
  rowInfo: { flex: 1 },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  playerName: { fontSize: 16, fontWeight: '600' },
  ppaBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  ppaBadge_current: { backgroundColor: '#e8f5e9', borderColor: '#2e7d32' },
  ppaBadge_expired: { backgroundColor: '#fff3e0', borderColor: '#ef6c00' },
  ppaBadge_not_found: { backgroundColor: '#ffebee', borderColor: '#c62828' },
  ppaBadge_unknown: { backgroundColor: '#f5f5f5', borderColor: '#bdbdbd' },
  ppaBadgeText: { fontSize: 11, fontWeight: '800', color: '#333' },
  playerSub: { fontSize: 12, color: '#777', marginTop: 2 },
  deleteConfirmBox: { gap: 8 },
  deleteConfirmButtons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  deleteConfirmButton: { backgroundColor: '#c62828', borderRadius: 8, paddingHorizontal: 14, paddingVertical: 10 },
  deleteConfirmButtonText: { color: '#fff', fontWeight: '700' },
  deleteCancelButton: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 10, alignItems: 'center', justifyContent: 'center' },
  rowUnavailable: { backgroundColor: '#fafafa' },
  textUnavailable: { color: '#bbb' },
  rowTouchable: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  checkbox: { paddingRight: 10, justifyContent: 'center' },
  checkboxBox: {
    width: 22,
    height: 22,
    borderRadius: 4,
    borderWidth: 2,
    borderColor: '#bbb',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#fff',
  },
  checkboxChecked: { backgroundColor: '#2e7d32', borderColor: '#2e7d32' },
  checkmark: { color: '#fff', fontSize: 13, fontWeight: '700' },
  iconButton: { paddingLeft: 12 },
  editText: { fontSize: 18, color: '#1565c0' },
  deleteText: { fontSize: 18, color: '#c62828' },
  saveButton: {
    backgroundColor: '#2e7d32',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  saveButtonText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  cancelButton: {
    paddingHorizontal: 4,
  },
  cancelButtonText: { fontSize: 18, color: '#c62828' },
  viewerLoginPanel: {
    marginHorizontal: 18,
    marginBottom: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 8,
  },
  ppaEditPanel: {
    marginHorizontal: 18,
    marginBottom: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  ppaEditHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  ppaEditActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 },
  ppaEditTitle: { fontSize: 14, fontWeight: '800' },
  finderButton: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  finderButtonText: { fontSize: 12, fontWeight: '700' },
  ppaStatusRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  ppaStatusButton: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  ppaStatusButtonActive: { backgroundColor: '#2e7d32', borderColor: '#2e7d32' },
  ppaStatusButtonText: { fontSize: 12, fontWeight: '700' },
  duprInputRow: { flexDirection: 'row', gap: 8 },
  duprRatingInput: { flex: 1 },
  memberNumberInput: { flex: 0 },
  ppaCheckMessage: { fontSize: 12, fontWeight: '600' },
  createLoginButton: {
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  createLoginButtonText: { fontSize: 13, fontWeight: '700' },
  loginMessageInput: {
    minHeight: 130,
    textAlignVertical: 'top',
    flex: 0,
  },
  disabledButton: { opacity: 0.6 },
  searchContainer: {
    paddingHorizontal: 18,
    paddingBottom: 12,
  },
  searchInput: {
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
    backgroundColor: '#fafafa',
  },
  empty: { textAlign: 'center', color: '#999', marginTop: 40 },
  emptyCard: {
    borderWidth: 1,
    borderColor: '#e0e0e0',
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 18,
    marginHorizontal: 18,
    marginTop: 16,
    backgroundColor: '#fff',
    gap: 6,
  },
  emptyTitle: { fontSize: 16, fontWeight: '800', textAlign: 'center' },
  emptyDetail: { fontSize: 13, lineHeight: 19, textAlign: 'center' },
  formErrorBox: {
    backgroundColor: '#ffebee',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderColor: '#ffcdd2',
  },
  formErrorText: { color: '#c62828', fontSize: 13 },
  sortRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingBottom: 14,
    gap: 6,
    flexWrap: 'wrap',
  },
  sortLabel: { fontSize: 13, color: '#888', marginRight: 2 },
  sortButton: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#ccc',
    backgroundColor: '#fff',
  },
  sortButtonActive: { backgroundColor: '#2e7d32', borderColor: '#2e7d32' },
  sortButtonText: { fontSize: 13, fontWeight: '600', color: '#555' },
  sortButtonTextActive: { color: '#fff' },
  sortSpacer: { flex: 1 },
  selectAllButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#2e7d32',
  },
  selectAllText: { fontSize: 13, fontWeight: '600', color: '#2e7d32' },
});

function playerThemeStyles(colors: ThemeColors) {
  const chrome = componentChrome(colors);
  const isV2 = isV2Colors(colors);
  return StyleSheet.create({
    container: { backgroundColor: colors.background },
    form: { borderColor: colors.border, ...(isV2 ? chrome.card : {}) },
    formTitle: { color: colors.textStrong },
    pageHeader: { backgroundColor: colors.background },
    pageEyebrow: { color: colors.primary },
    pageTitle: { color: colors.textStrong },
    searchContainer: { backgroundColor: colors.background },
    sortRow: { backgroundColor: colors.background },
    input: {
      backgroundColor: colors.input,
      borderColor: colors.border,
      color: colors.text,
      ...(isV2 ? chrome.input : {}),
    },
    primaryButton: { backgroundColor: colors.primary, ...(isV2 ? chrome.button : {}) },
    formErrorBox: {
      backgroundColor: colors.dangerSoft,
      borderColor: colors.danger,
    },
    formErrorText: { color: colors.danger },
    mutedText: { color: colors.muted },
    emptyCard: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      ...(isV2 ? chrome.card : {}),
    },
    sortButton: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      ...(isV2 ? chrome.softCard : {}),
    },
    sortButtonActive: {
      backgroundColor: isV2 ? colors.accent : colors.primary,
      borderColor: isV2 ? colors.border : colors.primary,
      ...(isV2 ? chrome.button : {}),
    },
    sortButtonText: { color: colors.text },
    selectAllButton: { borderColor: colors.primary },
    selectAllText: { color: colors.primary },
    editRow: {
      backgroundColor: colors.surfaceAlt,
      borderColor: colors.border,
      ...(isV2 ? chrome.card : {}),
    },
    row: { borderColor: colors.border, ...(isV2 ? chrome.card : {}) },
    rowUnavailable: { backgroundColor: colors.surfaceAlt },
    textUnavailable: { color: colors.mutedSubtle },
    playerName: { color: colors.textStrong },
    playerSub: { color: colors.muted },
    ppaBadge: { borderWidth: 1, borderColor: colors.border },
    ppaBadgeText: { color: colors.text },
    checkboxBox: {
      backgroundColor: colors.input,
      borderColor: colors.border,
      ...(isV2 ? chrome.softCard : {}),
    },
    checkboxChecked: {
      backgroundColor: colors.primary,
      borderColor: isV2 ? colors.border : colors.primary,
    },
  });
}
