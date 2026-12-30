import AsyncStorage from '@react-native-async-storage/async-storage';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { friendly } from '../../lib/errors';
import { toast } from '../../lib/toast';
import type { RootParams } from '../../nav/types';
import { useSession } from '../../state/session';
import { colors } from '../../theme';
import { Button } from '../../ui/Button';
import { Notice } from '../../ui/Fields';
import { Input } from '../../ui/Input';
import { Header, Screen } from '../../ui/Screen';
import { Text } from '../../ui/Text';

type Props = NativeStackScreenProps<RootParams, 'WalkIn'>;

/**
 * Full name, phone and email: all a customer gives in the shop. There is no account to remember and
 * no password. The receipt is emailed; the login and email are erased when they log out.
 */
export function WalkInScreen({ navigation, route }: Props) {
  const { storeId, storeName } = route.params;
  const enterShop = useSession((s) => s.enterShop);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // earlier versions remembered the last shopper on the phone: forget that
  useEffect(() => {
    void AsyncStorage.removeItem('axon.walkin.last.v1').catch(() => undefined);
  }, []);

  const errs = {
    name: name.trim().split(/\s+/).filter(Boolean).length < 2 ? 'Enter your first and last name.' : null,
    phone: phone.replace(/\D/g, '').length < 9 ? 'Enter your phone number.' : null,
    email: !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email.trim()) ? 'Enter your email address. Your receipt is sent there.' : null,
  };

  const submit = async () => {
    setTouched(true);
    setError(null);
    if (Object.values(errs).some(Boolean)) return;
    setBusy(true);
    try {
      await enterShop({ storeId, name: name.trim(), phone: phone.trim(), email: email.trim().toLowerCase() });
      // the app opens the shop by itself
      toast.success(`Welcome, ${name.trim()}.`);
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Header title={storeName} subtitle="You are shopping here" onBack={() => navigation.goBack()} />
      <Text v="h1" style={{ marginTop: 4 }}>
        Your details
      </Text>
      <Text v="body" style={{ marginTop: 4, marginBottom: 16 }}>
        No account and no password. Your receipt is emailed to you. The shop keeps your name and number on its copy; your email is erased when you log out.
      </Text>

      {error ? (
        <Notice tone="bad">
          <Text v="body" color={colors.text}>
            {error}
          </Text>
        </Notice>
      ) : null}

      <Input label="Full name" icon="user" value={name} onChangeText={setName} autoCapitalize="words" error={touched ? errs.name : null} />
      <Input label="Phone number" icon="phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" error={touched ? errs.phone : null} />
      <Input
        label="Email address"
        icon="mail"
        value={email}
        onChangeText={setEmail}
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        error={touched ? errs.email : null}
        hint="Check the spelling. Your receipt goes here."
        onSubmitEditing={() => void submit()}
        returnKeyType="go"
      />

      <Button title="Start shopping" icon="arrow-right" onPress={() => void submit()} loading={busy} style={{ marginTop: 6 }} />

      <View style={{ height: 14 }} />
      <Text v="small" center color={colors.muted}>
        You need your receipt to check out. If it is not in your inbox, look in Spam or Junk.
      </Text>
    </Screen>
  );
}
