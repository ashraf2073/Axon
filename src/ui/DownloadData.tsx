import React, { useState } from 'react';
import { View } from 'react-native';
import { downloadMyData } from '../lib/exportData';
import { friendly } from '../lib/errors';
import { toast } from '../lib/toast';
import { Button } from './Button';
import { Text } from './Text';

/** Lets a person keep a copy of everything AXON holds about them, also when the account is closed. */
export function DownloadData() {
  const [busy, setBusy] = useState<'json' | 'pdf' | null>(null);
  const get = async (format: 'json' | 'pdf') => {
    setBusy(format);
    try {
      const where = await downloadMyData(format);
      toast.success(where === 'folder' ? 'Saved to the folder you chose.' : 'Your file is ready.');
    } catch (e) {
      toast.error(friendly(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <View style={{ gap: 8, marginBottom: 12 }}>
      <Text v="h3">Download my data</Text>
      <Text v="small">Your details, orders, messages and business records, saved to your phone. PDF is for reading, JSON is for moving to another system.</Text>
      <Button title="Download as PDF" icon="file-text" variant="outline" loading={busy === 'pdf'} disabled={!!busy} onPress={() => void get('pdf')} />
      <Button title="Download as JSON" icon="download" variant="outline" loading={busy === 'json'} disabled={!!busy} onPress={() => void get('json')} />
    </View>
  );
}
