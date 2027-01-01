import { AppState, Platform } from 'react-native';
import * as Clipboard from 'expo-clipboard';

const CLEAR_AFTER_MS = 60_000;
// Android refuses reads while the phone counts as locked, which can still be
// the case just after it's unlocked.
const WAIT_ON_RETURN_MS = Platform.OS === 'android' ? 1_000 : 0;

let cancelPendingClear: (() => void) | undefined;

/**
 * Copies the recovery phrase, and clears it from the clipboard a minute later
 * unless something else has been copied since.
 *
 * Not an effect in seed-revealed: by then the person has usually left that
 * screen, and often the app, to paste the phrase into a password manager.
 *
 * The timer only runs while the clipboard can be read, and restarts with the
 * time left when the person comes back. A read at any other moment returns ''
 * instead of throwing, which looks just like an empty clipboard. On Android
 * only the app with window focus can read it, and AppState already says
 * 'active' before the window has focus, so 'change' is too early there.
 */
export async function copyRecoveryPhrase(phrase: string): Promise<void> {
  await Clipboard.setStringAsync(phrase);
  cancelPendingClear?.();

  const clearAt = Date.now() + CLEAR_AFTER_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // On Android '' can mean the read was refused, so it gets a second try the next
  // time the window has focus. iOS gets one, as reading can ask for permission.
  let retryIfEmpty = Platform.OS === 'android';

  const pause = () => clearTimeout(timer);
  const resume = () => {
    pause();
    timer = setTimeout(clear, Math.max(WAIT_ON_RETURN_MS, clearAt - Date.now()));
  };
  const clear = async () => {
    if (!retryIfEmpty) cancel();
    const copied = await Clipboard.getStringAsync();
    if (copied === '' && retryIfEmpty) {
      retryIfEmpty = false;
      return;
    }
    cancel();
    if (copied === phrase) await Clipboard.setStringAsync('');
  };

  const subscriptions =
    Platform.OS === 'android'
      ? [AppState.addEventListener('blur', pause), AppState.addEventListener('focus', resume)]
      : [AppState.addEventListener('change', (state) => (state === 'active' ? resume() : pause()))];

  const cancel = () => {
    pause();
    subscriptions.forEach((subscription) => subscription.remove());
    if (cancelPendingClear === cancel) cancelPendingClear = undefined;
  };

  cancelPendingClear = cancel;
  resume();
}
