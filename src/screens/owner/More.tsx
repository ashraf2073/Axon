import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React from 'react';
import type { RootParams } from '../../nav/types';
import { useChatBadge } from '../../state/chat';
import { useOutbox } from '../../state/outbox';
import { useSession } from '../../state/session';
import { colors } from '../../theme';
import { MenuRow } from '../../ui/Fields';
import { SectionTitle } from '../../ui/Layout';
import { Header, Screen } from '../../ui/Screen';
import { RestrictedNotice } from '../../ui/RestrictedNotice';

type Props = NativeStackScreenProps<RootParams, 'More'>;

export function MoreScreen({ navigation }: Props) {
  const count = useSession((s) => s.stores.length);
  const activeId = useSession((s) => s.activeStoreId);
  const activeStore = useSession((s) => s.stores.find((x) => x.id === s.activeStoreId));
  const uid = useSession((s) => s.profile?.id);
  const unread = useChatBadge((s) => s.unread);
  const saved = useOutbox((s) => s.items.filter((i) => i.ownerId === uid).length);
  return (
    <Screen>
      <Header title="More" />
      <RestrictedNotice />
      <MenuRow
        icon="briefcase"
        label="Your businesses"
        sub={`${count} ${count === 1 ? 'business' : 'businesses'}. Add, edit or switch.`}
        onPress={() => navigation.navigate('Businesses')}
        color={colors.pink}
      />
      <MenuRow
        icon="message-circle"
        label="Customer chats"
        sub={unread > 0 ? `${unread} new ${unread === 1 ? 'message' : 'messages'}` : 'Orders, payments and questions from customers'}
        onPress={() => navigation.navigate('Chats')}
        color={colors.green}
      />
      <MenuRow
        icon="star"
        label="Customer reviews"
        sub="The stars and words customers left for your business"
        onPress={() => activeStore && navigation.navigate('Reviews', { storeId: activeStore.id, storeName: activeStore.name })}
        color={colors.amber}
      />
      <MenuRow
        icon="users"
        label="In-shop customers"
        sub="Help a customer who forgot their password"
        onPress={() => activeStore && navigation.navigate('WalkInCustomers', { storeId: activeStore.id, storeName: activeStore.name })}
        color={colors.blueLight}
      />
      <MenuRow
        icon="check-circle"
        label="Verified tick"
        sub="Free. Photos and one proof, and the Axon group takes a look."
        onPress={() => activeId && navigation.navigate('Verification', { storeId: activeId })}
        color={colors.blueLight}
      />
      <MenuRow
        icon="maximize"
        label="Check a receipt"
        sub="Scan a customer's receipt, and set the gate PIN for security"
        onPress={() => navigation.navigate('VerifyReceipt')}
        color={colors.green}
      />
      <MenuRow
        icon="upload-cloud"
        label="Waiting to send"
        sub={saved === 0 ? 'Nothing is waiting. Sales and expenses saved offline show here.' : `${saved} saved on this phone`}
        onPress={() => navigation.navigate('Outbox')}
        color={colors.amber}
      />
      <MenuRow icon="settings" label="Settings" sub="Profile, password, sign out" onPress={() => navigation.navigate('Settings')} />

      <SectionTitle title="Help" />
      <MenuRow icon="edit-3" label="Suggestions and feedback" sub="Advice for your business and a line to the AXON team" onPress={() => navigation.navigate('Suggestions')} color={colors.green} />
      <MenuRow icon="message-circle" label="Contact us" onPress={() => navigation.navigate('Contact')} color={colors.green} />
      <MenuRow icon="info" label="About AXON" onPress={() => navigation.navigate('About')} />
      <MenuRow icon="file-text" label="Privacy Policy" onPress={() => navigation.navigate('Privacy')} color={colors.purple} />
    </Screen>
  );
}
