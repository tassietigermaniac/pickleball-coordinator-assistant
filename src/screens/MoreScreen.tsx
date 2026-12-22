import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, Alert, TextInput, ActivityIndicator, Modal } from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { HintIcon } from '@/components/HintIcon';
import { HelpScreen } from './HelpScreen';
import { StatsScreen } from './StatsScreen';
import { useAppStore } from '@/store/useAppStore';
import { useTheme } from '@/theme/theme';
import { styles, moreThemeStyles } from './more/moreStyles';
import { MoreScreenSurface, MoreSubHeader } from './more/MoreShared';
import { MatchHistoryView } from './more/MatchHistoryView';
import { AuditLogView } from './more/AuditLogView';
import { DataHealthView } from './more/DataHealthView';
import { ExportView } from './more/ExportView';
import { UsersView, YourClubsPanel } from './more/UsersView';
import { ChangePasswordView } from './more/ChangePasswordView';
import { ClubsView } from './more/ClubsView';
import { OpenSportsView } from './more/OpenSportsView';
import { AppearanceView } from './more/AppearanceView';
import { ReportBugView } from './more/ReportBugView';
import { NotificationsView } from './more/NotificationsView';
import { MessagesView } from './more/MessagesView';

type MoreView = 'menu' | 'stats' | 'matchHistory' | 'auditLog' | 'dataHealth' | 'export' | 'users' | 'changePassword' | 'clubs' | 'opensports' | 'appearance' | 'help' | 'bugReport' | 'notifications' | 'messages';

