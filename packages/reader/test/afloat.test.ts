import { describe, expect, test } from 'bun:test';
import { HIDE_AFTER, SHOW_AFTER, TOP_ZONE, scrolled, type Afloat } from '../src/page/afloat';

const SHOWN: Afloat = { anchor: 0, away: false };
/** The state after scrolling through each position in turn, on a page that scrolls `max` px. */
const through = (positions: number[], max = 3000, from = SHOWN) => positions.reduce((state, y) => scrolled(state, y, max), from);

describe('the floating menu on scroll', () => {
  test('steps away after a real scroll down, and returns after a short scroll up', () => {
    const down = through([100, 200, 400]);
    expect(down.away).toBe(true);
    expect(through([400 - SHOW_AFTER + 1], 3000, down).away).toBe(true);
    expect(through([400 - SHOW_AFTER], 3000, down).away).toBe(false);
  });

  test('shows at the top of the page whatever came before', () => {
    expect(through([600, TOP_ZONE]).away).toBe(false);
    expect(through([600, 590, TOP_ZONE + 1, 0]).away).toBe(false);
  });

  test('ignores jitter: small moves either way change nothing', () => {
    expect(through([300, 300 + HIDE_AFTER - 1, 305, 300 + HIDE_AFTER - 1]).away).toBe(false);
    const away = through([300, 600]);
    expect(through([595, 600, 592, 603, 594], 3000, away).away).toBe(true);
  });

  test('a slow scroll down hides it once the travel adds up', () => {
    expect(through([100, 110, 120, 130, 100 + HIDE_AFTER]).away).toBe(true);
  });

  test('the bounce past either end changes nothing', () => {
    expect(through([-40, -80, 0]).away).toBe(false);
    const atEnd = through([2000, 3000]);
    expect(atEnd.away).toBe(true);
    expect(through([3060, 3000, 3040, 3000], 3000, atEnd).away).toBe(true);
  });

  test('a page that cannot scroll never hides it', () => {
    expect(through([200, 400], 0).away).toBe(false);
    expect(through([200, 400], -20).away).toBe(false);
  });
});
