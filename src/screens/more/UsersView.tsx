import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, Alert, TextInput, ActivityIndicator, Modal, Keyboard } from 'react-native';
import { useAppStore } from '@/store/useAppStore';
import { getAllPlayers, setUserTournamentRole, type Player, type UserClubMembership } from '@/db/database';
import { useTheme } from '@/theme/theme';
import { HintIcon } from '@/components/HintIcon';
import type { AssignableUserRole, TournamentRole, UserRole } from '@/types/auth';
import { styles, moreThemeStyles } from './moreStyles';
import { MoreScreenSurface, MoreSubHeader } from './MoreShared';

// ---------------------------------------------------------------------------

const ROLE_LABELS: Record<string, string> = {
  superuser: 'Superuser',
  admin: 'Admin',
  coordinator: 'Coordinator',
  viewer: 'Viewer',
};

const TOURNAMENT_ROLE_LABELS: Record<string, string> = {
  organiser: 'Tournament Organiser',
  participant: 'Tournament Participant',
};

type UserRecord2 = { id: number; username: string; role: UserRole; tournamentRole: TournamentRole | null; clubId: number | null; linkedPlayerId: number | null; atpEnabled: boolean; clubs?: UserClubMembership[]; clubIds?: number[] };
type EditingUser = { id: number; username: string; newPassword: string; role: AssignableUserRole; tournamentRole: TournamentRole | null; clubId: number | null; linkedPlayerId: number | null; atpEnabled: boolean; clubs: UserClubMembership[]; clubIds: number[] };
type ClubOption = { id: number; name: string };
const ADMIN_ASSIGNABLE_ROLES: readonly AssignableUserRole[] = [
  'admin', 'coordinator', 'viewer',
];
const STAFF_ASSIGNABLE_ROLES: readonly AssignableUserRole[] = ['coordinator', 'viewer'];

function RoleBadge({ role }: { role: string }) {
  return (
    <View style={[
      styles.roleBadge,
      role === 'superuser' && styles.roleBadgeSuperuser,
      role === 'admin' && styles.roleBadgeAdmin,
      role === 'viewer' && styles.roleBadgeViewer,
    ]}>
      <Text style={[
        styles.roleBadgeText,
        role === 'superuser' && styles.roleBadgeTextSuperuser,
        role === 'admin' && styles.roleBadgeTextAdmin,
        role === 'viewer' && styles.roleBadgeTextViewer,
      ]}>
        {ROLE_LABELS[role] ?? role}
      </Text>
    </View>
  );
}

function ClubSearchPicker({
  clubs,
  selectedClubId,
  onSelect,
  onClear,
}: {
  clubs: ClubOption[];
  selectedClubId: number | null;
  onSelect: (id: number) => void;
  onClear: () => void;
}) {
  const { theme } = useTheme();
  const themed = moreThemeStyles(theme.colors);
  const [query, setQuery] = useState('');
  const selectedClub = selectedClubId === null ? null : clubs.find((club) => club.id === selectedClubId) ?? null;
  const filteredClubs = React.useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matches = needle
      ? clubs.filter((club) => club.name.toLowerCase().includes(needle))
      : clubs;
    return matches
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 12);
  }, [clubs, query]);

  return (
    <View style={styles.clubSearchPicker}>
      <TextInput
        style={[styles.userInput, themed.input, styles.clubSearchInput]}
        placeholder="Search clubs"
        placeholderTextColor={theme.colors.mutedSubtle}
        value={query}
        onChangeText={setQuery}
        autoCorrect={false}
        clearButtonMode="while-editing"
      />
      <View style={[styles.clubSearchSelected, themed.selectedCard]}>
        <View style={styles.clubSearchSelectedText}>
          <Text style={[styles.linkedPlayerSelectedLabel, themed.primaryText]}>Selected club</Text>
          <Text style={[styles.linkedPlayerSelectedName, themed.menuItemTitle]}>
            {selectedClub?.name ?? 'No club'}
          </Text>
        </View>
        {selectedClubId !== null ? (
          <TouchableOpacity style={styles.linkedPlayerClearBtn} onPress={onClear}>
            <Text style={styles.linkedPlayerClearText}>Clear</Text>
          </TouchableOpacity>
        ) : null}
      </View>
      <View style={[styles.clubSearchResults, themed.card]}>
        <TouchableOpacity
          style={[styles.clubSearchResultRow, selectedClubId === null && styles.clubSearchResultRowActive, selectedClubId === null && themed.selectedCard]}
          onPress={onClear}
        >
          <Text style={[styles.clubSearchResultName, themed.menuItemTitle, selectedClubId === null && themed.primaryText]}>
            No club
          </Text>
        </TouchableOpacity>
        {filteredClubs.map((club) => {
          const active = selectedClubId === club.id;
          return (
            <TouchableOpacity
              key={club.id}
              style={[styles.clubSearchResultRow, active && styles.clubSearchResultRowActive, active && themed.selectedCard]}
              onPress={() => onSelect(club.id)}
            >
              <Text style={[styles.clubSearchResultName, themed.menuItemTitle, active && themed.primaryText]}>
                {club.name}
              </Text>
            </TouchableOpacity>
          );
        })}
        {clubs.length > filteredClubs.length ? (
          <Text style={[styles.clubSearchMoreHint, themed.menuItemSub]}>
            Showing {filteredClubs.length} of {clubs.length}. Keep typing to narrow the list.
          </Text>
        ) : null}
        {clubs.length > 0 && filteredClubs.length === 0 ? (
          <Text style={[styles.clubSearchMoreHint, themed.menuItemSub]}>No clubs match that search.</Text>
        ) : null}
      </View>
    </View>
  );
}

