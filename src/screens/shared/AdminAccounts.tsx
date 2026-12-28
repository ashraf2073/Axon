import React, { useState } from 'react';
import { Alert, View } from 'react-native';
import { adminCall } from '../../api/account';
import { emailAboutAction, type ModerationMailEvent } from '../../api/moderation';
import { friendly } from '../../lib/errors';
import { formatDateTime, timeAgo } from '../../lib/format';
import { toast } from '../../lib/toast';
import { colors } from '../../theme';
import type { AdminAccount, AdminAppeal, AdminSanction, SanctionKind, Standing } from '../../types';
import { Button } from '../../ui/Button';
import { Badge, Chip, ChipWrap } from '../../ui/Chips';
import { Notice } from '../../ui/Fields';
import { Input } from '../../ui/Input';
import { Card, Row, SectionTitle } from '../../ui/Layout';
import { Sheet } from '../../ui/Sheet';
import { EmptyState } from '../../ui/States';
import { Text } from '../../ui/Text';

const KIND_LABEL: Record<SanctionKind, string> = { restrict: 'Restricted', suspend: 'Suspended', ban: 'Banned' };
const STANDING_LABEL: Record<Standing, string> = { good: 'In good standing', restricted: 'Restricted', suspended: 'Suspended', banned: 'Banned' };
const kindColor = (k: SanctionKind | Standing) => (k === 'ban' || k === 'banned' ? colors.red : k === 'suspend' || k === 'suspended' ? colors.amber : k === 'good' ? colors.green : colors.purple);
const DAY_CHOICES = [1, 3, 7, 14, 30, 90];

/** Emails the person about what was just done and says how it went, in the same message as the result. */
async function done(code: string, ev: ModerationMailEvent, message: string) {
  const mail = await emailAboutAction(code, ev);
  toast.success(mail.sent ? `${message} The person was emailed.` : mail.problem ? `${message} The email was not sent: ${mail.problem}` : message);
}

/**
 * Ban, suspend and restrict accounts, and answer the requests for a review.
 * All three lock the person out of the app. restrict = until lifted or for some days, suspend = closed
 * for some days, ban = closed until lifted.
 */
export function AdminAccounts({
  code,
  sanctions,
  appeals,
  problem,
  onChanged,
}: {
  code: string;
  sanctions: AdminSanction[] | null;
  appeals: AdminAppeal[] | null;
  problem: string | null;
  onChanged: () => void;
}) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<AdminAccount[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [target, setTarget] = useState<{ account: AdminAccount; kind: SanctionKind } | null>(null);

  const live = sanctions?.filter((s) => s.live) ?? [];
  const recent = sanctions?.filter((s) => !s.live) ?? [];
  const openAppeals = appeals?.filter((a) => a.status === 'open') ?? [];
  const decided = appeals?.filter((a) => a.status !== 'open') ?? [];

  const search = async (text = q) => {
    if (text.trim().length < 3) {
      toast.error('Type at least 3 letters: a name, email, phone number, customer ID or business.');
      return;
    }
    setSearching(true);
    try {
      setResults(await adminCall<AdminAccount[]>(code, 'find_accounts', { q: text.trim() }));
    } catch (e) {
      toast.error(friendly(e));
    } finally {
      setSearching(false);
    }
  };

  const changed = () => {
    onChanged();
    if (results) void search();
  };

  if (problem) {
    return (
      <>
        <SectionTitle title="Accounts" />
        <Notice tone="warn">
          <Text v="body" color={colors.text}>
            Account actions are not available yet: {problem}
          </Text>
        </Notice>
      </>
    );
  }

  return (
    <>
      <SectionTitle title={`Review requests (${openAppeals.length})`} />
      {openAppeals.length === 0 ? (
        <EmptyState icon="inbox" title="No review requests" body="When someone asks for an action against their account to be looked at again, it shows here." />
      ) : (
        openAppeals.map((a) => <Appeal key={a.id} a={a} code={code} onChanged={changed} />)
      )}
      {decided.length > 0 ? (
        <Text v="small" style={{ marginBottom: 10 }}>
          {decided.length} earlier {decided.length === 1 ? 'request' : 'requests'} answered: {decided.filter((d) => d.status === 'granted').length} granted, {decided.filter((d) => d.status === 'denied').length} denied.
        </Text>
      ) : null}

      <SectionTitle title="Accounts" />
      <Input
        label="Find an account"
        placeholder="Name, email, phone, customer ID or business"
        value={q}
        onChangeText={setQ}
        icon="search"
        autoCapitalize="none"
        returnKeyType="search"
        onSubmitEditing={() => void search()}
      />
      <Button title="Search" icon="search" variant="blue" onPress={() => void search()} loading={searching} />
      <View style={{ height: 10 }} />
      {results ? (
        results.length === 0 ? (
          <Text v="small">Nobody matches that.</Text>
        ) : (
          results.map((acc) => (
            <AccountCard
              key={acc.id}
              acc={acc}
              liveAction={live.find((s) => s.user_id === acc.id)}
              code={code}
              onPick={(kind) => setTarget({ account: acc, kind })}
              onChanged={changed}
            />
          ))
        )
      ) : null}

      <SectionTitle title={`Actions in force (${live.length})`} />
      {live.length === 0 ? (
        <Text v="small" style={{ marginBottom: 10 }}>
          No account is restricted, suspended or banned.
        </Text>
      ) : (
        live.map((s) => <SanctionCard key={s.id} s={s} code={code} onChanged={changed} />)
      )}
      {recent.length > 0 ? (
        <>
          <Text v="label" style={{ marginTop: 6, marginBottom: 6 }}>
            Ended or lifted in the last 30 days
          </Text>
          {recent.slice(0, 10).map((s) => (
            <SanctionCard key={s.id} s={s} code={code} onChanged={changed} />
          ))}
        </>
      ) : null}

      <ActionSheet code={code} target={target} onClose={() => setTarget(null)} onDone={changed} />
    </>
  );
}

