// A clip's length follows its notes: it grows to hold a note past its end and shrinks back with them, unless it was
// made longer on purpose (PRD §5.15).
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { fitBeats, refitBeats } from '@chordinal/daw';
import type { Clip, Note } from '@chordinal/daw';

const four = [{ beat: 0, sig: '4/4' }];
const note = (beat: number, beats = 1): Note => ({ beat, beats, key: 60, vel: 90 });
const clip = (beats: number, notes: Note[]): Clip => ({ id: 'c', start: 8, beats, notes });

test('the fit is whole bars to the last note, at least one', () => {
  assert.equal(fitBeats(four, 8, []), 4);
  assert.equal(fitBeats(four, 8, [note(3)]), 4);
  assert.equal(fitBeats(four, 8, [note(3, 1.5)]), 8);
  assert.equal(fitBeats([{ beat: 0, sig: '3/4' }], 0, [note(4)]), 6, 'bars of the meter');
});

test('a clip grows to hold a note past its end', () => {
  assert.equal(refitBeats(four, clip(4, [note(0)]), [note(0), note(5)]), 8);
});

test('a clip as long as its notes shrinks with them; one made longer stays', () => {
  assert.equal(refitBeats(four, clip(8, [note(0), note(5)]), [note(0)]), 4);
  assert.equal(refitBeats(four, clip(16, [note(0), note(5)]), [note(0)]), 16);
  assert.equal(refitBeats(four, clip(16, [note(0)]), [note(0), note(1)]), 16);
});
