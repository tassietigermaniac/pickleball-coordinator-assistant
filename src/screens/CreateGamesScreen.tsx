import React from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { useAppStore, type GameType } from '@/store/useAppStore';
import { TourHighlight } from '@/components/TourHighlight';
import { SessionPlayersEditor } from '@/components/SessionPlayersEditor';
import { ClubChooser, useNeedsClubChoice } from '@/components/ClubChooser';
import { formatServerDate } from '@/utils/dates';
import { componentChrome, isV2Colors, useTheme, type ThemeColors } from '@/theme/theme';
import {
  avoidRepeatSitOuts,
  generateSkillMatchups,
  generateVarietyMatchups,
  generateDevelopmentMixMatchups,
  buildFreqMap,
  buildPartnerFreqMap,
  buildRecentOpponentFreqMap,
  buildRecentPartnerFreqMap,
} from '@/utils/matchups';
import { getSessionOpponentFrequencies, type GeneratedMatchupConfig } from '@/db/database';

type WizardStyle = 'skill' | 'development' | 'variety' | 'rating' | 'kotc';

export function CreateGamesScreen() {
  const navigation = useNavigation<any>();
  const {
    players, activeSession, generatedCourts, sessions, authUser, unavailablePlayerIds,
    sitOutCounts, resolveLastSitOutIds, createSession, activateSession,
    setMatchupMode, setMatchupIsRanked, setGeneratedCourts, resetRound,
  } = useAppStore();
  const { theme } = useTheme();
  const themed = createGamesThemeStyles(theme.colors);
  const isViewer = authUser?.role === 'viewer';
  // On All Clubs the counts would add up every club's roster, which isn't useful here.
  const needsClubChoice = useNeedsClubChoice();
  const [wizardOpen, setWizardOpen] = React.useState(false);
  const [step, setStep] = React.useState(1);
  const [gameStyle, setGameStyle] = React.useState<WizardStyle>('skill');
  const [courtCount, setCourtCount] = React.useState('');
  const [ranked, setRanked] = React.useState(true);
  const availablePlayers = players.filter((p) => !unavailablePlayerIds.has(p.id));
  const canSyncOpenSports = authUser?.role === 'admin' || authUser?.role === 'superuser' || authUser?.role === 'coordinator';
  const currentCourts = generatedCourts
    ? new Set(generatedCourts.map((court) => court.courtNumber)).size
    : 0;
  const maxCourts = Math.floor(availablePlayers.length / 4);
  const recentSessions = sessions.slice(0, 2);

  const buildGeneratedConfig = (mode: 'skill' | 'variety' | 'development', courtTotal: number): GeneratedMatchupConfig => ({
    mode,
    availablePlayerIds: availablePlayers.map((player) => player.id).sort((a, b) => a - b),
    courtCount: courtTotal,
    developmentSkillGap: mode === 'development' ? 3 : null,
    developmentBalanceMode: mode === 'development' ? 'balanced' : null,
    ratingSitOutMode: null,
    ratingManualSitOutIds: null,
    fixedPairIds: null,
    intercourtGroupingMode: null,
    intercourtGroupSize: null,
  });

  const startWizard = () => {
    setWizardOpen(true);
    setStep(1);
  };

  const route = useRoute<any>();
  useFocusEffect(React.useCallback(() => {
    if (!route.params?.openSessionPlayers) return;
    navigation.setParams({ openSessionPlayers: undefined });
    if (!isViewer) startWizard();
  }, [route.params?.openSessionPlayers, isViewer]));

  const finishWizard = async () => {
    let sessionId = activeSession?.id ?? null;
    if (!activeSession) {
      const newId = await createSession();
      if (newId != null) {
        await activateSession(newId);
        sessionId = newId;
      }
    }
    setMatchupMode(gameStyle as GameType);
    setMatchupIsRanked(ranked);

    const maxCourtsAllowed = Math.floor(availablePlayers.length / 4);
    const parsedCount = courtCount.trim() ? parseInt(courtCount.trim(), 10) : undefined;
    const numCourts = parsedCount != null && parsedCount > 0
      ? Math.min(parsedCount, maxCourtsAllowed)
      : undefined;

    if (gameStyle === 'skill' || gameStyle === 'variety' || gameStyle === 'development') {
      let result;
      let lastSitOutIds: number[] = [];
      try { lastSitOutIds = await resolveLastSitOutIds(sessionId); } catch { /* ignore */ }
      const sitOutOrder = avoidRepeatSitOuts(sitOutCounts, lastSitOutIds);
      if (gameStyle === 'variety') {
        let freqMap = new Map<string, number>();
        let partnerFreqMap = new Map<string, number>();
        let recentPartnerFreqMap = new Map<string, number>();
        let recentOpponentFreqMap = new Map<string, number>();
        if (sessionId) {
          try {
            const frequencies = await getSessionOpponentFrequencies(sessionId);
            freqMap = buildFreqMap(frequencies);
            partnerFreqMap = buildPartnerFreqMap(frequencies);
            recentPartnerFreqMap = buildRecentPartnerFreqMap(frequencies);
            recentOpponentFreqMap = buildRecentOpponentFreqMap(frequencies);
          } catch { /* ignore */ }
        }
        result = generateVarietyMatchups(availablePlayers, sitOutOrder, freqMap, numCourts, partnerFreqMap, recentPartnerFreqMap, recentOpponentFreqMap);
      } else if (gameStyle === 'development') {
        result = generateDevelopmentMixMatchups(availablePlayers, sitOutOrder, 3, 'balanced', numCourts);
      } else {
        result = generateSkillMatchups(availablePlayers, sitOutOrder, numCourts);
      }
      resetRound();
      setGeneratedCourts(
        result.courts,
        result.sittingOut.map((p) => p.id),
        buildGeneratedConfig(gameStyle, new Set(result.courts.map((court) => court.courtNumber)).size),
      );
      navigation.navigate('Matchup');
    } else {
      navigation.navigate('Matchup', { courtCount: courtCount.trim() });
    }
  };

  if (wizardOpen) {
    return (
      <View style={[styles.screen, themed.screen]}>
        <ScrollView
          style={styles.screen}
          contentContainerStyle={[styles.content, styles.wizardContent]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.header}>
            <Text style={[styles.eyebrow, themed.eyebrow]}>Guided Setup</Text>
            <Text style={[styles.title, themed.title]}>Step {step} of 4</Text>
            <Text style={[styles.intro, themed.mutedText]}>
              {step === 1 && 'Choose who is playing this session. We keep the last selection, so usually you only change a few names.'}
              {step === 2 && 'Pick the style of games you want to run.'}
              {step === 3 && 'Choose how many courts to use and whether scores should update ratings.'}
              {step === 4 && 'Review your choices, then continue to generate the round.'}
            </Text>
          </View>

          <ClubChooser purpose="set up games" />

          {step === 1 && (
            <SessionPlayersEditor
              onOpenSports={canSyncOpenSports ? () => navigation.navigate('More', { openView: 'opensports' }) : undefined}
            />
          )}

          {step === 2 && (
            <View style={styles.featureList}>
              <ChoiceButton
                selected={gameStyle === 'skill'}
                title="Fair games"
                body="Spreads ratings across courts, then balances the two teams inside each court."
                onPress={() => setGameStyle('skill')}
              />
              <ChoiceButton
                selected={gameStyle === 'development'}
                title="Mix skill levels"
                body="Gives newer players more chances to partner with stronger players."
                onPress={() => setGameStyle('development')}
              />
              <ChoiceButton
                selected={gameStyle === 'variety'}
                title="Mix partners and opponents"
                body="Reduces repeat opponents during the same session."
                onPress={() => setGameStyle('variety')}
              />
              <ChoiceButton
                selected={gameStyle === 'rating'}
                title="Rating order"
                body="Groups players from highest rating downward."
                onPress={() => setGameStyle('rating')}
              />
              <ChoiceButton
                selected={gameStyle === 'kotc'}
                title="King of the Court"
                body="Winners move up, losers move down."
                onPress={() => setGameStyle('kotc')}
              />
            </View>
          )}

          {step === 3 && (
            <View style={styles.featureList}>
              <View style={[styles.featureItem, themed.featureItem]}>
                <Text style={[styles.featureTitle, themed.textStrong]}>Courts</Text>
                <Text style={[styles.featureBody, themed.mutedText]}>
                  Leave blank to fill as many courts as possible. With your selected players, the app can fill {maxCourts} court{maxCourts !== 1 ? 's' : ''}.
                </Text>
                <TextInput
                  style={[styles.textInput, themed.input]}
                  value={courtCount}
                  onChangeText={setCourtCount}
                  keyboardType="number-pad"
                  placeholder="Automatic"
                  placeholderTextColor={theme.colors.mutedSubtle}
                />
              </View>
              {gameStyle !== 'kotc' ? (
                <View style={[styles.pillRow, themed.segmented]}>
                  <TouchableOpacity style={[styles.pill, ranked && themed.activePill]} onPress={() => setRanked(true)}>
                    <Text style={[styles.pillText, ranked ? styles.activePillText : themed.secondaryButtonText]}>Ranked</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[styles.pill, !ranked && themed.activePill]} onPress={() => setRanked(false)}>
                    <Text style={[styles.pillText, !ranked ? styles.activePillText : themed.secondaryButtonText]}>Social</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
            </View>
          )}

          {step === 4 && (
            <View style={[styles.statusPanel, themed.panel]}>
              <Text style={[styles.statusTitle, themed.textStrong]}>Ready to create games</Text>
              <Text style={[styles.summaryLine, themed.mutedText]}>Players: {availablePlayers.length}</Text>
              <Text style={[styles.summaryLine, themed.mutedText]}>Style: {wizardStyleLabel(gameStyle)}</Text>
              <Text style={[styles.summaryLine, themed.mutedText]}>Courts: {courtCount.trim() || 'Automatic'}</Text>
              <Text style={[styles.summaryLine, themed.mutedText]}>Scoring: {gameStyle === 'kotc' || ranked ? 'Ranked' : 'Social'}</Text>
            </View>
          )}
        </ScrollView>

        <View style={[styles.wizardNav, themed.floatingNav]}>
          <TouchableOpacity
            style={[styles.secondaryButton, styles.navButton, themed.secondaryButton]}
            onPress={() => step === 1 ? setWizardOpen(false) : setStep(step - 1)}
          >
            <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>{step === 1 ? 'Back' : 'Previous'}</Text>
          </TouchableOpacity>
          {step < 4 ? (
            <TouchableOpacity
              style={[styles.primaryButton, styles.navButton, themed.primaryButton, availablePlayers.length < 4 && styles.disabledButton]}
              disabled={availablePlayers.length < 4}
              onPress={() => setStep(step + 1)}
            >
              <Text style={styles.primaryButtonText}>Next</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={[styles.primaryButton, styles.navButton, themed.primaryButton]} onPress={finishWizard}>
              <Text style={styles.primaryButtonText}>Generate Games</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    );
  }

  return (
    <ScrollView
      style={[styles.screen, themed.screen]}
      contentContainerStyle={styles.content}
    >
      <View style={styles.header}>
        <Text style={[styles.eyebrow, themed.eyebrow]}>
          {new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
        </Text>
        <Text style={[styles.title, themed.title]}>Games</Text>
        <Text style={[styles.intro, themed.mutedText]}>
          Keep the session moving with a guided setup, advanced controls, and quick access to the live round.
        </Text>
      </View>

      <ClubChooser purpose="set up games" />

      <TouchableOpacity
        style={[styles.heroCard, themed.heroCard]}
        activeOpacity={0.9}
        onPress={() => navigation.navigate(activeSession ? 'Live' : 'Sessions')}
      >
        <View style={styles.heroLabelRow}>
          <Text style={[styles.heroLabel, themed.heroLabel]}>
            {activeSession ? 'Active Session' : 'Session Launchpad'}
          </Text>
          {activeSession ? <Text style={styles.liveDot}>LIVE</Text> : null}
        </View>
        <Text style={[styles.heroTitle, themed.heroTitle]}>
          {activeSession ? activeSession.name : 'No session is running right now.'}
        </Text>
        <Text style={[styles.heroBody, themed.heroBody]}>
          {activeSession
            ? 'Jump back into today\'s round, review ready courts, and keep scores flowing.'
            : 'Create or activate a session first so today\'s rounds, results, and stats stay grouped together.'}
        </Text>
        <View style={styles.heroStats}>
          <View style={[styles.heroStatChip, themed.heroStatChip]}>
            <Text style={[styles.heroStatValue, themed.heroStatValue]}>{needsClubChoice ? '–' : availablePlayers.length}</Text>
            <Text style={[styles.heroStatLabel, themed.heroStatLabel]}>Checked in</Text>
          </View>
          <View style={[styles.heroStatChip, themed.heroStatChip]}>
            <Text style={[styles.heroStatValue, themed.heroStatValue]}>{currentCourts}</Text>
            <Text style={[styles.heroStatLabel, themed.heroStatLabel]}>Courts ready</Text>
          </View>
          <View style={[styles.heroStatChip, themed.heroStatChip]}>
            <Text style={[styles.heroStatValue, themed.heroStatValue]}>{needsClubChoice ? '–' : players.length}</Text>
            <Text style={[styles.heroStatLabel, themed.heroStatLabel]}>Club players</Text>
          </View>
        </View>
        <Text style={[styles.heroLink, themed.heroLink]}>
          {activeSession ? 'Jump to live round' : 'Open sessions'}
        </Text>
      </TouchableOpacity>

      <View style={styles.launchGrid}>
        <TourHighlight step={5}>
          <TouchableOpacity
            style={[styles.launchTile, styles.launchTilePrimary, themed.launchTilePrimary, isViewer && styles.disabledButton]}
            disabled={isViewer}
            onPress={startWizard}
            accessibilityLabel="Use guided setup to create games"
          >
            <Text style={[styles.launchEyebrow, themed.primaryTileText]}>Guided</Text>
            <Text style={[styles.launchTitle, themed.primaryTileText]}>Start with a guided setup</Text>
            <Text style={[styles.launchBody, themed.primaryTileBody]}>Check players in, choose the format, then generate the round step by step.</Text>
          </TouchableOpacity>
        </TourHighlight>

        <TouchableOpacity
          style={[styles.launchTile, themed.launchTileSecondary]}
          onPress={() => navigation.navigate('Matchup')}
          accessibilityLabel="Open advanced matchup mode"
        >
          <Text style={[styles.launchEyebrow, themed.secondaryTileEyebrow]}>Advanced</Text>
          <Text style={[styles.launchTitle, themed.textStrong]}>Build the round directly</Text>
          <Text style={[styles.launchBody, themed.mutedText]}>Pick the mode, court count, and extra options without the wizard flow.</Text>
        </TouchableOpacity>
      </View>

      {isViewer ? (
        <Text style={[styles.viewerNote, themed.mutedText]}>
          Viewer accounts can review games and stats. Ask a coordinator to create rounds.
        </Text>
      ) : null}

      <Text style={[styles.sectionTitle, themed.textStrong]}>Shortcuts</Text>
      <View style={[styles.shortcutsCard, themed.panel]}>
        <ShortcutRow
          title="Session players"
          body="Choose who is playing this session before you generate courts."
          onPress={startWizard}
        />
        <ShortcutRow
          title="Live round"
          body={activeSession ? 'Open the published round and keep scores moving.' : 'Open Live to review the current round state.'}
          onPress={() => navigation.navigate('Live')}
        />
        <ShortcutRow
          title="Leaderboard"
          body="Review player performance and recent match results."
          onPress={() => navigation.navigate('More', { openView: 'stats' })}
        />
        <ShortcutRow
          title="Help guide"
          body="Open the coordinator guide and onboarding material."
          onPress={() => navigation.navigate('More', { openView: 'help' })}
        />
      </View>

      {recentSessions.length > 0 ? (
        <>
          <Text style={[styles.sectionTitle, themed.textStrong]}>Recent sessions</Text>
          <View style={styles.recentGrid}>
            {recentSessions.map((session) => (
              <TouchableOpacity
                key={session.id}
                style={[styles.recentCard, themed.recentCard]}
                onPress={() => navigation.navigate('Sessions')}
              >
                <Text style={[styles.recentDate, themed.eyebrow]}>
                  {formatServerDate(session.createdAt, { month: 'short', day: 'numeric' })}
                </Text>
                <Text style={[styles.recentTitle, themed.textStrong]} numberOfLines={2}>{session.name}</Text>
                <Text style={[styles.recentMeta, themed.mutedText]}>
                  {session.matchCount} match{session.matchCount === 1 ? '' : 'es'}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </>
      ) : null}
    </ScrollView>
  );
}

function wizardStyleLabel(style: WizardStyle): string {
  if (style === 'skill') return 'Fair games';
  if (style === 'development') return 'Mix skill levels';
  if (style === 'variety') return 'Mix partners and opponents';
  if (style === 'rating') return 'Rating order';
  return 'King of the Court';
}

function ChoiceButton({
  selected,
  title,
  body,
  onPress,
}: {
  selected: boolean;
  title: string;
  body: string;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  const themed = createGamesThemeStyles(theme.colors);
  return (
    <TouchableOpacity
      style={[styles.featureItem, themed.featureItem, selected && themed.selectedItem]}
      onPress={onPress}
      accessibilityState={{ selected }}
    >
      <Text style={[styles.featureTitle, themed.textStrong]}>{selected ? '[x] ' : ''}{title}</Text>
      <Text style={[styles.featureBody, themed.mutedText]}>{body}</Text>
    </TouchableOpacity>
  );
}

function FeatureItem({ title, body }: { title: string; body: string }) {
  const { theme } = useTheme();
  const themed = createGamesThemeStyles(theme.colors);
  return (
    <View style={[styles.featureItem, themed.featureItem]}>
      <Text style={[styles.featureTitle, themed.textStrong]}>{title}</Text>
      <Text style={[styles.featureBody, themed.mutedText]}>{body}</Text>
    </View>
  );
}

function ShortcutRow({
  title,
  body,
  onPress,
}: {
  title: string;
  body: string;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  const themed = createGamesThemeStyles(theme.colors);
  return (
    <TouchableOpacity style={[styles.shortcutRow, themed.shortcutRow]} onPress={onPress}>
      <View style={styles.shortcutText}>
        <Text style={[styles.shortcutTitle, themed.textStrong]}>{title}</Text>
        <Text style={[styles.shortcutBody, themed.mutedText]}>{body}</Text>
      </View>
      <Text style={[styles.shortcutChevron, themed.secondaryButtonText]}>›</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: {
    padding: 18,
    paddingBottom: 36,
  },
  wizardContent: {
    paddingBottom: 122,
  },
  header: {
    marginBottom: 18,
  },
  eyebrow: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0,
    textTransform: 'uppercase',
    marginBottom: 6,
  },
  title: {
    fontSize: 28,
    fontWeight: '900',
    letterSpacing: 0,
    marginBottom: 10,
  },
  intro: {
    fontSize: 15,
    lineHeight: 22,
  },
  statusPanel: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 14,
    marginBottom: 18,
  },
  statusTitle: {
    fontSize: 15,
    fontWeight: '800',
    marginBottom: 12,
  },
  statusGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  statusItem: {
    flex: 1,
    minHeight: 76,
    justifyContent: 'center',
  },
  statusValue: {
    fontSize: 22,
    fontWeight: '900',
    textAlign: 'center',
  },
  statusLabel: {
    fontSize: 12,
    textAlign: 'center',
    marginTop: 4,
  },
  actions: {
    gap: 10,
    marginBottom: 24,
  },
  primaryButton: {
    borderRadius: 8,
    paddingVertical: 14,
    alignItems: 'center',
  },
  primaryButtonText: {
    color: '#fff',
    fontWeight: '900',
    fontSize: 16,
  },
  navButton: {
    flex: 1,
  },
  disabledButton: {
    opacity: 0.5,
  },
  viewerNote: {
    fontSize: 13,
    lineHeight: 18,
  },
  secondaryButton: {
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 13,
    alignItems: 'center',
  },
  secondaryButtonText: {
    fontSize: 15,
    fontWeight: '800',
  },
  linkButton: {
    borderRadius: 8,
    paddingVertical: 12,
    alignItems: 'center',
  },
  linkButtonText: {
    fontSize: 15,
    fontWeight: '800',
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '900',
    marginBottom: 10,
    marginTop: 4,
  },
  heroCard: {
    borderWidth: 1,
    borderRadius: 18,
    padding: 18,
    marginBottom: 18,
  },
  heroLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  heroLabel: {
    fontSize: 12,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  liveDot: {
    color: '#fff',
    backgroundColor: '#c62828',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    fontSize: 11,
    fontWeight: '800',
    overflow: 'hidden',
  },
  heroTitle: {
    fontSize: 24,
    fontWeight: '900',
    color: '#fff',
    marginBottom: 8,
  },
  heroBody: {
    fontSize: 14,
    lineHeight: 21,
    color: '#f6fbf4',
    marginBottom: 14,
  },
  heroStats: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 14,
  },
  heroStatChip: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 10,
  },
  heroStatValue: {
    fontSize: 18,
    fontWeight: '900',
    color: '#fff',
    textAlign: 'center',
  },
  heroStatLabel: {
    fontSize: 11,
    fontWeight: '700',
    marginTop: 3,
    textAlign: 'center',
  },
  heroLink: {
    fontSize: 13,
    fontWeight: '800',
    color: '#fff',
  },
  launchGrid: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 18,
  },
  launchTile: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 18,
    padding: 16,
    minHeight: 172,
  },
  launchTilePrimary: {
    backgroundColor: '#2e7d32',
    borderColor: '#2e7d32',
  },
  launchEyebrow: {
    fontSize: 12,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    color: '#d9ebd7',
    marginBottom: 8,
  },
  launchTitle: {
    fontSize: 18,
    lineHeight: 22,
    fontWeight: '900',
    color: '#fff',
    marginBottom: 8,
  },
  launchBody: {
    fontSize: 13,
    lineHeight: 19,
    color: '#eff7ed',
  },
  shortcutsCard: {
    borderWidth: 1,
    borderRadius: 16,
    marginBottom: 18,
    overflow: 'hidden',
  },
  shortcutRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderTopWidth: 1,
  },
  shortcutText: {
    flex: 1,
  },
  shortcutTitle: {
    fontSize: 15,
    fontWeight: '800',
    marginBottom: 3,
  },
  shortcutBody: {
    fontSize: 12,
    lineHeight: 18,
  },
  shortcutChevron: {
    fontSize: 24,
    fontWeight: '300',
  },
  recentGrid: {
    flexDirection: 'row',
    gap: 12,
  },
  recentCard: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    minHeight: 126,
  },
  recentDate: {
    marginBottom: 10,
  },
  recentTitle: {
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 8,
  },
  recentMeta: {
    fontSize: 12,
  },
  featureList: {
    gap: 10,
  },
  featureItem: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 14,
  },
  featureTitle: {
    fontSize: 15,
    fontWeight: '800',
    marginBottom: 4,
  },
  featureBody: {
    fontSize: 14,
    lineHeight: 20,
  },
  wizardToolbar: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 10,
  },
  playerToolsPanel: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
    marginBottom: 12,
  },
  searchInput: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  sortControls: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  sortButton: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  sortButtonText: {
    fontSize: 13,
    fontWeight: '800',
  },
  syncButton: {
    borderRadius: 8,
    paddingVertical: 11,
    alignItems: 'center',
    marginTop: 10,
  },
  syncButtonText: {
    fontSize: 14,
    fontWeight: '800',
  },
  selectionSummary: {
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 10,
  },
  smallButton: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  smallButtonText: {
    fontSize: 13,
    fontWeight: '800',
  },
  playerList: {
    gap: 8,
  },
  playerPickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  playerPickInfo: {
    flex: 1,
  },
  playerPickName: {
    flex: 1,
    fontSize: 15,
    fontWeight: '700',
  },
  playerPickMeta: {
    fontSize: 12,
    lineHeight: 17,
    marginTop: 2,
  },
  checkboxBox: {
    width: 24,
    height: 24,
    borderRadius: 4,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkmark: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '900',
  },
  textInput: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    marginTop: 10,
  },
  pillRow: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: 8,
    overflow: 'hidden',
  },
  pill: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 12,
  },
  pillText: {
    fontWeight: '800',
  },
  activePillText: {
    color: '#fff',
  },
  summaryLine: {
    fontSize: 15,
    lineHeight: 24,
  },
  wizardNav: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 16,
  },
});

