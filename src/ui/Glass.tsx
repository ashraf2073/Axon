import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useThemeMode } from '../theme';

/**
 * A pane of frosted glass: the picture behind it is softened (on iPhone, blurred), a thin light
 * edge catches the light, and a faint sheen runs across the top. It follows the dark/light mode.
 */
export function Glass({
  children,
  style,
  intensity = 45,
  radius = 24,
}: {
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  intensity?: number;
  radius?: number;
}) {
  const dark = useThemeMode() === 'dark';
  return (
    <View
      style={[
        {
          borderRadius: radius,
          overflow: 'hidden',
          borderWidth: 1,
          borderColor: dark ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.85)',
          backgroundColor: dark ? 'rgba(18,18,32,0.72)' : 'rgba(255,255,255,0.72)',
          shadowColor: '#000',
          shadowOpacity: dark ? 0.5 : 0.18,
          shadowRadius: 22,
          shadowOffset: { width: 0, height: 10 },
          elevation: 16,
        },
        style,
      ]}
    >
      <BlurView intensity={intensity} tint={dark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
      <LinearGradient
        pointerEvents="none"
        colors={dark ? ['rgba(255,255,255,0.10)', 'rgba(255,255,255,0)'] : ['rgba(255,255,255,0.9)', 'rgba(255,255,255,0.1)']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      {children}
    </View>
  );
}
