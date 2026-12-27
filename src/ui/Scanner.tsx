import { useIsFocused } from '@react-navigation/native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import React, { useRef, useState } from 'react';
import { Linking, View } from 'react-native';
import { colors, radius } from '../theme';
import { Button } from './Button';
import { Input } from './Input';
import { Text } from './Text';

/** How long a code must be out of view before the camera counts it again, in milliseconds. */
export const scanTiming = { gapMs: 1500 };

/**
 * The camera reading barcodes and QR codes, with a box to type the code when the camera cannot.
 * Holding the phone over one item counts it once; take it away and show it again to count another.
 */
export function Scanner({ onCode, label = 'Type the code' }: { onCode: (code: string) => void; label?: string }) {
  const [permission, ask] = useCameraPermissions();
  // only the screen in front may hold the camera: one left open behind another keeps scanning, and blocks the next one
  const focused = useIsFocused();
  const blocked = permission?.canAskAgain === false;
  const [typed, setTyped] = useState('');
  const seen = useRef<Record<string, number>>({});

  const scanned = ({ data }: { data: string }) => {
    const now = Date.now();
    const fresh = now - (seen.current[data] ?? 0) > scanTiming.gapMs;
    seen.current[data] = now;
    if (fresh) onCode(data);
  };
  const submit = () => {
    const c = typed.trim();
    if (!c) return;
    setTyped('');
    onCode(c);
  };

  return (
    <View>
      {permission?.granted ? (
        !focused ? null : <View style={{ height: 240, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: '#000', marginBottom: 10 }}>
          <CameraView
            style={{ flex: 1 }}
            facing="back"
            barcodeScannerSettings={{
              barcodeTypes: ['qr', 'code128', 'ean13', 'ean8', 'upc_a', 'upc_e', 'code39', 'code93', 'itf14', 'codabar', 'datamatrix', 'pdf417'],
            }}
            onBarcodeScanned={scanned}
          />
        </View>
      ) : (
        <View style={{ marginBottom: 10, gap: 8 }}>
          <Text v="body" color={colors.text}>
            AXON needs the camera to scan. You can also type the code.
          </Text>
          <Button
            title={blocked ? 'Open phone settings' : 'Allow the camera'}
            icon="camera"
            onPress={() => void (blocked ? Linking.openSettings() : ask())}
          />
        </View>
      )}
      <Input label={label} value={typed} onChangeText={setTyped} autoCapitalize="none" onSubmitEditing={submit} returnKeyType="done" containerStyle={{ marginBottom: 8 }} />
      <Button title="Use typed code" variant="outline" size="sm" onPress={submit} disabled={!typed.trim()} />
    </View>
  );
}
