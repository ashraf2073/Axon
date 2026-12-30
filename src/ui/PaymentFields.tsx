import React from 'react';
import { View } from 'react-native';
import { looksLikeMessage, parsePayment, type Claim } from '../lib/mpesa';
import { toast } from '../lib/toast';
import { Input } from './Input';
import { Text } from './Text';

/** Transaction code, amount and payer name. A whole payment message may be pasted into the first box. */
export function PaymentFields({ value, onChange }: { value: Claim; onChange: (c: Claim) => void }) {
  const code = (text: string) => {
    if (!looksLikeMessage(text)) return onChange({ ...value, code: text });
    const found = parsePayment(text);
    if (!found.code) return toast.error('No transaction code found in that message. Type the code.');
    onChange({ ...value, code: found.code, amount: found.amount ? String(found.amount) : value.amount });
  };
  return (
    <View>
      <Input label="Transaction code" value={value.code} onChangeText={code} autoCapitalize="characters" autoCorrect={false} containerStyle={{ marginBottom: 6 }} />
      <Input label="Amount you paid" value={value.amount} onChangeText={(amount) => onChange({ ...value, amount })} keyboardType="decimal-pad" containerStyle={{ marginBottom: 6 }} />
      <Input label="Name you paid with" value={value.name} onChangeText={(name) => onChange({ ...value, name })} autoCapitalize="words" containerStyle={{ marginBottom: 4 }} />
      <Text v="tiny" style={{ marginBottom: 8 }}>
        You can paste the whole payment message into the first box. Only the code and amount are taken from it.
      </Text>
    </View>
  );
}
