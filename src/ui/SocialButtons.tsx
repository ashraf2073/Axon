import React, { useState } from 'react';
import { ActivityIndicator, Image, Pressable, View } from 'react-native';
import type { SocialProvider } from '../api/oauth';
import { friendly } from '../lib/errors';
import { useSession } from '../state/session';
import { colors, fonts, fs, radius } from '../theme';
import type { Role } from '../types';
import { Notice } from './Fields';
import { Text } from './Text';

// The real TriBridge logo lives in assets/tribridge-logo.png.
const TRIBRIDGE_LOGO = require('../../assets/tribridge-logo.png');

function ProviderButton({
  label,
  busy,
  disabled,
  onPress,
  dark,
  children,
}: {
  label: string;
  busy: boolean;
  disabled: boolean;
  onPress: () => void;
  dark: boolean;
  children: React.ReactNode;
}) {
  const fg = dark ? colors.text : '#1f1f1f';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => ({
        height: 50,
        borderRadius: radius.md,
        marginTop: 10,
        backgroundColor: dark ? colors.card2 : '#ffffff',
        borderWidth: 1,
        borderColor: dark ? colors.blueLight : '#dadce0',
        opacity: disabled && !busy ? 0.5 : pressed ? 0.85 : 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
      })}
    >
      {busy ? <ActivityIndicator color={fg} size="small" /> : children}
      <Text style={{ fontFamily: fonts.headBold, fontSize: fs(14), letterSpacing: 0.3, color: fg }} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

/** "Sign in with TriBridge": the TriBridge logo first, then the words. */
export function SocialSignIn({ role }: { role: Role }) {
  const signInWithProvider = useSession((s) => s.signInWithProvider);
  const [busy, setBusy] = useState<SocialProvider | null>(null);
  const [error, setError] = useState<string | null>(null);

  const go = async (provider: SocialProvider) => {
    setError(null);
    setBusy(provider);
    try {
      await signInWithProvider(role, provider);
      // the app opens the right home screen by itself once the login is ready
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={{ marginTop: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginVertical: 14 }}>
        <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
        <Text v="small" color={colors.muted}>
          or
        </Text>
        <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
      </View>
      {error ? <Notice tone="bad">{<Text v="body" color={colors.text}>{error}</Text>}</Notice> : null}
      <ProviderButton
        label="Sign in with TriBridge"
        busy={busy === 'tribridge'}
        disabled={busy !== null}
        onPress={() => void go('tribridge')}
        dark
      >
        <Image source={TRIBRIDGE_LOGO} style={{ width: 26, height: 26 }} resizeMode="contain" accessibilityLabel="TriBridge logo" />
      </ProviderButton>
    </View>
  );
}
