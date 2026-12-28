import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { deleteChatMessage, loadChat, markChatRead, openChat, pushMessage, reportChat, sendChat, listChats } from '../../api/chat';
import { autoLogout, holdAutoLogout } from '../../lib/autoLogout';
import { friendly } from '../../lib/errors';
import { formatDateTime } from '../../lib/format';
import { enablePush, setActiveChat } from '../../lib/push';
import { toast } from '../../lib/toast';
import { useData } from '../../lib/useData';
import type { RootParams } from '../../nav/types';
import { chatTiming, useChatBadge } from '../../state/chat';
import { useSession } from '../../state/session';
import { waitingForShop } from '../../state/visit';
import { colors, fonts, fs, radius, themed, tint } from '../../theme';
import type { ChatMessage } from '../../types';
import { Button } from '../../ui/Button';
import { Chip } from '../../ui/Chips';
import { Input } from '../../ui/Input';
import { Icon } from '../../ui/Icon';
import { Header, Screen } from '../../ui/Screen';
import { Sheet } from '../../ui/Sheet';
import { ErrorState, Loading } from '../../ui/States';
import { Text } from '../../ui/Text';

type Props = NativeStackScreenProps<RootParams, 'Chat'>;

const OWNER_QUICK = ['Payment received, thank you.', 'Your order is ready.', 'Your order is on its way.'];
const CUSTOMER_QUICK = ['Where is my order?', 'Is it still available?'];

/**
 * One chat between a customer and a business. Plain text, kept on AXON's own server: it is not
 * end-to-end encrypted, on purpose, so the AXON administrators can look into it if a report is filed
 * and authorized. The screen says so at the top, every time.
 */
