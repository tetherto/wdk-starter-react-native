import { useEffect } from 'react';
import { Stack } from 'expo-router';
import { usePendingMnemonic } from '@/state/pendingMnemonic';
import { usePendingImport } from '@/state/pendingImport';

export default function OnboardingLayout() {
  const clearPendingMnemonic = usePendingMnemonic((s) => s.clear);
  const clearPendingImport = usePendingImport((s) => s.clear);

  // The generated phrase and the import record live only as long as
  // onboarding does (see state/pendingMnemonic.ts, state/pendingImport.ts).
  useEffect(() => clearPendingMnemonic, [clearPendingMnemonic]);
  useEffect(() => clearPendingImport, [clearPendingImport]);

  return <Stack screenOptions={{ headerShown: false }} />;
}
