import React from 'react';
import { Sheet } from './Sheet';
import { RateForm } from './RateForm';

export interface RateTarget {
  order_id: string;
  store_name: string;
  order_code?: string;
}

/** The sheet that asks "How was this business?" after shopping, or shows an earlier rating to change. */
export function RateSheet({
  target,
  initial,
  canSkip,
  onClose,
  onDone,
}: {
  target: RateTarget | null;
  initial?: { rating: number; comment: string } | null;
  canSkip?: boolean;
  onClose: () => void;
  onDone: (result: 'sent' | 'skipped', rating?: number) => void;
}) {
  return (
    <Sheet visible={!!target} onClose={onClose} title={target ? (initial ? `Your rating of ${target.store_name}` : `How was ${target.store_name}?`) : ''}>
      {target ? (
        <RateForm
          key={target.order_id}
          orderId={target.order_id}
          storeName={target.store_name}
          initial={initial}
          canSkip={canSkip ?? !initial}
          onDone={onDone}
        />
      ) : null}
    </Sheet>
  );
}
