// Behavior of the kit's DOM helpers, as a screen and a keyboard user observe it. happy-dom has no popover
// API, so the menu tests stand in for the platform's showPopover/hidePopover and its toggle event; the
// real popover is checked in Chromium by scripts/look.ts and the kit page.
import { beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { menu, openDialog, stepBack, toolbar } from '../src';

let win: Window;
let doc: Document;
beforeEach(() => {
  win = new Window({ width: 1280, height: 800 });
  doc = win.document as unknown as Document;
});

const key = (target: Element, name: string) => target.dispatchEvent(new win.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }) as unknown as Event);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The platform's popover, as far as the helper relies on it: open state and an async toggle event. */
function fakePopover(element: HTMLElement) {
  let open = false;
  const toggle = (next: boolean) => {
    if (open === next) return;
    open = next;
    // As in browsers: beforetoggle at once, toggle a task later.
    element.dispatchEvent(Object.assign(new win.Event('beforetoggle'), { newState: next ? 'open' : 'closed' }) as unknown as Event);
    setTimeout(() => element.dispatchEvent(Object.assign(new win.Event('toggle'), { newState: next ? 'open' : 'closed' }) as unknown as Event));
  };
  Object.assign(element, { showPopover: () => toggle(true), hidePopover: () => toggle(false) });
  return { isOpen: () => open, lightDismiss: () => toggle(false) };
}

