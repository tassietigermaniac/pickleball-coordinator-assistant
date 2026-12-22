import React from 'react';
import { Text, View } from 'react-native';
import { useTheme } from '@/theme/theme';
import type { TournamentDetail } from '@/db/database';
import { formatDate, STATUS_LABELS } from './tournamentDetailShared';
import { styles, tournamentDetailThemeStyles } from './tournamentDetailStyles';

export function TournamentSummaryPanel({ tournament }: { tournament: TournamentDetail }) {
  const { theme } = useTheme();
  const themed = tournamentDetailThemeStyles(theme.colors);

  return (
    <View style={[styles.panel, themed.panel]}>
      <View style={styles.statusLine}>
        <Text style={[styles.statusBadge, themed.statusBadge]}>{STATUS_LABELS[tournament.status]}</Text>
        <Text style={[styles.metaText, themed.mutedText]}>
          Starts {formatDate(tournament.startsAt, tournament.timezone || undefined)}
        </Text>
      </View>
      <Text style={[styles.metaText, themed.mutedText]}>
        Ends {formatDate(tournament.endsAt, tournament.timezone || undefined)}
      </Text>
      <Text style={[styles.metaText, themed.mutedText]}>
        Timezone {tournament.timezone || 'Device default'}
      </Text>
      <Text style={[styles.metaText, themed.mutedText]}>
        {tournament.divisions.length} division{tournament.divisions.length === 1 ? '' : 's'} - Rating impact {tournament.ratingImpact ? 'on' : 'off'}
      </Text>
    </View>
  );
}
