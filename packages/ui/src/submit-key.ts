// ⌘↩ (Ctrl+Enter off macOS) anywhere in a dialog presses its main button (`button.primary`), exactly as a click would:
// a disabled button stays unpressed, and one marked data-destructive (Discard, Replace) is never pressed by a key. Plain Enter keeps doing what each dialog does with it.
import { formatShortcut, isMac, parseShortcut } from './commands/shortcut.ts';

const SUBMIT = parseShortcut('mod+enter');
/** the shortcut as the app writes it, for the main button's tooltip and the Keyboard Shortcuts window */
export const SUBMIT_KEYS: string = formatShortcut(SUBMIT);

type KeyPress = Pick<
  KeyboardEvent,
  'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'isComposing' | 'keyCode'
>;

/** is this ⌘↩ (Ctrl+Enter off macOS), and not a key an input method is still composing */
export function isSubmitKey(e: KeyPress, mac = isMac): boolean {
  if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229 || e.altKey || e.shiftKey) return false;
  return mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

/** a dialog's keydown handler calls this first: on ⌘↩ it presses the dialog's main button and says it took the key */
export function pressPrimary(e: KeyboardEvent): boolean {
  if (!isSubmitKey(e)) return false;
  e.preventDefault();
  e.stopPropagation();
  const form = e.currentTarget instanceof Element ? e.currentTarget : null;
  form?.querySelector<HTMLButtonElement>('button.primary:not([data-destructive])')?.click();
  return true;
}
