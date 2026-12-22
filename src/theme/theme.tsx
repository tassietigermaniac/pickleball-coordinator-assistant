import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { Theme as NavigationTheme } from '@react-navigation/native';
import type { ViewStyle } from 'react-native';
import type { AuthUser } from '@/store/useAppStore';

export type ThemeId =
  | 'classic'
  | 'midnight'
  | 'ocean'
  | 'sunset'
  | 'forest'
  | 'slate'
  | 'rose'
  | 'hotcourt'
  | 'neonnight';

export type ThemeColors = {
  visualStyle?: 'v2';
  background: string;
  surface: string;
  surfaceAlt: string;
  elevated: string;
  border: string;
  text: string;
  textStrong: string;
  muted: string;
  mutedSubtle: string;
  primary: string;
  primaryStrong: string;
  primarySoft: string;
  accent: string;
  accentSoft: string;
  danger: string;
  dangerSoft: string;
  warning: string;
  warningSoft: string;
  input: string;
  tabBar: string;
  shadow: string;
};

export type AppTheme = {
  id: ThemeId;
  label: string;
  description: string;
  isDark: boolean;
  colors: ThemeColors;
  navigationTheme: NavigationTheme;
};

const THEME_STORAGE_PREFIX = 'pb_theme_user';
const GUEST_THEME_KEY = 'pb_theme_guest';
const LAST_THEME_KEY = 'pb_theme_last';

function navigationTheme(isDark: boolean, colors: ThemeColors): NavigationTheme {
  return {
    dark: isDark,
    colors: {
      primary: colors.primary,
      background: colors.background,
      card: colors.surface,
      text: colors.textStrong,
      border: colors.border,
      notification: colors.accent,
    },
  };
}

