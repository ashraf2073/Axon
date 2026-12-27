import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useState } from 'react';
import { View } from 'react-native';
import { requestReview } from '../../api/moderation';
import { CONTACT } from '../../config';
import { friendly } from '../../lib/errors';
import { formatDateTime } from '../../lib/format';
import { openLink } from '../../lib/links';
import { toast } from '../../lib/toast';
import type { RootParams } from '../../nav/types';
import { mainSanction, useStanding } from '../../state/standing';
import { useSession } from '../../state/session';
import { colors } from '../../theme';
import type { MySanction } from '../../types';
import { Button } from '../../ui/Button';
import { Notice } from '../../ui/Fields';
import { DownloadData } from '../../ui/DownloadData';
import { Input } from '../../ui/Input';
import { Card } from '../../ui/Layout';
import { Logo } from '../../ui/Logo';
import { Header, Screen } from '../../ui/Screen';
import { Text } from '../../ui/Text';

const TITLE = { ban: 'Your account is banned', suspend: 'Your account is suspended', restrict: 'Your account is restricted' } as const;
const WHAT = {
  ban: 'You cannot use AXON with this account. This stays until the AXON team lifts it.',
  suspend: 'You cannot use AXON with this account for now. It opens again by itself on the date below.',
  restrict: 'You can look around, but you cannot place orders, send messages, rate a business or change your business data.',
} as const;

/** The reason, how long it lasts, and the request for a review. Used by the full screen and the restricted page. */
function Notice_({ s }: { s: MySanction }) {
  const refresh = useStanding((st) => st.refresh);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const appeal = s.appeal;

  const send = async () => {
    setError(null);
    setBusy(true);
    try {
      await requestReview(s.id, text.trim());
      setText('');
      toast.success('Request sent. We will answer here.');
      await refresh();
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card style={{ marginBottom: 12 }} accent={colors.red}>
      <Text v="h3">{TITLE[s.kind]}</Text>
      <Text v="body" style={{ marginTop: 6 }}>
        {WHAT[s.kind]}
      </Text>
      <Text v="label" style={{ marginTop: 12 }}>
        Reason
      </Text>
      <Text v="bodyMed" selectable accessibilityLabel="Reason for this action">
        {s.reason}
      </Text>
      <Text v="small" style={{ marginTop: 8 }}>
        Since {formatDateTime(s.created_at)}.{' '}
        {s.ends_at ? `Ends ${formatDateTime(s.ends_at)}.` : s.kind === 'ban' ? 'No end date.' : 'No end date, until the AXON team lifts it.'}
      </Text>
      {s.evasion ? (
        <Text v="small" style={{ marginTop: 4 }}>
          This was set automatically. If you think it is a mistake, for example you share a phone number with someone else, ask for a review.
        </Text>
      ) : null}

      <View style={{ height: 14 }} />
      {appeal?.status === 'open' ? (
        <Notice tone="info" icon="clock">
          <Text v="body" color={colors.text}>
            Your request for a review was sent {formatDateTime(appeal.created_at)}. The AXON team will answer here.
          </Text>
        </Notice>
      ) : (
        <>
          {appeal?.status === 'denied' ? (
            <Notice tone="warn">
              <Text v="body" color={colors.text}>
                Your last request was not accepted{appeal.decision_note ? `: ${appeal.decision_note}` : '.'}
                {s.next_appeal_at && !s.can_appeal ? ` You can ask again after ${formatDateTime(s.next_appeal_at)}.` : ''}
              </Text>
            </Notice>
          ) : null}
          {s.can_appeal ? (
            <>
              <Input
                label="Ask for a review"
                placeholder="Tell us what happened, in a few words"
                value={text}
                onChangeText={setText}
                multiline
                maxLength={1000}
                error={error ?? undefined}
              />
              <Button title="Request a review" icon="send" onPress={send} loading={busy} disabled={text.trim().length < 10} />
            </>
          ) : null}
        </>
      )}
    </Card>
  );
}

function Notices({ restrictedOnly }: { restrictedOnly?: boolean }) {
  const list = useStanding((s) => s.sanctions);
  const main = mainSanction(list);
  const shown = restrictedOnly ? list : main ? [main] : [];
  return (
    <>
      {shown.map((s) => (
        <Notice_ key={s.id} s={s} />
      ))}
    </>
  );
}

/** A suspended or banned person sees only this, until the action ends or is lifted. */
export function AccountNoticeGate() {
  const signOut = useSession((s) => s.signOut);
  const refresh = useStanding((s) => s.refresh);
  const standing = useStanding((s) => s.standing);
  const [checking, setChecking] = useState(false);
  return (
    <Screen>
      <View style={{ alignItems: 'center', marginVertical: 20 }}>
        <Logo size={64} />
      </View>
      <Text v="h1" center style={{ marginBottom: 12 }}>
        {standing === 'banned' ? 'Account banned' : 'Account suspended'}
      </Text>
      <Notices />
      <DownloadData />
      <Button
        title="Check again"
        variant="outline"
        icon="refresh-cw"
        loading={checking}
        onPress={async () => {
          setChecking(true);
          await refresh();
          setChecking(false);
        }}
      />
      <View style={{ height: 8 }} />
      <Button title="Contact us" variant="ghost" icon="mail" onPress={() => void openLink(`mailto:${CONTACT.email}`)} />
      <Button title="Log out" variant="ghost" icon="log-out" onPress={() => void signOut()} />
    </Screen>
  );
}

/** The page a restricted person opens from the banner. */
export function AccountNoticeScreen(_: NativeStackScreenProps<RootParams, 'AccountNotice'>) {
  return (
    <Screen>
      <Header title="Account notice" />
      <Notices restrictedOnly />
      <DownloadData />
      <Text v="small" style={{ marginTop: 4 }}>
        {CONTACT.email}
      </Text>
    </Screen>
  );
}
