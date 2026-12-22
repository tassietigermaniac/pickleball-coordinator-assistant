import React, { useState } from 'react';
import { ActivityIndicator, Platform, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useTournamentStore } from '@/store/tournamentStore';
import { useTheme } from '@/theme/theme';
import type { Division, DivisionDrawMethod, DivisionFormat, DivisionType, TournamentDetail } from '@/db/database';
import {
  DIVISION_DRAW_METHOD_LABELS,
  DIVISION_DRAW_METHODS,
  DIVISION_FORMAT_LABELS,
  DIVISION_FORMATS,
  DIVISION_TYPE_LABELS,
  DIVISION_TYPES,
  STATUS_LABELS,
  divisionScoringLabel,
  formatDate,
} from './tournamentDetailShared';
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
  if (!date.trim()) return { error: 'Choose a date when setting a division time.' };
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

export function TournamentDivisionsPanel({
  tournament,
  canEdit,
  showLiveDivisionWarning,
}: {
  tournament: TournamentDetail;
  canEdit: boolean;
  showLiveDivisionWarning: boolean;
}) {
  const { theme } = useTheme();
  const themed = tournamentDetailThemeStyles(theme.colors);
  const createDivision = useTournamentStore((state) => state.createDivision);
  const updateDivision = useTournamentStore((state) => state.updateDivision);
  const deleteDivision = useTournamentStore((state) => state.deleteDivision);
  const [showDivisionForm, setShowDivisionForm] = useState(false);
  const [editingDivisionId, setEditingDivisionId] = useState<number | null>(null);
  const [divisionName, setDivisionName] = useState('');
  const [divisionType, setDivisionType] = useState<DivisionType>('doubles');
  const [divisionFormat, setDivisionFormat] = useState<DivisionFormat>('round_robin');
  const [divisionDrawMethod, setDivisionDrawMethod] = useState<DivisionDrawMethod>('random');
  const [pointsToWin, setPointsToWin] = useState('11');
  const [winByTwo, setWinByTwo] = useState(true);
  const [maxSets, setMaxSets] = useState('1');
  const [setsToWin, setSetsToWin] = useState('1');
  const [divisionStartDate, setDivisionStartDate] = useState('');
  const [divisionStartTime, setDivisionStartTime] = useState('');
  const [divisionVenue, setDivisionVenue] = useState('');
  const [divisionEventCost, setDivisionEventCost] = useState('');
  const [divisionMaxEntrants, setDivisionMaxEntrants] = useState('');
  const [divisionSaving, setDivisionSaving] = useState(false);
  const [divisionError, setDivisionError] = useState<string | null>(null);
  const [confirmDeleteDivisionId, setConfirmDeleteDivisionId] = useState<number | null>(null);

  const resetDivisionForm = () => {
    setShowDivisionForm(false);
    setEditingDivisionId(null);
    setDivisionName('');
    setDivisionType('doubles');
    setDivisionFormat('round_robin');
    setDivisionDrawMethod('random');
    setPointsToWin('11');
    setWinByTwo(true);
    setMaxSets('1');
    setSetsToWin('1');
    setDivisionStartDate('');
    setDivisionStartTime('');
    setDivisionVenue('');
    setDivisionEventCost('');
    setDivisionMaxEntrants('');
    setDivisionError(null);
  };

  const scrollDivisionFormIntoView = () => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    setTimeout(() => {
      document.getElementById('division-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 0);
  };

  const startCreateDivision = () => {
    resetDivisionForm();
    setShowDivisionForm(true);
    scrollDivisionFormIntoView();
  };

  const startEditDivision = (division: Division) => {
    const start = splitDateTime(division.startsAt);
    setShowDivisionForm(true);
    setEditingDivisionId(division.id);
    setDivisionName(division.name);
    setDivisionType(division.type);
    setDivisionFormat(division.format);
    setDivisionDrawMethod(division.drawMethod ?? 'seeded');
    setPointsToWin(String(division.pointsToWin));
    setWinByTwo(Boolean(division.winByTwo));
    setMaxSets(String(division.maxSets));
    setSetsToWin(String(division.setsToWin));
    setDivisionStartDate(start.date);
    setDivisionStartTime(start.time);
    setDivisionVenue(division.venue ?? '');
    setDivisionEventCost(division.eventCost === null || division.eventCost === undefined ? '' : String(division.eventCost));
    setDivisionMaxEntrants(division.maxEntrants === null || division.maxEntrants === undefined ? '' : String(division.maxEntrants));
    setDivisionError(null);
    setConfirmDeleteDivisionId(null);
    scrollDivisionFormIntoView();
  };

  const saveDivision = async () => {
    const parsedPoints = Number(pointsToWin);
    const parsedMaxSets = Number(maxSets);
    const parsedSetsToWin = Number(setsToWin);
    if (!divisionName.trim()) {
      setDivisionError('Division name is required.');
      return;
    }
    if (!Number.isInteger(parsedPoints) || parsedPoints <= 0) {
      setDivisionError('Points to win must be a positive whole number.');
      return;
    }
    if (!Number.isInteger(parsedMaxSets) || parsedMaxSets <= 0) {
      setDivisionError('Max sets must be a positive whole number.');
      return;
    }
    if (!Number.isInteger(parsedSetsToWin) || parsedSetsToWin <= 0 || parsedSetsToWin > parsedMaxSets) {
      setDivisionError('Sets to win must be positive and no greater than max sets.');
      return;
    }
    const start = combineDateTime(divisionStartDate, divisionStartTime);
    if (start.error) {
      setDivisionError(start.error);
      return;
    }
    const parsedCost = divisionEventCost.trim() ? Number(divisionEventCost) : null;
    if (parsedCost !== null && (!Number.isFinite(parsedCost) || parsedCost < 0)) {
      setDivisionError('Cost must be zero or more.');
      return;
    }
    const parsedMaxEntrants = divisionMaxEntrants.trim() ? Number(divisionMaxEntrants) : null;
    if (parsedMaxEntrants !== null && (!Number.isInteger(parsedMaxEntrants) || parsedMaxEntrants <= 0)) {
      setDivisionError('Max entrants must be a positive whole number.');
      return;
    }

    setDivisionSaving(true);
    const data = {
      name: divisionName.trim(),
      type: divisionType,
      format: divisionFormat,
      drawMethod: divisionDrawMethod,
      pointsToWin: parsedPoints,
      winByTwo,
      maxSets: parsedMaxSets,
      setsToWin: parsedSetsToWin,
      startsAt: start.value ?? null,
      venue: divisionVenue.trim() || null,
      eventCost: parsedCost,
      maxEntrants: parsedMaxEntrants,
    };
    const ok = editingDivisionId
      ? await updateDivision(tournament.id, editingDivisionId, data)
      : await createDivision(tournament.id, data);
    setDivisionSaving(false);
    if (ok) resetDivisionForm();
  };

  const removeDivision = async (divisionId: number) => {
    setDivisionSaving(true);
    const ok = await deleteDivision(tournament.id, divisionId);
    setDivisionSaving(false);
    if (ok) setConfirmDeleteDivisionId(null);
  };

  const renderDivisionForm = () => (
    <View nativeID="division-form" style={[styles.divisionForm, themed.divisionForm]}>
      <Text style={[styles.shareTitle, themed.titleText]}>
        {editingDivisionId ? 'Edit Division' : 'New Division'}
      </Text>
      {divisionError && <Text style={[styles.errorText, themed.errorText]}>{divisionError}</Text>}
      <TextInput
        style={[styles.input, themed.input]}
        value={divisionName}
        onChangeText={setDivisionName}
        placeholder="Division name"
        placeholderTextColor={theme.colors.mutedSubtle}
        editable={!divisionSaving}
      />
      <DateTimePickerPair
        label="Starts at"
        date={divisionStartDate}
        time={divisionStartTime}
        onDateChange={setDivisionStartDate}
        onTimeChange={setDivisionStartTime}
        disabled={divisionSaving}
      />
      <TextInput
        style={[styles.input, themed.input]}
        value={divisionVenue}
        onChangeText={setDivisionVenue}
        placeholder="Venue"
        placeholderTextColor={theme.colors.mutedSubtle}
        editable={!divisionSaving}
      />
      <View style={styles.numberRow}>
        <TextInput
          style={[styles.input, styles.numberInput, themed.input]}
          value={divisionMaxEntrants}
          onChangeText={setDivisionMaxEntrants}
          placeholder="Max entrants"
          placeholderTextColor={theme.colors.mutedSubtle}
          keyboardType="number-pad"
          editable={!divisionSaving}
        />
        <TextInput
          style={[styles.input, styles.numberInput, themed.input]}
          value={divisionEventCost}
          onChangeText={setDivisionEventCost}
          placeholder="Cost"
          placeholderTextColor={theme.colors.mutedSubtle}
          keyboardType="decimal-pad"
          editable={!divisionSaving}
        />
      </View>
      <View style={styles.optionGroup}>
        <Text style={[styles.optionLabel, themed.mutedText]}>Type</Text>
        <View style={styles.optionRow}>
          {DIVISION_TYPES.map((type) => (
            <TouchableOpacity
              key={type}
              onPress={() => setDivisionType(type)}
              disabled={divisionSaving}
              style={[
                styles.optionButton,
                themed.optionButton,
                divisionType === type && themed.optionButtonActive,
              ]}
            >
              <Text style={[
                styles.optionButtonText,
                themed.secondaryButtonText,
                divisionType === type && styles.optionButtonTextActive,
              ]}>
                {DIVISION_TYPE_LABELS[type]}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>
      <View style={styles.optionGroup}>
        <Text style={[styles.optionLabel, themed.mutedText]}>Format</Text>
        <View style={styles.optionRow}>
          {DIVISION_FORMATS.map((format) => (
            <TouchableOpacity
              key={format}
              onPress={() => setDivisionFormat(format)}
              disabled={divisionSaving}
              style={[
                styles.optionButton,
                themed.optionButton,
                divisionFormat === format && themed.optionButtonActive,
              ]}
            >
              <Text style={[
                styles.optionButtonText,
                themed.secondaryButtonText,
                divisionFormat === format && styles.optionButtonTextActive,
              ]}>
                {DIVISION_FORMAT_LABELS[format]}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>
      <View style={styles.optionGroup}>
        <Text style={[styles.optionLabel, themed.mutedText]}>Draw</Text>
        <View style={styles.optionRow}>
          {DIVISION_DRAW_METHODS.map((drawMethod) => (
            <TouchableOpacity
              key={drawMethod}
              onPress={() => setDivisionDrawMethod(drawMethod)}
              disabled={divisionSaving}
              style={[
                styles.optionButton,
                themed.optionButton,
                divisionDrawMethod === drawMethod && themed.optionButtonActive,
              ]}
            >
              <Text style={[
                styles.optionButtonText,
                themed.secondaryButtonText,
                divisionDrawMethod === drawMethod && styles.optionButtonTextActive,
              ]}>
                {DIVISION_DRAW_METHOD_LABELS[drawMethod]}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>
      <View style={styles.numberRow}>
        <TextInput
          style={[styles.input, styles.numberInput, themed.input]}
          value={pointsToWin}
          onChangeText={setPointsToWin}
          placeholder="Points to win"
          placeholderTextColor={theme.colors.mutedSubtle}
          keyboardType="number-pad"
          editable={!divisionSaving}
        />
        <TextInput
          style={[styles.input, styles.numberInput, themed.input]}
          value={maxSets}
          onChangeText={setMaxSets}
          placeholder="Max sets"
          placeholderTextColor={theme.colors.mutedSubtle}
          keyboardType="number-pad"
          editable={!divisionSaving}
        />
        <TextInput
          style={[styles.input, styles.numberInput, themed.input]}
          value={setsToWin}
          onChangeText={setSetsToWin}
          placeholder="Sets to win"
          placeholderTextColor={theme.colors.mutedSubtle}
          keyboardType="number-pad"
          editable={!divisionSaving}
        />
      </View>
      <TouchableOpacity
        onPress={() => setWinByTwo((v) => !v)}
        disabled={divisionSaving}
        style={[styles.toggleRow, themed.toggleRow, winByTwo && themed.toggleRowActive]}
      >
        <View style={[styles.toggleTrack, winByTwo && styles.toggleTrackOn]}>
          <View style={[styles.toggleThumb, winByTwo && styles.toggleThumbOn]} />
        </View>
        <View style={styles.rowMain}>
          <Text style={[styles.toggleTitle, themed.titleText]}>Win by 2</Text>
          <Text style={[styles.metaText, themed.mutedText]}>Require a two-point margin to win games.</Text>
        </View>
      </TouchableOpacity>
      <View style={styles.buttonRow}>
        <TouchableOpacity
          onPress={saveDivision}
          disabled={divisionSaving}
          style={[styles.primaryButton, styles.flexButton, themed.primaryButton, divisionSaving && styles.disabled]}
        >
          {divisionSaving ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryButtonText}>Save Division</Text>}
        </TouchableOpacity>
        <TouchableOpacity
          onPress={resetDivisionForm}
          disabled={divisionSaving}
          style={[styles.cancelButton, themed.secondaryButton]}
        >
          <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Cancel</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  return (
    <View style={[styles.panel, themed.panel]}>
      <View style={styles.sectionHeader}>
        <Text style={[styles.sectionTitle, themed.titleText]}>Divisions</Text>
        {canEdit && (
          <TouchableOpacity
            onPress={startCreateDivision}
            disabled={divisionSaving}
            style={[styles.compactButton, themed.secondaryButton, divisionSaving && styles.disabled]}
          >
            <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Add Division</Text>
          </TouchableOpacity>
        )}
      </View>

      {showLiveDivisionWarning && (
        <View style={[styles.warningBox, themed.warningBox]}>
          <Text style={[styles.warningText, themed.warningText]}>
            This tournament is already {STATUS_LABELS[tournament.status].toLowerCase()}. Division changes can affect registrations, seeding, and generated matches.
          </Text>
        </View>
      )}

      {showDivisionForm && canEdit && editingDivisionId === null && renderDivisionForm()}

      {tournament.divisions.length === 0 ? (
        <Text style={[styles.metaText, themed.mutedText]}>No divisions yet.</Text>
      ) : (
        tournament.divisions.map((division) => (
          <React.Fragment key={division.id}>
            <View style={[styles.divisionCard, themed.divisionCard]}>
              <View style={styles.divisionInfo}>
                <Text style={[styles.divisionName, themed.titleText]}>{division.name}</Text>
                <Text style={[styles.metaText, themed.mutedText]}>
                  {DIVISION_TYPE_LABELS[division.type]} - {DIVISION_FORMAT_LABELS[division.format]}
                </Text>
                <Text style={[styles.metaText, themed.mutedText]}>
                  {DIVISION_DRAW_METHOD_LABELS[division.drawMethod ?? 'seeded']}
                </Text>
                <Text style={[styles.metaText, themed.mutedText]}>{divisionScoringLabel(division)}</Text>
                {(division.startsAt || division.venue || division.eventCost !== null || division.maxEntrants !== null) && (
                  <Text style={[styles.metaText, themed.mutedText]}>
                    {[division.startsAt ? formatDate(division.startsAt, tournament.timezone) : null, division.venue, division.maxEntrants ? `Max ${division.maxEntrants}` : null, division.eventCost !== null ? `$${Number(division.eventCost).toFixed(2)}` : null]
                      .filter(Boolean)
                      .join(' - ')}
                  </Text>
                )}
              </View>
              {canEdit && (
                <View style={styles.divisionActions}>
                  <TouchableOpacity
                    onPress={() => startEditDivision(division)}
                    disabled={divisionSaving}
                    style={[styles.miniButton, themed.secondaryButton, divisionSaving && styles.disabled]}
                  >
                    <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Edit</Text>
                  </TouchableOpacity>
                  {confirmDeleteDivisionId === division.id ? (
                    <>
                      <TouchableOpacity
                        onPress={() => removeDivision(division.id)}
                        disabled={divisionSaving}
                        style={[styles.miniDangerButton, themed.dangerButton, divisionSaving && styles.disabled]}
                      >
                        <Text style={styles.dangerButtonText}>Confirm</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => setConfirmDeleteDivisionId(null)}
                        disabled={divisionSaving}
                        style={[styles.miniButton, themed.secondaryButton]}
                      >
                        <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Cancel</Text>
                      </TouchableOpacity>
                    </>
                  ) : (
                    <TouchableOpacity
                      onPress={() => setConfirmDeleteDivisionId(division.id)}
                      disabled={divisionSaving}
                      style={[styles.miniButton, themed.dangerOutlineButton, divisionSaving && styles.disabled]}
                    >
                      <Text style={[styles.secondaryButtonText, themed.dangerOutlineText]}>Delete</Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}
            </View>
            {showDivisionForm && canEdit && editingDivisionId === division.id && renderDivisionForm()}
          </React.Fragment>
        ))
      )}
    </View>
  );
}
