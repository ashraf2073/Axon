import React, { useState } from 'react';
import { Alert, View } from 'react-native';
import { adminCall } from '../../api/account';
import { friendly } from '../../lib/errors';
import { formatDateTime, timeAgo } from '../../lib/format';
import { toast } from '../../lib/toast';
import { colors } from '../../theme';
import type { AdminChatRead, AdminChatReport, ChatAuditRow, ChatReportStatus } from '../../types';
import { Button } from '../../ui/Button';
import { Badge } from '../../ui/Chips';
import { Notice } from '../../ui/Fields';
import { Input } from '../../ui/Input';
import { Card, Row, SectionTitle } from '../../ui/Layout';
import { Sheet } from '../../ui/Sheet';
import { EmptyState } from '../../ui/States';
import { Text } from '../../ui/Text';

const LABEL: Record<ChatReportStatus, string> = { open: 'Waiting', authorized: 'Authorized', dismissed: 'Dismissed', closed: 'Closed' };
const tone = (s: ChatReportStatus) => (s === 'open' ? colors.amber : s === 'authorized' ? colors.red : s === 'closed' ? colors.green : colors.muted);

/**
 * Reports about chats. A chat can be read here only after its report is authorized, and every read is
 * written to the audit log. Closing a report ends the access.
 */
export function AdminChatReports({
  code,
  items,
  problem,
  onChanged,
}: {
  code: string;
  items: AdminChatReport[] | null;
  problem: string | null;
  onChanged: () => void;
}) {
  const open = items?.filter((r) => r.status === 'open' || r.status === 'authorized') ?? [];
  const done = items?.filter((r) => r.status === 'dismissed' || r.status === 'closed') ?? [];
  return (
    <>
      <SectionTitle title={`Chat reports (${open.length})`} />
      {problem ? (
        <Notice tone="warn">
          <Text v="body" color={colors.text}>
            Chat reports are not available yet: {problem}
          </Text>
        </Notice>
      ) : !items ? null : items.length === 0 ? (
        <EmptyState icon="message-circle" title="No reports" body="When someone reports a chat, it shows here. You can read a chat only after you authorize its report." />
      ) : (
        <>
          {open.map((r) => (
            <Report key={r.id} r={r} code={code} onChanged={onChanged} />
          ))}
          {done.length > 0 ? (
            <Text v="small" style={{ marginBottom: 10 }}>
              {done.length} earlier {done.length === 1 ? 'report' : 'reports'} decided: {done.filter((d) => d.status === 'dismissed').length} dismissed, {done.filter((d) => d.status === 'closed').length} closed.
            </Text>
          ) : null}
        </>
      )}
    </>
  );
}

function Report({ r, code, onChanged }: { r: AdminChatReport; code: string; onChanged: () => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [read, setRead] = useState<AdminChatRead | null>(null);
  const [audit, setAudit] = useState<ChatAuditRow[] | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast.error(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  const decide = (decision: 'authorize' | 'dismiss') => {
    const authorize = decision === 'authorize';
    Alert.alert(
      authorize ? 'Authorize reading this chat?' : 'Dismiss this report?',
      authorize
        ? 'You will be able to read the whole chat, deleted messages included. Both people are told that a report was filed. Every read is logged.'
        : 'The chat stays private. Nobody on the AXON team can read it.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: authorize ? 'Authorize' : 'Dismiss',
          style: authorize ? 'default' : 'destructive',
          onPress: () =>
            void run(async () => {
              await adminCall(code, 'decide_chat_report', { id: r.id, decision, note: note.trim() });
              toast.success(authorize ? 'Authorized. You can read the chat now.' : 'Report dismissed.');
              onChanged();
            }),
        },
      ],
    );
  };

  const readIt = () =>
    void run(async () => {
      setRead(await adminCall<AdminChatRead>(code, 'read_chat', { id: r.id }));
      setAudit(await adminCall<ChatAuditRow[]>(code, 'chat_audit', { id: r.id }));
    });

  const close = () =>
    Alert.alert('Close this report?', 'You will not be able to read the chat any more.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Close',
        onPress: () =>
          void run(async () => {
            await adminCall(code, 'close_chat_report', { id: r.id, note: note.trim() });
            setRead(null);
            toast.success('Report closed. Access ended.');
            onChanged();
          }),
      },
    ]);

  return (
    <Card style={{ marginBottom: 10 }} accent={r.status === 'authorized' ? colors.red : undefined}>
      <Row justify="space-between" style={{ marginBottom: 6 }}>
        <Text v="h3" numberOfLines={1} style={{ flex: 1 }}>
          {r.store_name} and {r.customer_name}
        </Text>
        <Badge label={LABEL[r.status]} color={tone(r.status)} />
      </Row>
      <Text v="small">
        Reported by the {r.reporter_role}, {timeAgo(r.created_at)}. Store code {r.store_code}
        {r.customer_code ? `, customer ${r.customer_code}` : ''}. {r.message_count} messages.
      </Text>
      <Text v="bodyMed" style={{ marginTop: 8 }}>
        {r.reason}
      </Text>

      <View style={{ height: 8 }} />
      <Input label="Note (optional)" value={note} onChangeText={setNote} multiline maxLength={500} />

      {r.status === 'open' ? (
        <Row gap={8} wrap>
          <View style={{ flex: 1, minWidth: 140 }}>
            <Button title="Authorize reading" size="sm" icon="unlock" onPress={() => decide('authorize')} loading={busy} />
          </View>
          <View style={{ flex: 1, minWidth: 110 }}>
            <Button title="Dismiss" size="sm" variant="outline" onPress={() => decide('dismiss')} disabled={busy} />
          </View>
        </Row>
      ) : (
        <Row gap={8} wrap>
          <View style={{ flex: 1, minWidth: 140 }}>
            <Button title={read ? 'Reload the chat' : 'Read the chat'} size="sm" icon="eye" variant="blue" onPress={readIt} loading={busy} />
          </View>
          <View style={{ flex: 1, minWidth: 110 }}>
            <Button title="Close report" size="sm" variant="outline" onPress={close} disabled={busy} />
          </View>
        </Row>
      )}

      <Sheet visible={!!read} onClose={() => setRead(null)} title={read ? `${read.store_name} and ${read.customer_name}` : ''}>
        <Notice tone="warn" icon="eye">
          <Text v="body" color={colors.text}>
            This read is written to the audit log. Deleted messages are marked.
          </Text>
        </Notice>
        {read?.messages.map((m) => (
          <View key={m.id} style={{ marginBottom: 8 }}>
            <Row gap={6}>
              <Badge
                label={m.sender_role === 'system' ? 'AXON' : m.sender_role === 'owner' ? 'Business' : 'Customer'}
                color={m.sender_role === 'owner' ? colors.green : m.sender_role === 'customer' ? colors.blueLight : colors.muted}
              />
              {m.deleted_at ? <Badge label="Deleted" color={colors.red} /> : null}
              <Text v="tiny">{formatDateTime(m.created_at)}</Text>
            </Row>
            <Text v="body" selectable style={{ marginTop: 2 }}>
              {m.body}
            </Text>
          </View>
        ))}
        {audit ? (
          <>
            <SectionTitle title="Audit log" />
            {audit.map((a, i) => (
              <Text key={i} v="small">
                {formatDateTime(a.at)}  {a.action.replace('_', ' ')}
                {a.detail ? `: ${a.detail}` : ''}
              </Text>
            ))}
          </>
        ) : null}
      </Sheet>
    </Card>
  );
}
