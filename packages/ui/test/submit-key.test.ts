import { test } from 'vitest';
import assert from 'node:assert/strict';
import { isSubmitKey } from '../src/submit-key.ts';

const key = (over: Partial<Parameters<typeof isSubmitKey>[0]> = {}) => ({
  key: 'Enter',
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  isComposing: false,
  keyCode: 13,
  ...over,
});

test('⌘↩ on macOS and Ctrl+Enter elsewhere press a dialog’s main button; plain Enter and the other pairing don’t', () => {
  assert.equal(isSubmitKey(key({ metaKey: true }), true), true);
  assert.equal(isSubmitKey(key({ ctrlKey: true }), false), true);
  assert.equal(isSubmitKey(key(), true), false);
  assert.equal(isSubmitKey(key({ ctrlKey: true }), true), false);
  assert.equal(isSubmitKey(key({ metaKey: true }), false), false);
  assert.equal(isSubmitKey(key({ metaKey: true, shiftKey: true }), true), false);
  assert.equal(isSubmitKey(key({ key: 'a', metaKey: true }), true), false);
});

test('a key an input method is still composing never submits', () => {
  assert.equal(isSubmitKey(key({ metaKey: true, isComposing: true }), true), false);
  assert.equal(isSubmitKey(key({ ctrlKey: true, keyCode: 229 }), false), false);
});