describe('menu', () => {
  const setup = () => {
    doc.body.innerHTML = `<button id="b">Writing</button><p id="elsewhere" tabindex="0">x</p>
      <div class="mp-menu" id="m" popover aria-label="Mode">
        <button role="menuitemradio" aria-checked="false">Writing</button>
        <button role="menuitemradio" aria-checked="true">Preview</button>
        <button role="menuitem" aria-disabled="true">Copy link</button>
        <button role="menuitem">Markdown</button>
      </div>`;
    const button = doc.getElementById('b')!;
    const popover = doc.getElementById('m')!;
    const platform = fakePopover(popover);
    menu(popover, button);
    const items = [...popover.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
    return { button, popover, platform, items };
  };

  test('the button describes the menu it opens', async () => {
    const { button, popover } = setup();
    expect(button.getAttribute('aria-haspopup')).toBe('menu');
    expect(button.getAttribute('aria-controls')).toBe('m');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(popover.getAttribute('role')).toBe('menu');
    button.click();
    await settle();
    expect(button.getAttribute('aria-expanded')).toBe('true');
  });

  test('opening focuses the checked item, and arrows skip disabled items and wrap', async () => {
    const { button, items } = setup();
    button.click();
    await settle();
    expect(doc.activeElement).toBe(items[1]!);
    key(items[1]!, 'ArrowDown');
    expect(doc.activeElement).toBe(items[3]!);
    key(items[3]!, 'ArrowDown');
    expect(doc.activeElement).toBe(items[0]!);
    key(items[0]!, 'End');
    expect(doc.activeElement).toBe(items[3]!);
    key(items[3]!, 'Home');
    expect(doc.activeElement).toBe(items[0]!);
  });

  test('Escape or a click outside closes it and focus goes back to the button', async () => {
    const { button, platform, items } = setup();
    button.click();
    await settle();
    items[0]!.focus();
    platform.lightDismiss();
    await settle();
    expect(platform.isOpen()).toBe(false);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(doc.activeElement).toBe(button);
  });

  test('closing leaves focus alone when the person moved it elsewhere', async () => {
    const { button, platform } = setup();
    button.click();
    await settle();
    doc.getElementById('elsewhere')!.focus();
    platform.lightDismiss();
    await settle();
    expect(doc.activeElement?.id).toBe('elsewhere');
  });

  test('choosing an item closes the menu and returns focus', async () => {
    const { button, platform, items } = setup();
    button.click();
    await settle();
    items[3]!.click();
    await settle();
    expect(platform.isOpen()).toBe(false);
    expect(doc.activeElement).toBe(button);
  });

  test('an item chosen before the toggle event arrives still closes the menu', async () => {
    const { button, platform, items } = setup();
    button.click();
    items[3]!.click();
    await settle();
    expect(platform.isOpen()).toBe(false);
  });

  test('a disabled item does not close the menu', async () => {
    const { button, platform, items } = setup();
    button.click();
    await settle();
    items[2]!.click();
    await settle();
    expect(platform.isOpen()).toBe(true);
  });

  test('Tab closes the menu onto its button', async () => {
    const { button, platform, items } = setup();
    button.click();
    await settle();
    key(items[1]!, 'Tab');
    await settle();
    expect(platform.isOpen()).toBe(false);
    expect(doc.activeElement).toBe(button);
  });

  test('pressing the button of an open menu closes it instead of reopening it', async () => {
    const { button, platform } = setup();
    button.click();
    await settle();
    // The press lands outside the popover: light dismiss closes it before the click arrives.
    button.dispatchEvent(new win.PointerEvent('pointerdown', { bubbles: true }) as unknown as Event);
    platform.lightDismiss();
    await settle();
    button.click();
    await settle();
    expect(platform.isOpen()).toBe(false);
  });
});

describe('dialog', () => {
  const setup = (inner: string) => {
    doc.body.innerHTML = `<button id="opener">Publish</button><dialog class="mp-dialog" id="d">${inner}</dialog>`;
    const opener = doc.getElementById('opener')!;
    opener.focus();
    return { opener, dialog: doc.getElementById('d') as HTMLDialogElement };
  };

  test('focus goes to the autofocus element, and back to the opener on close', async () => {
    const { opener, dialog } = setup('<input id="name"><button id="ok" autofocus>Publish</button>');
    const closed = openDialog(dialog);
    expect(dialog.open).toBe(true);
    expect(doc.activeElement?.id).toBe('ok');
    dialog.close('publish');
    expect(await closed).toBe('publish');
    expect(doc.activeElement).toBe(opener);
  });

  test('without autofocus, focus goes to the first field', () => {
    const { dialog } = setup('<button>Cancel</button><input id="name">');
    void openDialog(dialog);
    expect(doc.activeElement?.id).toBe('name');
  });

  test('with only buttons, focus goes to the dialog itself, never onto an action', () => {
    const { dialog } = setup('<button>Delete</button>');
    void openDialog(dialog);
    expect(doc.activeElement).toBe(dialog);
  });

  test('a click on the backdrop closes it; a click inside does not', async () => {
    const { dialog } = setup('<p id="text">Text</p>');
    dialog.getBoundingClientRect = () => ({ left: 100, top: 100, right: 400, bottom: 300, width: 300, height: 200, x: 100, y: 100, toJSON() {} });
    const closed = openDialog(dialog);
    doc.getElementById('text')!.dispatchEvent(new win.MouseEvent('click', { bubbles: true, clientX: 150, clientY: 150 }) as unknown as Event);
    dialog.dispatchEvent(new win.MouseEvent('click', { bubbles: true, clientX: 200, clientY: 200 }) as unknown as Event);
    expect(dialog.open).toBe(true);
    dialog.dispatchEvent(new win.MouseEvent('click', { bubbles: true, clientX: 20, clientY: 20 }) as unknown as Event);
    expect(await closed).toBe('dismiss');
  });

  test("dismiss: 'explicit' keeps it open on Escape and backdrop clicks", () => {
    const { dialog } = setup('<p>Publishing</p>');
    void openDialog(dialog, { dismiss: 'explicit' });
    const escape = new win.Event('cancel', { cancelable: true }) as unknown as Event;
    dialog.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);
    dialog.dispatchEvent(new win.MouseEvent('click', { bubbles: true, clientX: 2000, clientY: 2000 }) as unknown as Event);
    expect(dialog.open).toBe(true);
  });

  test('a late close event from an earlier opening does not end the next one', async () => {
    const { dialog } = setup('<input>');
    const second = openDialog(dialog);
    let settled = '';
    void second.then((value) => (settled = value));
    // Browsers deliver close a task after close(); here the earlier opening's event arrives after the reopen.
    dialog.dispatchEvent(new win.Event('close') as unknown as Event);
    await Promise.resolve();
    expect(settled).toBe('');
    dialog.close('chosen');
    expect(await second).toBe('chosen');
  });

  test('focus returns to a named opener even if focus was elsewhere', async () => {
    const { dialog } = setup('<input>');
    doc.body.insertAdjacentHTML('afterbegin', '<button id="menu-button">Mode</button>');
    const named = doc.getElementById('menu-button')!;
    const closed = openDialog(dialog, { opener: named });
    dialog.close();
    await closed;
    expect(doc.activeElement).toBe(named);
  });
});

