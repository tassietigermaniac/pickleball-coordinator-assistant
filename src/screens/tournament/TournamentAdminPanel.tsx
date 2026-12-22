import React, { useState } from 'react';
import { Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useTournamentStore } from '@/store/tournamentStore';
import { useTheme } from '@/theme/theme';
import type { TournamentDetail } from '@/db/database';
import { publicTournamentApiUrl, publicTournamentUrl, STATUS_LABELS, STATUS_NEXT } from './tournamentDetailShared';
import { styles, tournamentDetailThemeStyles } from './tournamentDetailStyles';

export function TournamentAdminPanel({
  tournament,
  onDeleted,
}: {
  tournament: TournamentDetail;
  onDeleted: () => void;
}) {
  const { theme } = useTheme();
  const themed = tournamentDetailThemeStyles(theme.colors);
  const advanceTournamentStatus = useTournamentStore((state) => state.advanceTournamentStatus);
  const deleteTournament = useTournamentStore((state) => state.deleteTournament);
  const generatePublicToken = useTournamentStore((state) => state.generatePublicToken);
  const purgeImportedData = useTournamentStore((state) => state.purgeImportedData);
  const revokePublicToken = useTournamentStore((state) => state.revokePublicToken);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmPurge, setConfirmPurge] = useState(false);
  const [purgeText, setPurgeText] = useState('');
  const [purgeMessage, setPurgeMessage] = useState<string | null>(null);
  const nextStatus = STATUS_NEXT[tournament.status];

  const advance = async () => {
    if (!nextStatus) return;
    setSaving(true);
    await advanceTournamentStatus(tournament.id);
    setSaving(false);
  };

  const togglePublicToken = async () => {
    setSaving(true);
    if (tournament.publicToken) {
      await revokePublicToken(tournament.id);
    } else {
      await generatePublicToken(tournament.id);
    }
    setSaving(false);
  };

  const remove = async () => {
    setSaving(true);
    const deleted = await deleteTournament(tournament.id);
    setSaving(false);
    if (deleted) onDeleted();
  };

  const purgeImports = async () => {
    setSaving(true);
    const result = await purgeImportedData(tournament.id, purgeText);
    setSaving(false);
    if (!result) return;
    setPurgeMessage(`Purged ${result.purged.divisions} imported divisions, ${result.purged.registrations} registrations, ${result.purged.matches} matches, ${result.purged.matchSets} score rows, ${result.purged.pools} pools, ${result.purged.poolMembers} pool members, and ${result.purged.segments} segments.`);
    setPurgeText('');
    setConfirmPurge(false);
  };

  return (
    <View style={[styles.panel, themed.panel]}>
      <Text style={[styles.sectionTitle, themed.titleText]}>Tournament Admin</Text>
      {nextStatus ? (
        <TouchableOpacity
          onPress={advance}
          disabled={saving}
          style={[styles.primaryButton, themed.primaryButton, saving && styles.disabled]}
        >
          <Text style={styles.primaryButtonText}>Advance to {STATUS_LABELS[nextStatus]}</Text>
        </TouchableOpacity>
      ) : (
        <Text style={[styles.metaText, themed.mutedText]}>This tournament is complete.</Text>
      )}

      <View style={[styles.shareBox, themed.shareBox]}>
        <Text style={[styles.shareTitle, themed.titleText]}>Public share token</Text>
        <Text style={[styles.metaText, themed.mutedText]}>
          {tournament.publicToken ? tournament.publicToken : 'No public token generated'}
        </Text>
        {tournament.publicToken && (
          <>
            <Text style={[styles.metaText, themed.mutedText]}>
              Public page: {publicTournamentUrl(tournament.publicToken)}
            </Text>
            <Text style={[styles.metaText, themed.mutedText]}>
              Read-only API URL: {publicTournamentApiUrl(tournament.publicToken)}
            </Text>
          </>
        )}
        <TouchableOpacity
          onPress={togglePublicToken}
          disabled={saving}
          style={[styles.secondaryFullButton, themed.secondaryButton, saving && styles.disabled]}
        >
          <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>
            {tournament.publicToken ? 'Revoke Public Token' : 'Generate Public Token'}
          </Text>
        </TouchableOpacity>
      </View>

      {confirmPurge ? (
        <View style={[styles.deleteBox, themed.deleteBox]}>
          <Text style={[styles.deleteText, themed.deleteText]}>
            This removes imported event divisions and all dependent tournament registrations, pools, segments, matches, scores, and raw imported event payloads for this tournament.
          </Text>
          <TextInput
            style={[styles.input, themed.input]}
            value={purgeText}
            onChangeText={setPurgeText}
            placeholder="Type PURGE IMPORTS"
            placeholderTextColor={theme.colors.mutedSubtle}
            editable={!saving}
          />
          <View style={styles.buttonRow}>
            <TouchableOpacity
              onPress={purgeImports}
              disabled={saving || purgeText !== 'PURGE IMPORTS'}
              style={[styles.dangerButton, themed.dangerButton, (saving || purgeText !== 'PURGE IMPORTS') && styles.disabled]}
            >
              <Text style={styles.dangerButtonText}>Purge Imported Data</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => {
                setConfirmPurge(false);
                setPurgeText('');
              }}
              disabled={saving}
              style={[styles.cancelButton, themed.secondaryButton]}
            >
              <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <TouchableOpacity
          onPress={() => {
            setConfirmPurge(true);
            setPurgeMessage(null);
          }}
          disabled={saving}
          style={[styles.secondaryFullButton, themed.dangerOutlineButton, saving && styles.disabled]}
        >
          <Text style={[styles.secondaryButtonText, themed.dangerOutlineText]}>Purge Imported Data</Text>
        </TouchableOpacity>
      )}

      {purgeMessage && <Text style={[styles.metaText, themed.mutedText]}>{purgeMessage}</Text>}

      {tournament.status === 'draft' && (
        confirmDelete ? (
          <View style={[styles.deleteBox, themed.deleteBox]}>
            <Text style={[styles.deleteText, themed.deleteText]}>
              Delete this draft tournament?
            </Text>
            <View style={styles.buttonRow}>
              <TouchableOpacity
                onPress={remove}
                disabled={saving}
                style={[styles.dangerButton, themed.dangerButton, saving && styles.disabled]}
              >
                <Text style={styles.dangerButtonText}>Delete Draft</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setConfirmDelete(false)}
                disabled={saving}
                style={[styles.cancelButton, themed.secondaryButton]}
              >
                <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Cancel</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <TouchableOpacity
            onPress={() => setConfirmDelete(true)}
            disabled={saving}
            style={[styles.secondaryFullButton, themed.dangerOutlineButton, saving && styles.disabled]}
          >
            <Text style={[styles.secondaryButtonText, themed.dangerOutlineText]}>Delete Draft Tournament</Text>
          </TouchableOpacity>
        )
      )}
    </View>
  );
}
