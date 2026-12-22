import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ScrollView,
  ActivityIndicator,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useNavigation } from '@react-navigation/native';
import { HintIcon } from '@/components/HintIcon';
import { TourHighlight } from '@/components/TourHighlight';
import { useAppStore } from '@/store/useAppStore';
import { getSessionMatchDetails, getSessionStats, getSessionUnrecordedGames, listQueuedRounds, type SessionWithCount, type MatchDetail, type SessionPlayerStat, type UnrecordedGame } from '@/db/database';
import { sanitiseText, pointWinPct, validateScore } from '@/utils/validation';
import { formatServerDate, formatServerDateTime, formatServerTime } from '@/utils/dates';
import { componentChrome, isV2Colors, useTheme, type ThemeColors } from '@/theme/theme';

type DetailData = {
  session: SessionWithCount;
  matches: MatchDetail[];
  unrecorded: UnrecordedGame[];
  stats: SessionPlayerStat[];
};

type EditingMatch = { matchId: number; score1: string; score2: string; gameType: MatchDetail['gameType'] };
type OpenSportsRosterSummary = {
  attendeeCount: number;
  plannedCount: number;
  added: string[];
  matched: string[];
  failed: string[];
};

type SessionStatSort = 'playerName' | 'wins' | 'losses' | 'pointsWon' | 'pointsLost' | 'pointWinPct';
const sessionStatColumns: { key: SessionStatSort; label: string }[] = [
  { key: 'playerName', label: 'Player' },
  { key: 'wins', label: 'Wins' },
  { key: 'losses', label: 'Losses' },
  { key: 'pointsWon', label: 'Points Won' },
  { key: 'pointsLost', label: 'Points Lost' },
  { key: 'pointWinPct', label: 'Pt Win %' },
];
const MAX_SESSION_NOTES_LENGTH = 500;
const MAX_ROSTER_SEARCH_RESULTS = 8;
const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_LABELS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function sanitiseSessionNotes(notes: string): string {
  return notes.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, MAX_SESSION_NOTES_LENGTH);
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function formatDateTimeInput(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function defaultPickerDate(): Date {
  const next = new Date();
  next.setMinutes(next.getMinutes() < 30 ? 30 : 60, 0, 0);
  return next;
}

function parseDateTimeInput(value: string): Date | null {
  const clean = value.trim();
  if (!clean) return null;
  const match = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2})(?::(\d{1,2}))?)?/);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    const day = Number(match[3]);
    const hour = match[4] !== undefined ? Number(match[4]) : 18;
    const minute = match[5] !== undefined ? Number(match[5]) : 0;
    const parsed = new Date(year, month, day, hour, minute, 0, 0);
    if (
      parsed.getFullYear() === year &&
      parsed.getMonth() === month &&
      parsed.getDate() === day &&
      parsed.getHours() === hour &&
      parsed.getMinutes() === minute
    ) {
      return parsed;
    }
  }
  const fallback = new Date(clean);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

function addMonths(date: Date, amount: number): Date {
  return new Date(date.getFullYear(), date.getMonth() + amount, 1);
}

