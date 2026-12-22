import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useAppStore, type UserRecord } from '@/store/useAppStore';
import { useTheme, type ThemeColors } from '@/theme/theme';
import type { MessageRow, MessageThread } from '@/db/database';
import { MoreScreenSurface, MoreSubHeader } from './MoreShared';
import { styles as moreStyles, moreThemeStyles } from './moreStyles';

type Props = {
  initialThreadId?: number | null;
  onBack: () => void;
  onInitialThreadOpened?: () => void;
};

function formatWhen(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function threadTitle(thread: MessageThread): string {
  if (thread.title) return thread.title;
  if (thread.type === 'session') return 'Session chat';
  if (thread.type === 'club_announcement') return 'Club announcement';
  return 'Direct message';
}

function threadSub(thread: MessageThread): string {
  if (!thread.lastMessage) return 'No messages yet';
  const sender = thread.lastMessage.senderUsername ? `${thread.lastMessage.senderUsername}: ` : '';
  return `${sender}${thread.lastMessage.body}`;
}

function threadAccessibilityLabel(thread: MessageThread): string {
  const parts = [threadTitle(thread)];
  const preview = threadSub(thread);
  if (preview) parts.push(preview);
  const when = formatWhen(thread.updatedAt);
  if (when) parts.push(when);
  if (thread.unreadCount > 0) parts.push(`${thread.unreadCount} unread`);
  return parts.join(', ');
}

function isUserInSelectedClub(user: UserRecord, selectedClubId: number | 'all'): boolean {
  if (selectedClubId === 'all') return true;
  if (Array.isArray(user.clubIds) && user.clubIds.includes(selectedClubId)) return true;
  if (Array.isArray(user.clubs) && user.clubs.some((club) => club.id === selectedClubId)) return true;
  return user.clubId === selectedClubId;
}

function textOnColor(background: string): string {
  const match = /^#([0-9a-f]{6})$/i.exec(background);
  if (!match) return '#fff';
  const value = Number.parseInt(match[1], 16);
  const channels = [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((channel) => {
    const normalized = channel / 255;
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  const whiteContrast = 1.05 / (luminance + 0.05);
  const blackContrast = (luminance + 0.05) / 0.05;
  return whiteContrast >= blackContrast ? '#fff' : '#000';
}

export function MessagesView({ initialThreadId, onBack, onInitialThreadOpened }: Props) {
  const { theme } = useTheme();
  const themed = moreThemeStyles(theme.colors);
  const local = useMemo(() => makeStyles(theme.colors), [theme.colors]);
  const authUser = useAppStore((state) => state.authUser);
  const selectedClubId = useAppStore((state) => state.selectedClubId);
  const activeSession = useAppStore((state) => state.activeSession);
  const threads = useAppStore((state) => state.messageThreads);
  const activeThread = useAppStore((state) => state.activeMessageThread);
  const messages = useAppStore((state) => state.activeThreadMessages);
  const participants = useAppStore((state) => state.activeMessageParticipants);
  const threadsCursor = useAppStore((state) => state.messageThreadsCursor);
  const loading = useAppStore((state) => state.messageLoading);
  const error = useAppStore((state) => state.messageError);
  const loadThreads = useAppStore((state) => state.loadMessageThreads);
  const openThread = useAppStore((state) => state.openMessageThread);
  const startDirectMessage = useAppStore((state) => state.startDirectMessage);
  const startSessionMessage = useAppStore((state) => state.startSessionMessage);
  const startClubAnnouncement = useAppStore((state) => state.startClubAnnouncement);
  const sendMessage = useAppStore((state) => state.sendMessage);
  const clearMessageError = useAppStore((state) => state.clearMessageError);
  const listUsers = useAppStore((state) => state.listUsers);
  const loadSessions = useAppStore((state) => state.loadSessions);
  const [people, setPeople] = useState<UserRecord[]>([]);
  const [peopleLoading, setPeopleLoading] = useState(false);
  const [peopleQuery, setPeopleQuery] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [announcementOpen, setAnnouncementOpen] = useState(false);
  const [announcementTitle, setAnnouncementTitle] = useState('');
  const [announcementBody, setAnnouncementBody] = useState('');
  const [announcementSending, setAnnouncementSending] = useState(false);
  const [peopleError, setPeopleError] = useState<string | null>(null);
  const openedInitialThreadRef = useRef<number | null>(null);

  const canStartDirect = authUser?.role !== 'viewer';
  const canAnnounce = canStartDirect && selectedClubId !== 'all';
  const selectedParticipantNames = useMemo(
    () => participants.map((participant) => participant.username).join(', '),
    [participants],
  );

  const loadPeople = useCallback(async () => {
    if (!canStartDirect) return;
    setPeopleLoading(true);
    setPeopleError(null);
    try {
      const rows = await listUsers();
      setPeople(rows);
    } catch (err) {
      setPeopleError(err instanceof Error ? err.message : 'Could not load people.');
    } finally {
      setPeopleLoading(false);
    }
  }, [canStartDirect, listUsers]);

  useEffect(() => {
    loadThreads(false).catch(() => {});
    loadSessions().catch(() => {});
    loadPeople().catch(() => {});
  }, [loadPeople, loadSessions, loadThreads]);

  useEffect(() => {
    if (!initialThreadId || openedInitialThreadRef.current === initialThreadId) return;
    openedInitialThreadRef.current = initialThreadId;
    openThread(initialThreadId)
      .then((opened) => {
        if (opened) onInitialThreadOpened?.();
        else openedInitialThreadRef.current = null;
      })
      .catch(() => {
        openedInitialThreadRef.current = null;
      });
  }, [initialThreadId, onInitialThreadOpened, openThread]);

  const filteredPeople = useMemo(() => {
    const needle = peopleQuery.trim().toLowerCase();
    return people
      .filter((user) => user.id !== authUser?.id)
      .filter((user) => isUserInSelectedClub(user, selectedClubId))
      .filter((user) => !needle || user.username.toLowerCase().includes(needle))
      .slice(0, 8);
  }, [authUser?.id, people, peopleQuery, selectedClubId]);

  const handleSend = async () => {
    if (!activeThread || !draft.trim()) return;
    setSending(true);
    try {
      await sendMessage(activeThread.id, draft);
      setDraft('');
    } catch {
      // Store state already exposes the send error inline.
    } finally {
      setSending(false);
    }
  };

  const handleAnnouncementSend = async () => {
    if (!announcementBody.trim()) return;
    setAnnouncementSending(true);
    try {
      await startClubAnnouncement(announcementTitle, announcementBody);
      setAnnouncementOpen(false);
      setAnnouncementTitle('');
      setAnnouncementBody('');
    } catch {
      // Store state already exposes the announcement error inline.
    } finally {
      setAnnouncementSending(false);
    }
  };

  const openList = () => {
    clearMessageError();
    useAppStore.setState({
      activeMessageThread: null,
      activeMessageParticipants: [],
      activeThreadMessages: [],
      activeThreadMessagesCursor: null,
    });
  };

  return (
    <MoreScreenSurface>
      <MoreSubHeader title={activeThread ? threadTitle(activeThread) : 'Messages'} onBack={activeThread ? openList : onBack} />
      {activeThread ? (
        <View style={moreStyles.flex}>
          <ScrollView
            contentContainerStyle={[local.threadContent, themed.listContent]}
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={loading} onRefresh={() => openThread(activeThread.id)} />}
          >
            {selectedParticipantNames ? (
              <Text style={[local.participants, themed.menuItemSub]} numberOfLines={2}>
                {selectedParticipantNames}
              </Text>
            ) : null}
            {messages.length === 0 && !loading ? (
              <Text style={[moreStyles.empty, themed.emptyText]}>No messages yet.</Text>
            ) : null}
            {messages.map((message) => (
              <MessageBubble
                key={message.id}
                message={message}
                isMine={message.senderUserId === authUser?.id}
                colors={theme.colors}
              />
            ))}
          </ScrollView>
          {error ? <Text style={local.errorText}>{error}</Text> : null}
          <View style={[local.composer, themed.panel]}>
            <TextInput
              accessibilityLabel="Message text"
              multiline
              onChangeText={setDraft}
              placeholder="Message"
              placeholderTextColor={theme.colors.mutedSubtle}
              style={[local.composerInput, themed.input]}
              value={draft}
            />
            <TouchableOpacity
              accessibilityLabel="Send message"
              accessibilityRole="button"
              accessibilityState={{ disabled: sending || loading || !draft.trim() }}
              disabled={sending || loading || !draft.trim()}
              onPress={handleSend}
              style={[local.sendButton, (!draft.trim() || sending || loading) && local.disabledButton]}
            >
              {sending ? <ActivityIndicator color={local.onPrimary.color} /> : <Text style={[local.sendButtonText, local.onPrimary]}>Send</Text>}
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={[local.listContent, themed.listContent]}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={loading} onRefresh={() => loadThreads(false)} />}
        >
          {canStartDirect ? (
            <View style={[local.panel, themed.card]}>
              <View style={local.panelHeaderRow}>
                <Text style={[local.panelTitle, themed.menuItemTitle]}>New message</Text>
                {peopleLoading ? <ActivityIndicator color={theme.colors.primary} /> : null}
              </View>
              {selectedClubId === 'all' ? (
                <Text style={[local.noteText, themed.menuItemSub]}>Select a club to start a direct message.</Text>
              ) : (
                <>
                  {canAnnounce ? (
                    <TouchableOpacity
                      accessibilityLabel="Create club announcement"
                      accessibilityRole="button"
                      onPress={() => setAnnouncementOpen((value) => !value)}
                      style={[local.announcementButton, announcementOpen && local.announcementButtonActive]}
                    >
                      <Text style={[local.announcementButtonText, announcementOpen ? local.onPrimary : themed.menuItemTitle]}>
                        Club announcement
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                  {canAnnounce && announcementOpen ? (
                    <View style={local.announcementForm}>
                      <TextInput
                        accessibilityLabel="Announcement title"
                        maxLength={120}
                        onChangeText={setAnnouncementTitle}
                        placeholder="Title"
                        placeholderTextColor={theme.colors.mutedSubtle}
                        style={[local.searchInput, themed.input]}
                        value={announcementTitle}
                      />
                      <TextInput
                        accessibilityLabel="Announcement message"
                        multiline
                        onChangeText={setAnnouncementBody}
                        placeholder="Announcement"
                        placeholderTextColor={theme.colors.mutedSubtle}
                        style={[local.announcementInput, themed.input]}
                        value={announcementBody}
                      />
                      <View style={local.announcementActions}>
                        <TouchableOpacity
                          accessibilityLabel="Cancel club announcement"
                          accessibilityRole="button"
                          onPress={() => {
                            setAnnouncementOpen(false);
                            setAnnouncementTitle('');
                            setAnnouncementBody('');
                          }}
                          style={[local.announcementSecondaryButton, themed.roleSelectorBtn]}
                        >
                          <Text style={[local.announcementSecondaryText, themed.menuItemTitle]}>Cancel</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          accessibilityLabel="Send club announcement"
                          accessibilityRole="button"
                          accessibilityState={{ disabled: announcementSending || loading || !announcementBody.trim() }}
                          disabled={announcementSending || loading || !announcementBody.trim()}
                          onPress={handleAnnouncementSend}
                          style={[
                            local.announcementSendButton,
                            (!announcementBody.trim() || announcementSending || loading) && local.disabledButton,
                          ]}
                        >
                          {announcementSending ? (
                            <ActivityIndicator color={local.onPrimary.color} />
                          ) : (
                            <Text style={[local.announcementSendText, local.onPrimary]}>Send</Text>
                          )}
                        </TouchableOpacity>
                      </View>
                    </View>
                  ) : null}
                  <TextInput
                    accessibilityLabel="Find people to message"
                    onChangeText={setPeopleQuery}
                    placeholder="Find people"
                    placeholderTextColor={theme.colors.mutedSubtle}
                    style={[local.searchInput, themed.input]}
                    value={peopleQuery}
                  />
                  {peopleError ? <Text style={local.errorText}>{peopleError}</Text> : null}
                  <View style={local.peopleGrid}>
                    {filteredPeople.map((user) => (
                      <TouchableOpacity
                        accessibilityLabel={`Message ${user.username}`}
                        accessibilityRole="button"
                        key={user.id}
                        onPress={() => startDirectMessage(user.id)}
                        style={[local.personButton, themed.roleSelectorBtn]}
                      >
                        <Text style={[local.personButtonText, themed.menuItemTitle]} numberOfLines={1}>{user.username}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </>
              )}
              {activeSession ? (
                <TouchableOpacity
                  accessibilityLabel={`Open session chat for ${activeSession.name}`}
                  accessibilityRole="button"
                  onPress={() => startSessionMessage(activeSession.id)}
                  style={local.sessionButton}
                >
                  <Text style={[local.sessionButtonText, local.onPrimary]}>Session chat</Text>
                  <Text style={[local.sessionButtonSub, local.onPrimary]} numberOfLines={1}>{activeSession.name}</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}

          {error ? <Text style={local.errorText}>{error}</Text> : null}
          {loading && threads.length === 0 ? <ActivityIndicator color={theme.colors.primary} /> : null}
          {threads.length === 0 && !loading ? (
            <Text style={[moreStyles.empty, themed.emptyText]}>No conversations yet.</Text>
          ) : null}
          {threads.map((thread) => (
            <TouchableOpacity
              accessibilityLabel={threadAccessibilityLabel(thread)}
              accessibilityRole="button"
              key={thread.id}
              onPress={() => openThread(thread.id)}
              style={[local.threadRow, themed.card, thread.unreadCount > 0 && local.unreadRow]}
            >
              <View style={local.threadText}>
                <View style={local.threadTitleRow}>
                  <Text style={[local.threadTitle, themed.menuItemTitle]} numberOfLines={1}>
                    {threadTitle(thread)}
                  </Text>
                  <Text style={[local.threadTime, themed.menuItemSub]}>{formatWhen(thread.updatedAt)}</Text>
                </View>
                <Text style={[local.threadSub, themed.menuItemSub]} numberOfLines={2}>{threadSub(thread)}</Text>
              </View>
              {thread.unreadCount > 0 ? (
                <View style={local.badge}>
                  <Text style={[local.badgeText, local.onDanger]}>{thread.unreadCount > 99 ? '99+' : thread.unreadCount}</Text>
                </View>
              ) : null}
            </TouchableOpacity>
          ))}
          {threadsCursor ? (
            <TouchableOpacity
              accessibilityLabel="Load more conversations"
              accessibilityRole="button"
              onPress={() => loadThreads(true)}
              style={[local.loadMoreButton, themed.roleSelectorBtn]}
            >
              <Text style={[local.loadMoreText, themed.menuItemTitle]}>Load more</Text>
            </TouchableOpacity>
          ) : null}
        </ScrollView>
      )}
    </MoreScreenSurface>
  );
}

function MessageBubble({ message, isMine, colors }: { message: MessageRow; isMine: boolean; colors: ThemeColors }) {
  const local = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={[local.messageRow, isMine && local.messageRowMine]}>
      <View style={[local.bubble, isMine ? local.bubbleMine : local.bubbleTheirs]}>
        {!isMine ? <Text style={local.senderText}>{message.senderUsername ?? 'Unknown'}</Text> : null}
        <Text style={[local.messageBody, isMine ? local.onPrimary : local.messageBodyTheirs]}>{message.body}</Text>
        <Text style={[local.messageWhen, isMine ? local.onPrimary : local.messageWhenTheirs]}>{formatWhen(message.createdAt)}</Text>
      </View>
    </View>
  );
}

function makeStyles(colors: ThemeColors) {
  return StyleSheet.create({
    onPrimary: {
      color: textOnColor(colors.primary),
    },
    onDanger: {
      color: textOnColor(colors.danger),
    },
    listContent: {
      gap: 12,
      padding: 16,
      paddingBottom: 28,
    },
    panel: {
      borderWidth: 1,
      borderRadius: 8,
      gap: 10,
      padding: 12,
    },
    panelHeaderRow: {
      minHeight: 28,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    panelTitle: {
      fontSize: 15,
      fontWeight: '900',
    },
    noteText: {
      fontSize: 13,
      lineHeight: 18,
    },
    searchInput: {
      minHeight: 44,
      borderWidth: 1,
      borderRadius: 8,
      paddingHorizontal: 12,
      fontSize: 15,
    },
    peopleGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    personButton: {
      minHeight: 44,
      maxWidth: '100%',
      borderRadius: 8,
      borderWidth: 1,
      justifyContent: 'center',
      paddingHorizontal: 12,
    },
    personButtonText: {
      fontSize: 14,
      fontWeight: '800',
    },
    announcementButton: {
      minHeight: 44,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.primary,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 12,
    },
    announcementButtonActive: {
      backgroundColor: colors.primary,
    },
    announcementButtonText: {
      fontSize: 14,
      fontWeight: '900',
    },
    announcementForm: {
      gap: 8,
    },
    announcementInput: {
      minHeight: 96,
      borderWidth: 1,
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 9,
      fontSize: 15,
      textAlignVertical: 'top',
    },
    announcementActions: {
      flexDirection: 'row',
      gap: 8,
    },
    announcementSecondaryButton: {
      minHeight: 44,
      flex: 1,
      borderWidth: 1,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 12,
    },
    announcementSecondaryText: {
      fontSize: 14,
      fontWeight: '900',
    },
    announcementSendButton: {
      minHeight: 44,
      flex: 1,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.primary,
      paddingHorizontal: 12,
    },
    announcementSendText: {
      fontSize: 14,
      fontWeight: '900',
    },
    sessionButton: {
      minHeight: 48,
      borderRadius: 8,
      backgroundColor: colors.primary,
      justifyContent: 'center',
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    sessionButtonText: {
      fontSize: 14,
      fontWeight: '900',
    },
    sessionButtonSub: {
      fontSize: 12,
      fontWeight: '700',
      marginTop: 2,
    },
    threadRow: {
      minHeight: 74,
      borderWidth: 1,
      borderRadius: 8,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      padding: 12,
    },
    unreadRow: {
      borderColor: colors.primary,
      backgroundColor: colors.primarySoft,
    },
    threadText: {
      flex: 1,
      minWidth: 0,
      gap: 5,
    },
    threadTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    threadTitle: {
      flex: 1,
      minWidth: 0,
      fontSize: 15,
      fontWeight: '900',
    },
    threadTime: {
      fontSize: 11,
      fontWeight: '800',
    },
    threadSub: {
      fontSize: 13,
      lineHeight: 18,
    },
    badge: {
      minWidth: 26,
      height: 26,
      borderRadius: 13,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.danger,
      paddingHorizontal: 6,
    },
    badgeText: {
      fontSize: 11,
      fontWeight: '900',
    },
    loadMoreButton: {
      minHeight: 44,
      borderWidth: 1,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 12,
    },
    loadMoreText: {
      fontSize: 14,
      fontWeight: '900',
    },
    threadContent: {
      gap: 8,
      padding: 16,
      paddingBottom: 24,
    },
    participants: {
      fontSize: 12,
      fontWeight: '800',
      marginBottom: 4,
    },
    messageRow: {
      flexDirection: 'row',
      justifyContent: 'flex-start',
    },
    messageRowMine: {
      justifyContent: 'flex-end',
    },
    bubble: {
      maxWidth: '86%',
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 9,
      gap: 3,
    },
    bubbleMine: {
      backgroundColor: colors.primary,
    },
    bubbleTheirs: {
      backgroundColor: colors.surfaceAlt,
      borderWidth: 1,
      borderColor: colors.border,
    },
    senderText: {
      color: colors.muted,
      fontSize: 11,
      fontWeight: '900',
    },
    messageBody: {
      fontSize: 14,
      lineHeight: 19,
    },
    messageBodyTheirs: {
      color: colors.text,
    },
    messageWhen: {
      alignSelf: 'flex-end',
      fontSize: 10,
      fontWeight: '700',
      marginTop: 3,
    },
    messageWhenTheirs: {
      color: colors.mutedSubtle,
    },
    composer: {
      borderTopWidth: 1,
      flexDirection: 'row',
      gap: 8,
      padding: 10,
    },
    composerInput: {
      flex: 1,
      minHeight: 44,
      maxHeight: 110,
      borderWidth: 1,
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 9,
      fontSize: 15,
      textAlignVertical: 'top',
    },
    sendButton: {
      minWidth: 72,
      minHeight: 44,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.primary,
      paddingHorizontal: 14,
    },
    disabledButton: {
      opacity: 0.5,
    },
    sendButtonText: {
      fontSize: 14,
      fontWeight: '900',
    },
    errorText: {
      color: colors.danger,
      fontSize: 13,
      fontWeight: '700',
      lineHeight: 18,
      paddingHorizontal: 4,
    },
  });
}
