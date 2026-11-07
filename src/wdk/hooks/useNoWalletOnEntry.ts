import { useState } from 'react';
import { usePendingImport } from '@/state/pendingImport';
import { useWdkSession, type AppSessionStatus } from './useWdkSession';

export type NoWalletEntry = 'checking' | 'allowed' | 'finishImport' | 'blocked';

/**
 * For the onboarding screens that start a wallet flow (welcome, seed-hidden,
 * import): were they opened with no wallet on the device? They can be opened
 * by a `wdkstarterreactnative://` link, not only through index.tsx. With a
 * locked wallet already there, finishing either flow would replace it:
 * importWallet() deletes a wallet that "already exists" and restores again.
 *
 * Decides ONCE, from the first status that isn't 'loading', and keeps that
 * answer for the life of the screen. A check on every render would race the
 * flow itself: import.tsx restores the wallet on its own screen, so status
 * turns 'unlocked' before it pushes the password screen, and a re-check
 * would redirect it away mid-push.
 *
 *   'checking'     -> status is still 'loading'; render a loading view
 *   'allowed'      -> status was 'noWallet'
 *   'finishImport' -> status is 'unlocked' because this onboarding just
 *                     committed the wallet (state/pendingImport.ts): an
 *                     import, or a create whose app password failed to save.
 *                     The person left the password step, maybe before a
 *                     password was set. Send them on to password?mode=import,
 *                     which sets one without committing a wallet. Plain "/"
 *                     would open the wallet with no app password, and the
 *                     next unlock would then always fail.
 *   'blocked'      -> anything else; redirect to "/", which routes by status
 *
 * "Opens" means a new screen. A stack screen that was already open when the
 * wallet was committed, then shown again with Back, keeps its first answer
 * ('allowed'). Its flow then fails at the wallet commit, because WDK won't
 * restore over an unlocked wallet. welcome's buttons open new screens, and
 * those do decide.
 *
 * password.tsx and the cloud-* screens don't use this: they run after the
 * wallet is committed, so 'unlocked' is the normal status there.
 */
export function useNoWalletOnEntry(): NoWalletEntry {
  const { status } = useWdkSession();
  const imported = usePendingImport((s) => s.imported);
  const [entry, setEntry] = useState(() => decide(status, imported));

  // Opened while WDK was still starting up: settle on the first real status.
  // Setting state during render is React's pattern for state derived from a
  // changing value; it runs at most once here, since 'checking' never comes
  // back.
  if (entry === 'checking' && status !== 'loading') {
    setEntry(decide(status, imported));
  }

  return entry;
}

function decide(status: AppSessionStatus, imported: boolean): NoWalletEntry {
  if (status === 'loading') return 'checking';
  if (status === 'noWallet') return 'allowed';
  return status === 'unlocked' && imported ? 'finishImport' : 'blocked';
}
