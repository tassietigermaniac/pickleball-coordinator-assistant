import React, { useState } from 'react';
import {
  Modal,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useTheme } from '@/theme/theme';

type HintIconProps = {
  title: string;
  body: string;
  tip?: string;
};

export function HintIcon({ title, body, tip }: HintIconProps) {
  const { theme } = useTheme();
  const { colors } = theme;
  const [open, setOpen] = useState(false);

  return (
    <>
      <TouchableOpacity
        accessibilityLabel={`Help: ${title}`}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        onPress={() => setOpen(true)}
        style={[styles.icon, { borderColor: colors.muted }]}
      >
        <Text style={[styles.iconText, { color: colors.muted }]}>?</Text>
      </TouchableOpacity>
      <Modal animationType="fade" onRequestClose={() => setOpen(false)} transparent visible={open}>
        <View style={styles.modalRoot}>
          <TouchableOpacity activeOpacity={1} onPress={() => setOpen(false)} style={styles.overlay} />
          <SafeAreaView
            style={[
              styles.sheet,
              {
                backgroundColor: colors.surface,
                borderTopColor: colors.border,
              },
            ]}
          >
            <View style={[styles.handle, { backgroundColor: colors.border }]} />
            <ScrollView contentContainerStyle={styles.sheetContent}>
              <Text style={[styles.sheetTitle, { color: colors.textStrong }]}>{title}</Text>
              <Text style={[styles.sheetBody, { color: colors.text }]}>{body}</Text>
              {tip ? <Text style={[styles.sheetTip, { color: colors.muted }]}>{tip}</Text> : null}
            </ScrollView>
            <TouchableOpacity
              onPress={() => setOpen(false)}
              style={[styles.closeButton, { backgroundColor: colors.primary }]}
            >
              <Text style={styles.closeButtonText}>Got it</Text>
            </TouchableOpacity>
          </SafeAreaView>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  icon: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 6,
  },
  iconText: {
    fontSize: 11,
    fontWeight: '700',
  },
  modalRoot: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  sheet: {
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    borderTopWidth: 1,
    paddingBottom: 20,
    maxHeight: '60%',
  },
  handle: {
    width: 42,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginTop: 10,
    marginBottom: 12,
  },
  sheetContent: {
    paddingHorizontal: 20,
    paddingBottom: 12,
  },
  sheetTitle: {
    fontSize: 17,
    fontWeight: '800',
    marginBottom: 10,
  },
  sheetBody: {
    fontSize: 15,
    lineHeight: 22,
  },
  sheetTip: {
    fontSize: 13,
    lineHeight: 18,
    marginTop: 12,
    fontStyle: 'italic',
  },
  closeButton: {
    marginHorizontal: 20,
    marginTop: 8,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  closeButtonText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '800',
  },
});
