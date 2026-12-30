import React, { useEffect, useState } from 'react';
import { Platform, View, type TextStyle } from 'react-native';
import { receiptQr, spacedCode } from '../lib/codes';
import { SLOGAN } from '../lib/content';
import { friendly } from '../lib/errors';
import { chooseFolder, print } from '../lib/files';
import { autoSaveReceipt, RECEIPT_NOTE, receiptHtml, receiptLines, STATUS_WORDS } from '../lib/receipt';
import { toast } from '../lib/toast';
import { useSession } from '../state/session';
import type { Receipt } from '../types';
import { Button } from './Button';
import { Barcode, QrCode } from './Codes';
import { Card, Row } from './Layout';
import { Logo } from './Logo';
import { Text } from './Text';

const INK = '#222';
const MONO: TextStyle = { fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace', fontSize: 13, lineHeight: 19, color: INK };
const STRONG: TextStyle = { ...MONO, fontWeight: 'bold' };

/**
 * A receipt drawn like one from a till printer. It saves itself to the phone as soon as it shows.
 * `onBusy` lets a screen with a log-out countdown wait while the person picks a folder.
 */
export function ReceiptView({
  receipt: r,
  onBusy,
  onSaved,
}: {
  receipt: Receipt;
  onBusy?: (busy: boolean) => void;
  /** Told each time this receipt is safely on the phone. */
  onSaved?: (status: Receipt['status']) => void;
}) {
  const [saved, setSaved] = useState<{ app: boolean; folder: boolean } | null>(null);
  // someone shopping inside a shop may be on a shared phone: nothing is saved there, it is emailed
  const visitor = useSession((s) => !!s.profile?.walkin);
  useEffect(() => {
    if (visitor) return;
    let on = true;
    setSaved(null);
    void autoSaveReceipt(r).then((s) => {
      if (!on) return;
      setSaved(s);
      if (s.app) onSaved?.(r.status);
    });
    return () => {
      on = false;
    };
  }, [r.code, r.status, visitor]);

  const toFiles = async () => {
    onBusy?.(true);
    try {
      if (await chooseFolder()) {
        const now = await autoSaveReceipt(r);
        setSaved(now);
        if (now.app) onSaved?.(r.status);
        toast.success('Saved. New receipts will be saved there by themselves.');
      }
    } catch (e) {
      toast.error(friendly(e));
    } finally {
      onBusy?.(false);
    }
  };

  const tone = r.status === 'paid' ? '#0a7d33' : r.status === 'pending' ? '#9a5b00' : '#b00020';
  const d = receiptLines(r);
  const line = (a: string, b: string, style: TextStyle = MONO) => (
    <Row key={a} justify="space-between" align="flex-start" gap={10}>
      <Text style={[style, { flexShrink: 1 }]}>{a}</Text>
      <Text style={style}>{b}</Text>
    </Row>
  );
  const rule = <View style={{ borderTopWidth: 1, borderStyle: 'dashed', borderColor: '#999', marginVertical: 10 }} />;
  const total: TextStyle = { ...STRONG, fontSize: 17, lineHeight: 23 };

  return (
    <View style={{ marginBottom: 12 }}>
      <View style={{ backgroundColor: '#fff', borderRadius: 4, paddingHorizontal: 16, paddingVertical: 20 }} accessibilityLabel="Receipt">
        <View style={{ alignItems: 'center' }}>
          <Logo size={52} onPaper />
          <Text style={[STRONG, { fontSize: 22, lineHeight: 28, letterSpacing: 6, marginLeft: 6 }]}>AXON</Text>
          <Text style={[MONO, { fontSize: 10, lineHeight: 15, letterSpacing: 2, textTransform: 'uppercase' }]}>{SLOGAN}</Text>
        </View>
        {rule}
        <Text center style={[STRONG, { fontSize: 20, lineHeight: 26, letterSpacing: 1, textTransform: 'uppercase' }]}>
          {r.store_name}
        </Text>
        {d.head.map((h) => (
          <Text key={h} center style={MONO}>
            {h}
          </Text>
        ))}
        <Text center style={[STRONG, { color: tone, letterSpacing: 2, marginTop: 8 }]}>
          {STATUS_WORDS[r.status]}
        </Text>
        {rule}
        {d.doc.map(([a, b]) => (
          <Text key={a} style={MONO}>
            {a}: {b}
          </Text>
        ))}
        <Row justify="space-between" wrap>
          <Text style={MONO}>DATE: {d.date}</Text>
          <Text style={MONO}>TIME: {d.time}</Text>
        </Row>
        {rule}
        {d.items.map((i, n) => (
          <View key={n}>{line(i.name, i.amount)}</View>
        ))}
        {rule}
        {d.sums.map(([a, b]) => line(a, b))}
        <View style={{ borderTopWidth: 1, borderColor: '#999', marginVertical: 8 }} />
        {line('TOTAL', d.total, total)}
        {rule}
        {d.pay.map(([a, b]) => line(a, b))}
        {rule}
        <Text center style={MONO}>
          {RECEIPT_NOTE}
        </Text>
        <Barcode value={r.code} />
        <Text center style={MONO}>
          Authentication ID
        </Text>
        <Text center style={[STRONG, { letterSpacing: 2, marginBottom: 8 }]} selectable>
          {spacedCode(r.code)}
        </Text>
        <QrCode value={receiptQr(r.code)} size={160} />
      </View>
      <Card style={{ marginTop: 8, gap: 8 }}>
        <Text v="small">
          {visitor
            ? 'This receipt is emailed to you and is not saved on this phone. Check your spam folder. You need it to check out.'
            : saved === null
            ? 'Saving to your phone.'
            : saved.folder
              ? 'Saved in your phone files.'
              : saved.app
                ? 'Saved inside AXON. To keep it in your phone files too, choose a folder once.'
                : 'Could not save the file. The receipt stays available under your orders.'}
        </Text>
        {!visitor && saved && !saved.folder ? <Button title="Save to my phone files" icon="download" size="sm" onPress={() => void toFiles()} /> : null}
        <Button title="Print" icon="printer" variant="outline" size="sm" onPress={() => void print(receiptHtml(r)).catch(() => undefined)} />
      </Card>
    </View>
  );
}
