import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useState } from 'react';
import { changePassword, requestReauthCode } from '../../api/account';
import { friendly, ReauthNeeded } from '../../lib/errors';
import { toast } from '../../lib/toast';
import type { RootParams } from '../../nav/types';
import { colors } from '../../theme';
import { Button } from '../../ui/Button';
import { Notice } from '../../ui/Fields';
import { Input } from '../../ui/Input';
import { Header, Screen } from '../../ui/Screen';
import { Text } from '../../ui/Text';

type Props = NativeStackScreenProps<RootParams, 'ChangePassword'>;

export function ChangePasswordScreen({ navigation }: Props) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  // Supabase can ask for a code from the email before it changes the password
  const [needCode, setNeedCode] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [code, setCode] = useState('');

  const digits = code.replace(/\D/g, '');

  const submit = async () => {
    setTouched(true);
    setError(null);
    setInfo(null);
    if (pw.length < 8 || pw !== pw2) return;
    if (needCode && digits.length < 6) return;
    setBusy(true);
    try {
      await changePassword(pw, needCode ? digits : undefined);
      toast.success('Password changed.');
      navigation.goBack();
    } catch (e) {
      if (e instanceof ReauthNeeded) {
        try {
          await requestReauthCode();
          setNeedCode(true);
          setTouched(false);
          setInfo(e.message);
        } catch (sendError) {
          setError(friendly(sendError));
        }
      } else {
        setError(friendly(e));
      }
    } finally {
      setBusy(false);
    }
  };

  const sendAgain = async () => {
    setError(null);
    setBusy(true);
    try {
      await requestReauthCode();
      toast.success('A new code was sent.');
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Header title="Change password" />
      {error ? (
        <Notice tone="bad">
          <Text v="body" color={colors.text}>
            {error}
          </Text>
        </Notice>
      ) : null}
      {info && !error ? (
        <Notice tone="info" icon="mail">
          <Text v="body" color={colors.text}>
            {info}
          </Text>
        </Notice>
      ) : null}
      <Input
        label="New password"
        icon="lock"
        value={pw}
        onChangeText={setPw}
        secure
        autoCapitalize="none"
        autoComplete="new-password"
        placeholder="At least 8 characters"
        error={touched && pw.length < 8 ? 'Use at least 8 characters.' : null}
      />
      <Input
        label="Confirm new password"
        icon="lock"
        value={pw2}
        onChangeText={setPw2}
        secure
        autoCapitalize="none"
        autoComplete="new-password"
        placeholder="Type it again"
        error={touched && pw !== pw2 ? 'The two passwords do not match.' : null}
        onSubmitEditing={needCode ? undefined : submit}
      />
      {needCode ? (
        <Input
          label="Code from the email"
          icon="key"
          value={code}
          onChangeText={setCode}
          keyboardType="number-pad"
          maxLength={10}
          autoCapitalize="none"
          autoComplete="one-time-code"
          placeholder="6-digit code"
          error={touched && digits.length < 6 ? 'Enter the code from the email.' : null}
          onSubmitEditing={submit}
        />
      ) : null}
      <Button title="Save new password" onPress={submit} loading={busy} />
      {needCode ? (
        <Button title="Send a new code" variant="ghost" onPress={() => void sendAgain()} disabled={busy} style={{ marginTop: 8 }} />
      ) : null}
    </Screen>
  );
}
