import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, TouchableOpacity, View, type StyleProp, type ViewStyle } from 'react-native';
import { useAppStore } from '@/store/useAppStore';
import { componentChrome, isV2Colors, useTheme, type ThemeColors } from '@/theme/theme';

/** Above this many clubs, show the user's own clubs plus a search box instead of every club. */
const MAX_PILLS = 8;

type Props = {
  /** What the user is trying to do, e.g. "generate games". Shown in the prompt. */
  purpose: string;
  /** Extra container style, e.g. side margins to line up with the screen's other cards. */
  style?: StyleProp<ViewStyle>;
};

/** True when an admin is looking at "All Clubs", where nothing can be added or generated. */
export function useNeedsClubChoice(): boolean {
  const authUser = useAppStore((s) => s.authUser);
  const selectedClubId = useAppStore((s) => s.selectedClubId);
  const isAdmin = authUser?.role === 'admin' || authUser?.role === 'superuser';
  return isAdmin && selectedClubId === 'all';
}

/**
 * Prominent "pick your club" card with one button per club. Renders nothing
 * unless an admin is viewing All Clubs, so screens can drop it in unconditionally.
 */
export function ClubChooser({ purpose, style }: Props) {
  const clubs = useAppStore((s) => s.clubs);
  const authUser = useAppStore((s) => s.authUser);
  const loadClubs = useAppStore((s) => s.loadClubs);
  const selectClub = useAppStore((s) => s.selectClub);
  const loadPlayers = useAppStore((s) => s.loadPlayers);
  const loadSessions = useAppStore((s) => s.loadSessions);
  const loadLiveAvailability = useAppStore((s) => s.loadLiveAvailability);
  const needsChoice = useNeedsClubChoice();
  const { theme } = useTheme();
  const themed = useMemo(() => chooserThemeStyles(theme.colors), [theme.colors]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const manyClubs = clubs.length > MAX_PILLS;
  const trimmedQuery = query.trim().toLowerCase();
  const shownClubs = useMemo(() => {
    if (!manyClubs) return clubs;
    if (trimmedQuery) {
      return clubs.filter((club) => club.name.toLowerCase().includes(trimmedQuery)).slice(0, MAX_PILLS);
    }
    // No search yet: offer the clubs this user belongs to.
    const mine = new Set<number>([...(authUser?.clubIds ?? []), ...(authUser?.clubId != null ? [authUser.clubId] : [])]);
    return clubs.filter((club) => mine.has(club.id)).slice(0, MAX_PILLS);
  }, [clubs, manyClubs, trimmedQuery, authUser?.clubIds, authUser?.clubId]);
  const matchCount = manyClubs && trimmedQuery
    ? clubs.filter((club) => club.name.toLowerCase().includes(trimmedQuery)).length
    : 0;

  // Fetch the club list once when the card first needs it. Loading state is
  // cleared whenever the request settles, even though the club list arriving
  // changes this effect's inputs (an earlier version cancelled itself here
  // and left the spinner running forever).
  const mountedRef = useRef(true);
  const requestedRef = useRef(false);
  useEffect(() => () => { mountedRef.current = false; }, []);
  useEffect(() => {
    if (!needsChoice || clubs.length > 0 || requestedRef.current) return;
    requestedRef.current = true;
    setLoading(true);
    loadClubs()
      .catch((err) => { if (mountedRef.current) setError(err instanceof Error ? err.message : String(err)); })
      .finally(() => { if (mountedRef.current) setLoading(false); });
  }, [needsChoice, clubs.length, loadClubs]);

  const choose = async (clubId: number) => {
    setError(null);
    selectClub(clubId);
    // selectClub clears the roster and sessions; reload them for the new club
    // so the current screen fills in without needing another tab visit.
    try {
      await Promise.all([loadPlayers(), loadSessions()]);
      await loadLiveAvailability();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  if (!needsChoice) return null;

  return (
    <View style={[styles.card, themed.card, style]} accessibilityRole="summary" testID="club-chooser">
      <Text style={[styles.title, themed.title]}>Which club are you running?</Text>
      <Text style={[styles.body, themed.body]}>
        You are viewing All Clubs. Pick a club to {purpose}.
      </Text>
      {error ? <Text style={[styles.body, themed.error]}>{error}</Text> : null}
      {loading && clubs.length === 0 ? (
        <ActivityIndicator style={styles.loader} color={theme.colors.primary} />
      ) : clubs.length === 0 ? (
        <Text style={[styles.body, themed.body]}>No clubs yet. Add one in More › Manage Clubs.</Text>
      ) : (
        <>
          {manyClubs ? (
            <TextInput
              style={[styles.search, themed.search]}
              placeholder={`Search ${clubs.length} clubs…`}
              placeholderTextColor={theme.colors.mutedSubtle}
              accessibilityLabel="Search clubs"
              value={query}
              onChangeText={setQuery}
              autoCorrect={false}
            />
          ) : null}
          {manyClubs && !trimmedQuery && shownClubs.length > 0 ? (
            <Text style={[styles.hint, themed.body]}>Your clubs:</Text>
          ) : null}
          {shownClubs.length > 0 ? (
            <View style={styles.pillRow}>
              {shownClubs.map((club) => (
                <TouchableOpacity
                  key={club.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Choose ${club.name}`}
                  style={[styles.pill, themed.pill]}
                  onPress={() => { void choose(club.id); }}
                >
                  <Text style={[styles.pillText, themed.pillText]}>{club.name}</Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : manyClubs && trimmedQuery ? (
            <Text style={[styles.hint, themed.body]}>No clubs match “{query.trim()}”.</Text>
          ) : null}
          {matchCount > shownClubs.length ? (
            <Text style={[styles.hint, themed.body]}>
              Showing {shownClubs.length} of {matchCount} matches. Keep typing to narrow it down.
            </Text>
          ) : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 2,
    borderRadius: 12,
    padding: 16,
    marginVertical: 10,
    gap: 6,
  },
  title: { fontSize: 18, fontWeight: '800' },
  body: { fontSize: 14, lineHeight: 20 },
  loader: { marginTop: 8, alignSelf: 'flex-start' },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 8 },
  pill: {
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 10,
    minHeight: 44,
    justifyContent: 'center',
  },
  pillText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  search: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    marginTop: 8,
    maxWidth: 420,
  },
  hint: { fontSize: 13, marginTop: 6 },
});

function chooserThemeStyles(colors: ThemeColors) {
  const isV2 = isV2Colors(colors);
  const chrome = componentChrome(colors);
  return StyleSheet.create({
    card: {
      ...(isV2 ? chrome.card : {}),
      backgroundColor: colors.warningSoft,
      borderColor: colors.warning,
    },
    title: { color: colors.textStrong },
    body: { color: colors.text },
    error: { color: colors.danger },
    pill: { backgroundColor: colors.primary, ...(isV2 ? chrome.pill : {}) },
    pillText: {},
    search: {
      ...(isV2 ? chrome.input : {}),
      backgroundColor: colors.input,
      borderColor: colors.border,
      color: colors.text,
    },
  });
}