function who(p: { full_name: string; email: string; phone: string; role: string | null }) {
  return `${p.full_name || 'Deleted account'}${p.role ? ` (${p.role === 'owner' ? 'business owner' : 'customer'})` : ''}`;
}

function Appeal({ a, code, onChanged }: { a: AdminAppeal; code: string; onChanged: () => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const decide = (decision: 'grant' | 'deny') =>
    Alert.alert(
      decision === 'grant' ? 'Grant this review?' : 'Deny this review?',
      decision === 'grant' ? 'The action against the account is lifted at once.' : 'The action stays. The person can ask again after 7 days.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: decision === 'grant' ? 'Grant' : 'Deny',
          onPress: async () => {
            setBusy(true);
            try {
              await adminCall(code, 'decide_appeal', { id: a.id, decision, note: note.trim() });
              onChanged();
              await (decision === 'grant'
                ? done(code, { event: 'lifted', id: a.sanction_id }, 'Lifted.')
                : done(code, { event: 'denied', id: a.id }, 'Review denied.'));
            } catch (e) {
              toast.error(friendly(e));
            } finally {
              setBusy(false);
            }
          },
        },
      ],
    );
  return (
    <Card style={{ marginBottom: 10 }} accent={colors.amber}>
      <Row justify="space-between" style={{ marginBottom: 4 }}>
        <Text v="h3" numberOfLines={1} style={{ flex: 1 }}>
          {who(a)}
        </Text>
        <Badge label={KIND_LABEL[a.kind]} color={kindColor(a.kind)} />
      </Row>
      <Text v="small">
        {a.email}
        {a.phone ? `, ${a.phone}` : ''}. Asked {timeAgo(a.created_at)}.
      </Text>
      <Text v="label" style={{ marginTop: 8 }}>
        Why the action was taken{a.evasion ? ' (automatic: matched a banned or suspended account)' : ''}
      </Text>
      <Text v="body">{a.reason}</Text>
      <Text v="label" style={{ marginTop: 8 }}>
        What the person says
      </Text>
      <Text v="bodyMed" selectable>
        {a.message}
      </Text>
      <View style={{ height: 8 }} />
      <Input label="Note to the person (optional)" value={note} onChangeText={setNote} multiline maxLength={500} />
      <Row gap={8} wrap>
        <View style={{ flex: 1, minWidth: 130 }}>
          <Button title="Grant the review" size="sm" icon="check" variant="success" onPress={() => decide('grant')} loading={busy} />
        </View>
        <View style={{ flex: 1, minWidth: 110 }}>
          <Button title="Deny" size="sm" variant="outline" onPress={() => decide('deny')} disabled={busy} />
        </View>
      </Row>
    </Card>
  );
}

