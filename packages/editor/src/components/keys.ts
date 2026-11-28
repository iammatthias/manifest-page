const apple = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

export interface Shortcut {
  /** Shown in the tooltip. */
  label: string;
  /** For aria-keyshortcuts. */
  aria: string;
}

/** A Mod-key shortcut: Command on Apple platforms, Control elsewhere. */
export function mod(key: string, shift = false): Shortcut {
  return apple
    ? { label: `${shift ? '⇧' : ''}⌘${key}`, aria: `${shift ? 'Shift+' : ''}Meta+${key}` }
    : { label: `Ctrl+${shift ? 'Shift+' : ''}${key}`, aria: `Control+${shift ? 'Shift+' : ''}${key}` };
}

export function isMod(event: KeyboardEvent): boolean {
  return apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}
