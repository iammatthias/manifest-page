// DESIGN 32.20, "What the person sees", as the rules wrong-key.ts and platform.ts hold: what each
// verdict offers, and when a fast failure is taken for the browser's refusal of a write's size.
import { describe, expect, test } from 'bun:test';
import { judge, type Judged } from '../../apps/web/src/studio/pin';
import { refusedWholeForItsWrite } from '../../apps/web/src/studio/platform';
import { replaceOffered, stoppedLine, WRONG_KEY_TEXT, wrongKeyOf } from '../../apps/web/src/studio/wrong-key';

const mine = new Uint8Array(16).fill(1);
const other = new Uint8Array(16).fill(2);
const of = (judged: Judged, holds = true) => wrongKeyOf(judged, { holds, unread: null });

describe('the wrong-key screens offer nothing that erases in one tap', () => {
  test('key-changed and other-key lead with Back up and Add a new passkey, and never offer Replace', () => {
    const changed = judge({ mine, pin: { check: other, provisional: false }, attachment: 'platform', opened: 'ok' });
    expect(changed.verdict).toBe('key-changed');
    expect(of(changed)).toEqual({ line: WRONG_KEY_TEXT.keyChanged, safe: true, offers: ['back-up', 'add-passkey'] });
    expect(replaceOffered(changed)).toBe(false);
    const foreign = judge({ mine, pin: null, attachment: 'platform', opened: 'value-key' });
    expect(foreign.verdict).toBe('other-key');
    expect(of(foreign)).toEqual({ line: WRONG_KEY_TEXT.otherKey, safe: true, offers: ['back-up', 'add-passkey'] });
    // A browser that holds nothing is told where to go, and is not told that nothing is lost.
    expect(of(foreign, false)).toEqual({ line: WRONG_KEY_TEXT.otherKeyNothing, safe: false, offers: [] });
    expect(replaceOffered(foreign)).toBe(false);
  });

  test('"Replace anyway" exists only under a confirmed pin over another key\'s check, as its own step', () => {
    const warned = judge({ mine, pin: { check: mine, provisional: false }, attachment: 'platform', opened: 'value-key' });
    expect(of(warned)?.offers).toEqual(['back-up', 'replace-anyway']);
    expect(replaceOffered(warned)).toBe(false);
    const provisional = judge({ mine, pin: { check: mine, provisional: true }, attachment: 'platform', opened: 'value-key' });
    expect(of(provisional)?.offers.includes('replace-anyway')).toBe(false);
  });

  test('a browser that holds nothing is never offered Replace, and with no verdict in this tab none is offered', () => {
    expect(replaceOffered(judge({ mine, pin: { check: mine, provisional: false }, attachment: 'platform', opened: 'value-mac', holds: false }))).toBe(false);
    expect(replaceOffered(judge({ mine, pin: { check: mine, provisional: false }, attachment: 'platform', opened: 'value-mac', holds: true }))).toBe(true);
    expect(replaceOffered(null)).toBe(false);
  });

  test('no-key offers Back up; an empty passkey reached through another device offers nothing; an act stops with the line', () => {
    const none = judge({ mine: null, pin: null, attachment: 'platform', opened: 'empty' });
    expect(of(none)).toEqual({ line: WRONG_KEY_TEXT.noKey, safe: true, offers: ['back-up'] });
    expect(stoppedLine(none)).toBe(WRONG_KEY_TEXT.noKey);
    const through = judge({ mine, pin: null, attachment: 'cross-platform', opened: 'empty' });
    expect(of(through)).toEqual({ line: WRONG_KEY_TEXT.throughAnother, safe: true, offers: [] });
    expect(of(judge({ mine, pin: null, attachment: 'platform', opened: 'ok' }))).toBeNull();
  });
});

describe('the words of the wrong-key screens', () => {
  test('an older format read by a browser that holds nothing says what is wrong before where to go', () => {
    const older = judge({ mine, pin: null, attachment: 'platform', opened: 'value-format', holds: false });
    expect(wrongKeyOf(older, { holds: false, unread: 'older-format' })).toEqual({ line: WRONG_KEY_TEXT.olderNothingHeld, safe: false, offers: [] });
    expect(WRONG_KEY_TEXT.olderNothingHeld.startsWith('An older Studio saved to this passkey.')).toBe(true);
  });

  test('no line uses an engine word (style.md), and each is at most two sentences', () => {
    for (const line of Object.values(WRONG_KEY_TEXT)) {
      expect(line).not.toMatch(/key check|\bpin\b|\bPRF\b|\btag\b|envelope|vouched|\bhead\b|\bvalue\b|please|sorry/i);
      expect(line.split(/(?<=\.)\s/).length).toBeLessThanOrEqual(2);
    }
  });
});

describe('a get() refused whole for its write is told by time, focus and size, never by the error\'s name', () => {
  const at = { error: new DOMException('x', 'NotAllowedError'), elapsedMs: 2, focused: true, bytes: 4096, largestWritten: 1500 };
  test('fast, focused, and larger than 2 KB and than any value seen: refused whole', () => expect(refusedWholeForItsWrite(at)).toBe(true));
  test('a person had time to answer a sheet: a cancel', () => expect(refusedWholeForItsWrite({ ...at, elapsedMs: 900 })).toBe(false));
  test('the page had no focus: an engine refusing an unfocused document', () => expect(refusedWholeForItsWrite({ ...at, focused: false })).toBe(false));
  test('no larger than a value already written, or than 2 KB: not its size', () => {
    expect(refusedWholeForItsWrite({ ...at, largestWritten: 5000 })).toBe(false);
    expect(refusedWholeForItsWrite({ ...at, bytes: 2000, largestWritten: 0 })).toBe(false);
  });
});
