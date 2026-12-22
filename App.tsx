import React, { useEffect, useState } from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import { AppNavigator } from '@/navigation/AppNavigator';
import { initDatabase } from '@/db/database';
import { useAppStore } from '@/store/useAppStore';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { LoginScreen } from '@/screens/LoginScreen';
import { View, ActivityIndicator } from 'react-native';
import { ThemeProvider, useTheme } from '@/theme/theme';
import { PublicTournamentScreen } from '@/screens/tournament/PublicTournamentScreen';

function AppStatusBar() {
  const { theme } = useTheme();
  return <StatusBar style={theme.isDark ? 'light' : 'dark'} backgroundColor={theme.colors.background} />;
}

function AppBody({ ready, authUser }: { ready: boolean; authUser: ReturnType<typeof useAppStore.getState>['authUser'] }) {
  const { theme } = useTheme();
  const isPublicTournamentPath = typeof window !== 'undefined' && /^\/public\/tournament\/[^/]+/.test(window.location.pathname);

  if (!ready) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: theme.colors.background }}>
        <ActivityIndicator size="large" color={theme.colors.primary} />
      </View>
    );
  }

  if (isPublicTournamentPath) {
    return (
      <ErrorBoundary>
        <PublicTournamentScreen />
        <AppStatusBar />
      </ErrorBoundary>
    );
  }

  if (!authUser) {
    return (
      <ErrorBoundary>
        <LoginScreen />
        <AppStatusBar />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <NavigationContainer theme={theme.navigationTheme}>
        <AppNavigator />
        <AppStatusBar />
      </NavigationContainer>
    </ErrorBoundary>
  );
}

export default function App() {
  const { loadSessions, loadPlayers, loadClubs, loadMyClubs, loadPlanningState, initAuth, authUser } = useAppStore();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => useAppStore.getState().syncAppModeFromLocation();
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    const alreadyAuthed = initAuth();
    initDatabase()
      .then(async () => {
        if (alreadyAuthed) {
          const initRole = useAppStore.getState().authUser?.role;
          if (initRole === 'admin' || initRole === 'superuser') {
            await loadClubs();
          } else {
            await loadMyClubs();
          }
          await Promise.all([loadSessions(), loadPlayers()]);
          await loadPlanningState();
        }
      })
      .catch((err) => console.error('Init failed:', err))
      .finally(() => setReady(true));
  }, []);

  // When auth state changes to logged-in, load initial data
  useEffect(() => {
    if (authUser) {
      const hydrate = async () => {
        if (authUser.role === 'admin' || authUser.role === 'superuser') {
          await loadClubs();
        } else {
          await loadMyClubs();
        }
        await Promise.all([loadSessions(), loadPlayers()]);
        await loadPlanningState();
      };
      hydrate().catch(() => {});
    }
  }, [authUser?.id]);

  return (
    <ThemeProvider authUser={authUser}>
      <AppBody ready={ready} authUser={authUser} />
    </ThemeProvider>
  );
}
