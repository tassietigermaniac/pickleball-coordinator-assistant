import React, { useEffect, useMemo, useState } from 'react';
import { Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useAppStore } from '@/store/useAppStore';
import { componentChrome, useTheme } from '@/theme/theme';

type MoreShortcut =
  | 'changePassword'
  | 'appearance'
  | 'users'
  | 'clubs'
  | 'opensports';

export function AppHeaderActions() {
  const navigation = useNavigation<any>();
  const { theme } = useTheme();
  const chrome = componentChrome(theme.colors);
  const authUser = useAppStore((state) => state.authUser);
  const selectedClubId = useAppStore((state) => state.selectedClubId);
  const featureFlags = useAppStore((state) => state.featureFlags);
  const unreadMessageCount = useAppStore((state) => state.unreadMessageCount);
  const unreadNotificationCount = useAppStore((state) => state.unreadNotificationCount);
  const loadFeatureFlags = useAppStore((state) => state.loadFeatureFlags);
  const refreshUnreadCounts = useAppStore((state) => state.refreshUnreadCounts);
  const logout = useAppStore((state) => state.logout);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!authUser) return;
    let active = true;
    loadFeatureFlags()
      .then(() => {
        if (active) refreshUnreadCounts().catch(() => {});
      })
      .catch(() => {});
    return () => { active = false; };
  }, [authUser?.id, selectedClubId, loadFeatureFlags, refreshUnreadCounts]);

  const enabled = featureFlags.notificationsEnabled || featureFlags.messagingEnabled;

  useEffect(() => {
    if (!authUser || !enabled) return;
    refreshUnreadCounts().catch(() => {});
    const timer = setInterval(() => {
      refreshUnreadCounts().catch(() => {});
    }, 45000);
    return () => clearInterval(timer);
  }, [authUser?.id, selectedClubId, enabled, refreshUnreadCounts]);

  const initials = useMemo(
    () => (authUser?.username?.slice(0, 2).toUpperCase() || 'A'),
    [authUser?.username],
  );
  const isAdmin = authUser?.role === 'admin' || authUser?.role === 'superuser';
  const canManageUsers = isAdmin || authUser?.role === 'coordinator';

  if (!authUser) return null;

  const openMore = (openView: MoreShortcut) => {
    setMenuOpen(false);
    navigation.navigate('More', { openView });
  };

  return (
    <View style={styles.root}>
      {featureFlags.notificationsEnabled && (
        <TouchableOpacity
          accessibilityLabel={`Notifications${unreadNotificationCount > 0 ? `, ${unreadNotificationCount} unread` : ''}`}
          accessibilityRole="button"
          onPress={() => navigation.navigate('More', { openView: 'notifications' })}
          style={[styles.iconButton, { borderColor: theme.colors.border, backgroundColor: theme.colors.surfaceAlt }]}
        >
          <Text style={[styles.iconText, { color: theme.colors.textStrong }]}>N</Text>
          <Badge count={unreadNotificationCount} backgroundColor={theme.colors.danger} />
        </TouchableOpacity>
      )}
      {featureFlags.messagingEnabled && (
        <TouchableOpacity
          accessibilityLabel={`Messages${unreadMessageCount > 0 ? `, ${unreadMessageCount} unread` : ''}`}
          accessibilityRole="button"
          onPress={() => navigation.navigate('More', { openView: 'messages' })}
          style={[styles.iconButton, { borderColor: theme.colors.border, backgroundColor: theme.colors.surfaceAlt }]}
        >
          <Text style={[styles.iconText, { color: theme.colors.textStrong }]}>M</Text>
          <Badge count={unreadMessageCount} backgroundColor={theme.colors.danger} />
        </TouchableOpacity>
      )}
      <TouchableOpacity
        accessibilityLabel="Account menu"
        accessibilityRole="button"
        onPress={() => setMenuOpen(true)}
        style={[styles.avatarButton, { backgroundColor: theme.colors.primarySoft, borderColor: theme.colors.border }]}
      >
        <Text style={[styles.avatarText, { color: theme.colors.primaryStrong }]}>{initials}</Text>
      </TouchableOpacity>

      <Modal transparent animationType="fade" visible={menuOpen} onRequestClose={() => setMenuOpen(false)}>
        <TouchableOpacity activeOpacity={1} onPress={() => setMenuOpen(false)} style={styles.overlay}>
          <View style={[styles.menu, { backgroundColor: theme.colors.surface }, chrome.card]}>
            <Text style={[styles.menuTitle, { color: theme.colors.textStrong }]}>{authUser.username}</Text>
            <TouchableOpacity accessibilityRole="button" style={styles.menuItem} onPress={() => openMore('changePassword')}>
              <Text style={[styles.menuItemText, { color: theme.colors.text }]}>Account & Security</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" style={styles.menuItem} onPress={() => openMore('appearance')}>
              <Text style={[styles.menuItemText, { color: theme.colors.text }]}>Appearance</Text>
            </TouchableOpacity>
            {canManageUsers && (
              <TouchableOpacity accessibilityRole="button" style={styles.menuItem} onPress={() => openMore('users')}>
                <Text style={[styles.menuItemText, { color: theme.colors.text }]}>Manage Users</Text>
              </TouchableOpacity>
            )}
            {isAdmin && (
              <TouchableOpacity accessibilityRole="button" style={styles.menuItem} onPress={() => openMore('clubs')}>
                <Text style={[styles.menuItemText, { color: theme.colors.text }]}>Manage Clubs</Text>
              </TouchableOpacity>
            )}
            {canManageUsers && (
              <TouchableOpacity accessibilityRole="button" style={styles.menuItem} onPress={() => openMore('opensports')}>
                <Text style={[styles.menuItemText, { color: theme.colors.text }]}>OpenSports Sync</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              accessibilityRole="button"
              style={[styles.menuItem, styles.signOutItem]}
              onPress={() => {
                setMenuOpen(false);
                logout();
              }}
            >
              <Text style={[styles.menuItemText, { color: theme.colors.danger }]}>Sign Out</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>
    </View>
  );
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

function Badge({ count, backgroundColor }: { count: number; backgroundColor: string }) {
  if (count <= 0) return null;
  return (
    <View style={[styles.badge, { backgroundColor }]}>
      <Text style={[styles.badgeText, { color: textOnColor(backgroundColor) }]}>{count > 99 ? '99+' : count}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingRight: 8,
  },
  iconButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconText: {
    fontSize: 13,
    fontWeight: '900',
  },
  avatarButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 12,
    fontWeight: '900',
  },
  badge: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '900',
  },
  overlay: {
    flex: 1,
    alignItems: 'flex-end',
    paddingTop: 58,
    paddingRight: 12,
    backgroundColor: 'rgba(0,0,0,0.08)',
  },
  menu: {
    width: 240,
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
  },
  menuTitle: {
    fontSize: 14,
    fontWeight: '900',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  menuItem: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  menuItemText: {
    fontSize: 14,
    fontWeight: '700',
  },
  signOutItem: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(127,127,127,0.35)',
  },
});
