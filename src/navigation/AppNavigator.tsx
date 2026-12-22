import React from 'react';
import { BottomTabBar, createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Text, View } from 'react-native';
import { AppHeaderActions } from '@/components/AppHeaderActions';
import { TourStrip } from '@/components/TourStrip';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { CreateGamesScreen } from '@/screens/CreateGamesScreen';
import { PlayersScreen } from '@/screens/PlayersScreen';
import { MatchupScreen } from '@/screens/MatchupScreen';
import { RecordResultScreen } from '@/screens/RecordResultScreen';
import { SessionsScreen } from '@/screens/SessionsScreen';
import { LiveScreen } from '@/screens/LiveScreen';
import { StatsScreen } from '@/screens/StatsScreen';
import { MoreScreen } from '@/screens/MoreScreen';
import { TournamentsScreen } from '@/screens/tournament/TournamentsScreen';
import { useAppStore } from '@/store/useAppStore';
import { componentChrome, isV2Colors, useTheme } from '@/theme/theme';

export type RootTabParamList = {
  CreateGames: { openSessionPlayers?: boolean } | undefined;
  Players: undefined;
  Matchup: { courtCount?: string } | undefined;
  RecordResult: undefined;
  Sessions: undefined;
  Live: { showPublishToast?: boolean } | undefined;
  Stats: undefined;
  More: {
    openView?: 'help' | 'stats' | 'opensports' | 'changePassword' | 'appearance' | 'users' | 'clubs' | 'notifications' | 'messages';
  } | undefined;
};

const Tab = createBottomTabNavigator<RootTabParamList>();

export function AppNavigator() {
  const { theme } = useTheme();
  const { colors } = theme;
  const chrome = componentChrome(colors);
  const isV2 = isV2Colors(colors);
  const authUser = useAppStore((state) => state.authUser);
  const appMode = useAppStore((state) => state.appMode);
  const isViewer = authUser?.role === 'viewer';

  if (appMode === 'tournament') {
    return (
      <ErrorBoundary>
        <TournamentsScreen />
      </ErrorBoundary>
    );
  }

  return (
    <Tab.Navigator
      tabBar={(props) => (
        <View>
          <TourStrip />
          <BottomTabBar {...props} />
        </View>
      )}
      screenOptions={{
        headerShown: true,
        headerStyle: {
          backgroundColor: colors.surface,
          borderBottomColor: colors.border,
          borderBottomWidth: isV2 ? 2 : 1,
          elevation: 0,
          shadowOpacity: isV2 ? 1 : 0,
          ...(isV2 ? {
            shadowColor: colors.shadow,
            shadowOffset: { width: 0, height: 3 },
            shadowRadius: 0,
          } : {}),
        },
        headerTintColor: colors.textStrong,
        headerTitleAlign: 'left',
        headerTitleStyle: {
          color: colors.textStrong,
          fontSize: 19,
          fontWeight: '800',
        },
        headerRight: () => <AppHeaderActions />,
        tabBarStyle: {
          backgroundColor: colors.tabBar,
          borderTopColor: colors.border,
          borderTopWidth: isV2 ? 0 : 1,
          borderWidth: isV2 ? 2 : 0,
          borderColor: colors.border,
          borderRadius: isV2 ? 32 : 0,
          height: isV2 ? 70 : 74,
          marginHorizontal: isV2 ? 12 : 0,
          marginBottom: isV2 ? 12 : 0,
          paddingTop: 8,
          paddingBottom: 8,
          ...(isV2 ? chrome.card : {}),
        },
        tabBarItemStyle: {
          paddingVertical: 2,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '700',
        },
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.muted,
      }}
    >
      {!isViewer && (
        <>
          <Tab.Screen
            name="CreateGames"
            options={{ title: 'Create Games', tabBarLabel: 'Games', tabBarIcon: () => <Text>Go</Text> }}
          >
            {() => (
              <ErrorBoundary>
                <CreateGamesScreen />
              </ErrorBoundary>
            )}
          </Tab.Screen>

          <Tab.Screen
            name="Players"
            options={{ tabBarLabel: 'Players', tabBarIcon: () => <Text>P</Text> }}
          >
            {() => (
              <ErrorBoundary>
                <PlayersScreen />
              </ErrorBoundary>
            )}
          </Tab.Screen>

          <Tab.Screen
            name="Matchup"
            options={{ tabBarLabel: 'Matchup', tabBarIcon: () => <Text>M</Text> }}
          >
            {() => (
              <ErrorBoundary>
                <MatchupScreen />
              </ErrorBoundary>
            )}
          </Tab.Screen>

          <Tab.Screen
            name="RecordResult"
            options={{ title: 'Record Result', tabBarLabel: 'Record', tabBarIcon: () => <Text>R</Text> }}
          >
            {() => (
              <ErrorBoundary>
                <RecordResultScreen />
              </ErrorBoundary>
            )}
          </Tab.Screen>

          <Tab.Screen
            name="Sessions"
            options={{ tabBarLabel: 'Sessions', tabBarIcon: () => <Text>S</Text> }}
          >
            {() => (
              <ErrorBoundary>
                <SessionsScreen />
              </ErrorBoundary>
            )}
          </Tab.Screen>
        </>
      )}

      <Tab.Screen
        name="Live"
        options={{ title: 'Live Round', tabBarLabel: 'Live', tabBarIcon: () => <Text>L</Text> }}
      >
        {() => (
          <ErrorBoundary>
            <LiveScreen />
          </ErrorBoundary>
        )}
      </Tab.Screen>

      {isViewer && (
        <Tab.Screen
          name="Stats"
          options={{ tabBarLabel: 'Stats', tabBarIcon: () => <Text>St</Text> }}
        >
          {() => (
            <ErrorBoundary>
              <StatsScreen />
            </ErrorBoundary>
          )}
        </Tab.Screen>
      )}

      <Tab.Screen
        name="More"
        options={{ tabBarLabel: 'More', tabBarIcon: () => <Text>...</Text> }}
      >
        {() => (
          <ErrorBoundary>
            <MoreScreen />
          </ErrorBoundary>
        )}
      </Tab.Screen>
    </Tab.Navigator>
  );
}
