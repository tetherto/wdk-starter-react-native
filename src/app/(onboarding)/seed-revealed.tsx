import React, { useState } from 'react';
import { Pressable } from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import { Copy, Check } from 'lucide-react-native';
import { Screen, ScreenHeader, Text, Button, SeedWordGrid } from '@/components';
import { usePendingMnemonic } from '@/state/pendingMnemonic';
import { copyRecoveryPhrase } from '@/wdk/recoveryPhraseClipboard';
import { useTheme } from '@/theme';
import { useResponsive } from '@/theme/responsive';

/**
 * Recovery phrase — revealed. Matches the prototype's `seed-revealed` screen.
 *
 * Reads the mnemonic generated on seed-hidden from the in-memory
 * pendingMnemonic store, never from route params (see that file for why). If
 * there is none, e.g. the screen was opened from a link, it redirects to the
 * index route, which sends the person wherever their wallet state says. Works for
 * BOTH 12 and 24 words unchanged — SeedWordGrid renders whatever length array
 * it's given, so there's no separate branch for word count here; the choice
 * was already made on the previous screen.
 *
 * NOTE: unlike seed-hidden, the prototype does NOT bottom-pin this screen's
 * button — it flows naturally after the copy-to-clipboard link and note. Don't
 * copy the marginTop:'auto' pattern from the previous screen here.
 */
export default function SeedRevealed() {
  const router = useRouter();
  const theme = useTheme();
  const { moderateScale } = useResponsive();
  const mnemonic = usePendingMnemonic((s) => s.mnemonic);
  const [copied, setCopied] = useState(false);

  if (!mnemonic) return <Redirect href="/" />;

  const words = mnemonic.trim().split(/\s+/).filter(Boolean);

  const onCopy = async () => {
    await copyRecoveryPhrase(mnemonic);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const onContinue = () => {
    router.push('/(onboarding)/password?mode=create');
  };

  return (
    <Screen scroll>
      <ScreenHeader backStyle="plain" step="Step 2 of 4" onBack={() => router.back()} />
      <Text variant="h1">Write this down</Text>
      <Text variant="body" color="textSecondary">
        These {words.length} words are the only way to recover your wallet. Save them now.
      </Text>

      <SeedWordGrid words={words} />

      <Pressable
        accessibilityRole="button"
        onPress={onCopy}
        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginVertical: moderateScale(12) }}
      >
        {copied ? (
          <Check size={moderateScale(16)} color={theme.colors.brand} />
        ) : (
          <Copy size={moderateScale(16)} color={theme.colors.brand} />
        )}
        <Text variant="button" color="brand">
          {copied ? 'Copied' : 'Copy to clipboard'}
        </Text>
      </Pressable>

      <Text variant="small" color="textSecondary" center style={{ marginBottom: moderateScale(12) }}>
        Paste the copied phrase somewhere safe, then come back here. It&apos;s cleared from your clipboard after a minute, but only while this app is open.
      </Text>

      <Button label="I have saved my phrase" onPress={onContinue} />
    </Screen>
  );
}