const themeDefinitions: Record<ThemeId, Omit<AppTheme, 'navigationTheme'>> = {
  classic: {
    id: 'classic',
    label: 'Classic Court',
    description: 'Professional court-green styling with soft surfaces and crisp contrast.',
    isDark: false,
    colors: {
      background: '#fbfcf8',
      surface: '#ffffff',
      surfaceAlt: '#f2f6ed',
      elevated: '#ffffff',
      border: '#d8e1d5',
      text: '#243127',
      textStrong: '#122216',
      muted: '#647064',
      mutedSubtle: '#97a392',
      primary: '#3f7c4d',
      primaryStrong: '#214f2d',
      primarySoft: '#e8f1e5',
      accent: '#8b6f00',
      accentSoft: '#f5ecbb',
      danger: '#c62828',
      dangerSoft: '#ffebee',
      warning: '#f57f17',
      warningSoft: '#fff8e1',
      input: '#ffffff',
      tabBar: '#ffffff',
      shadow: '#142814',
    },
  },
  midnight: {
    id: 'midnight',
    label: 'Midnight',
    description: 'Dark V1 palette with rich court greens and warm accent highlights.',
    isDark: true,
    colors: {
      background: '#0a1310',
      surface: '#101d18',
      surfaceAlt: '#162720',
      elevated: '#182b23',
      border: '#294239',
      text: '#dbe7df',
      textStrong: '#f5fff9',
      muted: '#9bb0a5',
      mutedSubtle: '#6c8379',
      primary: '#74bf7d',
      primaryStrong: '#c7efca',
      primarySoft: '#173526',
      accent: '#cfb84f',
      accentSoft: '#413712',
      danger: '#ff8a80',
      dangerSoft: '#4c1f22',
      warning: '#ffd166',
      warningSoft: '#423414',
      input: '#0c1a15',
      tabBar: '#0d1915',
      shadow: '#000000',
    },
  },
  ocean: {
    id: 'ocean',
    label: 'Ocean',
    description: 'Bright coastal blues with a crisp tournament feel.',
    isDark: false,
    colors: {
      background: '#eef8fb',
      surface: '#ffffff',
      surfaceAlt: '#e1f5fe',
      elevated: '#ffffff',
      border: '#c6e5ee',
      text: '#16313d',
      textStrong: '#062330',
      muted: '#5f7680',
      mutedSubtle: '#8aa1aa',
      primary: '#0277bd',
      primaryStrong: '#015384',
      primarySoft: '#d8f1fb',
      accent: '#00897b',
      accentSoft: '#d9f3ef',
      danger: '#c62828',
      dangerSoft: '#ffebee',
      warning: '#ef6c00',
      warningSoft: '#fff3e0',
      input: '#f8fdff',
      tabBar: '#ffffff',
      shadow: '#062330',
    },
  },
  sunset: {
    id: 'sunset',
    label: 'Sunset',
    description: 'Warm terracotta version of the V1 system.',
    isDark: false,
    colors: {
      background: '#fff8f1',
      surface: '#fffdf9',
      surfaceAlt: '#fcefe2',
      elevated: '#ffffff',
      border: '#ead2bf',
      text: '#412c1d',
      textStrong: '#26160a',
      muted: '#7e6756',
      mutedSubtle: '#ae9482',
      primary: '#b85b3d',
      primaryStrong: '#8a3d23',
      primarySoft: '#f7e3d9',
      accent: '#876d00',
      accentSoft: '#f5e8af',
      danger: '#b91c1c',
      dangerSoft: '#fee2e2',
      warning: '#d97706',
      warningSoft: '#fef3c7',
      input: '#ffffff',
      tabBar: '#fffdf8',
      shadow: '#3f2b19',
    },
  },
  forest: {
    id: 'forest',
    label: 'Forest',
    description: 'Deep woodland greens with earthy, natural tones.',
    isDark: false,
    colors: {
      background: '#eef4ee',
      surface: '#f5faf5',
      surfaceAlt: '#ddeedd',
      elevated: '#f9fdf9',
      border: '#b8d4b8',
      text: '#1a2e1a',
      textStrong: '#0d1f0d',
      muted: '#4d6b4d',
      mutedSubtle: '#7a9b7a',
      primary: '#2d6a2d',
      primaryStrong: '#1a4a1a',
      primarySoft: '#d4ead4',
      accent: '#7b5c2e',
      accentSoft: '#f0e6d4',
      danger: '#a32020',
      dangerSoft: '#fce8e8',
      warning: '#8a6000',
      warningSoft: '#fdf4d8',
      input: '#f0f7f0',
      tabBar: '#f5faf5',
      shadow: '#1a2e1a',
    },
  },
  slate: {
    id: 'slate',
    label: 'Slate',
    description: 'Cool grey-blue neutrals for a clean, professional look.',
    isDark: false,
    colors: {
      background: '#f1f4f7',
      surface: '#ffffff',
      surfaceAlt: '#e5eaef',
      elevated: '#ffffff',
      border: '#c8d2db',
      text: '#22303d',
      textStrong: '#0f1e2b',
      muted: '#5a6e7d',
      mutedSubtle: '#8fa0ad',
      primary: '#2563a8',
      primaryStrong: '#174f8c',
      primarySoft: '#ddeaf7',
      accent: '#0e7a6e',
      accentSoft: '#d4f0ec',
      danger: '#c0392b',
      dangerSoft: '#fce8e6',
      warning: '#d4820a',
      warningSoft: '#fef5e0',
      input: '#f8fafc',
      tabBar: '#ffffff',
      shadow: '#0f1e2b',
    },
  },
  rose: {
    id: 'rose',
    label: 'Rose',
    description: 'Playful pink and red tones — stand out on any court.',
    isDark: false,
    colors: {
      background: '#fdf4f6',
      surface: '#ffffff',
      surfaceAlt: '#fde8ed',
      elevated: '#ffffff',
      border: '#f4c2cd',
      text: '#3d1020',
      textStrong: '#260a15',
      muted: '#8c4a5e',
      mutedSubtle: '#ba8897',
      primary: '#c2185b',
      primaryStrong: '#880e4f',
      primarySoft: '#fce4ec',
      accent: '#ad1457',
      accentSoft: '#fce4ec',
      danger: '#b71c1c',
      dangerSoft: '#ffebee',
      warning: '#e65100',
      warningSoft: '#fff3e0',
      input: '#fff8fa',
      tabBar: '#ffffff',
      shadow: '#3d1020',
    },
  },
  hotcourt: {
    id: 'hotcourt',
    label: 'Hot Court',
    description: 'V2-inspired paper, coral and electric-lime styling.',
    isDark: false,
    colors: {
      background: '#f7efd9',
      surface: '#fffdf4',
      surfaceAlt: '#f4e6c5',
      elevated: '#ffffff',
      border: '#2e2a24',
      text: '#3f342b',
      textStrong: '#1f1a16',
      muted: '#6d5d4d',
      mutedSubtle: '#9a8976',
      primary: '#d64f3f',
      primaryStrong: '#9d2f27',
      primarySoft: '#ffd8cf',
      accent: '#b7e844',
      accentSoft: '#ecff9e',
      danger: '#b91c1c',
      dangerSoft: '#fee2e2',
      warning: '#c18412',
      warningSoft: '#fff1bf',
      input: '#fffaf0',
      tabBar: '#fff7e6',
      shadow: '#2e2a24',
      visualStyle: 'v2',
    },
  },
  neonnight: {
    id: 'neonnight',
    label: 'Neon Night',
    description: 'V2-inspired dark arcade palette with acid accents.',
    isDark: true,
    colors: {
      background: '#22102f',
      surface: '#311846',
      surfaceAlt: '#42225c',
      elevated: '#4b2868',
      border: '#fff4d6',
      text: '#fff7e8',
      textStrong: '#fffdf3',
      muted: '#d9b7df',
      mutedSubtle: '#a77bb2',
      primary: '#ee5aa8',
      primaryStrong: '#ffd0ec',
      primarySoft: '#5b1f49',
      accent: '#a9f04c',
      accentSoft: '#315321',
      danger: '#ff8a80',
      dangerSoft: '#541f2c',
      warning: '#ffd166',
      warningSoft: '#523f18',
      input: '#29143b',
      tabBar: '#1e0d2a',
      shadow: '#a9f04c',
      visualStyle: 'v2',
    },
  },
};

