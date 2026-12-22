import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, TextInput, ActivityIndicator, Keyboard } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useAppStore, type OpenSportsSyncResult } from '@/store/useAppStore';
import { formatServerDateTime } from '@/utils/dates';
import { useTheme } from '@/theme/theme';
import { styles, moreThemeStyles } from './moreStyles';
import { MoreScreenSurface, MoreSubHeader } from './MoreShared';

// ---------------------------------------------------------------------------

type OpenSportsResult = {
  title: string | null;
  start: string | null;
  attendeeCount: number;
  waitlistCount: number;
  attendees: { name: string; firstName: string; lastName: string; userID: number | null }[];
};

export function OpenSportsView({ onBack }: { onBack: () => void }) {
  const {
    authUser,
    clubs,
    loadClubs,
    selectedClubId,
    selectClub,
    syncOpenSports,
  } = useAppStore();
  const navigation = useNavigation<any>();
  const { theme } = useTheme();
  const themed = moreThemeStyles(theme.colors);
  const [url, setUrl] = useState('');
  const [fetching, setFetching] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [event, setEvent] = useState<OpenSportsResult | null>(null);
  const [syncResult, setSyncResult] = useState<OpenSportsSyncResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clubSearch, setClubSearch] = useState('');
  const [createViewerAccounts, setCreateViewerAccounts] = useState(false);
  const [resetViewerPasswords, setResetViewerPasswords] = useState(false);
  const [loginMessageCopied, setLoginMessageCopied] = useState(false);
  const canChooseClub = authUser?.role === 'admin' || authUser?.role === 'superuser';
  const needsClubSelection = canChooseClub && selectedClubId === 'all';
  const currentClub = selectedClubId === 'all' ? null : clubs.find((club) => club.id === selectedClubId);

  useEffect(() => {
    if (canChooseClub) loadClubs().catch(() => {});
  }, [canChooseClub, loadClubs]);

  const handleFetch = async () => {
    const trimmed = url.trim();
    if (!trimmed) { setError('Please enter an OpenSports event URL.'); return; }
    setError(null); setSyncResult(null); setEvent(null); setFetching(true);
    try {
      const { api } = await import('@/lib/api');
      const data = await api.get<OpenSportsResult>(`/opensports/attendees?url=${encodeURIComponent(trimmed)}`);
      setEvent(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch event.');
    } finally {
      setFetching(false);
    }
  };

  const handleSync = async () => {
    if (!event) return;
    if (needsClubSelection) {
      setError('Choose a club before syncing. OpenSports attendees can only be added to one club at a time.');
      return;
    }
    setSyncing(true); setError(null); setSyncResult(null);
    try {
      const result = await syncOpenSports(event.attendees.map((a) => a.name), { createViewerAccounts, resetViewerPasswords });
      setSyncResult(result);
      setLoginMessageCopied(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setSyncing(false);
    }
  };

  const copyLoginMessage = async () => {
    const message = syncResult?.viewerAccounts?.message;
    if (!message) return;
    try {
      await navigator.clipboard.writeText(message);
      setLoginMessageCopied(true);
    } catch {
      setError('Could not copy the login message. Select and copy it manually from the box.');
    }
  };

  const pasteEventUrl = async () => {
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) {
        setError('Clipboard paste is not available here. Long-press the field and choose Paste.');
        return;
      }
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setError('Clipboard is empty.');
        return;
      }
      setUrl(text.trim());
      setError(null);
      setSyncResult(null);
      setEvent(null);
    } catch {
      setError('Could not read the clipboard. Long-press the field and choose Paste.');
    }
  };

  const formatDate = (iso: string | null) => {
    if (!iso) return null;
    return formatServerDateTime(iso, { weekday: 'short', day: 'numeric', month: 'short' });
  };

  return (
    <MoreScreenSurface>
      <MoreSubHeader title="OpenSports Sync" onBack={onBack} />

      <ScrollView contentContainerStyle={[styles.listContent, themed.listContent]} keyboardShouldPersistTaps="always">
        {error && <View style={styles.userErrorBox}><Text style={styles.userErrorText}>{error}</Text></View>}

        {canChooseClub && (
          <>
            <Text style={[styles.exportSectionLabel, themed.sectionLabel]}>Sync Destination</Text>
            <View style={[needsClubSelection && styles.osNeedsClubCard, { borderRadius: 8 }]}>
              <Text style={[styles.osSyncFooter, themed.mutedText, { marginBottom: 8 }]}>
                Attendees will be added to this club and marked available for games.
              </Text>
              <View style={[styles.clubSearchSelected, themed.selectedCard, { marginBottom: 8 }]}>
                <View style={styles.clubSearchSelectedText}>
                  <Text style={[styles.linkedPlayerSelectedLabel, themed.primaryText]}>Selected club</Text>
                  <Text style={[styles.linkedPlayerSelectedName, themed.menuItemTitle]}>
                    {currentClub?.name ?? 'Choose a club to continue'}
                  </Text>
                </View>
              </View>
              <TextInput
                style={[styles.userInput, themed.input, styles.clubSearchInput, { marginBottom: 8 }]}
                placeholder="Search clubs"
                placeholderTextColor={theme.colors.mutedSubtle}
                value={clubSearch}
                onChangeText={setClubSearch}
                autoCorrect={false}
                clearButtonMode="while-editing"
              />
              <View style={[styles.clubSearchResults, themed.card]}>
                {(() => {
                  const needle = clubSearch.trim().toLowerCase();
                  const filtered = (needle ? clubs.filter((c) => c.name.toLowerCase().includes(needle)) : clubs)
                    .slice()
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .slice(0, 12);
                  return (
                    <>
                      {filtered.map((club) => {
                        const active = selectedClubId === club.id;
                        return (
                          <TouchableOpacity
                            key={club.id}
                            style={[styles.clubSearchResultRow, active && styles.clubSearchResultRowActive, active && themed.selectedCard]}
                            onPress={() => {
                              Keyboard.dismiss();
                              selectClub(club.id);
                              setClubSearch('');
                              setError(null);
                              setSyncResult(null);
                            }}
                          >
                            <Text style={[styles.clubSearchResultName, themed.menuItemTitle, active && themed.primaryText]}>
                              {club.name}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                      {clubs.length > 0 && filtered.length === 0 && (
                        <Text style={[styles.clubSearchMoreHint, themed.menuItemSub]}>No clubs match that search.</Text>
                      )}
                      {filtered.length > 0 && clubs.length > filtered.length && (
                        <Text style={[styles.clubSearchMoreHint, themed.menuItemSub]}>
                          Showing {filtered.length} of {clubs.length}. Keep typing to narrow the list.
                        </Text>
                      )}
                    </>
                  );
                })()}
              </View>
            </View>
          </>
        )}

        <Text style={[styles.exportSectionLabel, themed.sectionLabel]}>Event URL</Text>
        <View style={styles.osUrlInputRow}>
          <TextInput
            style={[styles.userInput, themed.input, styles.osUrlInput]}
            placeholder="https://opensports.net/posts/..."
            placeholderTextColor={theme.colors.mutedSubtle}
            value={url}
            onChangeText={setUrl}
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect={false}
            contextMenuHidden={false}
            importantForAutofill="no"
            keyboardType="url"
            textContentType="none"
          />
          <TouchableOpacity
            style={[styles.accountSecondaryBtn, styles.osPasteButton]}
            onPress={pasteEventUrl}
          >
            <Text style={styles.accountSecondaryBtnText}>Paste</Text>
          </TouchableOpacity>
        </View>
        <TouchableOpacity
          style={[styles.userAddBtn, fetching && { opacity: 0.6 }]}
          onPress={handleFetch}
          disabled={fetching || syncing}
        >
          {fetching
            ? <ActivityIndicator color="#fff" />
            : <Text style={styles.userAddBtnText}>Fetch Attendees</Text>
          }
        </TouchableOpacity>

        {event && (
          <>
            <View style={[styles.osEventCard, themed.selectedCard]}>
              {event.title && <Text style={[styles.osEventTitle, themed.titleText]}>{event.title}</Text>}
              {event.start && <Text style={[styles.osEventDate, themed.mutedText]}>{formatDate(event.start)}</Text>}
              <Text style={[styles.osEventMeta, themed.primaryText]}>
                {event.attendeeCount} attending{event.waitlistCount > 0 ? ` · ${event.waitlistCount} on waitlist` : ''}
              </Text>
            </View>

            <Text style={[styles.exportSectionLabel, themed.sectionLabel, { marginTop: 16 }]}>Attendees</Text>
            {event.attendees.map((a, i) => (
              <View key={i} style={[styles.osAttendeeRow, themed.resultRow]}>
                <Text style={[styles.osAttendeeName, themed.menuItemTitle]}>{a.name}</Text>
              </View>
            ))}

            <TouchableOpacity
              style={[styles.userCard, themed.card, { marginTop: 12 }]}
              onPress={() => setCreateViewerAccounts(value => !value)}
              disabled={syncing}
            >
              <View style={styles.userRow}>
                <View style={[styles.toggleTrack, createViewerAccounts && styles.toggleTrackOn]}>
                  <View style={[styles.toggleThumb, createViewerAccounts && styles.toggleThumbOn]} />
                </View>
                <View style={styles.userRowInfo}>
                  <Text style={[styles.userRowName, themed.menuItemTitle]}>Create viewer logins</Text>
                  <Text style={[styles.menuItemSub, themed.menuItemSub]}>
                    Creates missing linked viewer accounts and a copyable username/password message.
                  </Text>
                </View>
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.userCard, themed.card, { marginTop: 8 }]}
              onPress={() => setResetViewerPasswords(value => !value)}
              disabled={syncing}
            >
              <View style={styles.userRow}>
                <View style={[styles.toggleTrack, resetViewerPasswords && styles.toggleTrackOn]}>
                  <View style={[styles.toggleThumb, resetViewerPasswords && styles.toggleThumbOn]} />
                </View>
                <View style={styles.userRowInfo}>
                  <Text style={[styles.userRowName, themed.menuItemTitle]}>Reset attendee passwords</Text>
                  <Text style={[styles.menuItemSub, themed.menuItemSub]}>
                    Resets existing linked viewer accounts for these attendees and includes the new passwords in the copyable message.
                  </Text>
                </View>
              </View>
            </TouchableOpacity>

            {!syncResult && (
              <TouchableOpacity
                style={[styles.userAddBtn, { marginTop: 16, backgroundColor: '#1565c0' }, (syncing || needsClubSelection) && { opacity: 0.6 }]}
                onPress={handleSync}
                disabled={syncing || fetching || needsClubSelection}
              >
                {syncing
                  ? <ActivityIndicator color="#fff" />
                  : <Text style={styles.userAddBtnText}>Sync to Club &amp; Set Available</Text>
                }
              </TouchableOpacity>
            )}
          </>
        )}

        {syncResult && (
          <View style={[styles.osSyncResult, themed.selectedCard]}>
            <Text style={[styles.osSyncResultTitle, themed.titleText]}>Sync Complete</Text>
            {syncResult.added.length > 0 && (
              <>
                <Text style={[styles.osSyncSection, themed.sectionLabel]}>Added to club ({syncResult.added.length})</Text>
                {syncResult.added.map((n, i) => <Text key={i} style={styles.osSyncAdded}>+ {n}</Text>)}
              </>
            )}
            {syncResult.matched.length > 0 && (
              <>
                <Text style={[styles.osSyncSection, themed.sectionLabel]}>Already in club ({syncResult.matched.length})</Text>
                {syncResult.matched.map((n, i) => <Text key={i} style={styles.osSyncMatched}>✓ {n}</Text>)}
              </>
            )}
            {syncResult.notFound.length > 0 && (
              <>
                <Text style={[styles.osSyncSection, themed.sectionLabel]}>Could not add ({syncResult.notFound.length})</Text>
                {syncResult.notFound.map((n, i) => <Text key={i} style={styles.osSyncNotFound}>✕ {n}</Text>)}
              </>
            )}
            <Text style={[styles.osSyncFooter, themed.mutedText]}>
              {syncResult.availableCount} player{syncResult.availableCount !== 1 ? 's' : ''} set to available · {syncResult.unavailableCount} set to unavailable.
              {'\n'}If the numbers look wrong, open the browser console (F12) for detailed sync logs.
            </Text>
            {syncResult.viewerAccounts && (
              <View style={[styles.accountStatusCard, themed.card, { marginTop: 12 }]}>
                <Text style={[styles.osSyncSection, themed.sectionLabel]}>Viewer logins</Text>
                <Text style={[styles.osSyncFooter, themed.mutedText, { marginTop: 0 }]}>
                  {syncResult.viewerAccounts.created} created
                  {syncResult.viewerAccounts.reset > 0 ? ` · ${syncResult.viewerAccounts.reset} reset` : ''}
                  {syncResult.viewerAccounts.skippedExisting > 0 ? ` · ${syncResult.viewerAccounts.skippedExisting} already linked` : ''}
                  {syncResult.viewerAccounts.skippedUnavailable > 0 ? ` · ${syncResult.viewerAccounts.skippedUnavailable} skipped` : ''}
                </Text>
                {syncResult.viewerAccounts.issues.map((issue, index) => (
                  <Text key={`${issue.playerName}-${index}`} style={styles.osSyncNotFound}>
                    {issue.playerName}: {issue.reason}
                  </Text>
                ))}
                {syncResult.viewerAccounts.message ? (
                  <>
                    <TextInput
                      style={[styles.userInput, themed.input, { minHeight: 160, textAlignVertical: 'top', marginTop: 8 }]}
                      value={syncResult.viewerAccounts.message}
                      onChangeText={() => undefined}
                      multiline
                      editable={false}
                    />
                    <TouchableOpacity style={styles.accountSecondaryBtn} onPress={copyLoginMessage}>
                      <Text style={styles.accountSecondaryBtnText}>{loginMessageCopied ? 'Copied' : 'Copy Login Message'}</Text>
                    </TouchableOpacity>
                  </>
                ) : null}
              </View>
            )}
            <TouchableOpacity
              style={[styles.userAddBtn, { marginTop: 14 }]}
              onPress={() => navigation.navigate('CreateGames')}
            >
              <Text style={styles.userAddBtnText}>Return to Guided Setup</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
    </MoreScreenSurface>
  );
}