export function ChatScreen({ navigation, route }: Props) {
  const { storeId, customerId, orderCode, title: titleHint } = route.params;
  const walkin = useSession((s) => !!s.profile?.walkin);
  const refreshBadge = useChatBadge((s) => s.refresh);
  const [convId, setConvId] = useState<string | null>(route.params.conversationId ?? null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  // messages on their way, or that did not go
  const [outgoing, setOutgoing] = useState<{ key: number; body: string; failed: boolean }[]>([]);
  const nextKey = useRef(0);
  const [older, setOlder] = useState<ChatMessage[]>([]);
  const [hasMoreOlder, setHasMoreOlder] = useState<boolean | null>(null);
  const [paySheet, setPaySheet] = useState(false);
  const [payCode, setPayCode] = useState('');
  const [reportSheet, setReportSheet] = useState(false);
  const [reason, setReason] = useState('');
  const [reporting, setReporting] = useState(false);
  const scroller = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const marked = useRef<string | null>(null);
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const signOut = useSession((s) => s.signOut);

  // a chat is found from the conversation, or from the business (a customer) or the customer (an owner)
  useEffect(() => {
    if (convId) return;
    let on = true;
    (async () => {
      try {
        if (!storeId) throw new Error('This chat could not be found.');
        const id = await openChat(storeId, customerId ?? null);
        if (on) setConvId(id);
      } catch (e) {
        if (on) setOpenError(friendly(e));
      }
    })();
    return () => {
      on = false;
    };
  }, [convId, storeId, customerId]);

  const detail = useData(() => loadChat(convId!), [convId], !!convId);
  const reload = detail.reload;

  // new messages from the other side show up on their own: at once when a notification for this chat
  // arrives, and otherwise on a short check that pauses while the app is in the background
  useEffect(() => {
    if (!convId) return;
    setActiveChat(convId);
    const t = setInterval(() => {
      if (AppState.currentState === 'active') reload();
    }, chatTiming.chatMs);
    const app = AppState.addEventListener('change', (st) => {
      if (st === 'active') reload();
    });
    return () => {
      clearInterval(t);
      app.remove();
      setActiveChat(null);
    };
  }, [convId, reload]);
  const nudge = useChatBadge((s) => s.nudge);
  useEffect(() => {
    if (convId && nudge.n > 0 && (nudge.conversationId === null || nudge.conversationId === convId)) reload();
  }, [nudge, convId, reload]);

  // ask once to be told about replies
  useEffect(() => {
    if (!walkin) void enablePush();
  }, [walkin]);

  // on a shared phone the countdown after ordering waits while the chat is open, and a chat left alone logs out
  const armIdle = useCallback(() => {
    if (!walkin) return;
    if (idle.current) clearTimeout(idle.current);
    const expire = () => {
      // someone whose payment the shop has not confirmed yet is not logged out
      if (waitingForShop()) idle.current = setTimeout(expire, autoLogout.idleChatSeconds * 1000);
      else void signOut('local');
    };
    idle.current = setTimeout(expire, autoLogout.idleChatSeconds * 1000);
  }, [walkin, signOut]);
  useEffect(() => {
    if (!walkin) return;
    const release = holdAutoLogout();
    armIdle();
    return () => {
      release();
      if (idle.current) clearTimeout(idle.current);
    };
  }, [walkin, armIdle]);

  const info = detail.data?.conversation ?? null;
  const messages = useMemo(() => {
    const fresh = detail.data?.messages ?? [];
    const seen = new Set(fresh.map((m) => m.id));
    return [...older.filter((m) => !seen.has(m.id)), ...fresh];
  }, [detail.data, older]);

  // the other side's newest message counts as read as soon as it is on screen
  const newest = [...messages].reverse().find((m) => !m.mine);
  useEffect(() => {
    if (!convId || !newest || newest.sender_role === 'system' && info?.role === 'customer') return;
    if (marked.current === newest.id) return;
    marked.current = newest.id;
    void markChatRead(convId)
      .then(() => refreshBadge())
      .catch(() => undefined);
  }, [convId, newest, info?.role, refreshBadge]);

  const lastOrder = useMemo(() => [...messages].reverse().find((m) => m.kind === 'order' && m.order_id) ?? null, [messages]);
  const wantedOrder = useMemo(
    () => (orderCode ? messages.find((m) => m.kind === 'order' && m.order_code === orderCode) ?? lastOrder : lastOrder),
    [messages, orderCode, lastOrder],
  );

  const toEnd = useCallback((animated = true) => setTimeout(() => scroller.current?.scrollToEnd({ animated }), 50), []);
  const count = messages.length;
  useEffect(() => {
    if (count) toEnd(false);
  }, [count, toEnd]);

  const send = async (body: string, opts?: { kind?: 'text' | 'payment'; orderId?: string | null }) => {
    const clean = body.trim();
    if (!clean || !convId || sending) return false;
    armIdle();
    setSending(true);
    const key = ++nextKey.current;
    // a payment note has its own sheet, which stays open if it does not go
    const bubble = opts?.kind !== 'payment';
    if (bubble) {
      setOutgoing((o) => [...o, { key, body: clean, failed: false }]);
      setText((t) => (t.trim() === clean ? '' : t));
      toEnd();
    }
    try {
      const out = await sendChat(convId, clean, opts);
      void pushMessage(out.id);
      await detail.reload();
      setOutgoing((o) => o.filter((x) => x.key !== key));
      toEnd();
      return true;
    } catch (e) {
      setOutgoing((o) => o.map((x) => (x.key === key ? { ...x, failed: true } : x)));
      toast.error(friendly(e));
      return false;
    } finally {
      setSending(false);
    }
  };

  const sendPaid = async () => {
    const code = payCode.trim();
    const label = wantedOrder?.order_code ? ` for order ${wantedOrder.order_code}` : '';
    const ok = await send(`I have paid${label}.${code ? ` Payment code: ${code}.` : ''}`, {
      kind: 'payment',
      orderId: wantedOrder?.order_id ?? null,
    });
    if (ok) {
      setPaySheet(false);
      setPayCode('');
    }
  };

  const loadOlder = async () => {
    if (!convId || messages.length === 0) return;
    try {
      const page = await loadChat(convId, messages[0].created_at, 100);
      setOlder((o) => [...page.messages, ...o]);
      setHasMoreOlder(page.has_more);
    } catch (e) {
      toast.error(friendly(e));
    }
  };

  const askDelete = (m: ChatMessage) => {
    if (!m.mine || m.deleted || (m.kind !== 'text' && m.kind !== 'payment')) return;
    Alert.alert('Unsend this message?', 'It disappears for you and for the other person.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Unsend',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteChatMessage(m.id);
            setOlder((o) => o.map((x) => (x.id === m.id ? { ...x, deleted: true, body: null } : x)));
            await detail.reload();
          } catch (e) {
            toast.error(friendly(e));
          }
        },
      },
    ]);
  };

  const sendReport = async () => {
    if (!convId) return;
    setReporting(true);
    try {
      await reportChat(convId, reason);
      setReportSheet(false);
      setReason('');
      toast.success('Report sent. The AXON team will look into it.');
    } catch (e) {
      toast.error(friendly(e));
    } finally {
      setReporting(false);
    }
  };

  const isCustomer = info?.role === 'customer';
  const title = info ? (isCustomer ? info.store_name : info.customer_name) : (titleHint ?? 'Chat');
  const subtitle = info ? (isCustomer ? 'Business' : info.customer_code ? `Customer ID ${info.customer_code}` : 'Customer') : undefined;
  const quick = info ? (isCustomer ? CUSTOMER_QUICK : OWNER_QUICK) : [];

  const body = openError ? (
    <ErrorState message={openError} onRetry={() => setOpenError(null)} />
  ) : !convId || (detail.loading && !detail.data) ? (
    <Loading />
  ) : detail.error && !detail.data ? (
    <ErrorState message={detail.error} onRetry={detail.reload} />
  ) : (
    <ScrollView
      ref={scroller}
      style={{ flex: 1 }}
      contentContainerStyle={{ paddingVertical: 10, gap: 8 }}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      onTouchStart={armIdle}
    >
      {(hasMoreOlder ?? detail.data?.has_more) ? (
        <Button title="Earlier messages" variant="ghost" size="sm" onPress={() => void loadOlder()} />
      ) : null}
      {isCustomer && info?.store_payment_info ? (
        <View style={styles.pay} accessibilityLabel="How to pay">
          <Icon name="credit-card" size={16} color={colors.green} />
          <View style={{ flex: 1 }}>
            <Text v="label" color={colors.green}>
              How to pay {info.store_name}
            </Text>
            <Text v="body" selectable>
              {info.store_payment_info}
            </Text>
          </View>
        </View>
      ) : null}
      {messages.map((m) => (
        <Bubble key={m.id} m={m} onLongPress={() => askDelete(m)} />
      ))}
      {outgoing.map((o) => (
        <View key={o.key} style={{ alignItems: 'flex-end' }}>
          <Pressable
            disabled={!o.failed}
            onPress={() => {
              setOutgoing((all) => all.filter((x) => x.key !== o.key));
              void send(o.body);
            }}
            onLongPress={() => setOutgoing((all) => all.filter((x) => x.key !== o.key))}
            accessibilityRole="button"
            style={[styles.bubble, styles.mine, styles.gone]}
          >
            <Text v="body">{o.body}</Text>
          </Pressable>
          <Text v="tiny" color={o.failed ? colors.red : colors.muted} style={{ marginTop: 2 }}>
            {o.failed ? 'Not sent. Tap to try again, hold to remove.' : 'Sending'}
          </Text>
        </View>
      ))}
    </ScrollView>
  );

  return (
    <Screen
      scroll={false}
      padded
      footer={
        info ? (
          <View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingBottom: 8 }} keyboardShouldPersistTaps="handled">
              {isCustomer ? <Chip label="I have paid" selected onPress={() => setPaySheet(true)} /> : null}
              {quick.map((q) => (
                <Chip key={q} label={q} onPress={() => void send(q)} />
              ))}
            </ScrollView>
            <View style={styles.composer}>
              <TextInput
                value={text}
                onChangeText={(v) => {
                  setText(v);
                  armIdle();
                }}
                placeholder="Write a message"
                placeholderTextColor={colors.muted}
                multiline
                maxLength={2000}
                accessibilityLabel="Message"
                style={styles.input}
              />
              <Pressable
                onPress={() => void send(text)}
                disabled={!text.trim() || sending}
                accessibilityRole="button"
                accessibilityLabel="Send message"
                accessibilityState={{ disabled: !text.trim() || sending }}
                style={[styles.send, { opacity: !text.trim() || sending ? 0.4 : 1 }]}
              >
                <Icon name="send" size={19} color={colors.white} />
              </Pressable>
            </View>
          </View>
        ) : null
      }
    >
      <Header
        title={title}
        subtitle={subtitle}
        right={
          info ? (
            <Pressable onPress={() => setReportSheet(true)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Report this chat">
              <Icon name="flag" size={20} color={colors.muted} />
            </Pressable>
          ) : undefined
        }
      />
      <View style={styles.notice} accessibilityLabel="Privacy of this chat">
        <Icon name="eye" size={14} color={colors.blueLight} />
        <Text v="tiny" style={{ flex: 1 }}>
          Only you, this {isCustomer ? 'business' : 'customer'} and the AXON administrators can see this chat. It is not end-to-end
          encrypted: the administrators can read it, deleted messages included, only after a report is filed and authorized. Never share
          your password.
        </Text>
      </View>
      {body}

      <Sheet
        visible={paySheet}
        onClose={() => setPaySheet(false)}
        title="I have paid"
        footer={<Button title="Tell the business" icon="send" onPress={() => void sendPaid()} loading={sending} />}
      >
        <Text v="body" style={{ marginBottom: 10 }}>
          {wantedOrder?.order_code ? `This tells the business you paid for order ${wantedOrder.order_code}.` : 'This tells the business you have paid.'}
        </Text>
        <Input
          label="Payment code, if you have one (optional)"
          value={payCode}
          onChangeText={setPayCode}
          autoCapitalize="characters"
          placeholder="For example the M-Pesa code"
        />
      </Sheet>

      <Sheet
        visible={reportSheet}
        onClose={() => setReportSheet(false)}
        title="Report this chat"
        footer={<Button title="Send report" icon="flag" onPress={() => void sendReport()} loading={reporting} disabled={reason.trim().length < 5} />}
      >
        <Text v="body" style={{ marginBottom: 10 }}>
          Tell us what went wrong. The AXON team looks at every report, and only then may they read this chat.
        </Text>
        <Input label="What happened?" value={reason} onChangeText={setReason} multiline maxLength={1000} />
      </Sheet>
    </Screen>
  );
}

