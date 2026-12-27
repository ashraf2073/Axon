import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useEffect } from 'react';
import { AppState, Pressable, View } from 'react-native';
import { listChats } from '../../api/chat';
import { friendly } from '../../lib/errors';
import { timeAgo } from '../../lib/format';
import { useData, useRefetchOnFocus } from '../../lib/useData';
import type { RootParams } from '../../nav/types';
import { chatTiming, useChatBadge } from '../../state/chat';
import { useSession } from '../../state/session';
import { colors } from '../../theme';
import { Badge } from '../../ui/Chips';
import { Icon } from '../../ui/Icon';
import { Card, Row } from '../../ui/Layout';
import { Header, Screen } from '../../ui/Screen';
import { ShopAvatar } from '../../ui/ShopAvatar';
import { EmptyState, ErrorState, Loading } from '../../ui/States';
import { Text } from '../../ui/Text';
import { VerifiedTick } from '../../ui/Verified';
import { RestrictedNotice } from '../../ui/RestrictedNotice';

type Props = NativeStackScreenProps<RootParams, 'Chats'>;

/** Every chat the person has: a customer's with each business, or all the customers of an owner's businesses. */
export function ChatsScreen({ navigation }: Props) {
  const role = useSession((s) => s.profile?.role);
  const manyStores = useSession((s) => s.stores.length > 1);
  const refreshBadge = useChatBadge((s) => s.refresh);
  const { data, loading, refreshing, error, reload, refresh } = useData(() => listChats(null), []);
  useRefetchOnFocus(reload);

  // new messages show up without pulling down
  useEffect(() => {
    const t = setInterval(() => {
      if (AppState.currentState === 'active') reload();
    }, chatTiming.listMs);
    return () => clearInterval(t);
  }, [reload]);
  const nudge = useChatBadge((s) => s.nudge);
  useEffect(() => {
    if (nudge.n > 0) reload();
  }, [nudge, reload]);
  useEffect(() => {
    void refreshBadge();
  }, [data, refreshBadge]);

  const owner = role === 'owner';
  return (
    <Screen onRefresh={refresh} refreshing={refreshing}>
      <Header title={owner ? 'Customer chats' : 'Messages'} />
      <RestrictedNotice />
      {loading && !data ? (
        <Loading />
      ) : error && !data ? (
        <ErrorState message={friendly(error)} onRetry={reload} />
      ) : !data || data.length === 0 ? (
        <EmptyState
          icon="message-circle"
          title="No chats yet"
          body={owner ? 'When a customer orders or writes to you, the chat shows here.' : 'After you order, the chat with the business shows here. You can pay and ask questions in it.'}
        />
      ) : (
        data.map((c) => (
          <Pressable
            key={c.id}
            onPress={() => navigation.navigate('Chat', { conversationId: c.id, title: owner ? c.customer_name : c.store_name })}
            accessibilityRole="button"
            accessibilityLabel={`Chat with ${owner ? c.customer_name : c.store_name}`}
          >
            <Card style={{ marginBottom: 10 }}>
              <Row gap={12}>
                <ShopAvatar name={owner ? c.customer_name : c.store_name} uri={owner ? null : c.store_logo_url} size={46} />
                <View style={{ flex: 1 }}>
                  <Row gap={6}>
                    <Text v={c.unread > 0 ? 'bold' : 'bodyMed'} numberOfLines={1} style={{ flexShrink: 1 }}>
                      {owner ? c.customer_name : c.store_name}
                    </Text>
                    {!owner && c.store_verified ? <VerifiedTick size={15} /> : null}
                  </Row>
                  {owner && (manyStores || c.customer_code) ? (
                    <Text v="tiny" numberOfLines={1}>
                      {[manyStores ? c.store_name : '', c.customer_code ? `ID ${c.customer_code}` : ''].filter(Boolean).join(' - ')}
                    </Text>
                  ) : null}
                  <Text v="small" numberOfLines={1} color={c.unread > 0 ? colors.text : colors.muted}>
                    {c.last_sender === 'owner' && !owner ? '' : c.last_sender === 'customer' && owner ? '' : c.last_sender === 'system' ? '' : 'You: '}
                    {c.last_body === 'Message deleted' ? 'Message unsent' : c.last_body || 'No messages yet'}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 6 }}>
                  <Text v="tiny">{timeAgo(c.last_at)}</Text>
                  {c.unread > 0 ? <Badge label={String(c.unread)} color={colors.pink} /> : <Icon name="chevron-right" size={16} color={colors.muted} />}
                </View>
              </Row>
            </Card>
          </Pressable>
        ))
      )}
    </Screen>
  );
}