function AccountCard({
  acc,
  liveAction,
  code,
  onPick,
  onChanged,
}: {
  acc: AdminAccount;
  liveAction: AdminSanction | undefined;
  code: string;
  onPick: (kind: SanctionKind) => void;
  onChanged: () => void;
}) {
  const lift = () =>
    liveAction
      ? Alert.alert('Lift this action?', `${acc.full_name} will be able to use AXON normally again.`, [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Lift',
            onPress: async () => {
              try {
                await adminCall(code, 'lift_sanction', { id: liveAction.id, note: 'Lifted by the AXON team' });
                onChanged();
                await done(code, { event: 'lifted', id: liveAction.id }, 'Lifted.');
              } catch (e) {
                toast.error(friendly(e));
              }
            },
          },
        ])
      : undefined;
  return (
    <Card style={{ marginBottom: 8 }}>
      <Row justify="space-between" style={{ marginBottom: 4 }}>
        <Text v="h3" numberOfLines={1} style={{ flex: 1 }}>
          {acc.full_name || 'No name'}
        </Text>
        <Badge label={STANDING_LABEL[acc.standing]} color={kindColor(acc.standing)} />
      </Row>
      <Text v="small">
        {acc.role === 'owner' ? 'Business owner' : 'Customer'}
        {acc.walkin ? ', joined in a shop' : ''}. {acc.walkin ? acc.phone : `${acc.email}${acc.phone ? `, ${acc.phone}` : ''}`}
        {acc.customer_code ? `. ID ${acc.customer_code}` : ''}
      </Text>
      {acc.stores.length > 0 ? <Text v="small">Business: {acc.stores.join(', ')}</Text> : null}
      <Text v="tiny" style={{ marginTop: 2 }}>
        Joined {timeAgo(acc.created_at)}. {acc.actions} earlier {acc.actions === 1 ? 'action' : 'actions'}.
      </Text>
      <View style={{ height: 8 }} />
      {acc.standing === 'good' ? (
        <Row gap={8} wrap>
          <View style={{ flex: 1, minWidth: 90 }}>
            <Button title="Restrict" size="sm" variant="outline" onPress={() => onPick('restrict')} />
          </View>
          <View style={{ flex: 1, minWidth: 90 }}>
            <Button title="Suspend" size="sm" variant="outline" onPress={() => onPick('suspend')} />
          </View>
          <View style={{ flex: 1, minWidth: 90 }}>
            <Button title="Ban" size="sm" variant="danger" onPress={() => onPick('ban')} />
          </View>
        </Row>
      ) : (
        <Row gap={8} wrap>
          {acc.standing !== 'banned' ? (
            <View style={{ flex: 1, minWidth: 110 }}>
              <Button title={acc.standing === 'restricted' ? 'Suspend or ban' : 'Ban'} size="sm" variant="danger" onPress={() => onPick(acc.standing === 'restricted' ? 'suspend' : 'ban')} />
            </View>
          ) : null}
          <View style={{ flex: 1, minWidth: 110 }}>
            <Button title="Lift the action" size="sm" variant="blue" onPress={lift} disabled={!liveAction} />
          </View>
        </Row>
      )}
    </Card>
  );
}

