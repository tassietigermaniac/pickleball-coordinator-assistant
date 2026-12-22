import React from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { useTheme } from '@/theme/theme';
import { styles, moreThemeStyles } from './moreStyles';

export function MoreScreenSurface({ children }: { children: React.ReactNode }) {
  const { theme } = useTheme();
  const themed = moreThemeStyles(theme.colors);
  return <View style={[styles.flex, themed.screen]}>{children}</View>;
}

export function MoreSubHeader({ title, onBack }: { title: string; onBack: () => void }) {
  const { theme } = useTheme();
  const themed = moreThemeStyles(theme.colors);
  return (
    <View style={[styles.subHeader, themed.subHeader]}>
      <TouchableOpacity
        accessibilityLabel={`Back from ${title}`}
        accessibilityRole="button"
        onPress={onBack}
        style={styles.backBtn}
      >
        <Text style={[styles.backText, themed.backText]}>← Back</Text>
      </TouchableOpacity>
      <Text style={[styles.subHeaderTitle, themed.subHeaderTitle]}>{title}</Text>
      <View style={styles.backBtn} />
    </View>
  );
}
