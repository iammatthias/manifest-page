import { describe, expect, test } from 'bun:test';
import { visualOrder } from '../src/typeset';

const w = (name: string, dir: 'ltr' | 'rtl') => ({ name, dir, mode: 'word' });
const sp = (dir: 'ltr' | 'rtl') => ({ name: '_', dir, mode: 'space' });
const names = (gs: { name: string }[]) => gs.map((g) => g.name).join(' ');

describe('word-level bidi order', () => {
  test('consecutive right-to-left words inside a left-to-right line read right to left as a group', () => {
    const line = [w('A', 'ltr'), sp('ltr'), w('H1', 'rtl'), sp('ltr'), w('H2', 'rtl'), sp('ltr'), w('B', 'ltr')];
    expect(names(visualOrder(line, 'ltr'))).toBe('A _ H2 _ H1 _ B');
  });

  test('left-to-right words inside a right-to-left line keep their own order', () => {
    const line = [w('H1', 'rtl'), sp('rtl'), w('E1', 'ltr'), sp('rtl'), w('E2', 'ltr'), sp('rtl'), w('H2', 'rtl')];
    expect(names(visualOrder(line, 'rtl'))).toBe('H2 _ E1 _ E2 _ H1');
  });

  test('a line in one direction is unchanged, or fully reversed', () => {
    const ltr = [w('a', 'ltr'), sp('ltr'), w('b', 'ltr')];
    expect(names(visualOrder(ltr, 'ltr'))).toBe('a _ b');
    const rtl = [w('a', 'rtl'), sp('rtl'), w('b', 'rtl')];
    expect(names(visualOrder(rtl, 'rtl'))).toBe('b _ a');
  });
});
