import React, { useEffect, useMemo } from 'react';
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useAppStore } from '@/store/useAppStore';
import { useTournamentStore } from '@/store/tournamentStore';
import { useTheme } from '@/theme/theme';
import { TournamentAdminPanel } from './TournamentAdminPanel';
import { TournamentBracketPanel } from './TournamentBracketPanel';
import { TournamentDetailHeader } from './TournamentDetailHeader';
import { TournamentDivisionsPanel } from './TournamentDivisionsPanel';
import { TournamentEventImportPanel } from './TournamentEventImportPanel';
import { TournamentPlayerImportPanel } from './TournamentPlayerImportPanel';
import { TournamentRegistrationsPanel } from './TournamentRegistrationsPanel';
import { TournamentSettingsPanel } from './TournamentSettingsPanel';
import { TournamentSummaryPanel } from './TournamentSummaryPanel';
import { styles, tournamentDetailThemeStyles } from './tournamentDetailStyles';

export function TournamentDetailScreen({
  tournamentId,
  onBack,
}: {
  tournamentId: number;
  onBack: () => void;
}) {
  const { theme } = useTheme();
  const themed = tournamentDetailThemeStyles(theme.colors);
  const authUser = useAppStore((state) => state.authUser);
  const activeTournament = useTournamentStore((state) => state.activeTournament);
  const isLoading = useTournamentStore((state) => state.isLoading);
  const error = useTournamentStore((state) => state.error);
  const loadTournament = useTournamentStore((state) => state.loadTournament);
  const clearError = useTournamentStore((state) => state.clearError);

  const canOrganise = useMemo(
    () => authUser?.role === 'admin' || authUser?.role === 'superuser' || authUser?.tournamentRole === 'organiser',
    [authUser?.role, authUser?.tournamentRole],
  );
  const canCreateViewerAccounts = authUser?.role === 'admin' || authUser?.role === 'superuser' || authUser?.role === 'coordinator';

  const tournament = activeTournament?.id === tournamentId ? activeTournament : null;
  const canEdit = canOrganise && tournament?.status !== 'complete';
  const showLiveDivisionWarning = canOrganise && tournament?.status !== 'draft' && tournament?.status !== 'complete';

  useEffect(() => {
    loadTournament(tournamentId);
  }, [loadTournament, tournamentId]);

  if (isLoading && !tournament) {
    return (
      <View style={[styles.screen, themed.screen, styles.centered]}>
        <ActivityIndicator color={theme.colors.primary} />
      </View>
    );
  }

  if (!tournament) {
    return (
      <View style={[styles.screen, themed.screen]}>
        <TournamentDetailHeader onBack={onBack} />
        <View style={styles.centered}>
          <Text style={[styles.emptyTitle, themed.titleText]}>Tournament not found</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.screen, themed.screen]}>
      <TournamentDetailHeader name={tournament.name} status={tournament.status} onBack={onBack} />

      <ScrollView contentContainerStyle={styles.content}>
        {error && (
          <View style={[styles.errorBox, themed.errorBox]}>
            <Text style={[styles.errorText, themed.errorText]}>{error}</Text>
            <TouchableOpacity onPress={clearError} style={styles.errorDismiss}>
              <Text style={[styles.errorDismissText, themed.errorText]}>Dismiss</Text>
            </TouchableOpacity>
          </View>
        )}

        <TournamentSummaryPanel tournament={tournament} />
        <TournamentSettingsPanel tournament={tournament} canEdit={Boolean(canEdit)} />
        <TournamentEventImportPanel tournament={tournament} canEdit={Boolean(canEdit && canOrganise)} />
        <TournamentPlayerImportPanel
          tournament={tournament}
          canEdit={Boolean(canEdit && canOrganise)}
          canCreateViewerAccounts={Boolean(canCreateViewerAccounts)}
        />
        <TournamentDivisionsPanel
          tournament={tournament}
          canEdit={Boolean(canEdit)}
          showLiveDivisionWarning={Boolean(showLiveDivisionWarning)}
        />
        <TournamentRegistrationsPanel
          tournament={tournament}
          canOrganise={canOrganise}
          canEdit={Boolean(canEdit)}
        />
        <TournamentBracketPanel
          tournament={tournament}
          canGenerate={canOrganise && tournament.status !== 'complete'}
        />
        {canOrganise && <TournamentAdminPanel tournament={tournament} onDeleted={onBack} />}
      </ScrollView>
    </View>
  );
}
