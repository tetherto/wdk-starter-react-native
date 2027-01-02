import React, { useCallback, useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { Flashlight, FlashlightOff, X } from 'lucide-react-native';
import { validateBitcoinAddress, validateEVMAddress } from '@tetherto/wdk-utils';
import { Button, Screen, ScreenHeader, Text } from '@/components';
import { useTheme } from '@/theme';
import { useResponsive } from '@/theme/responsive';
import { useLockSuppression } from '@/state/lockSuppression';
import { useScanResult } from '@/state/scanResult';
import { parseScanPayload, type UnsupportedReason } from '@/wdk/scan/parse';
import { resolveScan } from '@/wdk/scan/resolve';
import { SCAN_ASSETS } from '@/wdk/scan/assets';

/** How long an unusable code's message stays up before scanning resumes. */
const ERROR_PAUSE_MS = 2000;

const UNSUPPORTED_MESSAGES: Record<UnsupportedReason, string> = {
  empty: 'That QR code is empty.',
  'not-a-payment': "That QR code isn't an address, a payment request or a WalletConnect link.",
  'ens-name': "Names like name.eth aren't supported yet. Ask for the address instead.",
  'unsupported-function': 'That payment request asks for something other than a transfer.',
  'required-parameter': 'That Bitcoin payment request needs a feature this wallet doesn’t support.',
  malformed: 'That payment request is incomplete or malformed.',
};

/**
 * Scan — a full-screen camera that reads one QR code and acts on it.
 *
 * Opened two ways:
 * - From Home, with no params: a WalletConnect link opens the pairing
 *   screen; an address or payment request opens Send for the asset it
 *   matches (or the token picker, when an EVM address could be any of them).
 * - From an asset's send screen, with `assetId`: only a code payable with
 *   that asset is accepted, and the result goes back to that screen through
 *   useScanResult.
 *
 * What the code says is parsed by wdk/scan/parse.ts and matched to the
 * wallet's assets by wdk/scan/resolve.ts; both are pure and unit-tested.
 * Addresses are checked here with the same @tetherto/wdk-utils validators as
 * the send screen, so a scan never fills in an address the send screen
 * would reject.
 */
export default function Scan() {
  const router = useRouter();
  const theme = useTheme();
  const { moderateScale } = useResponsive();
  const { assetId } = useLocalSearchParams<{ assetId?: string }>();
  const isFocused = useIsFocused();
  const [permission, requestPermission] = useCameraPermissions();
  const { suppress, release } = useLockSuppression();

  // On Android the system permission dialog pauses our Activity, which
  // AutoLockOnBackground can't tell apart from leaving the app: without
  // this, allowing the camera locked the wallet. Same handoff as Google
  // Sign-In in cloud-provider.tsx.
  const askForCamera = useCallback(async () => {
    suppress();
    try {
      await requestPermission();
    } finally {
      release();
    }
  }, [requestPermission, suppress, release]);
  const [torch, setTorch] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A scanner fires many times a second while a code is in view. `handled`
  // stops a second navigation once one code has been acted on; `paused`
  // holds off while an error is showing, so it isn't instantly replaced.
  const handled = useRef(false);
  const paused = useRef(false);

  const showError = useCallback((message: string) => {
    setError(message);
    paused.current = true;
    setTimeout(() => {
      paused.current = false;
    }, ERROR_PAUSE_MS);
  }, []);

  const onScanned = useCallback(
    ({ data }: BarcodeScanningResult) => {
      if (handled.current || paused.current) return;

      const payload = parseScanPayload(data);

      if (payload.kind === 'unsupported') return showError(UNSUPPORTED_MESSAGES[payload.reason]);

      if (payload.kind === 'walletconnect') {
        if (assetId) return showError('That is a WalletConnect link, not an address to send to.');
        handled.current = true;
        router.replace({ pathname: '/walletconnect', params: { uri: payload.uri } });
        return;
      }

      const valid =
        payload.kind === 'bitcoin'
          ? validateBitcoinAddress(payload.address).success
          : validateEVMAddress(payload.address).success;
      if (!valid) return showError('That doesn’t look like a valid address.');

      const resolved = resolveScan(payload, SCAN_ASSETS, assetId);
      if (!resolved.ok) return showError(resolved.message);

      handled.current = true;
      const { recipient, amount } = resolved;

      if (assetId) {
        useScanResult.getState().set({ assetId, recipient, amount });
        router.back();
      } else if (resolved.assetIds.length === 1) {
        router.replace({
          pathname: '/send/amount',
          params: { tokenId: resolved.assetIds[0], recipient, ...(amount ? { amount } : {}) },
        });
      } else {
        router.replace({ pathname: '/send', params: { recipient, assetIds: resolved.assetIds.join(',') } });
      }
    },
    [assetId, router, showError],
  );

  if (!permission) return <Screen>{null}</Screen>;

  if (!permission.granted) {
    return (
      <Screen>
        <ScreenHeader title="Scan" onBack={() => router.back()} />
        <Text variant="tokenName">Camera access needed</Text>
        <Text variant="body" color="textSecondary" style={{ marginTop: 6, marginBottom: 12 }}>
          The camera is only used to read QR codes. Nothing is recorded or stored.
        </Text>
        {permission.canAskAgain ? (
          <Button label="Allow camera" onPress={askForCamera} />
        ) : (
          <>
            <Text variant="small" color="textSecondary">
              Camera access was turned off for this app. Turn it on in Settings to scan.
            </Text>
            <Button label="Open Settings" onPress={() => Linking.openSettings()} />
          </>
        )}
      </Screen>
    );
  }

  const frame = moderateScale(240);
  const iconButton = {
    width: moderateScale(44),
    height: moderateScale(44),
    borderRadius: moderateScale(22),
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  };

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        // Off when another screen is on top, so the camera isn't left running.
        active={isFocused}
        enableTorch={torch}
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={onScanned}
      />

      {/* Not <Screen>: it paints an opaque background over the camera. */}
      <StatusBar style="light" />
      <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1 }}>
        <View style={{ flex: 1, padding: theme.layout.screenPaddingH }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={() => router.back()} style={iconButton}>
              <X size={moderateScale(22)} color="#fff" />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={torch ? 'Turn off flashlight' : 'Turn on flashlight'}
              onPress={() => setTorch((on) => !on)}
              style={iconButton}
            >
              {torch ? (
                <FlashlightOff size={moderateScale(22)} color="#fff" />
              ) : (
                <Flashlight size={moderateScale(22)} color="#fff" />
              )}
            </Pressable>
          </View>

          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <View
              style={{
                width: frame,
                height: frame,
                borderRadius: theme.radii.md,
                borderWidth: 3,
                borderColor: error ? theme.colors.error : '#fff',
              }}
            />
            <Text variant="body" style={{ color: '#fff', marginTop: 18, textAlign: 'center' }}>
              {assetId ? 'Scan the address to send to' : 'Scan an address, payment request or WalletConnect code'}
            </Text>
          </View>

          <View style={{ minHeight: moderateScale(64), justifyContent: 'flex-end' }}>
            {error && (
              <View
                accessibilityLiveRegion="polite"
                style={{ backgroundColor: 'rgba(0,0,0,0.7)', borderRadius: theme.radii.md, padding: 12 }}
              >
                <Text variant="small" style={{ color: '#fff', textAlign: 'center' }}>
                  {error}
                </Text>
              </View>
            )}
          </View>
        </View>
      </SafeAreaView>
    </View>
  );
}
