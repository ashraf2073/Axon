import { BlurView } from 'expo-blur';
import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, View } from 'react-native';
import { chooseTheme } from '../state/themePref';
import { colors, fonts, fs, getThemeMode, themed, useThemeMode } from '../theme';
import { Icon } from './Icon';
import { Text } from './Text';

const W = 116;
const H = 44;
const KNOB = 36;
const PAD = 4;
const TRAVEL = W - KNOB - PAD * 2;

/**
 * The light/dark switch: a pill with a round glass knob. The knob holds the sun in light mode and
 * the moon in dark mode, and the word for the current mode sits on the other side.
 */
export function ThemeToggle() {
  const mode = useThemeMode();
  const dark = mode === 'dark';
  const x = useRef(new Animated.Value(dark ? 1 : 0)).current;

  useEffect(() => {
    Animated.timing(x, { toValue: dark ? 1 : 0, duration: 240, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [dark, x]);

  const knobX = x.interpolate({ inputRange: [0, 1], outputRange: [0, TRAVEL] });

  return (
    <Pressable
      onPress={() => void chooseTheme(dark ? 'light' : 'dark')}
      accessibilityRole="switch"
      accessibilityLabel="Dark mode"
      accessibilityState={{ checked: dark }}
      style={styles.track}
    >
      <Text style={[styles.word, dark ? { left: 18 } : { right: 18 }]}>{dark ? 'Dark' : 'Light'}</Text>
      <Animated.View style={[styles.knob, { transform: [{ translateX: knobX }] }]}>
        <BlurView intensity={30} tint={dark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
        <View style={styles.knobFill} />
        <Icon name={dark ? 'moon' : 'sun'} size={18} color={dark ? colors.blueLight : colors.amber} />
      </Animated.View>
    </Pressable>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    track: {
      width: W,
      height: H,
      borderRadius: H / 2,
      backgroundColor: colors.card2,
      borderWidth: 1,
      borderColor: colors.border2,
      justifyContent: 'center',
    },
    word: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      textAlignVertical: 'center',
      lineHeight: H - 2,
      color: colors.off,
      fontFamily: fonts.bodyMed,
      fontSize: fs(14),
    },
    knob: {
      position: 'absolute',
      left: PAD,
      top: PAD,
      width: KNOB,
      height: KNOB,
      borderRadius: KNOB / 2,
      overflow: 'hidden',
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: colors.border2,
    },
    knobFill: {
      ...StyleSheet.absoluteFill,
      backgroundColor: getThemeMode() === 'dark' ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.75)',
    },
  }),
);
