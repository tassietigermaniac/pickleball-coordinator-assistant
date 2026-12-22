import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useTournamentStore } from '@/store/tournamentStore';
import { useTheme } from '@/theme/theme';
import type { TournamentDetail } from '@/db/database';
import { deviceTimezone } from './tournamentDetailShared';
import { styles, tournamentDetailThemeStyles } from './tournamentDetailStyles';

function splitDateTime(value: string | null | undefined) {
  const match = String(value || '').match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/);
  return {
    date: match?.[1] ?? '',
    time: match?.[2] ?? '',
  };
}

function combineDateTime(date: string, time: string) {
  if (!date.trim() && !time.trim()) return { value: null };
  if (!date.trim()) return { error: 'Choose a date when setting a time.' };
  return { value: `${date.trim()} ${time.trim() || '00:00'}:00` };
}

function DateTimePickerPair({
  label,
  date,
  time,
  onDateChange,
  onTimeChange,
  disabled,
}: {
  label: string;
  date: string;
  time: string;
  onDateChange: (value: string) => void;
  onTimeChange: (value: string) => void;
  disabled: boolean;
}) {
  const { theme } = useTheme();
  const themed = tournamentDetailThemeStyles(theme.colors);
  const webInputStyle: React.CSSProperties = {
    flex: 1,
    minWidth: 150,
    border: `1px solid ${theme.colors.border}`,
    borderRadius: 8,
    padding: '10px 12px',
    fontSize: 15,
    color: theme.colors.text,
    backgroundColor: theme.colors.input,
  };

  return (
    <View style={styles.optionGroup}>
      <Text style={[styles.optionLabel, themed.mutedText]}>{label}</Text>
      <View style={styles.numberRow}>
        {Platform.OS === 'web' ? (
          <>
            {React.createElement('input', {
              type: 'date',
              value: date,
              disabled,
              onChange: (event: any) => onDateChange(event.target.value),
              style: webInputStyle,
              'aria-label': `${label} date`,
            })}
            {React.createElement('input', {
              type: 'time',
              value: time,
              disabled,
              onChange: (event: any) => onTimeChange(event.target.value),
              style: webInputStyle,
              'aria-label': `${label} time`,
            })}
          </>
        ) : (
          <>
            <TextInput
              style={[styles.input, styles.numberInput, themed.input]}
              value={date}
              onChangeText={onDateChange}
              placeholder="YYYY-MM-DD"
              placeholderTextColor={theme.colors.mutedSubtle}
              editable={!disabled}
            />
            <TextInput
              style={[styles.input, styles.numberInput, themed.input]}
              value={time}
              onChangeText={onTimeChange}
              placeholder="HH:mm"
              placeholderTextColor={theme.colors.mutedSubtle}
              editable={!disabled}
            />
          </>
        )}
      </View>
    </View>
  );
}

export function TournamentSettingsPanel({
  tournament,
  canEdit,
}: {
  tournament: TournamentDetail;
  canEdit: boolean;
}) {
  const { theme } = useTheme();
  const themed = tournamentDetailThemeStyles(theme.colors);
  const updateTournament = useTournamentStore((state) => state.updateTournament);
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [startDate, setStartDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endDate, setEndDate] = useState('');
  const [endTime, setEndTime] = useState('');
  const [timezone, setTimezone] = useState(deviceTimezone());
  const [ratingImpact, setRatingImpact] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const start = splitDateTime(tournament.startsAt);
    const end = splitDateTime(tournament.endsAt);
    setName(tournament.name);
    setNotes(tournament.notes ?? '');
    setStartDate(start.date);
    setStartTime(start.time);
    setEndDate(end.date);
    setEndTime(end.time);
    setTimezone(tournament.timezone || deviceTimezone());
    setRatingImpact(Boolean(tournament.ratingImpact));
  }, [tournament.id, tournament.name, tournament.notes, tournament.startsAt, tournament.endsAt, tournament.timezone, tournament.ratingImpact]);

  const save = async () => {
    if (!name.trim()) return;
    const start = combineDateTime(startDate, startTime);
    const end = combineDateTime(endDate, endTime);
    if (start.error || end.error) {
      setSettingsError(start.error ?? end.error ?? null);
      return;
    }
    setSettingsError(null);
    setSaving(true);
    await updateTournament(tournament.id, {
      name: name.trim(),
      notes,
      startsAt: start.value ?? null,
      endsAt: end.value ?? null,
      timezone: timezone.trim() || deviceTimezone(),
      ratingImpact,
    });
    setSaving(false);
  };

  return (
    <View style={[styles.panel, themed.panel]}>
      <Text style={[styles.sectionTitle, themed.titleText]}>Settings</Text>
      <TextInput
        style={[styles.input, themed.input]}
        value={name}
        onChangeText={setName}
        placeholder="Tournament name"
        placeholderTextColor={theme.colors.mutedSubtle}
        editable={canEdit && !saving}
      />
      <TextInput
        style={[styles.input, styles.notesInput, themed.input]}
        value={notes}
        onChangeText={setNotes}
        placeholder="Notes"
        placeholderTextColor={theme.colors.mutedSubtle}
        multiline
        editable={canEdit && !saving}
      />
      <DateTimePickerPair
        label="Starts at"
        date={startDate}
        time={startTime}
        onDateChange={setStartDate}
        onTimeChange={setStartTime}
        disabled={!canEdit || saving}
      />
      <DateTimePickerPair
        label="Ends at"
        date={endDate}
        time={endTime}
        onDateChange={setEndDate}
        onTimeChange={setEndTime}
        disabled={!canEdit || saving}
      />
      <View style={styles.optionGroup}>
        <Text style={[styles.optionLabel, themed.mutedText]}>Timezone</Text>
        <TextInput
          style={[styles.input, themed.input]}
          value={timezone}
          onChangeText={setTimezone}
          placeholder="Australia/Sydney"
          placeholderTextColor={theme.colors.mutedSubtle}
          editable={canEdit && !saving}
        />
        <Text style={[styles.metaText, themed.mutedText]}>
          Defaults to this device timezone. Imported event times are shown as tournament wall-clock times in this timezone.
        </Text>
      </View>
      {settingsError && <Text style={[styles.errorText, themed.errorText]}>{settingsError}</Text>}
      <TouchableOpacity
        onPress={() => canEdit && setRatingImpact((v) => !v)}
        disabled={!canEdit || saving}
        style={[styles.toggleRow, themed.toggleRow, ratingImpact && themed.toggleRowActive]}
      >
        <View style={[styles.toggleTrack, ratingImpact && styles.toggleTrackOn]}>
          <View style={[styles.toggleThumb, ratingImpact && styles.toggleThumbOn]} />
        </View>
        <View style={styles.rowMain}>
          <Text style={[styles.toggleTitle, themed.titleText]}>Rating impact</Text>
          <Text style={[styles.metaText, themed.mutedText]}>
            Keep off unless tournament results should change player ratings.
          </Text>
        </View>
      </TouchableOpacity>
      {canEdit && (
        <TouchableOpacity
          onPress={save}
          disabled={!name.trim() || saving}
          style={[styles.primaryButton, themed.primaryButton, (!name.trim() || saving) && styles.disabled]}
        >
          {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryButtonText}>Save Changes</Text>}
        </TouchableOpacity>
      )}
    </View>
  );
}
