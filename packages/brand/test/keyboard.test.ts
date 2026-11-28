// Where the floating parts go when an on-screen keyboard opens. The numbers come from the owner's
// recording of Studio on an iPhone (2026-11-23): a 390 by 844 layout viewport, a keyboard and form bar
// 336 px tall, and a visual viewport that iOS pans while the keyboard moves. No iPhone ran these: they
// pin the arithmetic and the order of writes, and stand in for nothing a device shows.
import { beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { followKeyboard, KEYBOARD_MIN, placeFloats, restingScroll, SETTLE_MS, type ViewportWindow } from '../src';

describe('placeFloats', () => {
  const closed = { layoutHeight: 844, visualTop: 0, visualHeight: 844, scale: 1, bars: 0, editing: true };

  test('keyboard closed: nothing is covered and the parts stay at the edges', () => {
    expect(placeFloats(closed)).toEqual({ keyboard: 'closed', top: 0, inset: 0 });
  });

  test('keyboard open: the covered height is the keyboard with its form bar', () => {
    expect(placeFloats({ ...closed, visualHeight: 507.6 })).toEqual({ keyboard: 'open', top: 0, inset: 336 });
  });

  test('keyboard open and panned: the top follows the pan and the covered height is not counted twice', () => {
    expect(placeFloats({ ...closed, visualTop: 113, visualHeight: 508 })).toEqual({ keyboard: 'open', top: 113, inset: 223 });
  });

  test('a browser bar or a hardware keyboard bar is not a keyboard', () => {
    expect(placeFloats({ ...closed, visualHeight: 844 - (KEYBOARD_MIN - 1) }).keyboard).toBe('closed');
    expect(placeFloats({ ...closed, visualHeight: 844 - KEYBOARD_MIN }).keyboard).toBe('open');
  });

  test('iOS 26: a layout viewport that runs 145 px under Safari\'s floating bar is not a keyboard, and one on top of it is', () => {
    expect(placeFloats({ ...closed, visualHeight: 699, bars: 145 })).toEqual({ keyboard: 'closed', top: 0, inset: 145 });
    expect(placeFloats({ ...closed, visualHeight: 508, bars: 145 })).toEqual({ keyboard: 'open', top: 0, inset: 336 });
  });

  test('with no text field in focus there is no keyboard: after Done the pill goes back down while the keyboard leaves', () => {
    expect(placeFloats({ ...closed, visualHeight: 508, editing: false }).keyboard).toBe('closed');
  });

  test('a zoomed page covers nothing, however small its visual viewport', () => {
    expect(placeFloats({ ...closed, visualTop: 200, visualHeight: 422, scale: 2 })).toEqual({ keyboard: 'closed', top: 0, inset: 0 });
  });

  test('values never go below zero', () => {
    expect(placeFloats({ ...closed, visualTop: -10, visualHeight: 900 })).toEqual({ keyboard: 'closed', top: 0, inset: 0 });
  });
});

describe('restingScroll', () => {
  // With the keyboard up the pill sits under the corners: text is clear from 122 to the keyboard's top.
  const clear = { top: 122, bottom: 508 };

  test('the recording: iOS panned 113 px for a caret that was already clear, so the page goes back', () => {
    // The first line of text is 191 px down the page; panned by 113 it shows at 78, under the controls.
    expect(restingScroll({ pageTop: 113, before: 0, caret: { top: 78, bottom: 102 }, clear })).toBe(-113);
  });

  test('a page that did not move stays where it is', () => {
    expect(restingScroll({ pageTop: 0, before: 0, caret: { top: 191, bottom: 215 }, clear })).toBe(0);
  });

  test('a caret the keyboard would cover is brought just into the clear band, no further', () => {
    // 700 px down the page with the page at the top: its bottom edge goes to the band's bottom edge.
    expect(restingScroll({ pageTop: 0, before: 0, caret: { top: 700, bottom: 724 }, clear })).toBe(216);
  });

  test('in a long page the writer keeps their place when the caret is clear there', () => {
    expect(restingScroll({ pageTop: 1350, before: 1200, caret: { top: 150, bottom: 174 }, clear })).toBe(-150);
  });

  test('a caret under the top controls is brought down to the band, never past the start of the page', () => {
    expect(restingScroll({ pageTop: 400, before: 400, caret: { top: 60, bottom: 84 }, clear })).toBe(-62);
    expect(restingScroll({ pageTop: 30, before: 30, caret: { top: 60, bottom: 84 }, clear })).toBe(-30);
  });

  test('a caret taller than the band shows its top', () => {
    expect(restingScroll({ pageTop: 0, before: 0, caret: { top: 300, bottom: 900 }, clear })).toBe(178);
  });

  test('with no caret to read, nothing moves', () => {
    expect(restingScroll({ pageTop: 113, before: 0, caret: null, clear })).toBe(0);
  });
});

describe('keyboard follow', () => {
  let doc: Document;
  beforeEach(() => {
    doc = new Window({ width: 390, height: 844 }).document as unknown as Document;
  });

  /** A window whose viewport the test moves by hand, with a clock the test runs. A text field has focus unless `editing` is false. */
  function fakeWindow(innerHeight = 844, editing = true) {
    doc.body.innerHTML = '<textarea id="title"></textarea>';
    const field = doc.getElementById('title')!;
    // The field sits 191 px down the page.
    field.getBoundingClientRect = () => ({ top: 191 - viewport.pageTop, bottom: 215 - viewport.pageTop, left: 16, right: 374, width: 358, height: 24, x: 16, y: 191, toJSON() {} }) as DOMRect;
    if (editing) field.focus();
    const listeners = new Map<string, () => void>();
    const timers = new Map<number, () => void>();
    const scrolls: number[] = [];
    let nextTimer = 0;
    const viewport = {
      height: innerHeight,
      offsetTop: 0,
      pageTop: 0,
      scale: 1,
      addEventListener: (name: string, listener: () => void) => listeners.set(name, listener),
      removeEventListener: (name: string) => listeners.delete(name),
    };
    const fake = {
      innerHeight,
      document: doc,
      visualViewport: viewport,
      addEventListener: (name: string, listener: () => void) => listeners.set(`window ${name}`, listener),
      removeEventListener: (name: string) => listeners.delete(`window ${name}`),
      setTimeout: (run: () => void, ms: number) => {
        expect(ms).toBe(SETTLE_MS);
        timers.set(++nextTimer, run);
        return nextTimer;
      },
      clearTimeout: (id: number) => timers.delete(id),
      scrollBy: (_x: number, y: number) => scrolls.push(y),
    };
    /** Runs the one waiting timer, as the clock would after SETTLE_MS without an event. */
    const holdStill = () => {
      expect(timers.size).toBe(1);
      const [id, run] = [...timers][0]!;
      timers.delete(id);
      run();
    };
    return { fake: fake as unknown as ViewportWindow & { innerHeight: number }, viewport, fire: (name: string) => listeners.get(name)?.(), listeners, timers, holdStill, scrolls };
  }
  const root = () => doc.documentElement;
  const written = () => [root().style.getPropertyValue('--viewport-top'), root().style.getPropertyValue('--keyboard-inset'), root().getAttribute('data-keyboard'), root().getAttribute('data-settling')];

  test('at the start the parts are placed at once', () => {
    const { fake, timers } = fakeWindow();
    followKeyboard(fake);
    expect(written()).toEqual(['0px', '0px', null, null]);
    expect(timers.size).toBe(0);
  });

  test('the recording: a resize and then two pans while the keyboard opens are one write, after the viewport holds still', () => {
    const { fake, viewport, fire, holdStill, timers } = fakeWindow();
    followKeyboard(fake);
    // iOS reports the new height first, with a pan it has not told the page about yet (WebKit bug 237851).
    viewport.height = 508;
    fire('resize');
    expect(written()).toEqual(['0px', '0px', null, 'dock']);
    viewport.offsetTop = 100;
    fire('scroll');
    expect(written()).toEqual(['0px', '0px', null, 'dock corners']);
    viewport.offsetTop = 113;
    fire('scroll');
    expect(timers.size).toBe(1);
    expect(written()).toEqual(['0px', '0px', null, 'dock corners']);
    holdStill();
    expect(written()).toEqual(['113px', '223px', 'open', null]);
    expect(timers.size).toBe(0);
  });

  test('a pan that arrives without an event is still read when the wait ends', () => {
    const { fake, viewport, fire, holdStill } = fakeWindow();
    followKeyboard(fake);
    viewport.height = 508;
    fire('resize');
    viewport.offsetTop = 47;
    holdStill();
    expect(written()).toEqual(['47px', '289px', 'open', null]);
  });

  test('the browser changing its bars under an open keyboard is read from the window resize', () => {
    const { fake, viewport, fire, holdStill } = fakeWindow(780);
    followKeyboard(fake);
    viewport.height = 508;
    fire('resize');
    holdStill();
    expect(written()).toEqual(['0px', '272px', 'open', null]);
    // The address bar folds into its small pill: the layout viewport grows and no visual viewport event fires.
    fake.innerHeight = 844;
    fire('window resize');
    expect(written()).toEqual(['0px', '272px', 'open', 'dock']);
    holdStill();
    expect(written()).toEqual(['0px', '336px', 'open', null]);
  });

  test('typing at the end of the page: a pan under an unchanged keyboard is followed at once', () => {
    const { fake, viewport, fire, holdStill, timers } = fakeWindow();
    followKeyboard(fake);
    viewport.height = 508;
    fire('resize');
    holdStill();
    viewport.offsetTop = 60;
    fire('scroll');
    expect(written()).toEqual(['60px', '276px', 'open', null]);
    expect(timers.size).toBe(0);
  });

  test('closing the keyboard is one write too', () => {
    const { fake, viewport, fire, holdStill } = fakeWindow();
    followKeyboard(fake);
    viewport.height = 508;
    viewport.offsetTop = 47;
    fire('resize');
    holdStill();
    viewport.height = 844;
    fire('resize');
    viewport.offsetTop = 0;
    fire('scroll');
    expect(written()).toEqual(['47px', '289px', 'open', 'dock corners']);
    holdStill();
    expect(written()).toEqual(['0px', '0px', null, null]);
  });

  test('after the keyboard opens the page is scrolled back once, and the parts show when that has been read', () => {
    const { fake, viewport, fire, holdStill, scrolls, timers } = fakeWindow();
    followKeyboard(fake);
    viewport.height = 508;
    viewport.offsetTop = 113;
    viewport.pageTop = 113;
    fire('resize');
    holdStill();
    // The field shows at 78, under the two rows of controls; back at the start of the page it is clear.
    expect(scrolls).toEqual([-113]);
    expect(root().getAttribute('data-settling')).toBe('dock corners');
    viewport.offsetTop = 0;
    viewport.pageTop = 0;
    fire('scroll');
    holdStill();
    expect(written()).toEqual(['0px', '336px', 'open', null]);
    expect(scrolls).toEqual([-113]);
    expect(timers.size).toBe(0);
  });

  test('iOS 26: Safari\'s bar under the layout viewport is learned while nothing has focus, so the pill stays down', () => {
    const { fake, viewport, fire, holdStill } = fakeWindow(844, false);
    viewport.height = 699;
    followKeyboard(fake);
    expect(written()).toEqual(['0px', '145px', null, null]);
    doc.getElementById('title')!.focus();
    expect(written()).toEqual(['0px', '145px', null, null]);
    viewport.height = 508;
    fire('resize');
    holdStill();
    expect(written()).toEqual(['0px', '336px', 'open', null]);
    // Done: focus leaves at once, the keyboard a moment later. Its height is never taken for the bar.
    (doc.activeElement as HTMLElement).blur();
    holdStill();
    expect(written()).toEqual(['0px', '336px', null, null]);
    viewport.height = 699;
    fire('resize');
    holdStill();
    expect(written()).toEqual(['0px', '145px', null, null]);
  });

  test('an unchanged viewport writes nothing', () => {
    const { fake, fire, timers } = fakeWindow();
    followKeyboard(fake);
    root().style.setProperty('--keyboard-inset', 'sentinel');
    fire('resize');
    fire('scroll');
    expect(root().style.getPropertyValue('--keyboard-inset')).toBe('sentinel');
    expect(timers.size).toBe(0);
  });

  test('stopping removes the listeners, the wait and everything it wrote', () => {
    const { fake, viewport, fire, listeners, timers } = fakeWindow();
    const stop = followKeyboard(fake);
    viewport.height = 508;
    fire('resize');
    stop();
    expect(listeners.size).toBe(0);
    expect(timers.size).toBe(0);
    expect(written()).toEqual(['', '', null, null]);
  });

  test('without a visual viewport it does nothing', () => {
    const fake = { innerHeight: 800, document: doc, visualViewport: null } as unknown as ViewportWindow;
    followKeyboard(fake)();
    expect(root().style.getPropertyValue('--keyboard-inset')).toBe('');
  });
});