function calendarDays(month: Date): Array<Date | null> {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: Array<Date | null> = Array.from({ length: first.getDay() }, () => null);
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(new Date(month.getFullYear(), month.getMonth(), day));
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function DateTimeField({
  value,
  onChangeText,
  placeholder,
  themed,
  colors,
  style,
}: {
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  themed: ReturnType<typeof sessionThemeStyles>;
  colors: ThemeColors;
  style?: StyleProp<ViewStyle>;
}) {
  const [open, setOpen] = useState(false);
  const [draftDate, setDraftDate] = useState<Date>(() => parseDateTimeInput(value) ?? defaultPickerDate());
  const [monthCursor, setMonthCursor] = useState<Date>(() => {
    const initial = parseDateTimeInput(value) ?? defaultPickerDate();
    return new Date(initial.getFullYear(), initial.getMonth(), 1);
  });

  const openPicker = () => {
    const initial = parseDateTimeInput(value) ?? defaultPickerDate();
    setDraftDate(initial);
    setMonthCursor(new Date(initial.getFullYear(), initial.getMonth(), 1));
    setOpen((current) => !current);
  };

  const commitDate = (next: Date) => {
    setDraftDate(next);
    onChangeText(formatDateTimeInput(next));
  };

  const selectDay = (day: Date) => {
    commitDate(new Date(day.getFullYear(), day.getMonth(), day.getDate(), draftDate.getHours(), draftDate.getMinutes(), 0, 0));
  };

  const changeTime = (hours: number, minutes: number) => {
    commitDate(new Date(draftDate.getFullYear(), draftDate.getMonth(), draftDate.getDate(), hours, minutes, 0, 0));
  };

  const hour = draftDate.getHours();
  const minute = draftDate.getMinutes();

  return (
    <View style={[styles.dateTimeField, style]}>
      <View style={styles.dateTimeInputRow}>
        <TextInput
          style={[styles.nameInput, styles.dateTimeInput, themed.input]}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.mutedSubtle}
        />
        <TouchableOpacity
          onPress={openPicker}
          style={[styles.dateTimePickButton, themed.card]}
          accessibilityRole="button"
          accessibilityLabel={open ? 'Close date and time picker' : 'Open date and time picker'}
        >
          <Text style={[styles.dateTimePickButtonText, themed.textStrong]}>{open ? 'Close' : 'Pick'}</Text>
        </TouchableOpacity>
      </View>
      {open ? (
        <View style={[styles.dateTimePickerPanel, themed.card]}>
          <View style={styles.dateTimePickerHeader}>
            <TouchableOpacity onPress={() => setMonthCursor((current) => addMonths(current, -1))} style={styles.pickerNavButton}>
              <Text style={[styles.pickerNavText, themed.linkText]}>Prev</Text>
            </TouchableOpacity>
            <Text style={[styles.pickerMonthTitle, themed.textStrong]}>
              {MONTH_LABELS[monthCursor.getMonth()]} {monthCursor.getFullYear()}
            </Text>
            <TouchableOpacity onPress={() => setMonthCursor((current) => addMonths(current, 1))} style={styles.pickerNavButton}>
              <Text style={[styles.pickerNavText, themed.linkText]}>Next</Text>
            </TouchableOpacity>
          </View>
          <View style={styles.calendarGrid}>
            {WEEKDAY_LABELS.map((label) => (
              <Text key={label} style={[styles.weekdayCell, themed.mutedText]}>{label}</Text>
            ))}
            {calendarDays(monthCursor).map((day, index) => {
              const selected = day ? sameDay(day, draftDate) : false;
              return (
                <TouchableOpacity
                  // eslint-disable-next-line react/no-array-index-key
                  key={day ? day.toISOString() : `blank-${index}`}
                  onPress={() => day && selectDay(day)}
                  disabled={!day}
                  style={[
                    styles.calendarDay,
                    themed.row,
                    !day && styles.calendarDayBlank,
                    selected && { backgroundColor: colors.primarySoft, borderColor: colors.primary },
                  ]}
                  accessibilityRole={day ? 'button' : undefined}
                  accessibilityLabel={day ? `Choose ${formatDateTimeInput(day).slice(0, 10)}` : undefined}
                >
                  <Text style={[styles.calendarDayText, selected ? themed.primaryText : themed.textStrong]}>
                    {day ? day.getDate() : ''}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <View style={styles.timePickerRow}>
            <View style={styles.timeStepper}>
              <Text style={[styles.rosterMoreText, themed.mutedText]}>Hour</Text>
              <View style={styles.timeStepperControls}>
                <TouchableOpacity onPress={() => changeTime((hour + 23) % 24, minute)} style={[styles.timeStepButton, themed.row]}>
                  <Text style={[styles.timeStepText, themed.textStrong]}>-</Text>
                </TouchableOpacity>
                <Text style={[styles.timeValue, themed.textStrong]}>{pad2(hour)}</Text>
                <TouchableOpacity onPress={() => changeTime((hour + 1) % 24, minute)} style={[styles.timeStepButton, themed.row]}>
                  <Text style={[styles.timeStepText, themed.textStrong]}>+</Text>
                </TouchableOpacity>
              </View>
            </View>
            <View style={styles.timeStepper}>
              <Text style={[styles.rosterMoreText, themed.mutedText]}>Minute</Text>
              <View style={styles.timeStepperControls}>
                <TouchableOpacity onPress={() => changeTime(hour, (minute + 45) % 60)} style={[styles.timeStepButton, themed.row]}>
                  <Text style={[styles.timeStepText, themed.textStrong]}>-</Text>
                </TouchableOpacity>
                <Text style={[styles.timeValue, themed.textStrong]}>{pad2(minute)}</Text>
                <TouchableOpacity onPress={() => changeTime(hour, (minute + 15) % 60)} style={[styles.timeStepButton, themed.row]}>
                  <Text style={[styles.timeStepText, themed.textStrong]}>+</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
          <View style={styles.dateTimeQuickActions}>
            <TouchableOpacity onPress={() => commitDate(defaultPickerDate())} style={[styles.rosterSmallButton, themed.card]}>
              <Text style={[styles.rosterSmallButtonText, themed.textStrong]}>Today</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => onChangeText('')} style={[styles.rosterSmallButton, themed.card]}>
              <Text style={[styles.rosterSmallButtonText, themed.textStrong]}>Clear</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setOpen(false)} style={[styles.rosterSecondaryButton, themed.primaryButton]}>
              <Text style={styles.matchSaveBtnText}>Done</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}
    </View>
  );
}

export function SessionsScreen() {
  const {
    sessions, activeSession, loadSessions,
    createSession, renameSession, editSessionNotes, editSessionPlanning, activateSession, deactivateSession, removeSession,
    authUser, selectedClubId, tourStep, advanceTour,
    refreshSessionOpenSports, syncOpenSports, checkSessionDuprMinimum, publishNextQueuedRound, clearError,
    startSessionMessage, applySessionPlayersToAvailability,
  } = useAppStore();
  const navigation = useNavigation<any>();
  const isViewer = authUser?.role === 'viewer';
  const isAdminAllClubs = (authUser?.role === 'admin' || authUser?.role === 'superuser') && selectedClubId === 'all';
  const canEndActiveSession = !isViewer;
  const { theme } = useTheme();
  const themed = sessionThemeStyles(theme.colors);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingName, setEditingName] = useState('');
  const [editingNotes, setEditingNotes] = useState('');
  const [editingScheduledAt, setEditingScheduledAt] = useState('');
  const [editingOpenSportsUrl, setEditingOpenSportsUrl] = useState('');
  const [editingDuprMinimum, setEditingDuprMinimum] = useState('');
  const [detail, setDetail] = useState<DetailData | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [blockedDeleteSession, setBlockedDeleteSession] = useState<SessionWithCount | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newSessionName, setNewSessionName] = useState('');
  const [newScheduledAt, setNewScheduledAt] = useState('');
  const [newOpenSportsUrl, setNewOpenSportsUrl] = useState('');
  const [newDuprMinimum, setNewDuprMinimum] = useState('');
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [busySessionId, setBusySessionId] = useState<number | null>(null);

  useEffect(() => {
    loadSessions();
  }, []);

  useEffect(() => {
    if (!isAdminAllClubs) setCreateError(null);
  }, [isAdminAllClubs]);

  // Reset to list view whenever this tab gains focus
  useFocusEffect(useCallback(() => { setDetail(null); }, []));

  const handleCreate = async () => {
    setCreateError(null);
    if (selectedClubId === 'all') {
      const message = 'Select a specific club before creating a session.';
      setCreateError(message);
      Alert.alert('Club required', message);
      return;
    }
    const scheduledDate = newScheduledAt.trim() ? new Date(newScheduledAt.trim()) : null;
    if (scheduledDate && Number.isNaN(scheduledDate.getTime())) {
      setCreateError('Enter a valid date/time, for example 2026-05-22 18:30.');
      return;
    }
    const duprMinimum = newDuprMinimum.trim() ? Number.parseFloat(newDuprMinimum.trim()) : null;
    if (duprMinimum !== null && (!Number.isFinite(duprMinimum) || duprMinimum < 1 || duprMinimum > 10)) {
      setCreateError('DUPR minimum must be between 1 and 10.');
      return;
    }
    const sessionId = await createSession(newSessionName.trim() || undefined, '', {
      scheduledAt: scheduledDate ? scheduledDate.toISOString() : null,
      opensportsUrl: newOpenSportsUrl.trim() || null,
      duprMinimum,
    });
    if (sessionId === null) {
      setCreateError(useAppStore.getState().error ?? 'Could not create session. Please try again.');
      return;
    }
    setNewSessionName('');
    setNewScheduledAt('');
    setNewOpenSportsUrl('');
    setNewDuprMinimum('');
    setShowCreateForm(false);
    if (tourStep === 1) {
      await activateSession(sessionId);
      advanceTour();
    }
  };

  const handleRefreshOpenSports = async (session: SessionWithCount) => {
    setBusySessionId(session.id);
    setSessionError(null);
    setSessionNotice(null);
    try {
      const result = await refreshSessionOpenSports(session.id, session.opensportsUrl);
      if (!result) {
        setSessionError(useAppStore.getState().error ?? 'Could not refresh OpenSports.');
        return;
      }
      setSessionNotice(
        `OpenSports refreshed: ${result.event.attendeeCount} attending. Added ${result.changes.added.length}, removed ${result.changes.removed.length}.`,
      );
    } finally {
      setBusySessionId(null);
    }
  };

  const handleDuprCheck = async (session: SessionWithCount) => {
    if (session.duprMinimum == null) {
      setSessionError('Set a DUPR minimum on the session before checking attendees.');
      return;
    }
    setBusySessionId(session.id);
    setSessionError(null);
    setSessionNotice(null);
    try {
      const result = await checkSessionDuprMinimum(session.id, session.duprMinimum);
      if (!result) {
        setSessionError(useAppStore.getState().error ?? 'Could not check DUPR ratings.');
        return;
      }
      setSessionNotice(
        `DUPR ${result.minimum.toFixed(2)} check: ${result.belowMinimum.length} below minimum, ${result.missingRating.length} missing rating, ${result.missingPlayer.length} not matched in players.`,
      );
    } finally {
      setBusySessionId(null);
    }
  };

  const handleMakeLive = async (session: SessionWithCount) => {
    setBusySessionId(session.id);
    setSessionError(null);
    setSessionNotice(null);
    clearError();
    try {
      let attendees: string[] = [];
      if (session.opensportsUrl) {
        const refresh = await refreshSessionOpenSports(session.id, session.opensportsUrl);
        if (!refresh) {
          setSessionError(useAppStore.getState().error ?? 'Could not refresh OpenSports before making the session live.');
          return;
        }
        attendees = refresh.event.attendees.map((attendee) => attendee.name);
      }
      if (session.selectedPlayerCount > 0) {
        await applySessionPlayersToAvailability(session.id);
      } else if (attendees.length > 0) {
        await syncOpenSports(attendees);
      }
      await activateSession(session.id);
      const activationError = useAppStore.getState().error;
      if (activationError) {
        setSessionError(activationError);
        return;
      }
      const queued = await listQueuedRounds(session.id).catch(() => []);
      if (queued.some((round) => round.status === 'queued')) {
        const published = await publishNextQueuedRound(session.id);
        if (published) {
          navigation.navigate('Live', { showPublishToast: true });
          return;
        }
        const err = useAppStore.getState().error;
        if (err && !/No queued rounds/.test(err)) {
          setSessionError(err);
          return;
        }
        clearError();
      }
      navigation.navigate('Matchup');
    } catch (err) {
      setSessionError(err instanceof Error ? err.message : 'Could not make this session live.');
    } finally {
      setBusySessionId(null);
    }
  };

  const handleMessageSession = async (session: SessionWithCount) => {
    setBusySessionId(session.id);
    setSessionError(null);
    try {
      await startSessionMessage(session.id);
      const err = useAppStore.getState().messageError;
      if (err) {
        setSessionError(err);
        return;
      }
      navigation.navigate('More', { openView: 'messages' });
    } finally {
      setBusySessionId(null);
    }
  };

  const handleDeactivate = async () => {
    setSessionError(null);
    await deactivateSession();
    const err = useAppStore.getState().error;
    if (err) setSessionError(err);
  };

  const handleRenameSave = async () => {
    if (editingId === null) return;
    const clean = sanitiseText(editingName);
    if (!clean) { Alert.alert('Validation', 'Name cannot be empty.'); return; }
    const cleanNotes = sanitiseSessionNotes(editingNotes);
    const scheduledDate = editingScheduledAt.trim() ? new Date(editingScheduledAt.trim()) : null;
    if (scheduledDate && Number.isNaN(scheduledDate.getTime())) {
      setSessionError('Enter a valid date/time, for example 2026-05-22 18:30.');
      return;
    }
    const duprMinimum = editingDuprMinimum.trim() ? Number.parseFloat(editingDuprMinimum.trim()) : null;
    if (duprMinimum !== null && (!Number.isFinite(duprMinimum) || duprMinimum < 1 || duprMinimum > 10)) {
      setSessionError('DUPR minimum must be between 1 and 10.');
      return;
    }
    setSessionError(null);
    await renameSession(editingId, clean);
    await editSessionNotes(editingId, cleanNotes);
    await editSessionPlanning(editingId, {
      scheduledAt: scheduledDate ? scheduledDate.toISOString() : null,
      opensportsUrl: editingOpenSportsUrl.trim() || null,
      duprMinimum,
    });
    const err = useAppStore.getState().error;
    if (err) { setSessionError(err); return; }
    setEditingId(null);
    setEditingNotes('');
    setEditingScheduledAt('');
    setEditingOpenSportsUrl('');
    setEditingDuprMinimum('');
    if (tourStep === 2) {
      advanceTour();
    }
  };

  const handleDelete = async (session: SessionWithCount) => {
    if (confirmDeleteId === session.id) {
      if (busySessionId === session.id) return;
      setSessionError(null);
      setSessionNotice(null);
      setBlockedDeleteSession(null);
      setBusySessionId(session.id);
      try {
        await removeSession(session.id);
        const err = useAppStore.getState().error;
        if (err) {
          setSessionError(err);
          if (/Cancel or complete the open live round before deleting/.test(err)) setBlockedDeleteSession(session);
        }
        else {
          setConfirmDeleteId(null);
          setSessionNotice(`Deleted session "${session.name}".`);
        }
      } finally {
        setBusySessionId(null);
      }
    } else {
      setConfirmDeleteId(session.id);
    }
  };

  const reviewBlockingRound = async () => {
    if (!blockedDeleteSession) return;
    setBusySessionId(blockedDeleteSession.id);
    clearError();
    try {
      await activateSession(blockedDeleteSession.id);
      const err = useAppStore.getState().error;
      if (err) { setSessionError(err); return; }
      setConfirmDeleteId(null);
      setBlockedDeleteSession(null);
      setSessionError(null);
      navigation.navigate('Live');
    } finally {
      setBusySessionId(null);
    }
  };

  const handleViewDetail = async (session: SessionWithCount) => {
    setDetailLoading(true);
    try {
      const [matches, unrecorded, stats] = await Promise.all([
        getSessionMatchDetails(session.id),
        getSessionUnrecordedGames(session.id),
        getSessionStats(session.id),
      ]);
      setDetail({ session, matches, unrecorded, stats });
    } finally {
      setDetailLoading(false);
    }
  };

  const refreshDetail = async () => {
    if (!detail) return;
    setDetailLoading(true);
    try {
      await loadSessions();
      const [matches, unrecorded, stats] = await Promise.all([
        getSessionMatchDetails(detail.session.id),
        getSessionUnrecordedGames(detail.session.id),
        getSessionStats(detail.session.id),
      ]);
      const refreshedSession = useAppStore.getState().sessions.find((session) => session.id === detail.session.id);
      setDetail((prev) => prev ? { session: refreshedSession ?? prev.session, matches, unrecorded, stats } : null);
    } finally {
      setDetailLoading(false);
    }
  };

  // ── Detail view ───────────────────────────────────────────────────────────
  if (detailLoading) {
    return <ActivityIndicator style={styles.centred} />;
  }

  if (detail) {
    return <SessionDetail detail={detail} onBack={() => setDetail(null)} onRefresh={refreshDetail} />;
  }

  // ── Session list ──────────────────────────────────────────────────────────
  return (
    <View style={[styles.container, themed.container]}>
      <View style={[styles.header, themed.header]}>
        <View style={styles.headerTitleRow}>
          <Text style={[styles.headerTitle, themed.title]}>Sessions</Text>
          <HintIcon
            title="Sessions"
            body="Sessions keep one day of play grouped together so rounds, results, and exports all stay organised."
            tip="Create one first, then make it active before you generate or publish rounds."
          />
        </View>
        {!isViewer && (
          <TourHighlight step={1}>
            <View style={styles.headerActions}>
              <TouchableOpacity
                style={[styles.newButton, themed.primaryButton, isAdminAllClubs && styles.newButtonDisabled]}
                onPress={() => setShowCreateForm((value) => !value)}
                disabled={isAdminAllClubs}
                accessibilityLabel="Create new session"
                accessibilityState={{ disabled: isAdminAllClubs }}
                testID="create-session-button"
              >
                <Text style={[styles.newButtonText, isAdminAllClubs && styles.newButtonTextDisabled]}>
                  {showCreateForm ? 'Close' : '+ New Session'}
                </Text>
              </TouchableOpacity>
              {isAdminAllClubs && (
                <Text style={[styles.headerHelperText, themed.mutedText]}>
                  Choose a club in More &gt; Manage Clubs first.
                </Text>
              )}
            </View>
          </TourHighlight>
        )}
      </View>

      {createError != null && (
        <View style={[styles.errorBanner, { backgroundColor: theme.colors.danger }]}>
          <Text style={styles.errorBannerText}>{createError}</Text>
        </View>
      )}
      {sessionError != null && (
        <View style={[styles.errorBanner, { backgroundColor: theme.colors.danger }]}>
          <Text style={styles.errorBannerText}>{sessionError}</Text>
          {blockedDeleteSession && (
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Review open round"
              onPress={reviewBlockingRound} disabled={busySessionId !== null}>
              <Text style={styles.errorBannerText}>
                Review open round for {blockedDeleteSession.name} →
              </Text>
            </TouchableOpacity>
          )}
        </View>
      )}
      {sessionNotice != null && (
        <View style={[styles.noticeBanner, themed.activeBanner]}>
          <Text style={[styles.noticeBannerText, themed.primaryText]}>{sessionNotice}</Text>
        </View>
      )}

      {showCreateForm && !isViewer && (
        <View style={[styles.createPanel, themed.card]}>
          <TextInput
            style={[styles.nameInput, themed.input]}
            value={newSessionName}
            onChangeText={setNewSessionName}
            placeholder="Session name"
            placeholderTextColor={theme.colors.mutedSubtle}
            maxLength={60}
          />
          <DateTimeField
            value={newScheduledAt}
            onChangeText={setNewScheduledAt}
            placeholder="Date/time, e.g. 2026-05-22 18:30"
            themed={themed}
            colors={theme.colors}
          />
          <TextInput
            style={[styles.nameInput, themed.input]}
            value={newOpenSportsUrl}
            onChangeText={setNewOpenSportsUrl}
            placeholder="OpenSports URL"
            placeholderTextColor={theme.colors.mutedSubtle}
            autoCapitalize="none"
            keyboardType="url"
          />
          <TextInput
            style={[styles.nameInput, themed.input]}
            value={newDuprMinimum}
            onChangeText={setNewDuprMinimum}
            placeholder="DUPR minimum, optional"
            placeholderTextColor={theme.colors.mutedSubtle}
            keyboardType="decimal-pad"
            maxLength={4}
          />
          <TouchableOpacity style={[styles.matchSaveBtn, themed.primaryButton]} onPress={handleCreate}>
            <Text style={styles.matchSaveBtnText}>Create Planned Session</Text>
          </TouchableOpacity>
        </View>
      )}

      {activeSession && (
        <View style={[styles.activeBanner, themed.activeBanner]}>
          <Text style={[styles.activeBannerText, themed.primaryText]}>
            Active for you: {activeSession.name}
            {activeSession.ownerUsername ? ` - Created by: ${activeSession.ownerUsername}` : ''}
          </Text>
          {canEndActiveSession && (
            <TouchableOpacity onPress={handleDeactivate}>
              <Text style={styles.deactivateText}>Leave Session</Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      <FlatList
        data={sessions}
        keyExtractor={(s) => String(s.id)}
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          <Text style={[styles.empty, themed.mutedText]}>
            {isAdminAllClubs
              ? 'Choose a specific club in More > Manage Clubs to create or review sessions.'
              : 'No sessions yet. Tap "+ New Session" to start one.'}
          </Text>
        }
        renderItem={({ item }) => {
          const isActive = activeSession?.id === item.id;
          const isEditing = editingId === item.id;

          return (
            <View style={[styles.row, themed.row, isActive && [styles.rowActive, themed.rowActive]]}>
              {isActive && <Text style={[styles.activeDot, themed.primaryText]}>●</Text>}

              <View style={styles.rowMain}>
                {isEditing ? (
                  <>
                    <TextInput
                    style={[styles.nameInput, themed.input]}
                    value={editingName}
                    onChangeText={setEditingName}
                    autoFocus
                      maxLength={60}
                    />
                    <TextInput
                      style={[styles.nameInput, styles.notesInput, themed.input]}
                      value={editingNotes}
                      onChangeText={(value) => setEditingNotes(value.slice(0, MAX_SESSION_NOTES_LENGTH))}
                      placeholder="Session notes (weather, players, courts...)"
                      placeholderTextColor={theme.colors.mutedSubtle}
                      multiline
                      maxLength={MAX_SESSION_NOTES_LENGTH}
                    />
                    <DateTimeField
                      style={styles.editPlanningInput}
                      value={editingScheduledAt}
                      onChangeText={setEditingScheduledAt}
                      placeholder="Date/time, e.g. 2026-05-22 18:30"
                      themed={themed}
                      colors={theme.colors}
                    />
                    <TextInput
                      style={[styles.nameInput, themed.input, styles.editPlanningInput]}
                      value={editingOpenSportsUrl}
                      onChangeText={setEditingOpenSportsUrl}
                      placeholder="OpenSports URL"
                      placeholderTextColor={theme.colors.mutedSubtle}
                      autoCapitalize="none"
                      keyboardType="url"
                    />
                    <TextInput
                      style={[styles.nameInput, themed.input, styles.editPlanningInput]}
                      value={editingDuprMinimum}
                      onChangeText={setEditingDuprMinimum}
                      placeholder="DUPR minimum, optional"
                      placeholderTextColor={theme.colors.mutedSubtle}
                      keyboardType="decimal-pad"
                      maxLength={4}
                    />
                  </>
                ) : (
                  <TouchableOpacity onPress={() => handleViewDetail(item)}>
                    <Text style={[styles.sessionName, themed.textStrong]}>{item.name}</Text>
                    <Text style={[styles.sessionSub, themed.mutedText]}>
                      {item.scheduledAt ? formatServerDateTime(item.scheduledAt) : formatServerDate(item.createdAt)} · {item.matchCount} match{item.matchCount !== 1 ? 'es' : ''} · {item.selectedPlayerCount} player{item.selectedPlayerCount !== 1 ? 's' : ''} planned
                    </Text>
                    {(item.opensportsTitle || item.opensportsAttendeeCount != null || item.duprMinimum != null) ? (
                      <Text style={[styles.sessionSub, themed.mutedText]}>
                        {item.opensportsTitle ? `${item.opensportsTitle} · ` : ''}
                        {item.opensportsAttendeeCount != null ? `${item.opensportsAttendeeCount} OpenSports · ` : ''}
                        {item.duprMinimum != null ? `DUPR ${item.duprMinimum.toFixed(2)}+` : ''}
                      </Text>
                    ) : null}
                    {item.notes ? (
                      <Text style={[styles.sessionNotesPreview, themed.mutedText]} numberOfLines={2}>
                        {item.notes}
                      </Text>
                    ) : null}
                  </TouchableOpacity>
                )}
              </View>

              {!isViewer && (
                <View style={styles.rowActions}>
                  {isEditing ? (
                    <>
                      <TouchableOpacity onPress={handleRenameSave} style={styles.actionBtn}>
                        <Text style={styles.saveText}>Save</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => {
                          setEditingId(null);
                          setEditingNotes('');
                          setEditingScheduledAt('');
                          setEditingOpenSportsUrl('');
                          setEditingDuprMinimum('');
                        }}
                        style={styles.actionBtn}
                      >
                        <Text style={styles.cancelText}>✕</Text>
                      </TouchableOpacity>
                    </>
                  ) : (
                    <>
                      {!isActive && (
                        <TouchableOpacity onPress={() => handleMakeLive(item)} style={styles.actionBtn} disabled={busySessionId === item.id}>
                          <Text style={styles.activateText}>{busySessionId === item.id ? 'Working...' : 'Make Live'}</Text>
                        </TouchableOpacity>
                      )}
                      {item.opensportsUrl ? (
                        <TouchableOpacity onPress={() => handleRefreshOpenSports(item)} style={styles.actionBtn} disabled={busySessionId === item.id}>
                          <Text style={styles.editText}>Refresh</Text>
                        </TouchableOpacity>
                      ) : null}
                      {item.duprMinimum != null ? (
                        <TouchableOpacity onPress={() => handleDuprCheck(item)} style={styles.actionBtn} disabled={busySessionId === item.id}>
                          <Text style={styles.editText}>DUPR</Text>
                        </TouchableOpacity>
                      ) : null}
                      <TouchableOpacity onPress={() => handleMessageSession(item)} style={styles.actionBtn} disabled={busySessionId === item.id}>
                        <Text style={styles.editText}>Message</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => {
                          setEditingId(item.id);
                          setEditingName(item.name);
                          setEditingNotes(item.notes ?? '');
                          setEditingScheduledAt(item.scheduledAt ? formatDateTimeInput(new Date(item.scheduledAt)) : '');
                          setEditingOpenSportsUrl(item.opensportsUrl ?? '');
                          setEditingDuprMinimum(item.duprMinimum != null ? String(item.duprMinimum) : '');
                        }}
                        style={styles.actionBtn}
                      >
                        <Text style={styles.editText}>✎</Text>
                      </TouchableOpacity>
                      {confirmDeleteId === item.id ? (
                        <>
                          <TouchableOpacity
                            onPress={() => handleDelete(item)}
                            style={styles.deleteConfirmBtn}
                            accessibilityLabel={`Confirm delete session ${item.name}`}
                            accessibilityRole="button"
                            disabled={busySessionId === item.id}
                            testID={`confirm-delete-session-${item.id}`}
                          >
                            <Text style={styles.deleteConfirmText}>{busySessionId === item.id ? 'Deleting...' : 'Confirm Delete'}</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            onPress={() => setConfirmDeleteId(null)}
                            style={styles.actionBtn}
                            accessibilityLabel={`Cancel delete session ${item.name}`}
                            accessibilityRole="button"
                            disabled={busySessionId === item.id}
                            testID={`cancel-delete-session-${item.id}`}
                          >
                            <Text style={styles.cancelText}>✕</Text>
                          </TouchableOpacity>
                        </>
                      ) : (
                        <TouchableOpacity
                          onPress={() => handleDelete(item)}
                          style={styles.actionBtn}
                          accessibilityLabel={`Delete session ${item.name}`}
                          accessibilityRole="button"
                          testID={`delete-session-${item.id}`}
                        >
                          <Text style={styles.deleteText}>✕</Text>
                        </TouchableOpacity>
                      )}
                    </>
                  )}
                </View>
              )}
            </View>
          );
        }}
      />
    </View>
  );
}

// ── Session Detail ────────────────────────────────────────────────────────────

function SessionDetail({
  detail,
  onBack,
  onRefresh,
}: {
  detail: DetailData;
  onBack: () => void;
  onRefresh: () => Promise<void>;
}) {
  const {
    editMatchResult,
    editSessionNotes,
    isLoading,
    authUser,
    players,
    loadPlayers,
    loadSessionPlayerIds,
    saveSessionPlayers,
    startSessionMessage,
    refreshSessionOpenSports,
    syncSessionOpenSportsPlanned,
  } = useAppStore();
  const navigation = useNavigation<any>();
  const isViewer = authUser?.role === 'viewer';
  const { theme } = useTheme();
  const themed = sessionThemeStyles(theme.colors);
  const { session, matches, unrecorded, stats } = detail;
  // Recorded matches and "Next matchup" games share one newest-first list.
  const matchList: ({ kind: 'match'; at: string; match: MatchDetail } | { kind: 'unrecorded'; at: string; game: UnrecordedGame })[] = [
    ...matches.map((match) => ({ kind: 'match' as const, at: match.playedAt, match })),
    ...unrecorded.map((game) => ({ kind: 'unrecorded' as const, at: game.playedAt, game })),
  ].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const [statSort, setStatSort] = useState<SessionStatSort>('wins');
  const [statAscending, setStatAscending] = useState(false);
  const sortedStats = useMemo(() => [...stats].sort((a, b) => {
    const percentage = (s: SessionPlayerStat) => s.pointsWon + s.pointsLost > 0
      ? s.pointsWon / (s.pointsWon + s.pointsLost) : -1;
    const comparison = statSort === 'playerName'
      ? a.playerName.localeCompare(b.playerName, undefined, { sensitivity: 'base' })
      : statSort === 'pointWinPct' ? percentage(a) - percentage(b) : a[statSort] - b[statSort];
    return (statAscending ? comparison : -comparison)
      || a.playerName.localeCompare(b.playerName, undefined, { sensitivity: 'base' })
      || a.playerId - b.playerId;
  }), [stats, statSort, statAscending]);
  const sortStats = (key: SessionStatSort) => {
    setStatAscending(key === statSort ? !statAscending : key === 'playerName');
    setStatSort(key);
  };
  const [editingMatch, setEditingMatch] = useState<EditingMatch | null>(null);
  const [editingNotes, setEditingNotes] = useState(false);
  const [savedNotes, setSavedNotes] = useState(session.notes ?? '');
  const [notesDraft, setNotesDraft] = useState(session.notes ?? '');
  const [notesSaving, setNotesSaving] = useState(false);
  const [notesError, setNotesError] = useState<string | null>(null);
  const [selectedPlayerIds, setSelectedPlayerIds] = useState<Set<number>>(new Set());
  const [rosterBaseline, setRosterBaseline] = useState<number[] | undefined>();
  const [playerFilter, setPlayerFilter] = useState('');
  const [rosterLoading, setRosterLoading] = useState(false);
  const [rosterSaving, setRosterSaving] = useState(false);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [rosterNotice, setRosterNotice] = useState<string | null>(null);
  const [openSportsUrlDraft, setOpenSportsUrlDraft] = useState(session.opensportsUrl ?? '');
  const [openSportsBusy, setOpenSportsBusy] = useState(false);
  const [openSportsSummary, setOpenSportsSummary] = useState<OpenSportsRosterSummary | null>(null);

  useEffect(() => {
    const nextNotes = session.notes ?? '';
    setSavedNotes(nextNotes);
    setNotesDraft(nextNotes);
  }, [session.id, session.notes]);

  useEffect(() => {
    setOpenSportsUrlDraft(session.opensportsUrl ?? '');
  }, [session.id, session.opensportsUrl]);

  useEffect(() => {
    let cancelled = false;
    setRosterLoading(true);
    setRosterError(null);
    Promise.all([
      players.length === 0 ? loadPlayers() : Promise.resolve(),
      loadSessionPlayerIds(session.id),
    ])
      .then(([, ids]) => {
        if (!cancelled) { setSelectedPlayerIds(new Set(ids)); setRosterBaseline(ids); }
      })
      .catch((err) => {
        if (!cancelled) setRosterError(err instanceof Error ? err.message : 'Could not load planned players.');
      })
      .finally(() => {
        if (!cancelled) setRosterLoading(false);
      });
    return () => { cancelled = true; };
  }, [loadPlayers, loadSessionPlayerIds, players.length, session.id]);

  const filteredPlayers = useMemo(() => {
    const needle = playerFilter.trim().toLowerCase();
    if (!needle) return [];
    return [...players]
      .sort((a, b) => a.name.localeCompare(b.name))
      .filter((player) => player.name.toLowerCase().includes(needle));
  }, [playerFilter, players]);
  const selectedPlayers = useMemo(() => (
    players
      .filter((player) => selectedPlayerIds.has(player.id))
      .sort((a, b) => a.name.localeCompare(b.name))
  ), [players, selectedPlayerIds]);
  const visibleSearchResults = filteredPlayers.slice(0, MAX_ROSTER_SEARCH_RESULTS);
  const hiddenSearchCount = Math.max(0, filteredPlayers.length - visibleSearchResults.length);

  const toggleSessionPlayer = (playerId: number) => {
    if (isViewer || rosterSaving) return;
    setRosterNotice(null);
    setOpenSportsSummary(null);
    setSelectedPlayerIds((current) => {
      const next = new Set(current);
      if (next.has(playerId)) next.delete(playerId);
      else next.add(playerId);
      return next;
    });
  };

  const handleEditSave = async () => {
    if (!editingMatch) return;
    const s1 = parseInt(editingMatch.score1, 10);
    const s2 = parseInt(editingMatch.score2, 10);

    const e1 = validateScore(s1);
    const e2 = validateScore(s2);
    if (e1) { Alert.alert('Validation Error', `Team 1: ${e1}`); return; }
    if (e2) { Alert.alert('Validation Error', `Team 2: ${e2}`); return; }
    if (s1 === s2 && editingMatch.gameType !== 'variety') { Alert.alert('Validation Error', 'Scores cannot be equal unless this is a Variety draw.'); return; }

    await editMatchResult(editingMatch.matchId, s1, s2);
    setEditingMatch(null);
    await onRefresh();
  };

  const handleNotesSave = async () => {
    if (notesSaving) return;
    const cleanNotes = sanitiseSessionNotes(notesDraft);
    setNotesSaving(true);
    setNotesError(null);
    try {
      await editSessionNotes(session.id, cleanNotes);
      setSavedNotes(cleanNotes);
      setNotesDraft(cleanNotes);
      setEditingNotes(false);
    } catch {
      setNotesError('Could not save notes. Please try again.');
    } finally {
      setNotesSaving(false);
    }
  };

  const handleRosterSave = async () => {
    if (rosterSaving) return;
    setRosterSaving(true);
    setRosterError(null);
    setRosterNotice(null);
    setOpenSportsSummary(null);
    try {
      await saveSessionPlayers(session.id, Array.from(selectedPlayerIds), rosterBaseline);
      const savedIds = await loadSessionPlayerIds(session.id);
      setSelectedPlayerIds(new Set(savedIds));
      setRosterBaseline(savedIds);
      const count = savedIds.length;
      setRosterNotice(session.isActive ? `${count} player${count !== 1 ? 's' : ''} saved for the next round. Sit-out counts and published scores are kept.` : `${count} player${count !== 1 ? 's' : ''} planned for this session.`);
    } catch (err) {
      setRosterError(err instanceof Error ? err.message : 'Could not save planned players.');
    } finally {
      setRosterSaving(false);
    }
  };

  const handleOpenSportsSync = async () => {
    if (openSportsBusy) return;
    const url = openSportsUrlDraft.trim();
    if (!url) {
      setRosterError('Add an OpenSports URL before syncing.');
      return;
    }
    setOpenSportsBusy(true);
    setRosterError(null);
    setRosterNotice(null);
    setOpenSportsSummary(null);
    try {
      const result = await syncSessionOpenSportsPlanned(session.id, url);
      if (!result) {
        setRosterError(useAppStore.getState().error ?? 'Could not sync OpenSports.');
        return;
      }

      setSelectedPlayerIds(new Set(result.playerIds));
      setRosterBaseline(result.playerIds);
      await onRefresh();

      const addedText = result.added.length > 0 ? ` Added ${result.added.length} player${result.added.length !== 1 ? 's' : ''}.` : '';
      const failedText = result.failed.length > 0 ? ` ${result.failed.length} attendee${result.failed.length !== 1 ? 's' : ''} could not be added.` : '';
      setRosterNotice(
        `OpenSports synced: ${result.plannedCount} planned from ${result.attendeeCount} attendee${result.attendeeCount !== 1 ? 's' : ''}.${addedText}${failedText}`,
      );
      setOpenSportsSummary({
        attendeeCount: result.attendeeCount,
        plannedCount: result.plannedCount,
        added: result.added,
        matched: result.matched,
        failed: result.failed.map((item) => item.name),
      });
    } catch (err) {
      setRosterError(err instanceof Error ? err.message : 'Could not sync OpenSports.');
    } finally {
      setOpenSportsBusy(false);
    }
  };

  const handleDetailMessageSession = async () => {
    setRosterError(null);
    if (!isViewer) {
      try {
        await saveSessionPlayers(session.id, Array.from(selectedPlayerIds), rosterBaseline);
      } catch (err) {
        setRosterError(err instanceof Error ? err.message : 'Could not save planned players.');
        return;
      }
    }
    await startSessionMessage(session.id);
    const err = useAppStore.getState().messageError;
    if (err) {
      setRosterError(err);
      return;
    }
    navigation.navigate('More', { openView: 'messages' });
  };

  return (
    <ScrollView contentContainerStyle={[styles.detailContainer, themed.container]} keyboardShouldPersistTaps="handled">
      <TouchableOpacity onPress={onBack} style={styles.backButton}>
        <Text style={[styles.backText, themed.linkText]}>← Back to Sessions</Text>
      </TouchableOpacity>

      <Text style={[styles.detailTitle, themed.title]}>{session.name}</Text>
      <Text style={[styles.detailSub, themed.mutedText]}>
        {formatServerDateTime(session.createdAt)} · {session.matchCount} match{session.matchCount !== 1 ? 'es' : ''}
      </Text>

      <View style={[styles.sessionNotesCard, themed.card]}>
        <View style={styles.sessionNotesHeader}>
          <Text style={[styles.sessionNotesTitle, themed.textStrong]}>Session Notes</Text>
          {!isViewer && !editingNotes && (
            <TouchableOpacity onPress={() => { setNotesDraft(savedNotes); setEditingNotes(true); }}>
              <Text style={styles.activateText}>{notesDraft ? 'Edit' : 'Add'}</Text>
            </TouchableOpacity>
          )}
        </View>
        {editingNotes ? (
          <>
            <TextInput
              style={[styles.nameInput, styles.detailNotesInput, themed.input]}
              value={notesDraft}
              onChangeText={(value) => setNotesDraft(value.slice(0, MAX_SESSION_NOTES_LENGTH))}
              placeholder="Add context like weather, turnout, courts, format..."
              placeholderTextColor={theme.colors.mutedSubtle}
              multiline
              maxLength={MAX_SESSION_NOTES_LENGTH}
            />
            {notesError && <Text style={styles.notesErrorText}>{notesError}</Text>}
            <View style={styles.notesActions}>
              <TouchableOpacity onPress={handleNotesSave} style={[styles.matchSaveBtn, notesSaving && styles.matchSaveBtnDisabled]} disabled={notesSaving}>
                <Text style={styles.matchSaveBtnText}>{notesSaving ? 'Saving…' : 'Save Notes'}</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => { setNotesDraft(savedNotes); setEditingNotes(false); setNotesError(null); }} disabled={notesSaving}>
                <Text style={styles.matchCancelText}>Cancel</Text>
              </TouchableOpacity>
            </View>
          </>
        ) : (
          <Text style={[styles.sessionNotesBody, themed.mutedText]}>
            {savedNotes || 'No notes added yet.'}
          </Text>
        )}
      </View>

      <View style={[styles.sessionNotesCard, themed.card]}>
        <View style={styles.sessionNotesHeader}>
          <View>
            <Text style={[styles.sessionNotesTitle, themed.textStrong]}>{session.isActive ? 'Session Players' : 'Planned Players'}</Text>
            <Text style={[styles.sessionSub, themed.mutedText]}>
              {selectedPlayerIds.size} selected for availability and session chat
            </Text>
          </View>
          {!isViewer ? (
            <TouchableOpacity onPress={handleDetailMessageSession}>
              <Text style={styles.activateText}>Message Session</Text>
            </TouchableOpacity>
          ) : null}
        </View>
        {session.isActive ? <Text style={[styles.sessionNotesBody, themed.mutedText]}>Changes apply to the next round and preserve sit-out counts and published scores. Queued rounds are cleared when participation changes.</Text> : null}
        {rosterError ? <Text style={styles.notesErrorText}>{rosterError}</Text> : null}
        {rosterNotice ? <Text style={[styles.noticeInlineText, themed.primaryText]}>{rosterNotice}</Text> : null}
        {rosterLoading ? (
          <ActivityIndicator color={theme.colors.primary} />
        ) : isViewer ? (
          <Text style={[styles.sessionNotesBody, themed.mutedText]}>
            Planned players are managed by coordinators.
          </Text>
        ) : (
          <>
            <View style={styles.rosterSection}>
              <Text style={[styles.rosterSectionTitle, themed.textStrong]}>OpenSports</Text>
              <TextInput
                style={[styles.nameInput, themed.input]}
                value={openSportsUrlDraft}
                onChangeText={setOpenSportsUrlDraft}
                placeholder="OpenSports event URL"
                placeholderTextColor={theme.colors.mutedSubtle}
                autoCapitalize="none"
                keyboardType="url"
              />
              <View style={styles.rosterToolbar}>
                <TouchableOpacity
                  onPress={handleOpenSportsSync}
                  style={[styles.rosterSecondaryButton, themed.primaryButton, (!openSportsUrlDraft.trim() || openSportsBusy) && styles.matchSaveBtnDisabled]}
                  disabled={!openSportsUrlDraft.trim() || openSportsBusy}
                  accessibilityRole="button"
                  accessibilityLabel="Sync planned players with OpenSports attendees"
                >
                  <Text style={styles.matchSaveBtnText}>{openSportsBusy ? 'Syncing...' : 'Sync OpenSports'}</Text>
                </TouchableOpacity>
                {session.opensportsAttendeeCount != null ? (
                  <Text style={[styles.rosterMoreText, themed.mutedText]}>
                    {session.opensportsAttendeeCount} attendee{session.opensportsAttendeeCount !== 1 ? 's' : ''}
                    {session.opensportsLastSyncAt ? ` · ${formatServerDateTime(session.opensportsLastSyncAt)}` : ''}
                  </Text>
                ) : null}
              </View>
            </View>
            {openSportsSummary ? (
              <View style={[styles.openSportsResultCard, themed.activeBanner]}>
                <Text style={[styles.openSportsResultTitle, themed.textStrong]}>OpenSports Sync Complete</Text>
                <Text style={[styles.openSportsResultMeta, themed.primaryText]}>
                  {openSportsSummary.plannedCount} planned from {openSportsSummary.attendeeCount} attendee{openSportsSummary.attendeeCount !== 1 ? 's' : ''}
                </Text>
                <View style={styles.openSportsResultColumns}>
                  {openSportsSummary.added.length > 0 ? (
                    <View style={styles.openSportsResultColumn}>
                      <Text style={[styles.rosterSectionTitle, themed.textStrong]}>Added ({openSportsSummary.added.length})</Text>
                      {openSportsSummary.added.map((name) => (
                        <Text key={`added-${name}`} style={[styles.openSportsResultName, themed.primaryText]}>+ {name}</Text>
                      ))}
                    </View>
                  ) : null}
                  {openSportsSummary.matched.length > 0 ? (
                    <View style={styles.openSportsResultColumn}>
                      <Text style={[styles.rosterSectionTitle, themed.textStrong]}>Already in club ({openSportsSummary.matched.length})</Text>
                      {openSportsSummary.matched.map((name) => (
                        <Text key={`matched-${name}`} style={[styles.openSportsResultName, themed.textStrong]}>- {name}</Text>
                      ))}
                    </View>
                  ) : null}
                  {openSportsSummary.failed.length > 0 ? (
                    <View style={styles.openSportsResultColumn}>
                      <Text style={[styles.rosterSectionTitle, themed.textStrong]}>Could not add ({openSportsSummary.failed.length})</Text>
                      {openSportsSummary.failed.map((name) => (
                        <Text key={`failed-${name}`} style={styles.notesErrorText}>x {name}</Text>
                      ))}
                    </View>
                  ) : null}
                </View>
              </View>
            ) : null}
            <TextInput
              style={[styles.nameInput, themed.input]}
              value={playerFilter}
              onChangeText={setPlayerFilter}
              placeholder="Find players"
              placeholderTextColor={theme.colors.mutedSubtle}
            />
            {selectedPlayers.length > 0 ? (
              <View style={styles.rosterSection}>
                <View style={styles.rosterSectionHeader}>
                  <Text style={[styles.rosterSectionTitle, themed.textStrong]}>Selected</Text>
                  <TouchableOpacity
                    onPress={() => setSelectedPlayerIds(new Set())}
                    style={[styles.rosterSmallButton, themed.card]}
                    accessibilityRole="button"
                    accessibilityLabel="Clear planned session players"
                  >
                    <Text style={[styles.rosterSmallButtonText, themed.textStrong]}>Clear</Text>
                  </TouchableOpacity>
                </View>
                <ScrollView
                  style={styles.rosterScrollableFrame}
                  contentContainerStyle={styles.rosterScrollListContent}
                  nestedScrollEnabled
                  persistentScrollbar
                  showsVerticalScrollIndicator
                  keyboardShouldPersistTaps="handled"
                >
                  {selectedPlayers.map((player) => (
                    <View key={player.id} style={[styles.rosterRow, themed.row]}>
                      <Text style={[styles.rosterPlayerName, themed.textStrong]} numberOfLines={1}>{player.name}</Text>
                      <TouchableOpacity
                        onPress={() => toggleSessionPlayer(player.id)}
                        style={styles.rosterRowAction}
                        accessibilityRole="button"
                        accessibilityLabel={`Remove ${player.name} from planned session players`}
                      >
                        <Text style={styles.cancelText}>Remove</Text>
                      </TouchableOpacity>
                    </View>
                  ))}
                </ScrollView>
              </View>
            ) : null}
            {playerFilter.trim() ? (
              <View style={styles.rosterSection}>
                <Text style={[styles.rosterSectionTitle, themed.textStrong]}>Matches</Text>
                {visibleSearchResults.length === 0 ? (
                  <Text style={[styles.sessionNotesBody, themed.mutedText]}>No matching players.</Text>
                ) : (
                  <View style={styles.rosterList}>
                    {visibleSearchResults.map((player) => {
                      const selected = selectedPlayerIds.has(player.id);
                      return (
                        <View key={player.id} style={[styles.rosterRow, themed.row, selected && themed.activeBanner]}>
                          <Text style={[styles.rosterPlayerName, selected ? themed.primaryText : themed.textStrong]} numberOfLines={1}>
                            {player.name}
                          </Text>
                          <TouchableOpacity
                            onPress={() => toggleSessionPlayer(player.id)}
                            style={[styles.rosterRowAction, selected && styles.rosterRowActionSelected]}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked: selected }}
                            accessibilityLabel={`${selected ? 'Remove' : 'Add'} ${player.name} from planned session players`}
                          >
                            <Text style={selected ? styles.cancelText : styles.activateText}>{selected ? 'Remove' : 'Add'}</Text>
                          </TouchableOpacity>
                        </View>
                      );
                    })}
                  </View>
                )}
                {hiddenSearchCount > 0 ? (
                  <Text style={[styles.rosterMoreText, themed.mutedText]}>
                    {hiddenSearchCount} more matches. Refine the search.
                  </Text>
                ) : null}
              </View>
            ) : null}
            <TouchableOpacity
              onPress={handleRosterSave}
              style={[styles.matchSaveBtn, themed.primaryButton, rosterSaving && styles.matchSaveBtnDisabled]}
              disabled={rosterSaving}
            >
              <Text style={styles.matchSaveBtnText}>{rosterSaving ? 'Saving...' : session.isActive ? 'Save Session Players' : 'Save Planned Players'}</Text>
            </TouchableOpacity>
          </>
        )}
      </View>

      {/* Player stats */}
      <Text style={[styles.sectionTitle, themed.textStrong]}>Player Performance</Text>
      {stats.length === 0 ? (
        <Text style={[styles.empty, themed.mutedText]}>No matches recorded in this session yet.</Text>
      ) : (
        <ScrollView horizontal contentContainerStyle={styles.statsScrollContent}>
        <View style={[styles.statsTable, themed.card]}>
          <View style={[styles.statsHeaderRow, themed.tableHeader]}>
            {sessionStatColumns.map(({ key, label }) => (
              <TouchableOpacity key={key} accessibilityRole="button"
                accessibilityLabel={`Sort by ${label}`}
                accessibilityHint={key === statSort ? `Currently ${statAscending ? 'ascending' : 'descending'}. Press to reverse.` : 'Press to sort this column.'}
                onPress={() => sortStats(key)}
                style={[styles.statsSortButton, key === 'playerName' && styles.statsCellName]}>
                <Text style={[styles.statsHeader, themed.tableHeaderText]}>
                  {label}{key === statSort ? statAscending ? ' ▲' : ' ▼' : ''}
                </Text>
              </TouchableOpacity>
            ))}
            <Text style={[styles.statsCell, styles.statsHeader, themed.tableHeaderText]}>Rtg Δ</Text>
          </View>
          {sortedStats.map((s) => (
            <View key={s.playerId} testID={`session-stat-${s.playerId}`} style={[styles.statsRow, themed.row]}>
              <View style={[styles.statsCell, styles.statsCellName]}>
                <Text style={[styles.statsPlayerName, themed.textStrong]}>{s.playerName}</Text>
              </View>
              <Text style={[styles.statsCell, themed.bodyText]}>{s.wins}</Text>
              <Text style={[styles.statsCell, themed.bodyText]}>{s.losses}</Text>
              <Text style={[styles.statsCell, themed.bodyText]}>{s.pointsWon}</Text>
              <Text style={[styles.statsCell, themed.bodyText]}>{s.pointsLost}</Text>
              <Text style={[styles.statsCell, themed.bodyText]}>{pointWinPct(s.pointsWon, s.pointsLost)}</Text>
              <Text style={[styles.statsCell, s.totalRatingDelta >= 0 ? styles.deltaPos : styles.deltaNeg]}>
                {s.totalRatingDelta >= 0 ? '+' : ''}{s.totalRatingDelta.toFixed(2)}
              </Text>
            </View>
          ))}
        </View>
        </ScrollView>
      )}

      {/* Match list */}
      <Text style={[styles.sectionTitle, themed.textStrong]}>Matches</Text>
      {matchList.length === 0 ? (
        <Text style={[styles.empty, themed.mutedText]}>No matches yet.</Text>
      ) : (
        matchList.map((item) => {
          if (item.kind === 'unrecorded') {
            const g = item.game;
            return (
              <View key={`unrecorded-${g.courtId}`} testID={`unrecorded-game-${g.courtId}`} style={[styles.matchCard, themed.card]}>
                <View style={styles.matchCardHeader}>
                  <View style={styles.matchCardMeta}>
                    <Text style={[styles.matchDate, themed.mutedText]}>{formatServerTime(g.playedAt)}</Text>
                    <Text style={styles.courtTag}>Court {g.courtNumber}</Text>
                    <Text style={styles.gameTypeTag}>Round {g.roundNumber}</Text>
                    {g.gameType === 'variety' && <Text style={styles.gameTypeTag}>🔀 Variety</Text>}
                  </View>
                </View>
                <View style={styles.matchTeamsRow}>
                  <View style={styles.matchTeamCol}>
                    {g.team1Players.map((p) => (
                      <Text key={p.playerId} style={[styles.matchPlayerName, themed.bodyText]}>{p.playerName}</Text>
                    ))}
                  </View>
                  <View style={styles.matchScoreCol}>
                    <Text style={[styles.noResultText, themed.mutedText]}>No result recorded</Text>
                  </View>
                  <View style={[styles.matchTeamCol, styles.matchTeamColRight]}>
                    {g.team2Players.map((p) => (
                      <Text key={p.playerId} style={[styles.matchPlayerName, styles.matchPlayerNameRight, themed.bodyText]}>{p.playerName}</Text>
                    ))}
                  </View>
                </View>
              </View>
            );
          }
          const m = item.match;
          const isEditing = editingMatch?.matchId === m.matchId;
          const team1Won = m.team1Score > m.team2Score;
          return (
          <View key={m.matchId} style={[styles.matchCard, themed.card]}>
              {/* Header: time + badges + edit button */}
              <View style={styles.matchCardHeader}>
                <View style={styles.matchCardMeta}>
                  <Text style={[styles.matchDate, themed.mutedText]}>
                    {formatServerTime(m.playedAt)}
                  </Text>
                  {m.courtNumber != null && (
                    <Text style={styles.courtTag}>Court {m.courtNumber}</Text>
                  )}
                  {m.gameType === 'variety' && (
                    <Text style={styles.gameTypeTag}>🔀 Variety</Text>
                  )}
                  {m.gameType === 'rating' && (
                    <Text style={styles.gameTypeTag}>Rating</Text>
                  )}
                  {m.gameType === 'development' && (
                    <Text style={styles.gameTypeTag}>Development</Text>
                  )}
                  {m.gameType === 'kotc' && (
                    <Text style={styles.gameTypeTag}>👑 KoTC</Text>
                  )}
                  {m.gameType === 'intercourt' && (
                    <Text style={styles.gameTypeTag}>Intercourt</Text>
                  )}
                  {m.isRanked === 0 && (
                    <Text style={styles.warmupTag}>Unranked</Text>
                  )}
                </View>
                {!isEditing && !isViewer && (
                  <TouchableOpacity
                    onPress={() => setEditingMatch({ matchId: m.matchId, score1: String(m.team1Score), score2: String(m.team2Score), gameType: m.gameType })}
                    style={styles.matchEditBtn}
                  >
                    <Text style={styles.matchEditBtnText}>✎</Text>
                  </TouchableOpacity>
                )}
              </View>

              {/* Score row or edit inputs */}
              {isEditing ? (
                <View style={styles.matchEditRow}>
                  <TextInput
                    style={[styles.matchScoreInput, themed.input]}
                    value={editingMatch.score1}
                    onChangeText={(v) => setEditingMatch({ ...editingMatch, score1: v })}
                    keyboardType="number-pad"
                    maxLength={2}
                    autoFocus
                  />
                  <Text style={[styles.matchDash, themed.mutedText]}>–</Text>
                  <TextInput
                    style={[styles.matchScoreInput, themed.input]}
                    value={editingMatch.score2}
                    onChangeText={(v) => setEditingMatch({ ...editingMatch, score2: v })}
                    keyboardType="number-pad"
                    maxLength={2}
                  />
                  {isLoading ? (
                    <ActivityIndicator size="small" style={{ marginLeft: 8 }} />
                  ) : (
                    <View style={styles.matchEditActions}>
                      <TouchableOpacity onPress={handleEditSave} style={styles.matchSaveBtn}>
                        <Text style={styles.matchSaveBtnText}>Save</Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => setEditingMatch(null)}>
                        <Text style={styles.matchCancelText}>✕</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              ) : (
                <View style={styles.matchTeamsRow}>
                  {/* Team 1 */}
                  <View style={[styles.matchTeamCol, team1Won && styles.matchTeamWon, team1Won && themed.matchTeamWon]}>
                    {m.team1Players.map((p) => (
                      <Text key={p.playerId} style={[styles.matchPlayerName, themed.bodyText]}>{p.playerName}</Text>
                    ))}
                  </View>
                  {/* Score */}
                  <View style={styles.matchScoreCol}>
                    <Text style={[styles.matchScore, themed.textStrong]}>
                      <Text style={team1Won ? styles.scoreWin : undefined}>{m.team1Score}</Text>
                      {'–'}
                      <Text style={!team1Won ? styles.scoreWin : undefined}>{m.team2Score}</Text>
                    </Text>
                  </View>
                  {/* Team 2 */}
                  <View style={[styles.matchTeamCol, styles.matchTeamColRight, !team1Won && styles.matchTeamWon, !team1Won && themed.matchTeamWon]}>
                    {m.team2Players.map((p) => (
                      <Text key={p.playerId} style={[styles.matchPlayerName, styles.matchPlayerNameRight, themed.bodyText]}>{p.playerName}</Text>
                    ))}
                  </View>
                </View>
              )}
            </View>
          );
        })
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },
  listContent: {
    padding: 16,
    paddingTop: 12,
    paddingBottom: 28,
  },
  centred: { flex: 1, justifyContent: 'center' },
  errorBanner: { paddingHorizontal: 16, paddingVertical: 10 },
  errorBannerText: { color: '#fff', fontSize: 13, fontWeight: '600' },
  noticeBanner: { paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1 },
  noticeBannerText: { fontSize: 13, fontWeight: '700' },
  createPanel: { margin: 16, marginBottom: 4, borderWidth: 1, borderRadius: 8, padding: 12, gap: 10 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderBottomWidth: 1,
    borderColor: '#eee',
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerActions: {
    alignItems: 'flex-end',
    gap: 6,
  },
  headerTitle: { fontSize: 18, fontWeight: '800', color: '#1b5e20' },
  newButton: {
    backgroundColor: '#2e7d32',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  newButtonDisabled: { opacity: 0.45 },
  newButtonText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  newButtonTextDisabled: { color: '#f3f6f4' },
  headerHelperText: {
    fontSize: 12,
    maxWidth: 220,
    textAlign: 'right',
    lineHeight: 16,
  },
  activeBanner: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#e8f5e9',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderColor: '#c8e6c9',
  },
  activeBannerText: { fontSize: 13, color: '#2e7d32', fontWeight: '600', flex: 1 },
  deactivateText: { fontSize: 13, color: '#c62828' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 16,
    borderWidth: 1,
    borderColor: '#f0f0f0',
    borderRadius: 16,
    marginBottom: 10,
    backgroundColor: '#fff',
  },
  rowActive: { backgroundColor: '#f1f8f1' },
  activeDot: { color: '#2e7d32', fontSize: 10, marginRight: 6 },
  rowMain: { flex: 1 },
  sessionName: { fontSize: 15, fontWeight: '600', color: '#222' },
  sessionSub: { fontSize: 12, color: '#888', marginTop: 2 },
  sessionNotesPreview: { fontSize: 12, color: '#777', marginTop: 6, lineHeight: 17 },
  nameInput: {
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    fontSize: 14,
  },
  dateTimeField: { gap: 8 },
  dateTimeInputRow: { flexDirection: 'row', alignItems: 'stretch', gap: 8 },
  dateTimeInput: { flex: 1, minWidth: 0 },
  dateTimePickButton: {
    borderWidth: 1,
    borderRadius: 6,
    minWidth: 64,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  dateTimePickButtonText: { fontSize: 12, fontWeight: '800' },
  dateTimePickerPanel: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    gap: 10,
  },
  dateTimePickerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  pickerNavButton: { minHeight: 32, justifyContent: 'center', paddingHorizontal: 8 },
  pickerNavText: { fontSize: 12, fontWeight: '800' },
  pickerMonthTitle: { flex: 1, textAlign: 'center', fontSize: 14, fontWeight: '900' },
  calendarGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  weekdayCell: { width: '13.74%', minHeight: 22, textAlign: 'center', fontSize: 11, fontWeight: '800' },
  calendarDay: {
    width: '13.74%',
    height: 34,
    borderWidth: 1,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  calendarDayBlank: { opacity: 0, borderWidth: 0 },
  calendarDayText: { fontSize: 12, fontWeight: '800' },
  timePickerRow: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  timeStepper: { gap: 5, minWidth: 132 },
  timeStepperControls: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  timeStepButton: {
    borderWidth: 1,
    borderRadius: 6,
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timeStepText: { fontSize: 18, fontWeight: '900' },
  timeValue: { width: 36, textAlign: 'center', fontSize: 16, fontWeight: '900' },
  dateTimeQuickActions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  notesInput: { minHeight: 58, marginTop: 8, textAlignVertical: 'top' },
  editPlanningInput: { marginTop: 8 },
  rowActions: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' },
  actionBtn: { paddingHorizontal: 4 },
  activateText: { fontSize: 12, color: '#1565c0', fontWeight: '600' },
  saveText: { fontSize: 13, color: '#2e7d32', fontWeight: '700' },
  cancelText: { fontSize: 16, color: '#c62828' },
  editText: { fontSize: 16, color: '#1565c0' },
  deleteText: { fontSize: 16, color: '#c62828' },
  deleteConfirmBtn: { backgroundColor: '#c62828', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
  deleteConfirmText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  empty: { textAlign: 'center', color: '#aaa', marginTop: 40, paddingHorizontal: 24 },

  // Detail
  detailContainer: { padding: 16, backgroundColor: '#fff', flexGrow: 1 },
  backButton: { marginBottom: 16 },
  backText: { fontSize: 14, color: '#1565c0' },
  detailTitle: { fontSize: 20, fontWeight: '800', color: '#1b5e20', marginBottom: 4 },
  detailSub: { fontSize: 13, color: '#888', marginBottom: 20 },
  sessionNotesCard: {
    borderWidth: 1,
    borderColor: '#e8e8e8',
    borderRadius: 10,
    padding: 12,
    backgroundColor: '#fafafa',
    marginBottom: 6,
  },
  sessionNotesHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 8 },
  sessionNotesTitle: { fontSize: 14, fontWeight: '800', color: '#333' },
  sessionNotesBody: { fontSize: 13, color: '#666', lineHeight: 19 },
  detailNotesInput: { minHeight: 96, textAlignVertical: 'top', lineHeight: 19 },
  notesActions: { flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 10 },
  noticeInlineText: { fontSize: 12, fontWeight: '700', marginBottom: 8 },
  rosterSection: { gap: 8, marginTop: 12 },
  rosterSectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  rosterSectionTitle: { fontSize: 13, fontWeight: '900' },
  rosterToolbar: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 },
  rosterSecondaryButton: { borderRadius: 8, paddingHorizontal: 12, paddingVertical: 9 },
  rosterSmallButton: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 6 },
  rosterSmallButtonText: { fontSize: 12, fontWeight: '800' },
  rosterList: { borderRadius: 8, overflow: 'hidden', gap: 6 },
  rosterScrollableFrame: { maxHeight: 320, borderRadius: 8 },
  rosterScrollListContent: { gap: 6, paddingRight: 4 },
  rosterRow: {
    minHeight: 40,
    borderWidth: 1,
    borderRadius: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  rosterPlayerName: { flex: 1, minWidth: 0, fontSize: 13, fontWeight: '800' },
  rosterRowAction: { minHeight: 32, justifyContent: 'center', paddingHorizontal: 6 },
  rosterRowActionSelected: { minWidth: 68, alignItems: 'flex-end' },
  rosterMoreText: { fontSize: 12, lineHeight: 17 },
  openSportsResultCard: { borderWidth: 1, borderRadius: 8, padding: 10, gap: 6, marginTop: 10 },
  openSportsResultTitle: { fontSize: 13, fontWeight: '900' },
  openSportsResultMeta: { fontSize: 12, fontWeight: '700' },
  openSportsResultColumns: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  openSportsResultColumn: { minWidth: 180, gap: 4 },
  openSportsResultName: { fontSize: 12, lineHeight: 17 },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: '#333', marginTop: 20, marginBottom: 10 },
  statsTable: {
    flex: 1,
    minWidth: 700,
    borderWidth: 1,
    borderColor: '#e0e0e0',
    borderRadius: 8,
    overflow: 'hidden',
  },
  statsScrollContent: { flexGrow: 1 },
  statsSortButton: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 36 },
  statsHeaderRow: {
    flexDirection: 'row',
    backgroundColor: '#f5f5f5',
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  statsRow: {
    flexDirection: 'row',
    paddingVertical: 8,
    paddingHorizontal: 4,
    borderTopWidth: 1,
    borderColor: '#f0f0f0',
  },
  statsCell: { flex: 1, textAlign: 'center', fontSize: 13 },
  statsCellName: { flex: 2, textAlign: 'left', paddingLeft: 8 },
  statsHeader: { fontWeight: '700', color: '#555' },
  statsPlayerName: { fontSize: 13, fontWeight: '600' },
  deltaPos: { color: '#2e7d32', fontWeight: '600' },
  deltaNeg: { color: '#c62828', fontWeight: '600' },
  matchCard: {
    borderWidth: 1,
    borderColor: '#e8e8e8',
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
    backgroundColor: '#fafafa',
  },
  matchCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  matchDate: { fontSize: 12, color: '#999' },
  matchCardMeta: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  courtTag: {
    fontSize: 11, color: '#1565c0', fontWeight: '600',
    backgroundColor: '#e3f2fd', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10,
  },
  gameTypeTag: {
    fontSize: 11, color: '#6a1b9a', fontWeight: '600',
    backgroundColor: '#f3e5f5', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10,
  },
  warmupTag: {
    fontSize: 11, color: '#f57f17', fontWeight: '600',
    backgroundColor: '#fff8e1', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10,
  },
  matchEditBtn: {},
  matchEditBtnText: { fontSize: 16, color: '#1565c0' },
  matchTeamsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  matchTeamCol: {
    flex: 1,
    paddingHorizontal: 4,
    paddingVertical: 4,
    borderRadius: 6,
  },
  matchTeamColRight: { alignItems: 'flex-end' },
  matchTeamWon: { backgroundColor: '#e8f5e9' },
  matchPlayerName: { fontSize: 13, color: '#333', marginBottom: 1 },
  matchPlayerNameRight: { textAlign: 'right' },
  matchScoreCol: { alignItems: 'center', paddingHorizontal: 10 },
  matchScore: { fontSize: 18, fontWeight: '800', color: '#333' },
  noResultText: { fontSize: 12, fontWeight: '700', fontStyle: 'italic', textAlign: 'center', maxWidth: 90 },
  scoreWin: { color: '#2e7d32' },
  matchEditRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  matchScoreInput: {
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 6,
    width: 44,
    height: 38,
    textAlign: 'center',
    fontSize: 18,
    fontWeight: '700',
  },
  matchDash: { fontSize: 16, color: '#999' },
  matchEditActions: { flexDirection: 'row', alignItems: 'center', gap: 10, marginLeft: 8 },
  matchSaveBtn: {
    backgroundColor: '#2e7d32',
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  matchSaveBtnText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  matchSaveBtnDisabled: { opacity: 0.5 },
  matchCancelText: { fontSize: 18, color: '#c62828' },
  notesErrorText: { fontSize: 12, color: '#c62828', marginBottom: 6 },
});

function sessionThemeStyles(colors: ThemeColors) {
  const chrome = componentChrome(colors);
  const isV2 = isV2Colors(colors);
  return StyleSheet.create({
    container: { backgroundColor: colors.background },
    header: { borderColor: colors.border, ...(isV2 ? chrome.header : {}) },
    title: { color: colors.primaryStrong },
    textStrong: { color: colors.textStrong },
    bodyText: { color: colors.text },
    mutedText: { color: colors.muted },
    primaryText: { color: colors.primary },
    linkText: { color: colors.accent },
    primaryButton: { backgroundColor: colors.primary, ...(isV2 ? chrome.button : {}) },
    activeBanner: {
      backgroundColor: colors.primarySoft,
      borderColor: colors.border,
      ...(isV2 ? chrome.softCard : {}),
    },
    warningBox: {
      backgroundColor: colors.warningSoft,
      borderColor: colors.warning,
    },
    warningText: { color: colors.warning },
    row: { borderColor: colors.border, ...(isV2 ? chrome.card : {}) },
    rowActive: { backgroundColor: colors.surfaceAlt },
    input: {
      backgroundColor: colors.input,
      borderColor: colors.border,
      color: colors.text,
      ...(isV2 ? chrome.input : {}),
    },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      ...(isV2 ? chrome.card : {}),
    },
    tableHeader: { backgroundColor: colors.surfaceAlt },
    tableHeaderText: { color: colors.textStrong },
    matchTeamWon: { backgroundColor: colors.primarySoft },
  });
}
