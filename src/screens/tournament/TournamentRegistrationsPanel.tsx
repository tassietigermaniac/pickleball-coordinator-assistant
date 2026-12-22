import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useAppStore } from '@/store/useAppStore';
import { useTournamentStore } from '@/store/tournamentStore';
import { useTheme } from '@/theme/theme';
import type { Registration, RegistrationStatus, TournamentDetail } from '@/db/database';
import {
  REGISTRATION_STATUS_LABELS,
  REGISTRATION_STATUSES,
  playerLabel,
  registrationLabel,
} from './tournamentDetailShared';
import { styles, tournamentDetailThemeStyles } from './tournamentDetailStyles';

export function TournamentRegistrationsPanel({
  tournament,
  canOrganise,
  canEdit,
}: {
  tournament: TournamentDetail;
  canOrganise: boolean;
  canEdit: boolean;
}) {
  const { theme } = useTheme();
  const themed = tournamentDetailThemeStyles(theme.colors);
  const players = useAppStore((state) => state.players);
  const loadPlayers = useAppStore((state) => state.loadPlayers);
  const addRegistration = useTournamentStore((state) => state.addRegistration);
  const updateRegistration = useTournamentStore((state) => state.updateRegistration);
  const removeRegistration = useTournamentStore((state) => state.removeRegistration);
  const [showRegistrationForm, setShowRegistrationForm] = useState(false);
  const [editingRegistrationId, setEditingRegistrationId] = useState<number | null>(null);
  const [registrationDivisionId, setRegistrationDivisionId] = useState<number | null>(null);
  const [registrationTeamName, setRegistrationTeamName] = useState('');
  const [registrationPlayer1Id, setRegistrationPlayer1Id] = useState<number | null>(null);
  const [registrationPlayer2Id, setRegistrationPlayer2Id] = useState<number | null>(null);
  const [registrationStatus, setRegistrationStatus] = useState<RegistrationStatus>('confirmed');
  const [registrationSeed, setRegistrationSeed] = useState('');
  const [playerSearch, setPlayerSearch] = useState('');
  const [registrationSaving, setRegistrationSaving] = useState(false);
  const [registrationError, setRegistrationError] = useState<string | null>(null);
  const [confirmDeleteRegistrationId, setConfirmDeleteRegistrationId] = useState<number | null>(null);

  const playersById = useMemo(() => new Map(players.map((player) => [player.id, player])), [players]);
  const filteredPlayers = useMemo(() => {
    const needle = playerSearch.trim().toLowerCase();
    const sorted = [...players].sort((a, b) => a.name.localeCompare(b.name));
    return needle
      ? sorted.filter((player) => player.name.toLowerCase().includes(needle)).slice(0, 8)
      : sorted.slice(0, 8);
  }, [playerSearch, players]);

  useEffect(() => {
    if (canOrganise && players.length === 0) {
      loadPlayers();
    }
  }, [canOrganise, loadPlayers, players.length]);

  useEffect(() => {
    if (registrationDivisionId) return;
    setRegistrationDivisionId(tournament.divisions[0]?.id ?? null);
  }, [registrationDivisionId, tournament]);

  const resetRegistrationForm = () => {
    setShowRegistrationForm(false);
    setEditingRegistrationId(null);
    setRegistrationDivisionId(tournament.divisions[0]?.id ?? null);
    setRegistrationTeamName('');
    setRegistrationPlayer1Id(null);
    setRegistrationPlayer2Id(null);
    setRegistrationStatus('confirmed');
    setRegistrationSeed('');
    setPlayerSearch('');
    setRegistrationError(null);
  };

  const startCreateRegistration = (divisionId?: number) => {
    resetRegistrationForm();
    setRegistrationDivisionId(divisionId ?? tournament.divisions[0]?.id ?? null);
    setShowRegistrationForm(true);
  };

  const startEditRegistration = (registration: Registration) => {
    setShowRegistrationForm(true);
    setEditingRegistrationId(registration.id);
    setRegistrationDivisionId(registration.divisionId);
    setRegistrationTeamName(registration.teamName ?? '');
    setRegistrationPlayer1Id(registration.player1Id);
    setRegistrationPlayer2Id(registration.player2Id);
    setRegistrationStatus(registration.status);
    setRegistrationSeed(registration.seed ? String(registration.seed) : '');
    setPlayerSearch('');
    setRegistrationError(null);
    setConfirmDeleteRegistrationId(null);
  };

  const selectRegistrationPlayer = (slot: 1 | 2, playerId: number) => {
    if (slot === 1) {
      setRegistrationPlayer1Id(playerId);
      if (registrationPlayer2Id === playerId) setRegistrationPlayer2Id(null);
    } else {
      setRegistrationPlayer2Id(playerId);
      if (registrationPlayer1Id === playerId) setRegistrationPlayer1Id(null);
    }
  };

  const saveRegistration = async () => {
    if (!registrationDivisionId) {
      setRegistrationError('Choose a division first.');
      return;
    }
    const division = tournament.divisions.find((item) => item.id === registrationDivisionId);
    if (!division) {
      setRegistrationError('Choose a valid division.');
      return;
    }
    if (division.type === 'singles' && registrationPlayer2Id) {
      setRegistrationError('Singles divisions cannot have a second player.');
      return;
    }
    if (registrationPlayer1Id && registrationPlayer2Id && registrationPlayer1Id === registrationPlayer2Id) {
      setRegistrationError('Choose two different players.');
      return;
    }
    const parsedSeed = registrationSeed.trim() ? Number(registrationSeed) : null;
    if (parsedSeed !== null && (!Number.isInteger(parsedSeed) || parsedSeed <= 0)) {
      setRegistrationError('Seed must be a positive whole number.');
      return;
    }

    setRegistrationSaving(true);
    const payload = {
      divisionId: registrationDivisionId,
      player1Id: registrationPlayer1Id,
      player2Id: registrationPlayer2Id,
      teamName: registrationTeamName.trim(),
      status: registrationStatus,
      seed: parsedSeed,
    };
    const ok = editingRegistrationId
      ? await updateRegistration(tournament.id, editingRegistrationId, {
          status: registrationStatus,
          seed: parsedSeed,
          teamName: payload.teamName,
          player1Id: payload.player1Id,
          player2Id: payload.player2Id,
        })
      : await addRegistration(tournament.id, payload);
    setRegistrationSaving(false);
    if (ok) resetRegistrationForm();
  };

  const deleteRegistration = async (registrationId: number) => {
    setRegistrationSaving(true);
    const ok = await removeRegistration(tournament.id, registrationId);
    setRegistrationSaving(false);
    if (ok) setConfirmDeleteRegistrationId(null);
  };

  return (
    <View style={[styles.panel, themed.panel]}>
      <View style={styles.sectionHeader}>
        <Text style={[styles.sectionTitle, themed.titleText]}>Registrations</Text>
        {canEdit && tournament.divisions.length > 0 && (
          <TouchableOpacity
            onPress={() => startCreateRegistration()}
            disabled={registrationSaving}
            style={[styles.compactButton, themed.secondaryButton, registrationSaving && styles.disabled]}
          >
            <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Add Team</Text>
          </TouchableOpacity>
        )}
      </View>

      {tournament.divisions.length === 0 ? (
        <Text style={[styles.metaText, themed.mutedText]}>Create a division before adding teams.</Text>
      ) : (
        tournament.divisions.map((division) => (
          <View key={`registrations-${division.id}`} style={[styles.divisionCard, themed.divisionCard]}>
            <View style={styles.sectionHeader}>
              <View style={styles.rowMain}>
                <Text style={[styles.divisionName, themed.titleText]}>{division.name}</Text>
                <Text style={[styles.metaText, themed.mutedText]}>
                  {division.registrations.length} team{division.registrations.length === 1 ? '' : 's'}
                </Text>
              </View>
              {canEdit && (
                <TouchableOpacity
                  onPress={() => startCreateRegistration(division.id)}
                  disabled={registrationSaving}
                  style={[styles.miniButton, themed.secondaryButton, registrationSaving && styles.disabled]}
                >
                  <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Add</Text>
                </TouchableOpacity>
              )}
            </View>

            {division.registrations.length === 0 ? (
              <Text style={[styles.metaText, themed.mutedText]}>No teams registered.</Text>
            ) : (
              division.registrations.map((registration) => (
                <View key={registration.id} style={[styles.registrationRow, themed.registrationRow]}>
                  <View style={styles.rowMain}>
                    <Text style={[styles.registrationName, themed.titleText]}>
                      {registration.seed ? `${registration.seed}. ` : ''}{registrationLabel(registration, playersById)}
                    </Text>
                    <Text style={[styles.metaText, themed.mutedText]}>
                      {division.type !== 'singles' && !registration.player2Id ? 'Needs partner' : REGISTRATION_STATUS_LABELS[registration.status]}
                      {registration.player1Id || registration.player2Id ? ` - ${[registration.player1Name ?? playerLabel(registration.player1Id, playersById), registration.player2Name ?? playerLabel(registration.player2Id, playersById)].filter(Boolean).join(' / ')}` : ''}
                    </Text>
                  </View>
                  {canEdit && (
                    <View style={styles.divisionActions}>
                      <TouchableOpacity
                        onPress={() => startEditRegistration(registration)}
                        disabled={registrationSaving}
                        style={[styles.miniButton, themed.secondaryButton, registrationSaving && styles.disabled]}
                      >
                        <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Edit</Text>
                      </TouchableOpacity>
                      {confirmDeleteRegistrationId === registration.id ? (
                        <>
                          <TouchableOpacity
                            onPress={() => deleteRegistration(registration.id)}
                            disabled={registrationSaving}
                            style={[styles.miniDangerButton, themed.dangerButton, registrationSaving && styles.disabled]}
                          >
                            <Text style={styles.dangerButtonText}>Confirm</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            onPress={() => setConfirmDeleteRegistrationId(null)}
                            disabled={registrationSaving}
                            style={[styles.miniButton, themed.secondaryButton]}
                          >
                            <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Cancel</Text>
                          </TouchableOpacity>
                        </>
                      ) : (
                        <TouchableOpacity
                          onPress={() => setConfirmDeleteRegistrationId(registration.id)}
                          disabled={registrationSaving}
                          style={[styles.miniButton, themed.dangerOutlineButton, registrationSaving && styles.disabled]}
                        >
                          <Text style={[styles.secondaryButtonText, themed.dangerOutlineText]}>Remove</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  )}
                </View>
              ))
            )}
          </View>
        ))
      )}

      {showRegistrationForm && canEdit && (
        <View style={[styles.divisionForm, themed.divisionForm]}>
          <Text style={[styles.shareTitle, themed.titleText]}>
            {editingRegistrationId ? 'Edit Team' : 'New Team'}
          </Text>
          {registrationError && <Text style={[styles.errorText, themed.errorText]}>{registrationError}</Text>}
          <View style={styles.optionGroup}>
            <Text style={[styles.optionLabel, themed.mutedText]}>Division</Text>
            <View style={styles.optionRow}>
              {tournament.divisions.map((division) => (
                <TouchableOpacity
                  key={division.id}
                  onPress={() => setRegistrationDivisionId(division.id)}
                  disabled={registrationSaving || Boolean(editingRegistrationId)}
                  style={[
                    styles.optionButton,
                    themed.optionButton,
                    registrationDivisionId === division.id && themed.optionButtonActive,
                  ]}
                >
                  <Text style={[
                    styles.optionButtonText,
                    themed.secondaryButtonText,
                    registrationDivisionId === division.id && styles.optionButtonTextActive,
                  ]}>
                    {division.name}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
          <TextInput
            style={[styles.input, themed.input]}
            value={registrationTeamName}
            onChangeText={setRegistrationTeamName}
            placeholder="Team name"
            placeholderTextColor={theme.colors.mutedSubtle}
            editable={!registrationSaving}
          />
          <View style={styles.numberRow}>
            <TextInput
              style={[styles.input, styles.numberInput, themed.input]}
              value={registrationSeed}
              onChangeText={setRegistrationSeed}
              placeholder="Seed"
              placeholderTextColor={theme.colors.mutedSubtle}
              keyboardType="number-pad"
              editable={!registrationSaving}
            />
          </View>
          <View style={styles.optionGroup}>
            <Text style={[styles.optionLabel, themed.mutedText]}>Status</Text>
            <View style={styles.optionRow}>
              {REGISTRATION_STATUSES.map((status) => (
                <TouchableOpacity
                  key={status}
                  onPress={() => setRegistrationStatus(status)}
                  disabled={registrationSaving || !editingRegistrationId}
                  style={[
                    styles.optionButton,
                    themed.optionButton,
                    registrationStatus === status && themed.optionButtonActive,
                  ]}
                >
                  <Text style={[
                    styles.optionButtonText,
                    themed.secondaryButtonText,
                    registrationStatus === status && styles.optionButtonTextActive,
                  ]}>
                    {REGISTRATION_STATUS_LABELS[status]}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
          <TextInput
            style={[styles.input, themed.input]}
            value={playerSearch}
            onChangeText={setPlayerSearch}
            placeholder="Search club players"
            placeholderTextColor={theme.colors.mutedSubtle}
            editable={!registrationSaving}
          />
          <View style={styles.selectedPlayerRow}>
            <Text style={[styles.metaText, themed.mutedText]}>
              Player 1: {playerLabel(registrationPlayer1Id, playersById) ?? 'None'}
            </Text>
            <Text style={[styles.metaText, themed.mutedText]}>
              Player 2: {playerLabel(registrationPlayer2Id, playersById) ?? 'None'}
            </Text>
          </View>
          <View style={styles.playerResultList}>
            {filteredPlayers.map((player) => (
              <View key={player.id} style={styles.playerResultRow}>
                <Text style={[styles.playerResultName, themed.titleText]} numberOfLines={1}>
                  {player.name}
                </Text>
                <TouchableOpacity
                  onPress={() => selectRegistrationPlayer(1, player.id)}
                  disabled={registrationSaving}
                  accessibilityLabel={`Select ${player.name} as player 1`}
                  style={[styles.miniButton, themed.secondaryButton]}
                >
                  <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>P1</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => selectRegistrationPlayer(2, player.id)}
                  disabled={registrationSaving}
                  accessibilityLabel={`Select ${player.name} as player 2`}
                  style={[styles.miniButton, themed.secondaryButton]}
                >
                  <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>P2</Text>
                </TouchableOpacity>
              </View>
            ))}
          </View>
          <View style={styles.buttonRow}>
            <TouchableOpacity
              onPress={saveRegistration}
              disabled={registrationSaving || !registrationDivisionId}
              style={[styles.primaryButton, styles.flexButton, themed.primaryButton, (registrationSaving || !registrationDivisionId) && styles.disabled]}
            >
              {registrationSaving ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryButtonText}>Save Team</Text>}
            </TouchableOpacity>
            <TouchableOpacity
              onPress={resetRegistrationForm}
              disabled={registrationSaving}
              style={[styles.cancelButton, themed.secondaryButton]}
            >
              <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </View>
  );
}
