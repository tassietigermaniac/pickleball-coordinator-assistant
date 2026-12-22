import React, { useEffect } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useAppStore } from '@/store/useAppStore';
import { useTheme } from '@/theme/theme';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { RootTabParamList } from '@/navigation/AppNavigator';

const TOUR_STEPS = [
  {
    title: 'Tap + New Session',
    instruction: 'Tap the highlighted + New Session button above to create and activate a session for today. Rounds and stats will be grouped under it.',
  },
  {
    title: 'Name the session',
    instruction: 'Use the edit pencil to give the new session a clear name so it is easy to find later in history and exports.',
  },
  {
    title: 'Add players',
    instruction: 'Type a name and rating then tap Add for each player in your group. Rating 5 is a safe default for newcomers.',
  },
  {
    title: 'Choose who is playing',
    instruction: 'On Games, tap Start with a guided setup. Step 1 is Session players: tap Select all, or tick individual names. Only ticked players are included in matchups.',
  },
  {
    title: 'Pick a game mode',
    instruction: 'Choose the matchup format you want to run. Each ? icon explains what that mode is best for.',
  },
  {
    title: 'Set court count',
    instruction: 'Choose how many courts to fill. Leave it blank if you want the app to use every possible court.',
  },
  {
    title: 'Generate matchups',
    instruction: 'Generate a draft so you can review who is playing, who is sitting out, and make edits if needed.',
  },
  {
    title: 'Publish the round',
    instruction: 'Publish the round when you are happy. Players will immediately see their assignments on the Live tab.',
  },
  {
    title: 'Turn on auto-generate',
    instruction: 'Enable auto-generate on Live if you want the next round prepared as soon as scores are all in.',
  },
  {
    title: 'Submit scores from Live',
    instruction: 'Use the Live tab to submit or edit scores after you publish. If you are not running a Live round, the Record tab is the manual alternative.',
  },
  {
    title: 'Review updated stats',
    instruction: 'Check Stats to see the leaderboard refresh after each ranked round. You can relaunch this tour from More anytime.',
  },
];

function targetTab(step: number): keyof RootTabParamList {
  if (step <= 2) return 'Sessions';
  if (step <= 3) return 'Players';
  if (step === 4) return 'CreateGames';
  if (step <= 8) return 'Matchup';
  if (step <= 10) return 'Live';
  return 'More';
}

export function TourStrip() {
  const { theme } = useTheme();
  const navigation = useNavigation<BottomTabNavigationProp<RootTabParamList>>();
  const tourStep = useAppStore((state) => state.tourStep);
  const goToPreviousTourStep = useAppStore((state) => state.goToPreviousTourStep);
  const skipTourStep = useAppStore((state) => state.skipTourStep);
  const endTour = useAppStore((state) => state.endTour);

  useEffect(() => {
    if (tourStep == null) {
      return;
    }

    const target = targetTab(tourStep);
    const navState = navigation.getState();
    const currentRoute = navState?.routes[navState.index]?.name;
    if (currentRoute === target) {
      return;
    }

    if (target === 'Sessions') {
      navigation.navigate('Sessions');
    } else if (target === 'Players') {
      navigation.navigate('Players');
    } else if (target === 'CreateGames') {
      navigation.navigate('CreateGames');
    } else if (target === 'Matchup') {
      navigation.navigate('Matchup');
    } else if (target === 'Live') {
      navigation.navigate('Live');
    } else {
      navigation.navigate('More', { openView: 'stats' });
    }
  }, [navigation, tourStep]);

  if (tourStep == null) {
    return null;
  }

  const stepIndex = Math.min(Math.max(tourStep - 1, 0), TOUR_STEPS.length - 1);
  const step = TOUR_STEPS[stepIndex];
  const isLast = stepIndex === TOUR_STEPS.length - 1;

  return (
    <View
      style={[
        styles.strip,
        {
          backgroundColor: theme.colors.surface,
          borderTopColor: theme.colors.primary,
          borderBottomColor: theme.colors.border,
        },
      ]}
    >
      <View style={styles.header}>
        <View style={[styles.pill, { backgroundColor: theme.colors.primary }]}>
          <Text style={styles.pillText}>Step {stepIndex + 1}/{TOUR_STEPS.length}</Text>
        </View>
        <Text style={[styles.title, { color: theme.colors.textStrong }]}>{step.title}</Text>
        <TouchableOpacity onPress={endTour}>
          <Text style={[styles.endLink, { color: theme.colors.danger }]}>End tour</Text>
        </TouchableOpacity>
      </View>
      <Text style={[styles.instruction, { color: theme.colors.text }]}>{step.instruction}</Text>
      <View style={styles.nav}>
        {tourStep > 1 ? (
          <TouchableOpacity onPress={goToPreviousTourStep}>
            <Text style={[styles.navText, { color: theme.colors.muted }]}>Previous</Text>
          </TouchableOpacity>
        ) : (
          <View />
        )}
        <TouchableOpacity onPress={skipTourStep}>
          <Text style={[styles.navText, { color: theme.colors.primary }]}>
            {isLast ? 'Finish' : 'Skip step'}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    borderTopWidth: 3,
    borderBottomWidth: 1,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  },
  pill: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  pillText: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '800',
  },
  title: {
    flex: 1,
    fontSize: 14,
    fontWeight: '800',
  },
  endLink: {
    fontSize: 12,
    fontWeight: '600',
  },
  instruction: {
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 8,
  },
  nav: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  navText: {
    fontSize: 13,
    fontWeight: '700',
  },
});