function SanctionCard({ s, code, onChanged }: { s: AdminSanction; code: string; onChanged: () => void }) {
  const lift = () =>
    Alert.alert('Lift this action?', `${s.full_name || 'This person'} will be able to use AXON normally again.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Lift',
        onPress: async () => {
          try {
            await adminCall(code, 'lift_sanction', { id: s.id, note: 'Lifted by the AXON team' });
            onChanged();
            await done(code, { event: 'lifted', id: s.id }, 'Lifted.');
          } catch (e) {
            toast.error(friendly(e));
          }
        },
      },
    ]);
  return (
    <Card style={{ marginBottom: 8 }} accent={s.live ? kindColor(s.kind) : undefined}>
      <Row justify="space-between" style={{ marginBottom: 4 }}>
        <Text v="h3" numberOfLines={1} style={{ flex: 1 }}>
          {who(s)}
        </Text>
        <Badge label={s.live ? KIND_LABEL[s.kind] : s.lifted_at ? 'Lifted' : 'Ended'} color={s.live ? kindColor(s.kind) : colors.muted} />
      </Row>
      <Text v="small">
        {s.email}
        {s.phone ? `, ${s.phone}` : ''}
        {s.account_deleted ? ' (account deleted)' : ''}
      </Text>
      <Text v="body" style={{ marginTop: 4 }}>
        {s.reason}
      </Text>
      <Text v="tiny" style={{ marginTop: 4 }}>
        {formatDateTime(s.created_at)}
        {s.ends_at ? `, ends ${formatDateTime(s.ends_at)}` : ''}
        {s.evasion ? ', automatic' : ''}
        {s.evade_until && s.live ? `, same email or phone blocked until ${formatDateTime(s.evade_until)}` : ''}
        {s.lifted_note ? `. ${s.lifted_note}` : ''}
      </Text>
      {s.live ? (
        <View style={{ marginTop: 8 }}>
          {s.open_appeals > 0 ? (
            <Text v="small" color={colors.amber} style={{ marginBottom: 6 }}>
              A review request is waiting above.
            </Text>
          ) : null}
          <Button title="Lift the action" size="sm" variant="blue" onPress={lift} />
        </View>
      ) : null}
    </Card>
  );
}

function ActionSheet({
  code,
  target,
  onClose,
  onDone,
}: {
  code: string;
  target: { account: AdminAccount; kind: SanctionKind } | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState('');
  const [days, setDays] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const kind = target?.kind ?? 'restrict';
  const name = target?.account.full_name || 'this account';

  const close = () => {
    setReason('');
    setDays(null);
    setError(null);
    onClose();
  };

  const apply = async () => {
    if (!target) return;
    setError(null);
    setBusy(true);
    try {
      const res = await adminCall<{ id: string }>(code, 'sanction', { user_id: target.account.id, kind, days: kind === 'ban' ? null : days, reason: reason.trim() });
      close();
      onDone();
      await done(code, { event: 'imposed', id: res.id }, `${KIND_LABEL[kind]}.`);
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible={!!target} onClose={close} title={`${KIND_LABEL[kind]}: ${name}`}>
      <Notice tone={kind === 'ban' ? 'bad' : 'warn'}>
        <Text v="body" color={colors.text}>
          {kind === 'restrict'
            ? 'They are locked out: they only see why, can download their data and can ask for a review. Their business stays listed but takes no new orders.'
            : kind === 'suspend'
              ? 'Their account is closed for the days you choose, then opens by itself. Their business is hidden from customers meanwhile.'
              : 'Their account is closed until you lift it. Their business is hidden from customers.'}
          {kind === 'restrict'
            ? ''
            : ' A new account using the same email or phone number in the next 30 days is banned too.'}
        </Text>
      </Notice>
      {kind !== 'ban' ? (
        <>
          <Text v="label" style={{ marginBottom: 6 }}>
            {kind === 'suspend' ? 'How many days' : 'For how long (optional)'}
          </Text>
          <ChipWrap>
            {kind === 'restrict' ? <Chip label="Until I lift it" selected={days === null} onPress={() => setDays(null)} /> : null}
            {DAY_CHOICES.map((d) => (
              <Chip key={d} label={`${d} ${d === 1 ? 'day' : 'days'}`} selected={days === d} onPress={() => setDays(d)} />
            ))}
          </ChipWrap>
          <View style={{ height: 10 }} />
        </>
      ) : null}
      <Input
        label="Reason (the person reads this)"
        placeholder="What happened, in plain words"
        value={reason}
        onChangeText={setReason}
        multiline
        maxLength={500}
        error={error ?? undefined}
      />
      <Button
        title={kind === 'ban' ? 'Ban this account' : kind === 'suspend' ? 'Suspend this account' : 'Restrict this account'}
        variant={kind === 'ban' ? 'danger' : 'primary'}
        onPress={apply}
        loading={busy}
        disabled={reason.trim().length < 5 || (kind === 'suspend' && days === null)}
      />
    </Sheet>
  );
}
