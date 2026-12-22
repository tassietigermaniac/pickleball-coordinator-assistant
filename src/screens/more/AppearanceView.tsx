import React from 'react';
import { View, Text, TouchableOpacity, ScrollView } from 'react-native';
import { componentChrome, isV2Colors, themeOptions, useTheme } from '@/theme/theme';
import { useAppStore } from '@/store/useAppStore';
import { styles, moreThemeStyles } from './moreStyles';
import { MoreScreenSurface, MoreSubHeader } from './MoreShared';

export function AppearanceView({ onBack }: { onBack: () => void }) {
  const authUser = useAppStore((s) => s.authUser);
  const { theme, themeId, setThemeId } = useTheme();
  const themed = moreThemeStyles(theme.colors);

  return (
    <MoreScreenSurface>
      <MoreSubHeader title="Appearance" onBack={onBack} />
      <ScrollView contentContainerStyle={[styles.listContent, themed.listContent]}>
        <View style={[styles.appearanceCard, themed.appearanceCard]}>
          <View style={styles.appearanceHeader}>
            <View style={styles.menuItemText}>
              <Text style={[styles.appearanceTitle, themed.menuItemTitle]}>
                Choose Theme
              </Text>
              <Text style={[styles.appearanceSub, themed.menuItemSub]}>
                Saved for {authUser?.username ?? 'this browser'}.
              </Text>
            </View>
            {theme.isDark && <Text style={[styles.darkModeBadge, themed.darkModeBadge]}>Dark</Text>}
          </View>

          <View style={styles.themeGrid}>
            {themeOptions.map((option) => {
              const active = option.id === themeId;
              return (
                <TouchableOpacity
                  key={option.id}
                  style={[
                    styles.themeOption,
                    themed.themeOption,
                    { borderColor: option.colors.primary },
                    active && [styles.themeOptionActive, themed.themeOptionActive],
                  ]}
                  onPress={() => setThemeId(option.id)}
                >
                  <View style={styles.themeSwatches}>
                    <View style={[styles.themeSwatch, { backgroundColor: option.colors.background }]} />
                    <View style={[styles.themeSwatch, { backgroundColor: option.colors.surface }]} />
                    <View style={[styles.themeSwatch, { backgroundColor: option.colors.primary }]} />
                  </View>
                  <Text style={[styles.themeOptionLabel, themed.themeOptionLabel, active && themed.themeOptionLabelActive]}>
                    {option.label}
                  </Text>
                  <Text style={[styles.themeOptionSub, themed.themeOptionSub]}>
                    {option.description}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </ScrollView>
    </MoreScreenSurface>
  );
}

// ---------------------------------------------------------------------------
// Report a Bug