function ClubAccessEditor({
  clubs,
  memberships,
  primaryClubId,
  busyClubId,
  onAdd,
  onRemove,
}: {
  clubs: ClubOption[];
  memberships: UserClubMembership[];
  primaryClubId: number | null;
  busyClubId: number | null;
  onAdd: (clubId: number) => void;
  onRemove: (clubId: number) => void;
}) {
  const { theme } = useTheme();
  const themed = moreThemeStyles(theme.colors);
  const [query, setQuery] = useState('');
  const membershipIds = new Set(memberships.map((club) => club.id));
  const availableClubs = clubs
    .filter((club) => !membershipIds.has(club.id))
    .filter((club) => club.name.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 8);
  const canRemoveAny = memberships.length > 1;
  const canRemovePrimary = canRemoveAny && primaryClubId !== null && membershipIds.has(primaryClubId);

  return (
    <View style={styles.clubAccessBox}>
      {canRemovePrimary && (
        <View style={styles.clubAccessWarning}>
          <Text style={styles.clubAccessWarningText}>
            Removing the primary club will automatically choose another assigned club as this user's default.
          </Text>
        </View>
      )}
      <View style={styles.clubChipWrap}>
        {memberships.length === 0 ? (
          <Text style={[styles.menuItemSub, { marginBottom: 8 }]}>
            No club memberships yet. Add at least one club before this user can access club data.
          </Text>
        ) : memberships.map((club) => {
          const isPrimary = primaryClubId === club.id;
          const removing = busyClubId === club.id;
          return (
            <View key={club.id} style={[styles.clubAccessChip, themed.selectedCard]}>
              <View style={styles.clubAccessChipText}>
                <Text style={[styles.clubAccessName, themed.menuItemTitle]}>{club.name}</Text>
                <Text style={[styles.clubAccessMeta, themed.menuItemSub]}>
                  {isPrimary ? 'Primary/default club' : 'Additional access'}
                </Text>
              </View>
              {isPrimary && <Text style={styles.clubPrimaryBadge}>Primary</Text>}
              {canRemoveAny ? (
                <TouchableOpacity
                  style={[styles.clubAccessRemoveBtn, removing && styles.btnDisabled]}
                  onPress={() => onRemove(club.id)}
                  disabled={removing}
                >
                  <Text style={styles.clubAccessRemoveText}>{removing ? '...' : 'Remove'}</Text>
                </TouchableOpacity>
              ) : (
                <Text style={[styles.clubAccessRequired, themed.menuItemSub]}>Required</Text>
              )}
            </View>
          );
        })}
      </View>

      {clubs.length > memberships.length ? (
        <>
          <TextInput
            style={[styles.userInput, themed.input, styles.clubSearchInput]}
            placeholder="Search clubs to add"
            placeholderTextColor={theme.colors.mutedSubtle}
            value={query}
            onChangeText={setQuery}
            autoCorrect={false}
            clearButtonMode="while-editing"
          />
          <View style={[styles.clubSearchResults, themed.card]}>
            {availableClubs.length === 0 ? (
              <Text style={[styles.clubSearchMoreHint, themed.menuItemSub]}>
                {query.trim() ? 'No unassigned clubs match that search.' : 'All clubs are already assigned.'}
              </Text>
            ) : availableClubs.map((club) => {
              const adding = busyClubId === club.id;
              return (
                <TouchableOpacity
                  key={club.id}
                  style={[styles.clubSearchResultRow, adding && styles.btnDisabled]}
                  onPress={() => {
                    onAdd(club.id);
                    setQuery('');
                  }}
                  disabled={adding}
                >
                  <Text style={[styles.clubSearchResultName, themed.menuItemTitle]}>
                    {adding ? 'Adding...' : `Add ${club.name}`}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </>
      ) : null}
    </View>
  );
}

export function YourClubsPanel({
  clubs,
  selectedClubId,
  onSelect,
}: {
  clubs: UserClubMembership[];
  selectedClubId: number | 'all';
  onSelect: (clubId: number) => void;
}) {
  const { theme } = useTheme();
  const themed = moreThemeStyles(theme.colors);
  if (clubs.length <= 1) return null;

  return (
    <View style={[styles.yourClubsCard, themed.menuItem]}>
      <Text style={[styles.exportSectionLabel, themed.sectionLabel]}>Your Clubs</Text>
      <Text style={[styles.menuItemSub, themed.menuItemSub, { marginBottom: 10 }]}>
        Switch the club context for players, sessions, matchups and live scoring.
      </Text>
      <View style={styles.yourClubsList}>
        {clubs.map((club) => {
          const active = selectedClubId === club.id;
          return (
            <View key={club.id} style={[styles.yourClubRow, active && themed.selectedCard]}>
              <View style={styles.clubAccessChipText}>
                <Text style={[styles.clubAccessName, themed.menuItemTitle]}>{club.name}</Text>
                <Text style={[styles.clubAccessMeta, themed.menuItemSub]}>
                  {active ? 'Currently selected' : 'Available to switch'}
                </Text>
              </View>
              {active ? (
                <Text style={styles.clubPrimaryBadge}>Active</Text>
              ) : (
                <TouchableOpacity
                  accessibilityLabel={`Switch to ${club.name}`}
                  accessibilityRole="button"
                  style={styles.userEditBtn}
                  onPress={() => onSelect(club.id)}
                >
                  <Text style={styles.userEditBtnText}>Switch</Text>
                </TouchableOpacity>
              )}
            </View>
          );
        })}
      </View>
    </View>
  );
}

export function UsersView({ onBack }: { onBack: () => void }) {
  const { listUsers, createUser, editUser, deleteUser, addUserClub, removeUserClub, authUser, clubs, loadClubs } = useAppStore();
  const { theme } = useTheme();
  const themed = moreThemeStyles(theme.colors);
  const isSuperuser = authUser?.role === 'superuser';
  const isAdmin = authUser?.role === 'admin' || isSuperuser;
  const [users, setUsers] = useState<UserRecord2[]>([]);
  const [allPlayers, setAllPlayers] = useState<Player[]>([]);
  const [loading, setLoading] = useState(true);
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<AssignableUserRole>('coordinator');
  const [newClubId, setNewClubId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [editingUser, setEditingUser] = useState<EditingUser | null>(null);
  const [linkedPlayerSearch, setLinkedPlayerSearch] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [membershipBusyClubId, setMembershipBusyClubId] = useState<number | null>(null);
  const [pendingDeleteUserId, setPendingDeleteUserId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      const [userList, playerList] = await Promise.all([listUsers(), getAllPlayers()]);
      if (isAdmin) await loadClubs();
      setUsers(userList);
      setAllPlayers(playerList);
    } catch { /* ignore */ }
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const clubName = (id: number | null) => {
    if (!id) return null;
    return clubs.find((c) => c.id === id)?.name ?? null;
  };

  const membershipsFor = (u: Pick<UserRecord2, 'clubId' | 'clubs'>): UserClubMembership[] => {
    if (u.clubs && u.clubs.length > 0) return u.clubs;
    if (!u.clubId) return [];
    const fallback = clubs.find((club) => club.id === u.clubId);
    return fallback ? [{ id: fallback.id, name: fallback.name }] : [];
  };

  const linkedPlayerLabel = (linkedPlayerId: number | null) => {
    if (!linkedPlayerId) return 'No linked player';
    const player = allPlayers.find((p) => p.id === linkedPlayerId);
    return player ? `Linked to player: ${player.name}` : `Linked to player ID ${linkedPlayerId}`;
  };

  const refreshUserList = async (editedUserId?: number) => {
    const userList = await listUsers();
    setUsers(userList);
    if (editedUserId && editingUser?.id === editedUserId) {
      const updated = userList.find((u) => u.id === editedUserId);
      if (updated) {
        setEditingUser((current) => current ? {
          ...current,
          clubId: updated.clubId,
          linkedPlayerId: updated.linkedPlayerId,
          atpEnabled: Boolean(updated.atpEnabled),
          clubs: membershipsFor(updated),
          clubIds: updated.clubIds ?? membershipsFor(updated).map((club) => club.id),
        } : current);
      }
    }
  };

  const handleCreate = async () => {
    if (!newUsername.trim() || !newPassword) { setError('Username and password are required.'); return; }
    setError(null);
    setCreating(true);
    try {
      await createUser(newUsername.trim(), newPassword, newRole, newClubId);
      setNewUsername(''); setNewPassword(''); setNewRole('coordinator'); setNewClubId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create user.');
    } finally { setCreating(false); }
  };

  const handleEditOpen = (u: UserRecord2) => {
    if (u.role === 'superuser') return;
    const memberships = membershipsFor(u);
    setEditingUser({
      id: u.id,
      username: u.username,
      newPassword: '',
      role: u.role,
      tournamentRole: u.tournamentRole ?? null,
      clubId: u.clubId,
      linkedPlayerId: u.linkedPlayerId,
      atpEnabled: Boolean(u.atpEnabled),
      clubs: memberships,
      clubIds: u.clubIds ?? memberships.map((club) => club.id),
    });
    setLinkedPlayerSearch('');
    setMembershipBusyClubId(null);
    setPendingDeleteUserId(null);
    setError(null);
  };

  const handleAddMembership = async (userId: number, clubId: number) => {
    setError(null);
    setMembershipBusyClubId(clubId);
    try {
      await addUserClub(userId, clubId);
      await refreshUserList(userId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add club access.');
    } finally {
      setMembershipBusyClubId(null);
    }
  };

  const handleRemoveMembership = async (userId: number, clubId: number) => {
    setError(null);
    setMembershipBusyClubId(clubId);
    try {
      await removeUserClub(userId, clubId);
      await refreshUserList(userId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove club access.');
    } finally {
      setMembershipBusyClubId(null);
    }
  };

  const handleEditSave = async () => {
    if (!editingUser) return;
    if (!editingUser.username.trim()) { setError('Username cannot be empty.'); return; }
    if (editingUser.newPassword && editingUser.newPassword.length < 6) { setError('New password must be at least 6 characters.'); return; }
    setError(null);
    setEditSaving(true);
    try {
      const updates: { username?: string; newPassword?: string; role?: AssignableUserRole; clubId?: number | null; linkedPlayerId?: number | null; atpEnabled?: boolean } = {};
      const original = users.find((u) => u.id === editingUser.id);
      if (editingUser.username.trim() !== original?.username) updates.username = editingUser.username.trim();
      if (editingUser.newPassword) updates.newPassword = editingUser.newPassword;
      if (isAdmin && editingUser.role !== original?.role) updates.role = editingUser.role;
      if (isAdmin && editingUser.clubId !== original?.clubId) updates.clubId = editingUser.clubId;
      if (editingUser.linkedPlayerId !== original?.linkedPlayerId) updates.linkedPlayerId = editingUser.linkedPlayerId;
      if (isAdmin && editingUser.atpEnabled !== Boolean(original?.atpEnabled)) updates.atpEnabled = editingUser.atpEnabled;
      if (Object.keys(updates).length > 0) await editUser(editingUser.id, updates);
      if (isAdmin && editingUser.tournamentRole !== (original?.tournamentRole ?? null)) {
        await setUserTournamentRole(editingUser.id, editingUser.tournamentRole);
      }
      setEditingUser(null);
      setLinkedPlayerSearch('');
      setMembershipBusyClubId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save changes.');
    } finally { setEditSaving(false); }
  };

  const handleDelete = async (u: UserRecord2) => {
    if (pendingDeleteUserId === u.id) {
      try {
        await deleteUser(u.id);
        setPendingDeleteUserId(null);
        await load();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to remove user.');
      }
      return;
    }
    setEditingUser(null);
    setLinkedPlayerSearch('');
    setMembershipBusyClubId(null);
    setError(null);
    setPendingDeleteUserId(u.id);
  };

  // Which users can this actor edit?
  const canEdit = (u: UserRecord2) => {
    if (u.id === authUser?.id) return false;
    if (u.role === 'superuser') return false;
    if (isSuperuser) return true;
    if (isAdmin) return u.role !== 'admin';
    return u.role === 'viewer'; // coordinator
  };

  return (
    <MoreScreenSurface>
      <MoreSubHeader title="Manage Users" onBack={onBack} />
      <ScrollView contentContainerStyle={[styles.listContent, themed.listContent]} keyboardShouldPersistTaps="handled">
        {error && <View style={styles.userErrorBox}><Text style={styles.userErrorText}>{error}</Text></View>}

        {isAdmin && (
          <>
            <Text style={[styles.exportSectionLabel, themed.sectionLabel]}>Add New User</Text>
            <TextInput style={[styles.userInput, themed.input]} placeholder="Username" placeholderTextColor={theme.colors.mutedSubtle} value={newUsername} onChangeText={setNewUsername} autoCapitalize="none" autoCorrect={false} />
            <TextInput style={[styles.userInput, themed.input]} placeholder="Password (min 6 chars)" placeholderTextColor={theme.colors.mutedSubtle} value={newPassword} onChangeText={setNewPassword} secureTextEntry />
            <Text style={[styles.roleSelectorLabel, themed.sectionLabel]}>Role</Text>
            <View style={styles.roleSelector}>
              {(isSuperuser ? ADMIN_ASSIGNABLE_ROLES : STAFF_ASSIGNABLE_ROLES).map((r) => (
                <TouchableOpacity key={r} style={[styles.roleSelectorBtn, themed.roleSelectorBtn, newRole === r && styles.roleSelectorBtnActive, newRole === r && themed.roleSelectorBtnActive]} onPress={() => setNewRole(r)}>
                  <Text style={[styles.roleSelectorText, themed.roleSelectorText, newRole === r && styles.roleSelectorTextActive]}>{ROLE_LABELS[r]}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {clubs.length > 0 && (
              <>
                <Text style={[styles.roleSelectorLabel, themed.sectionLabel]}>Club</Text>
                <ClubSearchPicker
                  clubs={clubs}
                  selectedClubId={newClubId}
                  onSelect={setNewClubId}
                  onClear={() => setNewClubId(null)}
                />
              </>
            )}
            <TouchableOpacity style={[styles.userAddBtn, creating && { opacity: 0.6 }]} onPress={handleCreate} disabled={creating}>
              {creating ? <ActivityIndicator color="#fff" /> : <Text style={styles.userAddBtnText}>Create User</Text>}
            </TouchableOpacity>
          </>
        )}

        {!isAdmin && authUser?.role === 'coordinator' && (
          <>
            <Text style={[styles.exportSectionLabel, themed.sectionLabel]}>Add Viewer Account</Text>
            <Text style={[styles.userClubTag, themed.menuItemSub, { marginBottom: 8 }]}>
              Viewers can see stats and session info but cannot make any changes.
            </Text>
            <TextInput style={[styles.userInput, themed.input]} placeholder="Username" placeholderTextColor={theme.colors.mutedSubtle} value={newUsername} onChangeText={setNewUsername} autoCapitalize="none" autoCorrect={false} />
            <TextInput style={[styles.userInput, themed.input]} placeholder="Password (min 6 chars)" placeholderTextColor={theme.colors.mutedSubtle} value={newPassword} onChangeText={setNewPassword} secureTextEntry />
            <TouchableOpacity style={[styles.userAddBtn, creating && { opacity: 0.6 }]} onPress={handleCreate} disabled={creating}>
              {creating ? <ActivityIndicator color="#fff" /> : <Text style={styles.userAddBtnText}>Create Viewer</Text>}
            </TouchableOpacity>
          </>
        )}

        <Text style={[styles.exportSectionLabel, themed.sectionLabel, isAdmin ? { marginTop: 24 } : {}]}>
          {isAdmin ? 'Current Users' : 'Viewer Accounts'}
        </Text>

        {loading ? <ActivityIndicator /> : users.map((u) => {
          const isEditing = editingUser?.id === u.id;
          return (
            <View key={u.id} style={[styles.userCard, themed.card]}>
              {/* Row header */}
              <View style={styles.userRow}>
                <View style={styles.userRowInfo}>
                  <Text style={[styles.userRowName, themed.menuItemTitle]}>{u.username}</Text>
                  <RoleBadge role={u.role} />
                  {u.tournamentRole && (
                    <View style={[styles.roleBadge, { backgroundColor: '#7c3aed' }]}>
                      <Text style={[styles.roleBadgeText, { color: '#fff' }]}>{TOURNAMENT_ROLE_LABELS[u.tournamentRole] ?? u.tournamentRole}</Text>
                    </View>
                  )}
                  {isAdmin && Boolean(u.atpEnabled) && <Text style={styles.userAtpBadge}>ATP</Text>}
                  <Text style={[
                    styles.userLinkedPlayerBadge,
                    u.linkedPlayerId ? styles.userLinkedPlayerBadgeLinked : styles.userLinkedPlayerBadgeMissing,
                  ]}>
                    {linkedPlayerLabel(u.linkedPlayerId)}
                  </Text>
                  {isAdmin && (
                    <Text style={[styles.userClubTag, themed.menuItemSub]}>
                      Primary: {clubName(u.clubId) ?? 'No club'}
                      {membershipsFor(u).length > 1 ? ` +${membershipsFor(u).length - 1} more` : ''}
                    </Text>
                  )}
                </View>
                <View style={styles.userRowActions}>
                  {u.id === authUser?.id && <Text style={styles.userYouBadge}>you</Text>}
                  {canEdit(u) && !isEditing && (
                    <TouchableOpacity
                      onPress={() => handleEditOpen(u)}
                      style={styles.userEditBtn}
                      accessibilityRole="button"
                      accessibilityLabel={`Edit ${u.username}`}
                    >
                      <Text style={styles.userEditBtnText}>Edit</Text>
                    </TouchableOpacity>
                  )}
                  {isAdmin && u.id !== authUser?.id && (u.role !== 'admin' || isSuperuser) && u.role !== 'superuser' && (
                    <TouchableOpacity
                      onPress={() => handleDelete(u)}
                      style={styles.userDeleteBtn}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${u.username}`}
                    >
                      <Text style={styles.userDeleteText}>Remove</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>

              {pendingDeleteUserId === u.id && !isEditing && (
                <View style={styles.inlineDeleteBox}>
                  <Text style={styles.inlineDeleteText}>
                    Remove "{u.username}"? They will no longer be able to log in.
                  </Text>
                  <View style={styles.inlineDeleteButtons}>
                    <TouchableOpacity onPress={() => handleDelete(u)} style={styles.inlineDeleteConfirmBtn}>
                      <Text style={styles.inlineDeleteConfirmText}>Remove</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => setPendingDeleteUserId(null)} style={styles.inlineDeleteCancelBtn}>
                      <Text style={styles.inlineDeleteCancelText}>Cancel</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {/* Inline edit panel */}
              {isEditing && editingUser && (
                <View style={[styles.userEditPanel, themed.panel]}>
                  <Text style={[styles.userEditPanelLabel, themed.sectionLabel]}>Username</Text>
                  <TextInput
                    style={[styles.userInput, themed.input]}
                    value={editingUser.username}
                    onChangeText={(v) => setEditingUser({ ...editingUser, username: v })}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  <Text style={[styles.userEditPanelLabel, themed.sectionLabel]}>New Password (leave blank to keep current)</Text>
                  <TextInput
                    style={[styles.userInput, themed.input]}
                    placeholder="Min 6 characters"
                    placeholderTextColor={theme.colors.mutedSubtle}
                    value={editingUser.newPassword}
                    onChangeText={(v) => setEditingUser({ ...editingUser, newPassword: v })}
                    secureTextEntry
                  />
                  {isAdmin && (
                    <>
                      <Text style={[styles.userEditPanelLabel, themed.sectionLabel]}>Role</Text>
                      <View style={styles.roleSelector}>
                        {(isSuperuser ? ADMIN_ASSIGNABLE_ROLES : STAFF_ASSIGNABLE_ROLES).map((r) => (
                          <TouchableOpacity
                            key={r}
                            style={[styles.roleSelectorBtn, themed.roleSelectorBtn, editingUser.role === r && styles.roleSelectorBtnActive, editingUser.role === r && themed.roleSelectorBtnActive]}
                            onPress={() => { setEditingUser({ ...editingUser, role: r }); setLinkedPlayerSearch(''); }}
                          >
                            <Text style={[styles.roleSelectorText, themed.roleSelectorText, editingUser.role === r && styles.roleSelectorTextActive]}>{ROLE_LABELS[r]}</Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                      <Text style={[styles.userEditPanelLabel, themed.sectionLabel]}>Tournament Role</Text>
                      <Text style={[styles.menuItemSub, { marginBottom: 8 }]}>
                        Grants access to create and manage tournaments (Organiser) or register as a participant. Independent of club role.
                      </Text>
                      <View style={styles.roleSelector}>
                        {([null, 'organiser', 'participant'] as (TournamentRole | null)[]).map((tr) => (
                          <TouchableOpacity
                            key={tr ?? 'none'}
                            style={[styles.roleSelectorBtn, themed.roleSelectorBtn, editingUser.tournamentRole === tr && styles.roleSelectorBtnActive, editingUser.tournamentRole === tr && themed.roleSelectorBtnActive]}
                            onPress={() => setEditingUser({ ...editingUser, tournamentRole: tr })}
                          >
                            <Text style={[styles.roleSelectorText, themed.roleSelectorText, editingUser.tournamentRole === tr && styles.roleSelectorTextActive]}>
                              {tr === null ? 'None' : tr === 'organiser' ? 'Organiser' : 'Participant'}
                            </Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                      <Text style={[styles.userEditPanelLabel, themed.sectionLabel]}>Primary Club</Text>
                      <Text style={[styles.menuItemSub, { marginBottom: 8 }]}>
                        Used as the default club when this user signs in. Extra club access is managed below.
                      </Text>
                      <ClubSearchPicker
                        clubs={clubs}
                        selectedClubId={editingUser.clubId}
                        onSelect={(clubId) => {
                          const linkedPlayerId = editingUser.clubId === clubId ? editingUser.linkedPlayerId : null;
                          setEditingUser({ ...editingUser, clubId, linkedPlayerId });
                          setLinkedPlayerSearch('');
                        }}
                        onClear={() => {
                          setEditingUser({ ...editingUser, clubId: null, linkedPlayerId: null });
                          setLinkedPlayerSearch('');
                        }}
                      />
                      <Text style={[styles.userEditPanelLabel, themed.sectionLabel]}>Club Access</Text>
                      <Text style={[styles.menuItemSub, { marginBottom: 8 }]}>
                        Controls which clubs this user can switch into. At least one club is required.
                      </Text>
                      <ClubAccessEditor
                        clubs={clubs}
                        memberships={editingUser.clubs}
                        primaryClubId={editingUser.clubId}
                        busyClubId={membershipBusyClubId}
                        onAdd={(clubId) => handleAddMembership(editingUser.id, clubId)}
                        onRemove={(clubId) => handleRemoveMembership(editingUser.id, clubId)}
                      />
                      <Text style={[styles.userEditPanelLabel, themed.sectionLabel]}>ATP Tracker</Text>
                      <Text style={[styles.menuItemSub, { marginBottom: 8 }]}>
                        Unlocks the ATP counter on player stat match history for this account.
                      </Text>
                      <View style={styles.roleSelector}>
                        <TouchableOpacity
                          style={[
                            styles.roleSelectorBtn,
                            themed.roleSelectorBtn,
                            editingUser.atpEnabled && styles.roleSelectorBtnActive,
                            editingUser.atpEnabled && themed.roleSelectorBtnActive,
                          ]}
                          onPress={() => setEditingUser({ ...editingUser, atpEnabled: true })}
                        >
                          <Text style={[
                            styles.roleSelectorText,
                            themed.roleSelectorText,
                            editingUser.atpEnabled && styles.roleSelectorTextActive,
                          ]}>Enabled</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[
                            styles.roleSelectorBtn,
                            themed.roleSelectorBtn,
                            !editingUser.atpEnabled && styles.roleSelectorBtnActive,
                            !editingUser.atpEnabled && themed.roleSelectorBtnActive,
                          ]}
                          onPress={() => setEditingUser({ ...editingUser, atpEnabled: false })}
                        >
                          <Text style={[
                            styles.roleSelectorText,
                            themed.roleSelectorText,
                            !editingUser.atpEnabled && styles.roleSelectorTextActive,
                          ]}>Disabled</Text>
                        </TouchableOpacity>
                      </View>
                    </>
                  )}
                  {(() => {
                    const selectedLinkedPlayer = allPlayers.find((p) => p.id === editingUser.linkedPlayerId) ?? null;
                    const linkableClubId = isAdmin
                      ? editingUser.clubId ?? selectedLinkedPlayer?.clubId ?? null
                      : authUser?.clubId ?? null;
                    const availablePlayers = linkableClubId
                      ? allPlayers.filter((p) => p.clubId === linkableClubId)
                      : [];
                    const linkedPlayerQuery = linkedPlayerSearch.trim().toLowerCase();
                    const filteredPlayers = linkedPlayerQuery
                      ? availablePlayers
                          .filter((p) => p.name.toLowerCase().includes(linkedPlayerQuery))
                          .slice(0, 20)
                      : [];
                    return (
                      <>
                        <Text style={[styles.userEditPanelLabel, themed.sectionLabel]}>Linked Player (optional)</Text>
                        <Text style={[styles.menuItemSub, { marginBottom: 8 }]}>
                          Used for personal stats, live scoring assignments, and "email my stats" features.
                        </Text>
                        {!linkableClubId && (
                          <Text style={[styles.menuItemSub, { marginBottom: 8 }]}>Assign a club to this user to link a player.</Text>
                        )}
                        {linkableClubId && (
                          <>
                            {selectedLinkedPlayer ? (
                              <View style={[styles.linkedPlayerSelectedCard, themed.selectedCard]}>
                                <View style={styles.linkedPlayerSelectedText}>
                                  <Text style={styles.linkedPlayerSelectedLabel}>Currently linked</Text>
                                  <Text style={[styles.linkedPlayerSelectedName, themed.menuItemTitle]}>
                                    {selectedLinkedPlayer.name} ({selectedLinkedPlayer.rating.toFixed(1)})
                                  </Text>
                                </View>
                                <TouchableOpacity
                                  style={styles.linkedPlayerClearBtn}
                                  onPress={() => { setEditingUser({ ...editingUser, linkedPlayerId: null }); setLinkedPlayerSearch(''); }}
                                >
                                  <Text style={styles.linkedPlayerClearText}>Clear</Text>
                                </TouchableOpacity>
                              </View>
                            ) : (
                              <Text style={[styles.menuItemSub, { marginBottom: 8 }]}>No linked player selected.</Text>
                            )}
                            <TextInput
                              style={[styles.userInput, themed.input]}
                              placeholder="Search players by name..."
                              placeholderTextColor={theme.colors.mutedSubtle}
                              value={linkedPlayerSearch}
                              onChangeText={setLinkedPlayerSearch}
                              autoCapitalize="none"
                              autoCorrect={false}
                              clearButtonMode="while-editing"
                            />
                            {availablePlayers.length === 0 ? (
                              <Text style={[styles.menuItemSub, { marginBottom: 8 }]}>No players in this club yet.</Text>
                            ) : linkedPlayerQuery.length === 0 ? (
                              <Text style={[styles.menuItemSub, { marginBottom: 8 }]}>Start typing to find a player by name.</Text>
                            ) : filteredPlayers.length === 0 ? (
                              <Text style={[styles.menuItemSub, { marginBottom: 8 }]}>No players match "{linkedPlayerSearch.trim()}".</Text>
                            ) : (
                              <View style={[styles.linkedPlayerResults, themed.card]}>
                                {filteredPlayers.map((p) => {
                                  const isSelected = editingUser.linkedPlayerId === p.id;
                                  return (
                                    <TouchableOpacity
                                      key={p.id}
                                      style={[styles.linkedPlayerResultRow, themed.resultRow, isSelected && styles.linkedPlayerResultRowActive, isSelected && themed.selectedCard]}
                                      onPress={() => { setEditingUser({ ...editingUser, linkedPlayerId: p.id }); setLinkedPlayerSearch(''); }}
                                    >
                                      <Text style={[styles.linkedPlayerResultName, themed.menuItemTitle, isSelected && styles.linkedPlayerResultNameActive]}>
                                        {p.name}
                                      </Text>
                                      <Text style={[styles.linkedPlayerResultMeta, themed.menuItemSub]}>Rating {p.rating.toFixed(1)}</Text>
                                    </TouchableOpacity>
                                  );
                                })}
                              </View>
                            )}
                          </>
                        )}
                      </>
                    );
                  })()}
                  <View style={styles.userEditPanelButtons}>
                    <TouchableOpacity style={[styles.userSaveBtn, editSaving && { opacity: 0.6 }]} onPress={handleEditSave} disabled={editSaving}>
                      {editSaving ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.userSaveBtnText}>Save Changes</Text>}
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.userCancelBtn} onPress={() => { setEditingUser(null); setLinkedPlayerSearch(''); setMembershipBusyClubId(null); setError(null); }}>
                      <Text style={styles.userCancelBtnText}>Cancel</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}
            </View>
          );
        })}
      </ScrollView>
    </MoreScreenSurface>
  );
}