function Bubble({ m, onLongPress }: { m: ChatMessage; onLongPress: () => void }) {
  if (m.sender_role === 'system') {
    const order = m.kind === 'order';
    return (
      <View style={[styles.system, order ? styles.systemOrder : null]}>
        {order ? <Icon name="shopping-bag" size={15} color={colors.pinkLight} /> : <Icon name="info" size={15} color={colors.muted} />}
        <View style={{ flex: 1 }}>
          <Text v={order ? 'body' : 'small'} selectable>
            {m.body}
          </Text>
          <Text v="tiny" style={{ marginTop: 4 }}>
            {formatDateTime(m.created_at)}
          </Text>
        </View>
      </View>
    );
  }
  const mine = m.mine;
  return (
    <View style={{ alignItems: mine ? 'flex-end' : 'flex-start' }}>
      <Pressable
        onLongPress={onLongPress}
        delayLongPress={350}
        accessibilityRole="text"
        accessibilityHint={mine && !m.deleted ? 'Press and hold to unsend' : undefined}
        style={[styles.bubble, mine ? styles.mine : styles.theirs, m.deleted ? styles.gone : null]}
      >
        {m.kind === 'payment' && !m.deleted ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 }}>
            <Icon name="credit-card" size={13} color={colors.green} />
            <Text v="tiny" color={colors.green}>
              Payment
            </Text>
          </View>
        ) : null}
        <Text v="body" color={m.deleted ? colors.muted : colors.text} selectable={!m.deleted} style={m.deleted ? { fontStyle: 'italic' } : null}>
          {m.deleted ? 'Message unsent.' : m.body}
        </Text>
        <Text v="tiny" style={{ marginTop: 3, alignSelf: 'flex-end' }}>
          {formatDateTime(m.created_at)}
        </Text>
      </Pressable>
      {mine ? (
        <Text v="tiny" color={!m.deleted && m.status === 'seen' ? colors.blueLight : colors.muted} style={{ marginTop: 2 }}>
          {m.deleted ? 'Unsent' : m.status === 'seen' ? 'Seen' : m.status === 'delivered' ? 'Delivered' : 'Sent'}
        </Text>
      ) : null}
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    notice: {
      flexDirection: 'row',
      gap: 8,
      alignItems: 'flex-start',
      padding: 10,
      borderRadius: radius.md,
      backgroundColor: tint(colors.blueLight, 0.08),
      borderWidth: 1,
      borderColor: tint(colors.blueLight, 0.22),
    },
    pay: {
      flexDirection: 'row',
      gap: 10,
      alignItems: 'flex-start',
      padding: 12,
      borderRadius: radius.md,
      backgroundColor: tint(colors.green, 0.08),
      borderWidth: 1,
      borderColor: tint(colors.green, 0.3),
    },
    system: {
      flexDirection: 'row',
      gap: 8,
      padding: 10,
      borderRadius: radius.md,
      backgroundColor: colors.card,
      borderWidth: 1,
      borderColor: colors.border,
    },
    systemOrder: { backgroundColor: tint(colors.pink, 0.07), borderColor: tint(colors.pink, 0.3) },
    bubble: { maxWidth: '84%', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16 },
    mine: { backgroundColor: tint(colors.pink, 0.18), borderBottomRightRadius: 4 },
    theirs: { backgroundColor: colors.card2, borderBottomLeftRadius: 4 },
    gone: { opacity: 0.7 },
    composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
    input: {
      flex: 1,
      minHeight: 46,
      maxHeight: 120,
      paddingHorizontal: 14,
      paddingTop: 12,
      paddingBottom: 12,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.border2,
      backgroundColor: colors.card,
      color: colors.text,
      fontFamily: fonts.body,
      fontSize: fs(15),
    },
    send: { width: 46, height: 46, borderRadius: 23, backgroundColor: colors.pink, alignItems: 'center', justifyContent: 'center' },
  }),
);
