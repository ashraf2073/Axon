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
  // the shop gave a temporary password: the customer now chooses their own
  const [needNew, setNeedNew] = useState(false);
  const [newPassword, setNewPassword] = useState('');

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
    newPassword: !needNew ? null : newPassword.length < 6 ? 'Use at least 6 characters.' : newPassword === password ? 'Choose a different password than the temporary one.' : null,
  };

  const submit = async () => {
    setTouched(true);
    setError(null);
    if (Object.values(errs).some(Boolean)) return;
    setBusy(true);
    try {
      const out = await enterShop({ storeId, name: name.trim(), phone: phone.trim(), password, newPassword: needNew ? newPassword : undefined });
      if (out.mustChange) {
        setNeedNew(true);
        return;
      }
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
      {needNew ? (
        <Notice tone="warn">
          <Text v="body" color={colors.text}>
            The shop gave you a temporary password. Choose your own password to carry on. Do not share it, not even with the shop.
          </Text>
        </Notice>
      ) : null}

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
        label={needNew ? 'Temporary password' : 'Password or PIN'}
        icon="lock"
        value={password}
        onChangeText={setPassword}
        editable={!needNew}
        secure
        autoCapitalize="none"
        placeholder="At least 6 characters"
        error={touched ? errs.password : null}
        hint={needNew ? undefined : 'Choose something you will remember. Do not share it.'}
        onSubmitEditing={() => void submit()}
        returnKeyType="go"
      />
      {needNew ? (
        <Input
          label="New password"
          icon="lock"
          value={newPassword}
          onChangeText={setNewPassword}
          secure
          autoCapitalize="none"
          placeholder="At least 6 characters"
          error={touched ? errs.newPassword : null}
          hint="Choose something you will remember."
          onSubmitEditing={() => void submit()}
          returnKeyType="go"
        />
      ) : null}

      <Button title={needNew ? 'Save my password and start' : 'Start shopping'} icon="arrow-right" onPress={() => void submit()} loading={busy} style={{ marginTop: 6 }} />

      <View style={{ height: 14 }} />
      <Text v="small" center color={colors.muted}>
        After you order and pay, AXON logs you out on this phone so nobody else can use your account.
      </Text>
    </Screen>
  );
}
