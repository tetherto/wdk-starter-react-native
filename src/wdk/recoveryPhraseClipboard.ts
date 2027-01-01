import { AppState, Platform } from 'react-native';
import * as Clipboard from 'expo-clipboard';

const CLEAR_AFTER_MS = 60_000;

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

  const pause = () => clearTimeout(timer);
  const resume = () => {
    pause();
    timer = setTimeout(clear, Math.max(0, clearAt - Date.now()));
  };
  const clear = async () => {
    cancel();
    if ((await Clipboard.getStringAsync()) === phrase) {
      await Clipboard.setStringAsync('');
    }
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
