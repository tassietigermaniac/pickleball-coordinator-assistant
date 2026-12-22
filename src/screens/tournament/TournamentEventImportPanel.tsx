import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useTournamentStore } from '@/store/tournamentStore';
import { useTheme } from '@/theme/theme';
import type { TournamentDetail, TournamentEventImportPreview } from '@/db/database';
import { DIVISION_FORMAT_LABELS, DIVISION_TYPE_LABELS, formatDate } from './tournamentDetailShared';
import { styles, tournamentDetailThemeStyles } from './tournamentDetailStyles';

function actionLabel(action: string) {
  switch (action) {
    case 'create': return 'Create';
    case 'update': return 'Update';
    case 'blocked': return 'Blocked';
    case 'error': return 'Error';
    default: return 'Skip';
  }
}

function previewLine(preview: TournamentEventImportPreview) {
  return [
    `${preview.createCount} create`,
    `${preview.updateCount} update`,
    `${preview.blockedCount} blocked`,
    `${preview.skippedInactive} inactive skipped`,
    `${preview.warningCount} warnings`,
  ].join(' - ');
}

export function TournamentEventImportPanel({
  tournament,
  canEdit,
}: {
  tournament: TournamentDetail;
  canEdit: boolean;
}) {
  const { theme } = useTheme();
  const themed = tournamentDetailThemeStyles(theme.colors);
  const previewEventImport = useTournamentStore((state) => state.previewEventImport);
  const applyEventImport = useTournamentStore((state) => state.applyEventImport);
  const [csvText, setCsvText] = useState('');
  const [includeInactive, setIncludeInactive] = useState(false);
  const [preview, setPreview] = useState<TournamentEventImportPreview | null>(null);
  const [appliedMessage, setAppliedMessage] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [isWorking, setIsWorking] = useState(false);

  const canPreview = useMemo(() => csvText.trim().length > 0 && !isWorking, [csvText, isWorking]);
  const canApply = Boolean(preview && preview.errorCount === 0 && !isWorking && (preview.createCount > 0 || preview.updateCount > 0));

  if (!canEdit) return null;

  const runPreview = async () => {
    if (!csvText.trim()) {
      setLocalError('Paste an event CSV before previewing.');
      return;
    }
    setIsWorking(true);
    setLocalError(null);
    setAppliedMessage(null);
    const result = await previewEventImport(tournament.id, csvText, { includeInactive });
    setIsWorking(false);
    setPreview(result);
  };

  const runApply = async () => {
    if (!preview) return;
    setIsWorking(true);
    setLocalError(null);
    const result = await applyEventImport(tournament.id, csvText, { includeInactive });
    setIsWorking(false);
    if (!result) return;
    setPreview(result);
    setAppliedMessage(`Applied: ${result.applied.created} created, ${result.applied.updated} updated, ${result.applied.skipped} skipped.`);
  };

  return (
    <View style={[styles.panel, themed.panel]}>
      <View style={styles.sectionHeader}>
        <Text style={[styles.sectionTitle, themed.titleText]}>Event Import</Text>
        {isWorking && <ActivityIndicator color={theme.colors.primary} />}
      </View>

      <TextInput
        style={[styles.input, styles.csvInput, themed.input]}
        value={csvText}
        onChangeText={(value) => {
          setCsvText(value);
          setPreview(null);
          setAppliedMessage(null);
        }}
        placeholder="Paste event CSV"
        placeholderTextColor={theme.colors.mutedSubtle}
        multiline
        editable={!isWorking}
      />

      <TouchableOpacity
        onPress={() => setIncludeInactive(value => !value)}
        disabled={isWorking}
        style={[styles.toggleRow, themed.toggleRow, includeInactive && themed.toggleRowActive]}
      >
        <View style={[styles.toggleTrack, includeInactive && styles.toggleTrackOn]}>
          <View style={[styles.toggleThumb, includeInactive && styles.toggleThumbOn]} />
        </View>
        <View style={styles.rowMain}>
          <Text style={[styles.toggleTitle, themed.titleText]}>Include inactive and merged rows</Text>
          <Text style={[styles.metaText, themed.mutedText]}>Disabled source events will be imported instead of skipped.</Text>
        </View>
      </TouchableOpacity>

      {(localError || appliedMessage) && (
        <Text style={[localError ? styles.errorText : styles.metaText, localError ? themed.errorText : themed.mutedText]}>
          {localError || appliedMessage}
        </Text>
      )}

      <View style={styles.buttonRow}>
        <TouchableOpacity
          onPress={runPreview}
          disabled={!canPreview}
          style={[styles.secondaryFullButton, styles.flexButton, themed.secondaryButton, !canPreview && styles.disabled]}
        >
          <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Preview</Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={runApply}
          disabled={!canApply}
          style={[styles.primaryButton, styles.flexButton, themed.primaryButton, !canApply && styles.disabled]}
        >
          <Text style={styles.primaryButtonText}>Apply Import</Text>
        </TouchableOpacity>
      </View>

      {preview && (
        <View style={[styles.shareBox, themed.shareBox]}>
          <Text style={[styles.shareTitle, themed.titleText]}>{preview.rowCount} rows read</Text>
          <Text style={[styles.metaText, themed.mutedText]}>{previewLine(preview)}</Text>
          {preview.warnings.map((warning) => (
            <Text key={warning} style={[styles.warningText, themed.warningText]}>{warning}</Text>
          ))}
          {preview.items.slice(0, 10).map((item) => (
            <View key={`${item.rowNumber}-${item.title}`} style={[styles.importRow, themed.divisionCard]}>
              <Text style={[styles.registrationName, themed.titleText]}>
                Row {item.rowNumber}: {actionLabel(item.action)} - {item.title}
              </Text>
              <Text style={[styles.metaText, themed.mutedText]}>
                {DIVISION_TYPE_LABELS[item.mapped.type]} - {DIVISION_FORMAT_LABELS[item.mapped.format]} - {item.mapped.pointsToWin} points
              </Text>
              {(item.mapped.startsAt || item.mapped.venue || item.mapped.maxEntrants || item.mapped.eventCost !== null) && (
                <Text style={[styles.metaText, themed.mutedText]}>
                  {[item.mapped.startsAt ? formatDate(item.mapped.startsAt, tournament.timezone) : null, item.mapped.venue, item.mapped.maxEntrants ? `Max ${item.mapped.maxEntrants}` : null, item.mapped.eventCost !== null ? `$${Number(item.mapped.eventCost).toFixed(2)}` : null]
                    .filter(Boolean)
                    .join(' - ')}
                </Text>
              )}
              <Text style={[styles.metaText, themed.mutedText]}>{item.reason}</Text>
              {item.warnings.map((warning) => (
                <Text key={warning} style={[styles.warningText, themed.warningText]}>{warning}</Text>
              ))}
            </View>
          ))}
          {preview.items.length > 10 && (
            <Text style={[styles.metaText, themed.mutedText]}>{preview.items.length - 10} more rows hidden in preview.</Text>
          )}
        </View>
      )}
    </View>
  );
}
