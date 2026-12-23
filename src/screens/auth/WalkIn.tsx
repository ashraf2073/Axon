import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { friendly } from '../../lib/errors';
import { toast } from '../../lib/toast';
import type { RootParams } from '../../nav/types';
import { lastWalkin, useSession } from '../../state/session';
import { colors } from '../../theme';
import { Button } from '../../ui/Button';
import { Notice } from '../../ui/Fields';
import { Input } from '../../ui/Input';
import { Header, Screen } from '../../ui/Screen';
import { Text } from '../../ui/Text';

type Props = NativeStackScreenProps<RootParams, 'WalkIn'>;

/**
 * Name, phone number and a password: all a customer gives in the shop. The phone number is who they
 * are. The first time it makes an account, every time after that it brings the same account back,
 * so nobody can end up with two, and two people can never share one.
 */
export function WalkInScreen({ navigation, route }: Props) {
  const { storeId, storeName } = route.params;
  const enterShop = useSession((s) => s.enterShop);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [remembered, setRemembered] = useState(false);

  // someone who has been here before on this phone starts with their details filled in
  useEffect(() => {
    let on = true;
    void lastWalkin().then((v) => {
      if (!on || !v) return;
      setName((n) => n || v.name);
      setPhone((p) => p || v.phone);
      setRemembered(true);
    });
    return () => {
      on = false;
    };
  }, []);

  const errs = {
    name: name.trim().length < 2 ? 'Enter your name.' : null,
    phone: phone.replace(/\D/g, '').length < 9 ? 'Enter your phone number, for example 0712 345 678.' : null,
    password: password.length < 6 ? 'Use at least 6 characters.' : null,
  };

  const submit = async () => {
    setTouched(true);
    setError(null);
    if (Object.values(errs).some(Boolean)) return;
    setBusy(true);
    try {
      const out = await enterShop({ storeId, name: name.trim(), phone: phone.trim(), password });
      // the app opens the shop by itself
      toast.success(
        out.isNew
          ? `Welcome, ${out.name}.${out.code ? ` Your customer ID is ${out.code}.` : ''}`
          : `Welcome back, ${out.name}.${out.code ? ` Customer ID ${out.code}.` : ''}`,
      );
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
        {remembered ? 'Welcome back' : 'Your details'}
      </Text>
      <Text v="body" style={{ marginTop: 4, marginBottom: 16 }}>
        {remembered
          ? 'Enter your password to carry on. Your orders are waiting.'
          : 'Your phone number is your account. Come back any time with the same number and password.'}
      </Text>

      {error ? (
        <Notice tone="bad">
          <Text v="body" color={colors.text}>
            {error}
          </Text>
        </Notice>
      ) : null}

      <Input label="Your name" icon="user" value={name} onChangeText={setName} autoCapitalize="words" error={touched ? errs.name : null} />
      <Input
        label="Phone number"
        icon="phone"
        value={phone}
        onChangeText={setPhone}
        keyboardType="phone-pad"
        autoComplete="tel"
        error={touched ? errs.phone : null}
      />
      <Input
        label="Password or PIN"
        icon="lock"
        value={password}
        onChangeText={setPassword}
        secure
        autoCapitalize="none"
        placeholder="At least 6 characters"
        error={touched ? errs.password : null}
        hint="Choose something you will remember. Do not share it."
        onSubmitEditing={() => void submit()}
        returnKeyType="go"
      />

      <Button title="Start shopping" icon="arrow-right" onPress={() => void submit()} loading={busy} style={{ marginTop: 6 }} />

      <View style={{ height: 14 }} />
      <Text v="small" center color={colors.muted}>
        After you order and pay, AXON logs you out on this phone so nobody else can use your account.
      </Text>
    </Screen>
  );
}
