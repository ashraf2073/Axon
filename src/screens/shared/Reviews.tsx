import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useState } from 'react';
import { View } from 'react-native';
import { storeReviews } from '../../api/reviews';
import { friendly } from '../../lib/errors';
import { formatDate } from '../../lib/format';
import { toast } from '../../lib/toast';
import { useData } from '../../lib/useData';
import type { RootParams } from '../../nav/types';
import { useSession } from '../../state/session';
import { colors } from '../../theme';
import type { StoreReview } from '../../types';
import { Button } from '../../ui/Button';
import { Card, Row } from '../../ui/Layout';
import { Header, Screen } from '../../ui/Screen';
import { StarRow } from '../../ui/Stars';
import { EmptyState, ErrorState, Loading } from '../../ui/States';
import { Text } from '../../ui/Text';

type Props = NativeStackScreenProps<RootParams, 'Reviews'>;

const PAGE = 30;

/** What customers say about a business: the score, how the stars are spread, and the newest reviews. */
export function ReviewsScreen({ route }: Props) {
  const { storeId, storeName } = route.params;
  const fmt = useSession((s) => s.profile?.date_format) ?? 'DD/MM/YYYY';
  const q = useData(() => storeReviews(storeId, null, PAGE), [storeId]);
  const [more, setMore] = useState<StoreReview[]>([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const data = q.data;
  const all = data ? [...data.reviews, ...more] : [];
  const canMore = !done && data && data.reviews.length >= PAGE && (more.length === 0 || more.length % PAGE === 0);

  const loadMore = async () => {
    const last = all[all.length - 1];
    if (!last) return;
    setBusy(true);
    try {
      const next = await storeReviews(storeId, last.created_at, PAGE);
      setMore((m) => [...m, ...next.reviews]);
      if (next.reviews.length < PAGE) setDone(true);
    } catch (e) {
      toast.error(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen onRefresh={() => { setMore([]); setDone(false); q.refresh(); }} refreshing={q.refreshing}>
      <Header title="Reviews" subtitle={storeName} />
      {q.loading && !data ? (
        <Loading label="Loading reviews" />
      ) : q.error && !data ? (
        <ErrorState message={q.error} onRetry={q.reload} />
      ) : data ? (
        data.rating_count === 0 ? (
          <EmptyState icon="star" title="No reviews yet" body="Customers can rate a business after they shop. Their stars and words show here." />
        ) : (
          <>
            <Card style={{ marginBottom: 14 }}>
              <Row gap={16} align="center">
                <View style={{ alignItems: 'center', minWidth: 84 }}>
                  <Text v="num" accessibilityLabel={`Average ${Number(data.rating_avg).toFixed(1)} out of 5`}>
                    {Number(data.rating_avg).toFixed(1)}
                  </Text>
                  <StarRow value={Number(data.rating_avg)} size={16} />
                  <Text v="tiny" style={{ marginTop: 2 }}>
                    {data.rating_count} {data.rating_count === 1 ? 'customer' : 'customers'}
                  </Text>
                </View>
                <View style={{ flex: 1 }}>
                  {(['5', '4', '3', '2', '1'] as const).map((k) => {
                    const n = data.stars[k] ?? 0;
                    const pct = data.rating_count ? (n / data.rating_count) * 100 : 0;
                    return (
                      <Row key={k} gap={6} style={{ marginBottom: 3 }}>
                        <Text v="tiny" style={{ width: 10 }}>
                          {k}
                        </Text>
                        <View style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: colors.border2 }}>
                          <View style={{ width: `${pct}%`, height: 6, borderRadius: 3, backgroundColor: colors.amber }} />
                        </View>
                        <Text v="tiny" style={{ width: 22, textAlign: 'right' }}>
                          {n}
                        </Text>
                      </Row>
                    );
                  })}
                </View>
              </Row>
            </Card>
            {all.map((r) => (
              <Card key={r.id} style={{ marginBottom: 8 }}>
                <Row justify="space-between" style={{ marginBottom: 4 }}>
                  <Row gap={8}>
                    <Text v="bodyMed">{r.name}</Text>
                    <StarRow value={r.rating} size={14} />
                  </Row>
                  <Text v="tiny">{formatDate(r.created_at, fmt)}</Text>
                </Row>
                {r.comment ? <Text v="body">{r.comment}</Text> : <Text v="small">No comment.</Text>}
              </Card>
            ))}
            {canMore ? <Button title="Show older reviews" variant="outline" onPress={loadMore} loading={busy} /> : null}
          </>
        )
      ) : null}
    </Screen>
  );
}
