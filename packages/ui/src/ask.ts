// Questions put to the user in the window (the desktop app has no window.prompt): a line of text, yes or no, or one of a few
// choices. The Ask component shows the one pending.
import { signal } from '@preact/signals';
import type { Signal } from '@preact/signals';

/** the answer of a choice's second button */
export const OTHER: unique symbol = Symbol('other');

/** an answer: the text entered ('' for yes), OTHER for a choice's second button, or null when cancelled */
export type Answer = string | typeof OTHER | null;

/** the question showing: its text, the text field's value (null for yes/no), its buttons, and what hears the answer */
export interface Question {
  text: string;
  value: string | null;
  yes: string;
  other?: string;
  /** the main answer deletes, discards or writes over something: ⌘↩ never presses it */
  destructive?: boolean;
  resolve: (v: Answer) => void;
}

/** the question showing, or null */
export const asking: Signal<Question | null> = signal(null);

/** questions put while another was showing, first first: each shows once the one before it is answered, so a question
 * that comes up meanwhile (a save's conflict while Open asks about unsaved changes) never replaces one still waiting */
const waiting: Question[] = [];

function put(question: Question): void {
  if (asking.value) waiting.push(question);
  else asking.value = question;
}

/** resolves to the text entered, or null when cancelled */
export const askText = (text: string, value = '', yes = 'OK'): Promise<string | null> =>
  new Promise((resolve) => {
    put({ text, value, yes, resolve: (v) => resolve(typeof v === 'symbol' ? null : v) });
  });

export const askYes = (text: string, yes = 'OK', destructive = false): Promise<boolean> =>
  new Promise((resolve) => {
    put({ text, value: null, yes, destructive, resolve: (v) => resolve(v !== null) });
  });

/**
 * A question with a second answer beside Cancel, as macOS asks before changes go: Save, Don't Save, Cancel.
 * Resolves to which was picked, or null when cancelled.
 */
export const askChoice = (text: string, yes: string, other: string): Promise<'yes' | 'other' | null> =>
  new Promise((resolve) => {
    put({
      text,
      value: null,
      yes,
      other,
      resolve: (v) => resolve(v === null ? null : v === OTHER ? 'other' : 'yes'),
    });
  });

/** answers the question showing: its text, '' for yes, OTHER for a choice's second button, or null to cancel; the
 * next question waiting shows */
export function answer(v: Answer): void {
  const a = asking.value;
  asking.value = waiting.shift() ?? null;
  a?.resolve(v);
}
