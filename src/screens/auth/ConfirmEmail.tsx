import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useEffect, useState } from 'react';
import { resendSignupCode } from '../../api/account';
import { friendly } from '../../lib/errors';
import { toast } from '../../lib/toast';
import type { RootParams } from '../../nav/types';
import { usePrefs } from '../../state/prefs';
import { useSession } from '../../state/session';
import { colors } from '../../theme';
import { Button } from '../../ui/Button';
import { Notice } from '../../ui/Fields';
import { Input } from '../../ui/Input';
import { Header, Screen } from '../../ui/Screen';
import { Text } from '../../ui/Text';

type Props = NativeStackScreenProps<RootParams, 'ConfirmEmail'>;

/** Seconds before another code can be asked for (Supabase allows one email a minute). */
const RESEND_SECONDS = 60;

/**
 * Where a new person types the code from the confirmation email. The code was already sent by the
 * screen that opened this one (sign-up, or log-in with an unconfirmed email).
 */
export function ConfirmEmailScreen({ navigation, route }: Props) {
  const { role, email } = route.params;
  const confirmSignup = useSession((s) => s.confirmSignup);
  const syncConsent = usePrefs((s) => s.syncToAccount);

  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [wait, setWait] = useState(RESEND_SECONDS);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const digits = code.replace(/\D/g, '');

  const submit = async () => {
    setError(null);
    setTouched(true);
    if (digits.length < 6) return;
    setBusy(true);
    try {
      await confirmSignup(role, email, digits);
      // the app switches to the right home screen by itself
      void syncConsent();
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setError(null);
    setBusy(true);
    try {
      await resendSignupCode(email);
      setWait(RESEND_SECONDS);
      toast.success('A new code was sent.');
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Header title="Confirm your email" onBack={() => navigation.goBack()} />
      {error ? (
        <Notice tone="bad">
          <Text v="body" color={colors.text}>
            {error}
          </Text>
        </Notice>
      ) : null}
      <Notice tone="info" icon="mail">
        <Text v="body" color={colors.text}>
          {`We sent a code to ${email}. Type it below to finish creating your account. It can take a minute. Check your spam folder too, and mark the email as not spam.`}
        </Text>
      </Notice>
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
        onSubmitEditing={() => void submit()}
      />
      <Button title="Confirm email" onPress={() => void submit()} loading={busy} />
      <Button
        title={wait > 0 ? `Send a new code in ${wait}s` : 'Send a new code'}
        variant="ghost"
        onPress={() => void resend()}
        disabled={wait > 0 || busy}
        style={{ marginTop: 8 }}
      />
    </Screen>
  );
}
