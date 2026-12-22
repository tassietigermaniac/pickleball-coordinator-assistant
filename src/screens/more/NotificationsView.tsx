import React, { useEffect, useMemo } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useAppStore } from '@/store/useAppStore';
import type { NotificationItem } from '@/db/database';
import { useTheme, type ThemeColors } from '@/theme/theme';
import { MoreScreenSurface, MoreSubHeader } from './MoreShared';
import { styles as moreStyles, moreThemeStyles } from './moreStyles';

type Props = {
  onBack: () => void;
  onOpenMessageThread?: (threadId: number) => void;
};

function formatWhen(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function messageThreadId(notification: NotificationItem): number | null {
  const value = notification.metadata?.threadId;
  const id = typeof value === 'number' ? value : Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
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

export function NotificationsView({ onBack, onOpenMessageThread }: Props) {
  const { theme } = useTheme();
  const themed = moreThemeStyles(theme.colors);
  const local = useMemo(() => makeStyles(theme.colors), [theme.colors]);
  const notifications = useAppStore((state) => state.notifications);
  const cursor = useAppStore((state) => state.notificationsCursor);
  const loading = useAppStore((state) => state.notificationLoading);
  const error = useAppStore((state) => state.notificationError);
  const unreadCount = useAppStore((state) => state.unreadNotificationCount);
  const loadNotifications = useAppStore((state) => state.loadNotifications);
  const markNotificationRead = useAppStore((state) => state.markNotificationRead);
  const markAllNotificationsRead = useAppStore((state) => state.markAllNotificationsRead);

  useEffect(() => {
    loadNotifications(false).catch(() => {});
  }, [loadNotifications]);

  return (
    <MoreScreenSurface>
      <MoreSubHeader title="Notifications" onBack={onBack} />
      <ScrollView
        contentContainerStyle={[local.listContent, themed.listContent]}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => loadNotifications(false)} />}
      >
        <View style={local.toolbar}>
          <Text style={[local.toolbarText, themed.menuItemSub]}>
            {unreadCount > 0 ? `${unreadCount} unread` : 'All caught up'}
          </Text>
          <TouchableOpacity
            accessibilityLabel="Mark all notifications read"
            accessibilityRole="button"
            accessibilityState={{ disabled: loading || unreadCount === 0 }}
            disabled={loading || unreadCount === 0}
            onPress={() => markAllNotificationsRead()}
            style={[local.readAllButton, themed.roleSelectorBtn, unreadCount === 0 && local.disabledButton]}
          >
            <Text style={[local.readAllText, themed.menuItemTitle]}>Mark all read</Text>
          </TouchableOpacity>
        </View>

        {error ? <Text style={local.errorText}>{error}</Text> : null}
        {loading && notifications.length === 0 ? <ActivityIndicator color={theme.colors.primary} /> : null}
        {notifications.length === 0 && !loading ? (
          <Text style={[moreStyles.empty, themed.emptyText]}>No notifications yet.</Text>
        ) : null}

        {notifications.map((notification) => {
          const unread = !notification.readAt;
          const threadId = messageThreadId(notification);
          return (
            <View
              key={notification.id}
              style={[local.notificationRow, themed.card, unread && local.unreadNotification]}
            >
              <View style={local.notificationHeader}>
                <View style={local.titleWrap}>
                  <Text style={[local.notificationTitle, themed.menuItemTitle]} numberOfLines={2}>
                    {notification.title}
                  </Text>
                  <Text style={[local.notificationType, themed.menuItemSub]}>{notification.type.replace(/_/g, ' ')}</Text>
                </View>
                <Text style={[local.notificationTime, themed.menuItemSub]}>{formatWhen(notification.createdAt)}</Text>
              </View>
              <Text style={[local.notificationBody, themed.menuItemSub]} numberOfLines={3}>{notification.body}</Text>
              <View style={local.notificationActions}>
                {unread ? <View style={local.unreadDot} /> : null}
                {threadId && onOpenMessageThread ? (
                  <TouchableOpacity
                    accessibilityLabel={`Open message for ${notification.title}`}
                    accessibilityRole="button"
                    onPress={() => {
                      if (unread) markNotificationRead(notification.id).catch(() => {});
                      onOpenMessageThread(threadId);
                    }}
                    style={[local.actionButton, local.primaryActionButton]}
                  >
                    <Text style={[local.notificationActionText, local.primaryActionText]}>Open message</Text>
                  </TouchableOpacity>
                ) : null}
                {unread ? (
                  <TouchableOpacity
                    accessibilityLabel={`Mark notification read ${notification.title}`}
                    accessibilityRole="button"
                    onPress={() => markNotificationRead(notification.id)}
                    style={[local.actionButton, themed.roleSelectorBtn]}
                  >
                    <Text style={[local.notificationActionText, local.linkText]}>Mark read</Text>
                  </TouchableOpacity>
                ) : (
                  <Text style={[local.notificationActionText, themed.menuItemSub]}>Read</Text>
                )}
              </View>
            </View>
          );
        })}

        {cursor ? (
          <TouchableOpacity
            accessibilityLabel="Load more notifications"
            accessibilityRole="button"
            onPress={() => loadNotifications(true)}
            style={[local.loadMoreButton, themed.roleSelectorBtn]}
          >
            <Text style={[local.loadMoreText, themed.menuItemTitle]}>Load more</Text>
          </TouchableOpacity>
        ) : null}
      </ScrollView>
    </MoreScreenSurface>
  );
}

function makeStyles(colors: ThemeColors) {
  return StyleSheet.create({
    listContent: {
      gap: 12,
      padding: 16,
      paddingBottom: 28,
    },
    toolbar: {
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },
    toolbarText: {
      flex: 1,
      fontSize: 13,
      fontWeight: '800',
    },
    readAllButton: {
      minHeight: 44,
      borderWidth: 1,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 12,
    },
    readAllText: {
      fontSize: 13,
      fontWeight: '900',
    },
    disabledButton: {
      opacity: 0.45,
    },
    notificationRow: {
      borderWidth: 1,
      borderRadius: 8,
      gap: 8,
      padding: 12,
    },
    unreadNotification: {
      borderColor: colors.primary,
      backgroundColor: colors.primarySoft,
    },
    notificationHeader: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
    },
    titleWrap: {
      flex: 1,
      minWidth: 0,
    },
    notificationTitle: {
      fontSize: 15,
      fontWeight: '900',
      lineHeight: 20,
    },
    notificationType: {
      fontSize: 11,
      fontWeight: '800',
      marginTop: 2,
      textTransform: 'capitalize',
    },
    notificationTime: {
      fontSize: 11,
      fontWeight: '800',
    },
    notificationBody: {
      fontSize: 13,
      lineHeight: 18,
    },
    notificationActions: {
      minHeight: 44,
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 8,
    },
    unreadDot: {
      width: 9,
      height: 9,
      borderRadius: 5,
      backgroundColor: colors.danger,
    },
    notificationActionText: {
      fontSize: 12,
      fontWeight: '900',
    },
    actionButton: {
      minHeight: 44,
      minWidth: 132,
      borderRadius: 8,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 12,
    },
    primaryActionButton: {
      backgroundColor: colors.primary,
      borderColor: colors.primary,
    },
    primaryActionText: {
      color: textOnColor(colors.primary),
    },
    linkText: {
      color: colors.primary,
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
    errorText: {
      color: colors.danger,
      fontSize: 13,
      fontWeight: '700',
      lineHeight: 18,
    },
  });
}