export function MoreScreen() {
  const {
    resetAll,
    debugMode,
    toggleDebugMode,
    createDebugPlayers,
    createNamedPlayers,
    logout,
    authUser,
    players,
    loadPlayers,
    selectedClubId,
    selectClub,
    runDebugSimulation,
    tourOffered,
    startTour,
    setTourOffered,
    setAppMode,
  } = useAppStore();
  const { theme } = useTheme();
  const themed = moreThemeStyles(theme.colors);
  const navigation = useNavigation();
  const route = useRoute<any>();
  const [view, setView] = useState<MoreView>('menu');
  const [messageThreadToOpen, setMessageThreadToOpen] = useState<number | null>(null);
  const [tourStartError, setTourStartError] = useState<string | null>(null);

  const handleStartTour = useCallback(() => {
    if (selectedClubId === 'all') {
      const message = 'Choose a specific club before starting the guided tour. Session creation and live rounds do not work in all-clubs mode.';
      setTourStartError(message);
      Alert.alert('Select a club first', message);
      return;
    }
    setTourStartError(null);
    startTour();
  }, [selectedClubId, startTour]);

  const [creatingPlayers, setCreatingPlayers] = useState(false);
  const [runningSim, setRunningSim] = useState(false);
  const [namedPlayerCount, setNamedPlayerCount] = useState('18');
  const [namedRandomRatings, setNamedRandomRatings] = useState(true);
  const [creatingNamedPlayers, setCreatingNamedPlayers] = useState(false);
  const [resetStep, setResetStep] = useState(0);
  const [resetConfirmation, setResetConfirmation] = useState('');
  const [resetError, setResetError] = useState<string | null>(null);
  const [resettingAllData, setResettingAllData] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [showTourOffer, setShowTourOffer] = useState(false);
  const isSuperuser = authUser?.role === 'superuser';
  const isAdmin = authUser?.role === 'admin' || isSuperuser;
  const isCoordinator = authUser?.role === 'coordinator';
  const canUseTour = isAdmin || isCoordinator;
  const canUseTournamentMode = isAdmin || isCoordinator || authUser?.tournamentRole === 'organiser' || authUser?.tournamentRole === 'participant';
  const linkedPlayer = authUser?.linkedPlayerId ? players.find((player) => player.id === authUser.linkedPlayerId) ?? null : null;
  const linkedPlayerLabel = linkedPlayer
    ? `Linked to player: ${linkedPlayer.name}`
    : authUser?.linkedPlayerId
      ? `Linked to player ID ${authUser.linkedPlayerId}`
      : 'No linked player yet. Live self-assignment and personal stats need a user link.';

  // Reset to menu when this tab gains focus, unless another screen asked More to open a specific view.
  useFocusEffect(useCallback(() => {
    const requestedView = route.params?.openView as MoreView | undefined;
    const requestedThreadId = Number(route.params?.threadId);
    setView(requestedView ?? 'menu');
    if (requestedView === 'messages' && Number.isSafeInteger(requestedThreadId) && requestedThreadId > 0) {
      setMessageThreadToOpen(requestedThreadId);
    }
    setResetStep(0);
    setResetConfirmation('');
    setResetError(null);
    setConfirmSignOut(false);
    setTourStartError(null);
    if (canUseTour && selectedClubId !== 'all' && !tourOffered && !requestedView) {
      setShowTourOffer(true);
    }
    if (authUser?.linkedPlayerId) {
      loadPlayers().catch(() => {});
    }
  }, [authUser?.linkedPlayerId, canUseTour, loadPlayers, route.params?.openView, route.params?.threadId, selectedClubId, tourOffered]));

  // Also reset to menu when the More tab is pressed while already on it
  useEffect(() => {
    const unsubscribe = (navigation as any).addListener('tabPress', () => {
      (navigation as any).setParams?.({ openView: undefined });
      setView('menu');
      setResetStep(0);
      setResetConfirmation('');
      setResetError(null);
      setConfirmSignOut(false);
      setTourStartError(null);
    });
    return unsubscribe;
  }, [navigation]);

  const backToMenu = () => {
    (navigation as any).setParams?.({ openView: undefined });
    setMessageThreadToOpen(null);
    setView('menu');
  };

  const handleResetAllData = async () => {
    if (resetConfirmation !== 'DELETE ALL DATA') {
      setResetError('Type DELETE ALL DATA to confirm.');
      return;
    }
    setResettingAllData(true);
    setResetError(null);
    try {
      await resetAll(resetConfirmation);
      setResetStep(0);
      setResetConfirmation('');
      window.alert('All app data except user accounts has been deleted.');
    } catch (err) {
      setResetError(err instanceof Error ? err.message : 'Reset failed.');
    } finally {
      setResettingAllData(false);
    }
  };

  const handleInitialMessageThreadOpened = useCallback(() => {
    setMessageThreadToOpen(null);
    (navigation as any).setParams?.({ openView: 'messages', threadId: undefined });
  }, [navigation]);

  const openMessageThreadFromNotification = useCallback((threadId: number) => {
    setMessageThreadToOpen(threadId);
    setView('messages');
    (navigation as any).setParams?.({ openView: 'messages', threadId });
  }, [navigation]);

  if (view === 'matchHistory') return <MatchHistoryView onBack={backToMenu} />;
  if (view === 'auditLog') return <AuditLogView onBack={backToMenu} />;
  if (view === 'dataHealth') return <DataHealthView onBack={backToMenu} />;
  if (view === 'export') return <ExportView onBack={backToMenu} />;
  if (view === 'users') return <UsersView onBack={backToMenu} />;
  if (view === 'changePassword') return <ChangePasswordView onBack={backToMenu} />;
  if (view === 'clubs') return <ClubsView onBack={backToMenu} />;
  if (view === 'opensports') return <OpenSportsView onBack={backToMenu} />;
  if (view === 'appearance') return <AppearanceView onBack={backToMenu} />;
  if (view === 'bugReport') return <ReportBugView onBack={backToMenu} isAdmin={isAdmin} />;
  if (view === 'notifications') return (
    <NotificationsView
      onBack={backToMenu}
      onOpenMessageThread={openMessageThreadFromNotification}
    />
  );
  if (view === 'messages') return (
    <MessagesView
      initialThreadId={messageThreadToOpen}
      onBack={backToMenu}
      onInitialThreadOpened={handleInitialMessageThreadOpened}
    />
  );
  if (view === 'stats') return (
    <MoreScreenSurface>
      <MoreSubHeader title="Stats" onBack={backToMenu} />
      <StatsScreen />
    </MoreScreenSurface>
  );
  if (view === 'help') return (
    <MoreScreenSurface>
      <MoreSubHeader title="Help & Guide" onBack={backToMenu} />
      <HelpScreen />
    </MoreScreenSurface>
  );

  return (
    <ScrollView contentContainerStyle={[styles.menuContainer, themed.menuContainer]}>
      <Modal
        animationType="fade"
        onRequestClose={() => setShowTourOffer(false)}
        transparent
        visible={showTourOffer}
      >
        <View style={styles.offerModalRoot}>
          <TouchableOpacity activeOpacity={1} onPress={() => setShowTourOffer(false)} style={styles.offerOverlay} />
          <View style={[styles.offerSheet, themed.card]}>
            <View style={[styles.offerHandle, { backgroundColor: theme.colors.border }]} />
            <Text style={[styles.offerTitle, themed.menuItemTitle]}>New to the app?</Text>
            <Text style={[styles.offerBody, themed.menuItemSub]}>
              Want a quick walkthrough of how to run a session, publish a round, and review live scoring?
            </Text>
            <TouchableOpacity
              onPress={() => {
                setShowTourOffer(false);
                handleStartTour();
              }}
              style={[styles.offerPrimaryButton, { backgroundColor: theme.colors.primary }]}
            >
              <Text style={styles.offerPrimaryText}>Start tour</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setShowTourOffer(false)} style={styles.offerSecondaryButton}>
              <Text style={[styles.offerSecondaryText, themed.mutedText]}>Maybe later</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => {
                setShowTourOffer(false);
                setTourOffered(true);
              }}
              style={styles.offerSecondaryButton}
            >
              <Text style={[styles.offerSecondaryText, themed.mutedText]}>Don't show again</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Text style={[styles.menuHeading, themed.menuHeading]}>More</Text>

      <View style={[styles.profileCard, themed.menuItem]}>
        <View style={styles.profileIdentity}>
          <View style={styles.profileAvatar}>
            <Text style={styles.profileAvatarText}>{authUser?.username?.slice(0, 1).toUpperCase() ?? 'A'}</Text>
          </View>
          <View style={styles.profileText}>
            <Text style={[styles.profileName, themed.menuItemTitle]}>{authUser?.username ?? 'Account'}</Text>
            <Text style={[styles.profileSub, themed.menuItemSub]}>
              Signed in as {authUser?.role ?? 'user'}
            </Text>
            <Text style={[styles.profileLinkStatus, authUser?.linkedPlayerId ? themed.profileLinkGood : themed.profileLinkWarn]}>
              {linkedPlayerLabel}
            </Text>
          </View>
        </View>
        {confirmSignOut ? (
          <View style={styles.inlineConfirmRow}>
            <Text style={styles.inlineConfirmText}>Sign out?</Text>
            <TouchableOpacity onPress={logout} style={styles.inlineConfirmYes}>
              <Text style={styles.inlineConfirmYesText}>Yes</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setConfirmSignOut(false)} style={styles.inlineConfirmNo}>
              <Text style={styles.inlineConfirmNoText}>No</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity onPress={() => setConfirmSignOut(true)} style={styles.profileSignOutBtn}>
            <Text style={styles.menuSignOut}>Sign Out</Text>
          </TouchableOpacity>
        )}
      </View>

      {tourStartError && (
        <View style={styles.userErrorBox}>
          <Text style={styles.userErrorText}>{tourStartError}</Text>
        </View>
      )}

      {authUser && authUser.role !== 'admin' && authUser.role !== 'superuser' && (
        <YourClubsPanel
          clubs={authUser.clubs}
          selectedClubId={selectedClubId}
          onSelect={selectClub}
        />
      )}

      {canUseTour && (
        <TouchableOpacity
          style={[styles.menuItem, themed.menuItem]}
          onPress={() => {
            setShowTourOffer(false);
            handleStartTour();
          }}
        >
          <Text style={styles.menuItemIcon}>↺</Text>
          <View style={styles.menuItemText}>
            <Text style={[styles.menuItemTitle, themed.menuItemTitle]}>Relaunch Tour</Text>
            <Text style={[styles.menuItemSub, themed.menuItemSub]}>Walk through the coordinator flow again</Text>
          </View>
          <Text style={[styles.menuChevron, themed.menuChevron]}>›</Text>
        </TouchableOpacity>
      )}

      <TouchableOpacity style={[styles.menuItem, themed.menuItem]} onPress={() => setView('stats')}>
        <Text style={styles.menuItemIcon}>📊</Text>
        <View style={styles.menuItemText}>
          <Text style={[styles.menuItemTitle, themed.menuItemTitle]}>Stats</Text>
          <Text style={[styles.menuItemSub, themed.menuItemSub]}>Leaderboard, player profiles and match records</Text>
        </View>
        <Text style={[styles.menuChevron, themed.menuChevron]}>›</Text>
      </TouchableOpacity>

      {authUser && (
        <TouchableOpacity style={[styles.menuItem, themed.menuItem]} onPress={() => setView('appearance')}>
          <Text style={styles.menuItemIcon}>🎨</Text>
          <View style={styles.menuItemText}>
            <Text style={[styles.menuItemTitle, themed.menuItemTitle]}>Appearance</Text>
            <Text style={[styles.menuItemSub, themed.menuItemSub]}>
              Theme, dark mode and display colors
            </Text>
          </View>
          <Text style={[styles.menuChevron, themed.menuChevron]}>›</Text>
        </TouchableOpacity>
      )}

      {canUseTournamentMode && (
        <TouchableOpacity style={[styles.menuItem, themed.menuItem]} onPress={() => setAppMode('tournament')}>
          <Text style={styles.menuItemIcon}>T</Text>
          <View style={styles.menuItemText}>
            <Text style={[styles.menuItemTitle, themed.menuItemTitle]}>Tournament Mode</Text>
            <Text style={[styles.menuItemSub, themed.menuItemSub]}>
              Open the separate tournament workspace
            </Text>
          </View>
          <Text style={[styles.menuChevron, themed.menuChevron]}>â€º</Text>
        </TouchableOpacity>
      )}

      <TouchableOpacity style={[styles.menuItem, themed.menuItem]} onPress={() => setView('changePassword')}>
        <Text style={styles.menuItemIcon}>🔑</Text>
        <View style={styles.menuItemText}>
          <Text style={[styles.menuItemTitle, themed.menuItemTitle]}>Account & Security</Text>
          <Text style={[styles.menuItemSub, themed.menuItemSub]}>Email, password resets and personal stats email</Text>
        </View>
        <Text style={[styles.menuChevron, themed.menuChevron]}>›</Text>
      </TouchableOpacity>

      {(isAdmin || authUser?.role === 'coordinator') && (
        <TouchableOpacity style={[styles.menuItem, themed.menuItem]} onPress={() => setView('users')}>
          <Text style={styles.menuItemIcon}>👥</Text>
          <View style={styles.menuItemText}>
            <Text style={[styles.menuItemTitle, themed.menuItemTitle]}>Manage Users</Text>
            <Text style={[styles.menuItemSub, themed.menuItemSub]}>
              {isAdmin ? 'Add or remove user accounts' : 'Edit viewer accounts'}
            </Text>
          </View>
          <Text style={[styles.menuChevron, themed.menuChevron]}>›</Text>
        </TouchableOpacity>
      )}

      {(isAdmin || authUser?.role === 'coordinator') && (
        <TouchableOpacity style={[styles.menuItem, themed.menuItem]} onPress={() => setView('opensports')}>
          <Text style={styles.menuItemIcon}>🔗</Text>
          <View style={styles.menuItemText}>
            <View style={styles.menuItemTitleRow}>
              <Text style={[styles.menuItemTitle, themed.menuItemTitle]}>OpenSports Sync</Text>
              <HintIcon
                title="OpenSports Sync"
                body="Paste an OpenSports event link and the app will import attendees, add missing players, and update availability for matchup generation."
              />
            </View>
            <Text style={[styles.menuItemSub, themed.menuItemSub]}>Import attendees before generating matchups.</Text>
          </View>
          <Text style={[styles.menuChevron, themed.menuChevron]}>›</Text>
        </TouchableOpacity>
      )}

      <TouchableOpacity style={[styles.menuItem, themed.menuItem]} onPress={() => setView('help')}>
        <Text style={styles.menuItemIcon}>❓</Text>
        <View style={styles.menuItemText}>
          <Text style={[styles.menuItemTitle, themed.menuItemTitle]}>Help & Guide</Text>
          <Text style={[styles.menuItemSub, themed.menuItemSub]}>How to use Pickleball Manager</Text>
        </View>
        <Text style={[styles.menuChevron, themed.menuChevron]}>›</Text>
      </TouchableOpacity>

      <TouchableOpacity style={[styles.menuItem, themed.menuItem]} onPress={() => setView('bugReport')}>
        <Text style={styles.menuItemIcon}>🐞</Text>
        <View style={styles.menuItemText}>
          <Text style={[styles.menuItemTitle, themed.menuItemTitle]}>Report a Bug</Text>
          <Text style={[styles.menuItemSub, themed.menuItemSub]}>
            {isAdmin ? 'Submit a bug or review all reports' : 'Tell us what went wrong'}
          </Text>
        </View>
        <Text style={[styles.menuChevron, themed.menuChevron]}>›</Text>
      </TouchableOpacity>

      <TouchableOpacity style={[styles.menuItem, themed.menuItem]} onPress={() => setView('matchHistory')}>
        <Text style={styles.menuItemIcon}>📋</Text>
        <View style={styles.menuItemText}>
          <Text style={[styles.menuItemTitle, themed.menuItemTitle]}>Match History</Text>
          <Text style={[styles.menuItemSub, themed.menuItemSub]}>View, edit or delete all recorded matches</Text>
        </View>
        <Text style={[styles.menuChevron, themed.menuChevron]}>›</Text>
      </TouchableOpacity>

      {(isAdmin || authUser?.role === 'coordinator') && (
        <TouchableOpacity style={[styles.menuItem, themed.menuItem]} onPress={() => setView('auditLog')}>
          <Text style={styles.menuItemIcon}>🔍</Text>
          <View style={styles.menuItemText}>
            <Text style={[styles.menuItemTitle, themed.menuItemTitle]}>Match Audit</Text>
            <Text style={[styles.menuItemSub, themed.menuItemSub]}>Review recorded, edited and deleted results</Text>
          </View>
          <Text style={[styles.menuChevron, themed.menuChevron]}>›</Text>
        </TouchableOpacity>
      )}

      <TouchableOpacity style={[styles.menuItem, themed.menuItem]} onPress={() => setView('export')}>
        <Text style={styles.menuItemIcon}>📤</Text>
        <View style={styles.menuItemText}>
          <Text style={[styles.menuItemTitle, themed.menuItemTitle]}>Export Data</Text>
          <Text style={[styles.menuItemSub, themed.menuItemSub]}>Save player or session stats as a CSV file</Text>
        </View>
        <Text style={[styles.menuChevron, themed.menuChevron]}>›</Text>
      </TouchableOpacity>

      {isAdmin && (
        <>
          <TouchableOpacity style={[styles.menuItem, themed.menuItem]} onPress={() => setView('clubs')}>
            <Text style={styles.menuItemIcon}>🏢</Text>
            <View style={styles.menuItemText}>
              <Text style={[styles.menuItemTitle, themed.menuItemTitle]}>Manage Clubs</Text>
              <Text style={[styles.menuItemSub, themed.menuItemSub]}>Create, rename or delete clubs</Text>
            </View>
            <Text style={[styles.menuChevron, themed.menuChevron]}>›</Text>
          </TouchableOpacity>

          <TouchableOpacity style={[styles.menuItem, themed.menuItem]} onPress={() => setView('dataHealth')}>
            <Text style={styles.menuItemIcon}>✅</Text>
            <View style={styles.menuItemText}>
              <Text style={[styles.menuItemTitle, themed.menuItemTitle]}>Data Health</Text>
              <Text style={[styles.menuItemSub, themed.menuItemSub]}>Check matches, stats and session state</Text>
            </View>
            <Text style={[styles.menuChevron, themed.menuChevron]}>›</Text>
          </TouchableOpacity>

          <TouchableOpacity style={[styles.menuItem, themed.menuItem, styles.menuItemDebug, themed.menuItemDebug]} onPress={toggleDebugMode}>
            <Text style={styles.menuItemIcon}>🐛</Text>
            <View style={styles.menuItemText}>
              <Text style={[styles.menuItemTitle, themed.menuItemTitle]}>Debug Mode</Text>
              <Text style={[styles.menuItemSub, themed.menuItemSub]}>Developer tools for testing</Text>
            </View>
            <View style={[styles.toggleTrack, debugMode && styles.toggleTrackOn]}>
              <View style={[styles.toggleThumb, debugMode && styles.toggleThumbOn]} />
            </View>
          </TouchableOpacity>

          {debugMode && (
            <View style={[styles.debugPanel, themed.debugPanel]}>
              <Text style={[styles.debugPanelTitle, themed.debugPanelTitle]}>Debug Tools</Text>
              <TouchableOpacity
                style={[styles.debugButton, creatingPlayers && styles.debugButtonDisabled]}
                disabled={creatingPlayers}
                onPress={async () => {
                  setCreatingPlayers(true);
                  await createDebugPlayers();
                  setCreatingPlayers(false);
                  window.alert('26 debug players created.');
                }}
              >
                {creatingPlayers
                  ? <ActivityIndicator color="#fff" />
                  : <Text style={styles.debugButtonText}>Create 26 Players</Text>
                }
              </TouchableOpacity>
              <View style={styles.debugNamedPlayersPanel}>
                <Text style={[styles.debugPanelTitle, themed.debugPanelTitle]}>Add Named Players</Text>
                <View style={styles.debugNamedRow}>
                  <Text style={[styles.debugNamedLabel, themed.menuItemSub]}>Count</Text>
                  <TextInput
                    style={[styles.debugNamedInput, themed.input]}
                    value={namedPlayerCount}
                    onChangeText={setNamedPlayerCount}
                    keyboardType="numeric"
                    maxLength={3}
                    selectTextOnFocus
                  />
                </View>
                <View style={styles.debugNamedRow}>
                  <Text style={[styles.debugNamedLabel, themed.menuItemSub]}>Random ratings</Text>
                  <TouchableOpacity
                    style={[styles.toggleTrack, namedRandomRatings && styles.toggleTrackOn]}
                    onPress={() => setNamedRandomRatings((v) => !v)}
                  >
                    <View style={[styles.toggleThumb, namedRandomRatings && styles.toggleThumbOn]} />
                  </TouchableOpacity>
                </View>
                <TouchableOpacity
                  style={[styles.debugButton, creatingNamedPlayers && styles.debugButtonDisabled]}
                  disabled={creatingNamedPlayers}
                  onPress={async () => {
                    const count = parseInt(namedPlayerCount, 10);
                    if (!Number.isInteger(count) || count < 1 || count > 100) {
                      window.alert('Enter a number between 1 and 100.');
                      return;
                    }
                    setCreatingNamedPlayers(true);
                    await createNamedPlayers(count, namedRandomRatings);
                    setCreatingNamedPlayers(false);
                    window.alert(`${count} named player${count !== 1 ? 's' : ''} added.`);
                  }}
                >
                  {creatingNamedPlayers
                    ? <ActivityIndicator color="#fff" />
                    : <Text style={styles.debugButtonText}>Add Players</Text>
                  }
                </TouchableOpacity>
              </View>
              <TouchableOpacity
                style={[styles.debugButton, runningSim && styles.debugButtonDisabled]}
                disabled={runningSim}
                onPress={async () => {
                  setRunningSim(true);
                  try { await runDebugSimulation(); window.alert('Simulation complete: 20 rounds recorded.'); }
                  catch (e) { window.alert(e instanceof Error ? e.message : 'Simulation failed.'); }
                  finally { setRunningSim(false); }
                }}
              >
                {runningSim
                  ? <ActivityIndicator color="#fff" />
                  : <Text style={styles.debugButtonText}>Run Simulation (18 players, 20 rounds)</Text>
                }
              </TouchableOpacity>
            </View>
          )}

          {isSuperuser && resetStep === 0 && (
            <TouchableOpacity style={[styles.menuItem, themed.menuItem, styles.menuItemDanger, themed.menuItemDanger]} onPress={() => setResetStep(1)}>
              <Text style={styles.menuItemIcon}>🗑</Text>
              <View style={styles.menuItemText}>
                <Text style={[styles.menuItemTitle, styles.menuItemTitleDanger]}>Reset All Data</Text>
                <Text style={[styles.menuItemSub, themed.menuItemSub]}>Permanently delete everything except user accounts</Text>
              </View>
            </TouchableOpacity>
          )}
          {isSuperuser && resetStep === 1 && (
            <View style={[styles.menuItem, themed.menuItem, styles.menuItemDanger, themed.menuItemDanger, { flexDirection: 'column', alignItems: 'stretch', gap: 10 }]}>
              <Text style={[styles.menuItemTitle, styles.menuItemTitleDanger]}>Permanently delete ALL data?</Text>
              <Text style={[styles.menuItemSub, themed.menuItemSub]}>This will wipe all clubs, players, matches, sessions, stats, planning state, bug reports and audit logs. User accounts will stay. This cannot be undone.</Text>
              <View style={styles.inlineConfirmButtons}>
                <TouchableOpacity style={styles.resetConfirmYes} onPress={() => setResetStep(2)}>
                  <Text style={styles.resetConfirmYesText}>Yes, Reset</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.resetConfirmNo} onPress={() => { setResetStep(0); setResetConfirmation(''); setResetError(null); }}>
                  <Text style={styles.resetConfirmNoText}>Cancel</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
          {isSuperuser && resetStep === 2 && (
            <View style={[styles.menuItem, themed.menuItem, styles.menuItemDanger, themed.menuItemDanger, { flexDirection: 'column', alignItems: 'stretch', gap: 10 }]}>
              <Text style={[styles.menuItemTitle, styles.menuItemTitleDanger]}>Are you absolutely sure?</Text>
              <Text style={[styles.menuItemSub, themed.menuItemSub]}>Everything except user accounts will be permanently wiped. There is no undo. Type DELETE ALL DATA to continue.</Text>
              <TextInput
                autoCapitalize="characters"
                onChangeText={(value) => {
                  setResetConfirmation(value);
                  setResetError(null);
                }}
                placeholder="DELETE ALL DATA"
                style={[styles.userInput, themed.input]}
                value={resetConfirmation}
              />
              {resetError && <Text style={styles.userErrorText}>{resetError}</Text>}
              <View style={styles.inlineConfirmButtons}>
                <TouchableOpacity
                  disabled={resettingAllData}
                  onPress={handleResetAllData}
                  style={[styles.resetConfirmYes, resettingAllData && styles.debugButtonDisabled]}
                >
                  <Text style={styles.resetConfirmYesText}>{resettingAllData ? 'Deleting...' : 'Yes, Delete Everything'}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={resettingAllData}
                  style={styles.resetConfirmNo}
                  onPress={() => { setResetStep(0); setResetConfirmation(''); setResetError(null); }}
                >
                  <Text style={styles.resetConfirmNoText}>Cancel</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </>
      )}
    </ScrollView>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------
