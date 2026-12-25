import React, { useState } from 'react';
import { View } from 'react-native';
import { skipReview, submitReview } from '../api/reviews';
import { friendly } from '../lib/errors';
import { toast } from '../lib/toast';
import { colors } from '../theme';
import { Button } from './Button';
import { Input } from './Input';
import { StarPicker } from './Stars';
import { Text } from './Text';

const WORDS = ['', 'Poor', 'Not good', 'Okay', 'Good', 'Excellent'];

/**
 * Stars and a few optional words for one order. Used in the sheet that asks after shopping, on the
 * "Submitted" screen for people in a shop, and to change a rating later.
 */
export function RateForm({
  orderId,
  storeName,
  initial,
  canSkip = true,
  onTouch,
  onDone,
}: {
  orderId: string;
  storeName: string;
  initial?: { rating: number; comment: string } | null;
  canSkip?: boolean;
  /** the person started rating (so a countdown can wait) */
  onTouch?: () => void;
  /** sent, or put off */
  onDone: (result: 'sent' | 'skipped', rating?: number) => void;
}) {
  const [rating, setRating] = useState(initial?.rating ?? 0);
  const [comment, setComment] = useState(initial?.comment ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    setError(null);
    setBusy(true);
    try {
      await submitReview(orderId, rating, comment.trim());
      toast.success('Thank you for rating ' + storeName + '.');
      onDone('sent', rating);
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  const skip = async () => {
    setBusy(true);
    try {
      await skipReview(orderId);
    } catch {
      // not important: the prompt may come back once
    } finally {
      setBusy(false);
      onDone('skipped');
    }
  };

  return (
    <View>
      <StarPicker
        value={rating}
        onChange={(n) => {
          setRating(n);
          onTouch?.();
        }}
      />
      <Text v="label" center style={{ marginTop: 6, marginBottom: 10, minHeight: 18 }} color={rating ? colors.amber : colors.muted}>
        {rating ? WORDS[rating] : 'Tap a star'}
      </Text>
      <Input
        label="Say more (optional)"
        placeholder="What was it like?"
        value={comment}
        onChangeText={(t) => {
          setComment(t);
          onTouch?.();
        }}
        multiline
        maxLength={500}
        error={error ?? undefined}
      />
      <Button title="Send my rating" icon="star" onPress={send} loading={busy} disabled={rating < 1} />
      {canSkip ? <Button title="Not now" variant="ghost" onPress={skip} disabled={busy} /> : null}
    </View>
  );
}
