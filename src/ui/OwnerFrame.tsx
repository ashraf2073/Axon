import React from 'react';
import { View } from 'react-native';
import { colors } from '../theme';
import { OfflineBar } from './OfflineBar';
import { Screen } from './Screen';
import { SideTab } from './SideTab';

/** Every business tab screen sits inside this: the content, with the glass side tab resting on the left edge. */
export function OwnerFrame({
  children,
  onRefresh,
  refreshing,
  scroll = true,
}: {
  children: React.ReactNode;
  onRefresh?: () => void;
  refreshing?: boolean;
  scroll?: boolean;
}) {
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Screen scroll={scroll} bottom={false} topExtra={8} onRefresh={onRefresh} refreshing={refreshing}>
        {children}
      </Screen>
      <OfflineBar />
      <SideTab />
    </View>
  );
}
