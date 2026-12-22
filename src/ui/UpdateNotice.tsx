import React from 'react';
import { Linking, Modal, StyleSheet, View } from 'react-native';
import { useUpdate } from '../state/update';
import { colors, radius, themed, tint } from '../theme';
import { Button } from './Button';
import { Glass } from './Glass';
import { Icon } from './Icon';
import { Text } from './Text';

/**
 * Tells everyone a newer AXON is ready. "Update now" opens the APK link; Android downloads it and
 * installs it over the app they have, so nothing is lost. Nothing is shown when there is no update.
 */
export function UpdateNotice() {
  const available = useUpdate((s) => s.available);
  const later = useUpdate((s) => s.later);
  if (!available) return null;
  return (
    <Modal transparent animationType="fade" onRequestClose={() => void later()} statusBarTranslucent>
      <View style={styles.scrim}>
        <Glass radius={radius.xl + 6} style={styles.card}>
          <View style={{ padding: 22 }}>
            <View style={styles.icon}>
              <Icon name="download-cloud" size={24} color={colors.blueLight} />
            </View>
            <Text v="h2" style={{ marginTop: 14 }}>
              A new AXON is ready
            </Text>
            <Text v="body" style={{ marginTop: 8 }}>
              {available.version ? `Version ${available.version} is out. ` : ''}Tap Update now, open the file when it has
              downloaded and tap Install. It goes over the app you have, and your data stays. You do not need to remove
              the old one first.
            </Text>
            {available.notes ? (
              <Text v="small" style={{ marginTop: 10 }}>
                {available.notes}
              </Text>
            ) : null}
            <View style={{ marginTop: 18, gap: 10 }}>
              <Button
                title="Update now"
                onPress={() => {
                  void Linking.openURL(available.apkUrl);
                  void later();
                }}
              />
              <Button title="Later" variant="ghost" onPress={() => void later()} />
            </View>
          </View>
        </Glass>
      </View>
    </Modal>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', padding: 22 },
    card: { width: '100%' },
    icon: {
      width: 48,
      height: 48,
      borderRadius: 24,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: tint(colors.blueLight, 0.16),
    },
  }),
);