function createGamesThemeStyles(colors: ThemeColors) {
  const chrome = componentChrome(colors);
  const isV2 = isV2Colors(colors);
  return StyleSheet.create({
    screen: { backgroundColor: colors.background },
    panel: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      ...(isV2 ? chrome.card : {}),
    },
    heroCard: {
      backgroundColor: colors.primary,
      borderColor: isV2 ? colors.border : colors.primary,
      ...(isV2 ? chrome.card : {}),
    },
    heroLabel: { color: isV2 ? colors.textStrong : colors.accentSoft },
    heroTitle: { color: isV2 ? colors.textStrong : '#ffffff' },
    heroBody: { color: isV2 ? colors.text : '#f6fbf4' },
    heroStatChip: {
      backgroundColor: isV2 ? colors.accentSoft : 'rgba(255,255,255,0.12)',
      ...(isV2 ? chrome.softCard : {}),
    },
    heroStatValue: { color: isV2 ? colors.textStrong : '#ffffff' },
    heroStatLabel: { color: isV2 ? colors.text : '#eef7ec' },
    heroLink: { color: isV2 ? colors.textStrong : '#ffffff' },
    launchTilePrimary: {
      backgroundColor: isV2 ? colors.accent : colors.primary,
      borderColor: isV2 ? colors.border : colors.primary,
      ...(isV2 ? chrome.button : {}),
    },
    launchTileSecondary: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      ...(isV2 ? chrome.card : {}),
    },
    secondaryTileEyebrow: { color: isV2 ? colors.textStrong : colors.primary },
    primaryTileText: { color: isV2 ? colors.textStrong : '#ffffff' },
    primaryTileBody: { color: isV2 ? colors.text : '#f6fbf4' },
    featureItem: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      ...(isV2 ? chrome.card : {}),
    },
    shortcutRow: {
      borderTopColor: colors.border,
      backgroundColor: colors.surface,
    },
    recentCard: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      ...(isV2 ? chrome.card : {}),
    },
    selectedItem: {
      backgroundColor: isV2 ? colors.accentSoft : colors.primarySoft,
      borderColor: isV2 ? colors.border : colors.primary,
      ...(isV2 ? chrome.button : {}),
    },
    checkboxBox: {
      backgroundColor: colors.input,
      borderColor: colors.border,
      ...(isV2 ? chrome.softCard : {}),
    },
    checkboxChecked: {
      backgroundColor: colors.primary,
      borderColor: isV2 ? colors.border : colors.primary,
    },
    input: {
      backgroundColor: colors.input,
      borderColor: colors.border,
      color: colors.textStrong,
      ...(isV2 ? chrome.input : {}),
    },
    segmented: {
      borderColor: isV2 ? colors.border : colors.primary,
      backgroundColor: isV2 ? colors.surfaceAlt : colors.surface,
      ...(isV2 ? chrome.softCard : {}),
    },
    activePill: { backgroundColor: isV2 ? colors.textStrong : colors.primary },
    title: { color: colors.textStrong },
    eyebrow: { color: colors.primary },
    textStrong: { color: colors.textStrong },
    mutedText: { color: colors.muted },
    primaryText: { color: colors.primary },
    primaryButton: { backgroundColor: colors.primary, ...(isV2 ? chrome.button : {}) },
    floatingNav: {
      backgroundColor: colors.surface,
      borderTopColor: colors.border,
      borderTopWidth: isV2 ? 2 : 1,
      ...(isV2 ? chrome.header : {}),
    },
    secondaryButton: {
      backgroundColor: colors.surface,
      borderColor: isV2 ? colors.border : colors.primary,
      ...(isV2 ? chrome.button : {}),
    },
    sortButton: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      ...(isV2 ? chrome.softCard : {}),
    },
    secondaryButtonText: { color: colors.primary },
    linkButton: { backgroundColor: colors.primarySoft },
    linkButtonText: { color: colors.primaryStrong },
  });
}
