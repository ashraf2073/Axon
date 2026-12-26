import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React from 'react';
import { View } from 'react-native';
import type { RootParams } from '../../nav/types';
import { colors, radius, tint } from '../../theme';
import { Button } from '../../ui/Button';
import { Icon, type IconName } from '../../ui/Icon';
import { Header, Screen } from '../../ui/Screen';
import { Text } from '../../ui/Text';

type Props = NativeStackScreenProps<RootParams, 'Entry'>;

/** The first question a customer is asked: are you standing in a shop, or shopping from somewhere else? */
export function EntryScreen({ navigation }: Props) {
  return (
    <Screen>
      <Header title="Customer" onBack={() => navigation.goBack()} />
      <Text v="h1" style={{ marginTop: 4 }}>
        Where are you shopping?
      </Text>
      <Text v="body" style={{ marginTop: 4, marginBottom: 20 }}>
        This only decides what we ask you next.
      </Text>

      <Choice
        icon="map-pin"
        color={colors.green}
        title="I am in the shop"
        body="Choose the shop you are in, then give your name, phone number and a password. That is all."
        button="I am in the shop"
        onPress={() => navigation.navigate('ShopPick')}
      />
      <Choice
        icon="globe"
        color={colors.blueLight}
        title="I am shopping online"
        body="Shopping from another town? Log in, or make an account with your name, email, phone number and a password."
        button="Shop online"
        onPress={() => navigation.navigate('Login', { role: 'customer' })}
      />
    </Screen>
  );
}

function Choice({
  icon,
  color,
  title,
  body,
  button,
  onPress,
}: {
  icon: IconName;
  color: string;
  title: string;
  body: string;
  button: string;
  onPress: () => void;
}) {
  return (
    <View
      style={{
        backgroundColor: colors.card,
        borderRadius: radius.xl,
        borderWidth: 1,
        borderColor: tint(color, 0.35),
        padding: 16,
        marginBottom: 14,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 8 }}>
        <View
          style={{
            width: 44,
            height: 44,
            borderRadius: radius.md,
            backgroundColor: tint(color, 0.14),
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name={icon} size={22} color={color} />
        </View>
        <Text v="h2" style={{ flex: 1 }}>
          {title}
        </Text>
      </View>
      <Text v="body" style={{ marginBottom: 14 }}>
        {body}
      </Text>
      <Button title={button} onPress={onPress} variant={color === colors.green ? 'success' : 'blue'} />
    </View>
  );
}
