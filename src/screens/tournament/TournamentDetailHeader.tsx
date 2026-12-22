import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { useTheme } from '@/theme/theme';
import type { TournamentStatus } from '@/db/database';
import { STATUS_LABELS } from './tournamentDetailShared';
import { styles, tournamentDetailThemeStyles } from './tournamentDetailStyles';

export function TournamentDetailHeader({
  name,
  status,
  onBack,
}: {
  name?: string;
  status?: TournamentStatus;
  onBack: () => void;
}) {
  const { theme } = useTheme();
  const themed = tournamentDetailThemeStyles(theme.colors);

  return (
    <View style={[styles.header, themed.header]}>
      <TouchableOpacity onPress={onBack} style={[styles.secondaryButton, themed.secondaryButton]}>
        <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Back</Text>
      </TouchableOpacity>
      {name && status && (
        <View style={styles.headerText}>
          <Text style={[styles.heading, themed.titleText]} numberOfLines={1}>{name}</Text>
          <Text style={[styles.subheading, themed.mutedText]}>
            {STATUS_LABELS[status]} tournament
          </Text>
        </View>
      )}
    </View>
  );
}
