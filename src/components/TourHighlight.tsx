import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { useAppStore } from '@/store/useAppStore';
import { useTheme } from '@/theme/theme';

type TourHighlightProps = {
  step: number;
  children: React.ReactNode;
};

export function TourHighlight({ step, children }: TourHighlightProps) {
  const { theme } = useTheme();
  const tourStep = useAppStore((state) => state.tourStep);
  const isActive = tourStep === step;
  const ring1 = useRef(new Animated.Value(0)).current;
  const ring2 = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!isActive) {
      ring1.setValue(0);
      ring2.setValue(0);
      return undefined;
    }

    const buildPulse = (value: Animated.Value) => Animated.sequence([
      Animated.timing(value, {
        toValue: 1,
        duration: 1800,
        useNativeDriver: true,
      }),
      Animated.timing(value, {
        toValue: 0,
        duration: 0,
        useNativeDriver: true,
      }),
    ]);

    const loop = Animated.loop(
      Animated.stagger(220, [buildPulse(ring1), buildPulse(ring2)]),
    );
    loop.start();
    return () => loop.stop();
  }, [isActive, ring1, ring2]);

  if (!isActive) {
    return <>{children}</>;
  }

  const ringScale = (value: Animated.Value) => value.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.28],
  });
  const ringOpacity = (value: Animated.Value) => value.interpolate({
    inputRange: [0, 0.2, 1],
    outputRange: [0, 0.65, 0],
  });

  return (
    <View style={styles.wrapper}>
      {children}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.ring,
          {
            borderColor: theme.colors.primary,
            opacity: ringOpacity(ring1),
            transform: [{ scale: ringScale(ring1) }],
          },
        ]}
      />
      <Animated.View
        pointerEvents="none"
        style={[
          styles.ring,
          {
            borderColor: theme.colors.primary,
            opacity: ringOpacity(ring2),
            transform: [{ scale: ringScale(ring2) }],
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'relative',
  },
  ring: {
    ...StyleSheet.absoluteFillObject,
    borderWidth: 2,
    borderRadius: 12,
  },
});