describe('step back while typing', () => {
  const setup = () => {
    doc.body.innerHTML = `
      <div class="mp-corner-start"><button id="shelf">Shelf</button></div>
      <div class="mp-corner-end"><button id="mode">Writing</button></div>
      <div class="mp-pill-dock"><div class="mp-pill"><button id="bold">B</button></div></div>
      <div id="writing" contenteditable="true"><p>Text</p></div>`;
    const writing = doc.getElementById('writing')!;
    const states: string[] = [];
    const stop = stepBack(writing, (state) => states.push(state));
    const receded = () => [...doc.querySelectorAll('[data-receded]')].map((element) => element.className);
    const type = () => writing.dispatchEvent(new win.Event('input', { bubbles: true }) as unknown as Event);
    const move = (x: number, y: number) => win.dispatchEvent(new win.PointerEvent('pointermove', { clientX: x, clientY: y }));
    return { writing, states, stop, receded, type, move };
  };

  test('typing steps every floating control back', () => {
    const { writing, receded, type, states } = setup();
    writing.focus();
    type();
    expect(receded()).toEqual(['mp-corner-start', 'mp-corner-end', 'mp-pill-dock']);
    expect(states).toEqual(['receded']);
  });

  test('a small pointer jitter keeps them back; reaching for them brings them back', () => {
    const { receded, type, move } = setup();
    move(500, 500);
    type();
    move(502, 501);
    expect(receded()).toHaveLength(3);
    move(520, 480);
    expect(receded()).toHaveLength(0);
  });

  test('scrolling with the wheel or a press anywhere brings them back', () => {
    const { receded, type } = setup();
    type();
    win.dispatchEvent(new win.WheelEvent('wheel', { deltaY: 40 }));
    expect(receded()).toHaveLength(0);
    type();
    win.dispatchEvent(new win.PointerEvent('pointerdown'));
    expect(receded()).toHaveLength(0);
  });

  test('moving focus out of the writing brings them back', () => {
    const { receded, type } = setup();
    type();
    doc.getElementById('mode')!.focus();
    expect(receded()).toHaveLength(0);
  });

  test('a control that holds keyboard focus never steps back', () => {
    const { receded, writing } = setup();
    doc.getElementById('mode')!.focus();
    // Input can reach the writing while focus is on a control, for example from an input method.
    writing.dispatchEvent(new win.Event('input', { bubbles: true }) as unknown as Event);
    expect(receded()).toEqual(['mp-corner-start', 'mp-pill-dock']);
  });

  test('a control showing a failure never steps back, even if the failure starts while typing', async () => {
    const { receded, type } = setup();
    doc.querySelector('.mp-corner-end')!.insertAdjacentHTML('beforeend', '<p class="mp-notice" data-tone="error">Could not save</p>');
    type();
    expect(receded()).toEqual(['mp-corner-start', 'mp-pill-dock']);
    type();
    doc.getElementById('shelf')!.setAttribute('data-keep', '');
    await settle();
    expect(receded()).toEqual(['mp-pill-dock']);
  });

  test('stopping removes the attribute and stops listening', () => {
    const { receded, type, stop, writing } = setup();
    type();
    stop();
    expect(receded()).toHaveLength(0);
    writing.dispatchEvent(new win.Event('input', { bubbles: true }) as unknown as Event);
    expect(receded()).toHaveLength(0);
  });
});

describe('toolbar', () => {
  test('the pill is one Tab stop and the arrows move between tools', () => {
    doc.body.innerHTML = `<div role="toolbar" id="t"><button class="mp-tool">A</button><span class="mp-pill-divider"></span><button class="mp-tool">B</button><button class="mp-tool">C</button></div>`;
    const bar = doc.getElementById('t')!;
    toolbar(bar);
    const tools = [...bar.querySelectorAll<HTMLElement>('.mp-tool')];
    expect(tools.map((tool) => tool.tabIndex)).toEqual([0, -1, -1]);
    tools[0]!.focus();
    key(tools[0]!, 'ArrowRight');
    expect(doc.activeElement).toBe(tools[1]!);
    expect(tools.map((tool) => tool.tabIndex)).toEqual([-1, 0, -1]);
    key(tools[1]!, 'ArrowLeft');
    key(tools[0]!, 'ArrowLeft');
    expect(doc.activeElement).toBe(tools[2]!);
  });
});
