import React, { useState } from 'react';
import { Alert, Image, Pressable, View } from 'react-native';
import { adminCall, adminSendDecisionEmail, adminVerificationFiles } from '../../api/account';
import { storeKindLabel } from '../../lib/content';
import { friendly } from '../../lib/errors';
import { daysBetween, formatDate } from '../../lib/format';
import { openLink } from '../../lib/links';
import { toast } from '../../lib/toast';
import { colors, radius, themed } from '../../theme';
import type { AdminVerification } from '../../types';
import { Button } from '../../ui/Button';
import { Badge } from '../../ui/Chips';
import { Input } from '../../ui/Input';
import { Card, Row, SectionTitle } from '../../ui/Layout';
import { EmptyState } from '../../ui/States';
import { Text } from '../../ui/Text';
import { DOC_TYPES } from '../owner/Verification';

const STATUS_COLOR = themed(() => ({ pending: colors.amber, approved: colors.green, rejected: colors.red, expired: colors.muted }));
const STATUS_LABEL = { pending: 'Waiting', approved: 'Approved', rejected: 'Declined', expired: 'No answer, declined' } as const;

type Files = { photos: { path: string; url: string }[]; docs: { path: string; url: string }[] };

function Thumbs({ title, files }: { title: string; files: { path: string; url: string }[] }) {
  return (
    <View style={{ marginTop: 8 }}>
      <Text v="label">{title}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
        {files.map((f) => (
          <Pressable
            key={f.path}
            accessibilityRole="link"
            accessibilityLabel={`Open ${title.toLowerCase()} in full size`}
            onPress={() => void openLink(f.url)}
            style={{ width: 96, height: 96, borderRadius: radius.md, overflow: 'hidden', borderWidth: 1, borderColor: colors.border2 }}
          >
            <Image source={{ uri: f.url }} style={{ width: '100%', height: '100%' }} />
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function Request({ r, code, onChanged }: { r: AdminVerification; code: string; onChanged: () => void }) {
  const [files, setFiles] = useState<Files | null>(null);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const left = daysBetween(new Date().toISOString(), r.expires_at);

  const showFiles = async () => {
    setLoadingFiles(true);
    try {
      setFiles(await adminVerificationFiles(code, r.id));
    } catch (e) {
      toast.error(friendly(e));
    } finally {
      setLoadingFiles(false);
    }
  };

  const decide = (decision: 'approve' | 'reject') => {
    const approve = decision === 'approve';
    Alert.alert(
      approve ? 'Give the verified tick?' : 'Decline this request?',
      approve
        ? `${r.store_name} gets the tick straight away and ${r.owner_name || 'the owner'} is emailed.`
        : `${r.owner_name || 'The owner'} is emailed, and may ask again after 30 days from the request.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: approve ? 'Approve' : 'Decline',
          style: approve ? 'default' : 'destructive',
          onPress: async () => {
            setBusy(true);
            try {
              await adminCall(code, 'decide_verification', { id: r.id, decision, note: note.trim() });
            } catch (e) {
              toast.error(friendly(e));
              setBusy(false);
              onChanged();
              return;
            }
            try {
              await adminSendDecisionEmail(code, r.id);
              toast.success(approve ? 'Tick given and the owner was emailed.' : 'Declined and the owner was emailed.');
            } catch {
              toast.info('Saved. The email could not be sent yet. Use "Send the email again" below.');
            }
            setBusy(false);
            onChanged();
          },
        },
      ],
    );
  };

  return (
    <Card style={{ marginBottom: 10 }} accent={left <= 5 ? colors.red : undefined}>
      <Row justify="space-between" style={{ marginBottom: 6 }}>
        <Text v="h3" numberOfLines={1} style={{ flex: 1 }}>
          {r.store_name}
        </Text>
        <Badge label={left === 0 ? 'Last day' : `${left} days left`} color={left <= 5 ? colors.red : colors.amber} />
      </Row>
      <Text v="small">
        {storeKindLabel(r.store_kind)} / code {r.store_code}
        {r.store_location ? ` / ${r.store_location}` : ''}
      </Text>
      <Text v="small" style={{ marginTop: 6 }}>
        Owner: {r.owner_name || 'no name'}
      </Text>
      <Row gap={10} wrap>
        {r.owner_email ? (
          <Text v="small" color={colors.blueLight} onPress={() => void openLink(`mailto:${r.owner_email}`)}>
            {r.owner_email}
          </Text>
        ) : null}
        {r.owner_phone ? (
          <Text v="small" color={colors.blueLight} onPress={() => void openLink(`tel:${r.owner_phone}`)}>
            {r.owner_phone}
          </Text>
        ) : null}
      </Row>
      <Text v="small" style={{ marginTop: 6 }}>
        Sent {formatDate(r.submitted_at)}. Proof: {DOC_TYPES.find((d) => d.key === r.doc_type)?.label ?? r.doc_type}. {r.photo_paths.length}{' '}
        photos, {r.doc_paths.length} document {r.doc_paths.length === 1 ? 'page' : 'pages'}.
      </Text>
      {r.note ? (
        <Text v="small" style={{ marginTop: 4 }}>
          Owner note: {r.note}
        </Text>
      ) : null}
      {r.lat != null && r.lng != null ? (
        <Text v="small" color={colors.blueLight} style={{ marginTop: 4 }} onPress={() => void openLink(`https://www.google.com/maps?q=${r.lat},${r.lng}`)}>
          Pinned on the map: open it
        </Text>
      ) : (
        <Text v="tiny" style={{ marginTop: 4 }}>
          No map pin yet.
        </Text>
      )}

      {files ? (
        <>
          <Thumbs title="Business photos" files={files.photos} />
          <Thumbs title="Proof" files={files.docs} />
        </>
      ) : (
        <Button
          title="Show photos and document"
          icon="image"
          size="sm"
          variant="outline"
          full={false}
          onPress={() => void showFiles()}
          loading={loadingFiles}
          style={{ marginTop: 10 }}
        />
      )}

      <View style={{ height: 10 }} />
      <Input label="Note to the owner (optional)" value={note} onChangeText={setNote} multiline maxLength={500} placeholder="For example: the photo of the certificate is too dark." />
      <Row gap={8}>
        <View style={{ flex: 1 }}>
          <Button title="Approve" icon="check" variant="success" size="sm" onPress={() => decide('approve')} loading={busy} />
        </View>
        <View style={{ flex: 1 }}>
          <Button title="Decline" icon="x" variant="danger" size="sm" onPress={() => decide('reject')} loading={busy} />
        </View>
      </Row>
    </Card>
  );
}

/** The admin's list of verification requests: waiting ones first, with the files to check. */
export function AdminVerifications({
  code,
  items,
  problem,
  onChanged,
}: {
  code: string;
  items: AdminVerification[] | null;
  problem: string | null;
  onChanged: () => void;
}) {
  const [resending, setResending] = useState<string | null>(null);
  const waiting = (items ?? []).filter((r) => r.status === 'pending').sort((a, b) => a.expires_at.localeCompare(b.expires_at));
  const done = (items ?? [])
    .filter((r) => r.status !== 'pending')
    .sort((a, b) => (b.decided_at ?? '').localeCompare(a.decided_at ?? ''));

  const resend = async (r: AdminVerification) => {
    setResending(r.id);
    try {
      await adminSendDecisionEmail(code, r.id, true);
      toast.success('Email sent.');
      onChanged();
    } catch (e) {
      toast.error(friendly(e));
    } finally {
      setResending(null);
    }
  };

  return (
    <>
      <SectionTitle title={`Verification requests${items ? ` (${waiting.length} waiting)` : ''}`} />
      {problem ? (
        <Text v="small" color={colors.amber}>
          {problem}
        </Text>
      ) : waiting.length === 0 ? (
        <EmptyState icon="check-circle" title="Nothing waiting" body="New requests for the verified tick show up here, closest to their 30 days first." />
      ) : (
        waiting.map((r) => <Request key={r.id} r={r} code={code} onChanged={onChanged} />)
      )}

      {done.length ? (
        <>
          <Text v="label" style={{ marginTop: 6, marginBottom: 6 }}>
            Recently decided
          </Text>
          {done.slice(0, 15).map((r) => (
            <Card key={r.id} style={{ marginBottom: 8 }}>
              <Row justify="space-between">
                <Text v="bodyMed" numberOfLines={1} style={{ flex: 1 }}>
                  {r.store_name}
                </Text>
                <Badge label={STATUS_LABEL[r.status]} color={STATUS_COLOR[r.status]} />
              </Row>
              <Text v="tiny">
                {r.decided_at ? formatDate(r.decided_at) : ''} / {r.owner_email}
              </Text>
              {(r.status === 'approved' || r.status === 'rejected') && !r.emailed_decided_at ? (
                <Button
                  title="Send the email again"
                  size="sm"
                  variant="outline"
                  full={false}
                  onPress={() => void resend(r)}
                  loading={resending === r.id}
                  style={{ marginTop: 8 }}
                />
              ) : null}
            </Card>
          ))}
        </>
      ) : null}
    </>
  );
}