export function isV2Colors(colors: ThemeColors) {
  return colors.visualStyle === 'v2';
}

export function componentChrome(colors: ThemeColors): {
  card: ViewStyle;
  softCard: ViewStyle;
  input: ViewStyle;
  button: ViewStyle;
  pill: ViewStyle;
  header: ViewStyle;
} {
  if (!isV2Colors(colors)) {
    return {
      card: {},
      softCard: {},
      input: {},
      button: {},
      pill: {},
      header: {},
    };
  }

  const hardShadow: ViewStyle = {
    shadowColor: colors.shadow,
    shadowOffset: { width: 4, height: 4 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 4,
  };

  return {
    card: {
      borderWidth: 2,
      borderColor: colors.border,
      borderRadius: 16,
      ...hardShadow,
    },
    softCard: {
      borderWidth: 2,
      borderColor: colors.border,
      borderRadius: 14,
    },
    input: {
      borderWidth: 2,
      borderColor: colors.border,
      borderRadius: 12,
    },
    button: {
      borderWidth: 2,
      borderColor: colors.border,
      borderRadius: 18,
      ...hardShadow,
    },
    pill: {
      borderWidth: 2,
      borderColor: colors.border,
      borderRadius: 999,
    },
    header: {
      borderBottomWidth: 2,
      borderBottomColor: colors.border,
    },
  };
}

export const themes: Record<ThemeId, AppTheme> = Object.fromEntries(
  Object.entries(themeDefinitions).map(([id, theme]) => [
    id,
    { ...theme, navigationTheme: navigationTheme(theme.isDark, theme.colors) },
  ]),
) as Record<ThemeId, AppTheme>;

export const themeOptions = Object.values(themes);

function isThemeId(value: string | null): value is ThemeId {
  return value === 'classic' || value === 'midnight' || value === 'ocean' || value === 'sunset'
    || value === 'forest' || value === 'slate' || value === 'rose'
    || value === 'hotcourt' || value === 'neonnight';
}

function storageKeyForUser(user: AuthUser | null): string {
  if (!user) return GUEST_THEME_KEY;
  return `${THEME_STORAGE_PREFIX}_${user.role}_${user.id}`;
}

function readStoredTheme(key: string): ThemeId {
  if (typeof localStorage === 'undefined') return 'classic';
  const stored = localStorage.getItem(key) ?? localStorage.getItem(LAST_THEME_KEY);
  return isThemeId(stored) ? stored : 'classic';
}

function writeStoredTheme(key: string, themeId: ThemeId) {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(key, themeId);
  localStorage.setItem(LAST_THEME_KEY, themeId);
}

type ThemeContextValue = {
  theme: AppTheme;
  themeId: ThemeId;
  setThemeId: (themeId: ThemeId) => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({
  authUser,
  children,
}: {
  authUser: AuthUser | null;
  children: React.ReactNode;
}) {
  const storageKey = storageKeyForUser(authUser);
  const [themeId, setThemeIdState] = useState<ThemeId>(() => readStoredTheme(storageKey));

  useEffect(() => {
    setThemeIdState(readStoredTheme(storageKey));
  }, [storageKey]);

  const value = useMemo<ThemeContextValue>(() => ({
    theme: themes[themeId],
    themeId,
    setThemeId: (nextThemeId) => {
      setThemeIdState(nextThemeId);
      writeStoredTheme(storageKey, nextThemeId);
    },
  }), [storageKey, themeId]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const value = useContext(ThemeContext);
  if (!value) throw new Error('useTheme must be used within ThemeProvider');
  return value;
}
