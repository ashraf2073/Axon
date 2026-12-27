import React, { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { adminCall } from '../../api/account';
import { friendly } from '../../lib/errors';
import { timeAgo } from '../../lib/format';
import { toast } from '../../lib/toast';
import { colors } from '../../theme';
import type { AdminReview } from '../../types';
import { Button } from '../../ui/Button';
import { Badge } from '../../ui/Chips';
import { Notice } from '../../ui/Fields';
import { Input } from '../../ui/Input';
import { Card, Row, SectionTitle } from '../../ui/Layout';
import { Sheet } from '../../ui/Sheet';
import { StarRow } from '../../ui/Stars';
import { Text } from '../../ui/Text';

/**
 * Customer reviews for the admin. A review that is abusive or untrue can be hidden: it leaves the score
 * and the list for everyone, its writer sees it marked as removed, and it can be shown again.
 */
export function AdminReviews({ code }: { code: string }) {
  const [q, setQ] = useState('');
  const [list, setList] = useState<AdminReview[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState<AdminReview | null>(null);

  const load = useCallback(
    async (text: string) => {
      setBusy(true);
      try {
        setList(await adminCall<AdminReview[]>(code, 'list_reviews', { q: text.trim() }));
        setProblem(null);
      } catch (e) {
        setProblem(friendly(e));
      } finally {
        setBusy(false);
      }
    },
    [code],
  );

  useEffect(() => {
    void load('');
  }, [load]);

  const show = async (r: AdminReview) => {
    try {
      await adminCall(code, 'show_review', { id: r.id });
      toast.success('The review counts again.');
      void load(q);
    } catch (e) {
      toast.error(friendly(e));
    }
  };

  return (
    <>
      <SectionTitle title="Customer reviews" />
      {problem ? (
        <Notice tone="warn">
          <Text v="body" color={colors.text}>
            Reviews are not available yet: {problem}
          </Text>
        </Notice>
      ) : (
        <>
          <Input
            label="Find a review"
            placeholder="Business, words in the review, or who wrote it"
            value={q}
            onChangeText={setQ}
            icon="search"
            autoCapitalize="none"
            returnKeyType="search"
            onSubmitEditing={() => void load(q)}
          />
          <Button title="Find reviews" icon="search" variant="blue" onPress={() => void load(q)} loading={busy} />
          <View style={{ height: 10 }} />
          {list && list.length === 0 ? <Text v="small">No reviews match that.</Text> : null}
          {list?.map((r) => (
            <Card key={r.id} style={{ marginBottom: 8 }} accent={r.hidden ? colors.muted : undefined}>
              <Row justify="space-between" style={{ marginBottom: 4 }}>
                <Text v="h3" numberOfLines={1} style={{ flex: 1 }}>
                  {r.store_name}
                </Text>
                {r.hidden ? <Badge label="Hidden" color={colors.muted} /> : null}
              </Row>
              <Row gap={8}>
                <StarRow value={r.rating} size={14} />
                <Text v="tiny">{timeAgo(r.created_at)}</Text>
              </Row>
              <Text v="body" style={{ marginTop: 6 }}>
                {r.comment || 'No comment.'}
              </Text>
              <Text v="tiny" style={{ marginTop: 4 }}>
                By {r.reviewer || 'a deleted account'}
                {r.reviewer_email ? `, ${r.reviewer_email}` : ''}
              </Text>
              {r.hidden && r.hidden_reason ? (
                <Text v="small" color={colors.amber} style={{ marginTop: 4 }}>
                  Hidden because: {r.hidden_reason}
                </Text>
              ) : null}
              <View style={{ height: 8 }} />
              {r.hidden ? (
                <Button title="Show this review again" size="sm" variant="outline" onPress={() => void show(r)} />
              ) : (
                <Button title="Hide this review" size="sm" variant="outline" onPress={() => setTarget(r)} />
              )}
            </Card>
          ))}
        </>
      )}
      <HideSheet
        code={code}
        target={target}
        onClose={() => setTarget(null)}
        onDone={() => {
          setTarget(null);
          void load(q);
        }}
      />
    </>
  );
}

function HideSheet({ code, target, onClose, onDone }: { code: string; target: AdminReview | null; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setReason('');
    setError(null);
    onClose();
  };
  const apply = async () => {
    if (!target) return;
    setError(null);
    setBusy(true);
    try {
      await adminCall(code, 'hide_review', { id: target.id, reason: reason.trim() });
      toast.success('Hidden. It no longer counts.');
      setReason('');
      onDone();
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible={!!target} onClose={close} title={target ? `Hide a review of ${target.store_name}` : ''}>
      {target ? (
        <>
          <Notice tone="warn">
            <Text v="body" color={colors.text}>
              It leaves the score and the list for everyone. {target.reviewer || 'The writer'} sees it marked as removed and cannot change it.
            </Text>
          </Notice>
          <Card style={{ marginBottom: 12 }}>
            <StarRow value={target.rating} size={14} />
            <Text v="body" style={{ marginTop: 4 }}>
              {target.comment || 'No comment.'}
            </Text>
          </Card>
          <Input
            label="Reason (kept for the team)"
            placeholder="Why is it hidden?"
            value={reason}
            onChangeText={setReason}
            multiline
            maxLength={500}
            error={error ?? undefined}
          />
          <Button title="Hide this review" variant="danger" onPress={apply} loading={busy} disabled={reason.trim().length < 5} />
        </>
      ) : null}
    </Sheet>
  );
}
