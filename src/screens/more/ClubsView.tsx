import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, TextInput, ActivityIndicator } from 'react-native';
import { useAppStore } from '@/store/useAppStore';
import { useTheme } from '@/theme/theme';
import { styles, moreThemeStyles } from './moreStyles';
import { MoreScreenSurface, MoreSubHeader } from './MoreShared';

// ---------------------------------------------------------------------------

export function ClubsView({ onBack }: { onBack: () => void }) {
  const { clubs, loadClubs, createClub, renameClub, deleteClub, selectedClubId, selectClub } = useAppStore();
  const { theme } = useTheme();
  const themed = moreThemeStyles(theme.colors);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [pendingDeleteClubId, setPendingDeleteClubId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    await loadClubs();
    setLoading(false);
  }, [loadClubs]);

  useEffect(() => { load(); }, []);

  const handleCreate = async () => {
    if (!newName.trim()) { setError('Club name is required.'); return; }
    setError(null); setCreating(true);
    try {
      await createClub(newName.trim());
      setNewName('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create club.');
    } finally { setCreating(false); }
  };

  const handleRenameOpen = (id: number, name: string) => {
    setEditingId(id); setEditName(name); setPendingDeleteClubId(null); setError(null);
  };

  const handleRenameSave = async () => {
    if (!editingId || !editName.trim()) { setError('Club name is required.'); return; }
    setError(null);
    try {
      await renameClub(editingId, editName.trim());
      setEditingId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rename club.');
    }
  };

  const handleDelete = async (id: number, _name: string) => {
    if (pendingDeleteClubId === id) {
      try {
        await deleteClub(id);
        setPendingDeleteClubId(null);
        await load();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to delete club.');
      }
      return;
    }
    setEditingId(null);
    setError(null);
    setPendingDeleteClubId(id);
  };

  const currentClub = selectedClubId === 'all' ? null : clubs.find((c) => c.id === selectedClubId);

  return (
    <MoreScreenSurface>
      <MoreSubHeader title="Manage Clubs" onBack={onBack} />
      <ScrollView contentContainerStyle={[styles.listContent, themed.listContent]} keyboardShouldPersistTaps="handled">
        {error && <View style={styles.userErrorBox}><Text style={styles.userErrorText}>{error}</Text></View>}

        {/* Club context selector */}
        <Text style={[styles.exportSectionLabel, themed.sectionLabel]}>Currently Viewing</Text>
        <View style={[styles.clubSearchResults, themed.card, { marginBottom: 20 }]}>
          <TouchableOpacity
            style={[styles.clubSearchResultRow, selectedClubId === 'all' && styles.clubSearchResultRowActive, selectedClubId === 'all' && themed.selectedCard]}
            onPress={() => selectClub('all')}
          >
            <Text style={[styles.clubSearchResultName, themed.menuItemTitle, selectedClubId === 'all' && themed.primaryText]}>
              All Clubs
            </Text>
          </TouchableOpacity>
          {clubs.map((club) => {
            const active = selectedClubId === club.id;
            return (
              <TouchableOpacity
                key={club.id}
                style={[styles.clubSearchResultRow, active && styles.clubSearchResultRowActive, active && themed.selectedCard]}
                onPress={() => selectClub(club.id)}
              >
                <Text style={[styles.clubSearchResultName, themed.menuItemTitle, active && themed.primaryText]}>
                  {club.name}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={[styles.exportSectionLabel, themed.sectionLabel, { marginTop: 20 }]}>Add New Club</Text>
        <View style={styles.clubAddRow}>
          <TextInput
            style={[styles.userInput, themed.input, { flex: 1, marginBottom: 0 }]}
            placeholder="Club name"
            placeholderTextColor={theme.colors.mutedSubtle}
            value={newName}
            onChangeText={setNewName}
          />
          <TouchableOpacity style={[styles.clubAddBtn, creating && { opacity: 0.6 }]} onPress={handleCreate} disabled={creating}>
            {creating ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.clubAddBtnText}>Add</Text>}
          </TouchableOpacity>
        </View>

        <Text style={[styles.exportSectionLabel, themed.sectionLabel, { marginTop: 20 }]}>Clubs ({clubs.length})</Text>
        {loading ? <ActivityIndicator /> : clubs.length === 0 ? (
          <Text style={[styles.empty, themed.emptyText]}>No clubs yet.</Text>
        ) : clubs.map((club) => {
          const isEditing = editingId === club.id;
          return (
            <View key={club.id} style={[styles.userCard, themed.card]}>
              {isEditing ? (
                <View style={[styles.userEditPanel, themed.panel, { flexDirection: 'row', alignItems: 'center', gap: 8 }]}>
                  <TextInput
                    style={[styles.userInput, themed.input, { flex: 1, marginBottom: 0 }]}
                    value={editName}
                    onChangeText={setEditName}
                    autoFocus
                  />
                  <TouchableOpacity style={styles.saveBtn} onPress={handleRenameSave}>
                    <Text style={styles.saveBtnText}>Save</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.cancelBtn} onPress={() => setEditingId(null)}>
                    <Text style={styles.cancelBtnText}>✕</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <>
                  <View style={styles.userRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.userRowName, themed.menuItemTitle]}>{club.name}</Text>
                      <Text style={[{ fontSize: 12 }, themed.menuItemSub]}>{club.memberCount} member{club.memberCount !== 1 ? 's' : ''}</Text>
                    </View>
                    <View style={styles.userRowActions}>
                      <TouchableOpacity onPress={() => handleRenameOpen(club.id, club.name)} style={styles.userEditBtn}>
                        <Text style={styles.userEditBtnText}>Rename</Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => handleDelete(club.id, club.name)} style={styles.userDeleteBtn}>
                        <Text style={styles.userDeleteText}>Delete</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                  {pendingDeleteClubId === club.id && (
                    <View style={styles.inlineDeleteBox}>
                      <Text style={styles.inlineDeleteText}>
                        Delete club "{club.name}"? Club members will be unassigned. Match and player data will remain.
                      </Text>
                      <View style={styles.inlineDeleteButtons}>
                        <TouchableOpacity onPress={() => handleDelete(club.id, club.name)} style={styles.inlineDeleteConfirmBtn}>
                          <Text style={styles.inlineDeleteConfirmText}>Delete</Text>
                        </TouchableOpacity>
                        <TouchableOpacity onPress={() => setPendingDeleteClubId(null)} style={styles.inlineDeleteCancelBtn}>
                          <Text style={styles.inlineDeleteCancelText}>Cancel</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}
                </>
              )}
            </View>
          );
        })}
      </ScrollView>
    </MoreScreenSurface>
  );
}

// ---------------------------------------------------------------------------
// OpenSports sync
