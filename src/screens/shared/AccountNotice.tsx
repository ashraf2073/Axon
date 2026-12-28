import React, { useState } from 'react';
import { View } from 'react-native';
import { requestReview } from '../../api/moderation';
import { CONTACT } from '../../config';
import { friendly } from '../../lib/errors';
import { formatDateTime } from '../../lib/format';
import { toast } from '../../lib/toast';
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
import { Screen } from '../../ui/Screen';
import { Text } from '../../ui/Text';

const TITLE = { ban: 'Your account is banned', suspend: 'Your account is suspended', restrict: 'Your account is restricted' } as const;
const WHAT = {
  ban: 'You cannot use AXON with this account. This stays until the AXON team lifts it.',
  suspend: 'You cannot use AXON with this account for now. It opens again by itself on the date below.',
  restrict: 'You cannot use AXON with this account for now. You can still download your data and ask for a review.',
} as const;

/** The reason, how long it lasts, and the request for a review. */
function Notice_({ s }: { s: MySanction }) {
  const refresh = useStanding((st) => st.refresh);
  const uid = useSession((st) => st.profile?.id);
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
      await refresh(uid);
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

const HEADLINE = { good: 'Account notice', banned: 'Account banned', suspended: 'Account suspended', restricted: 'Account restricted' } as const;

/**
 * A banned, suspended or restricted person sees only this, until the action ends or is lifted:
 * the reason, a request for a review and a copy of their data. There is no way into the rest of the app.
 */
export function AccountNoticeGate() {
  const signOut = useSession((s) => s.signOut);
  const uid = useSession((s) => s.profile?.id);
  const refresh = useStanding((s) => s.refresh);
  const standing = useStanding((s) => s.standing);
  const list = useStanding((s) => s.sanctions);
  const main = mainSanction(list);
  const [checking, setChecking] = useState(false);
  return (
    <Screen>
      <View style={{ alignItems: 'center', marginVertical: 20 }}>
        <Logo size={64} />
      </View>
      <Text v="h1" center style={{ marginBottom: 12 }}>
        {HEADLINE[standing]}
      </Text>
      {main ? <Notice_ key={main.id} s={main} /> : null}
      <DownloadData />
      <Button
        title="Check again"
        variant="outline"
        icon="refresh-cw"
        loading={checking}
        onPress={async () => {
          setChecking(true);
          await refresh(uid);
          setChecking(false);
        }}
      />
      <View style={{ height: 8 }} />
      <Button title="Log out" variant="ghost" icon="log-out" onPress={() => void signOut()} />
      <Text v="small" center selectable style={{ marginTop: 8 }}>
        Questions: {CONTACT.email}
      </Text>
    </Screen>
  );
}
