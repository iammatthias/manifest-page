// When a tab that runs an older build reloads into the newer one (MP-OPS-002, MP-EDT-012). The new
// service worker takes over by itself; a tab whose pages are of another build reloads once, at a
// moment when nothing is lost: never with unsaved input, never during a passkey prompt or a publish.

/** What a tab is doing at this moment, as far as a reload is concerned. */
export interface Moment {
  surface: 'reader' | 'studio';
  /** A draft has input that is not saved yet. */
  unsaved: boolean;
  /** Passkey prompts and publishes in progress. */
  held: number;
  /** The person is not looking at the tab. */
  hidden: boolean;
  /** The reader shows a publication, or is checking one. */
  showsPublication: boolean;
}

/**
 * Studio reloads only while hidden, with nothing unsaved and nothing held. The reader reloads at once
 * when it shows no publication (it has nothing to lose, and an older reader may have refused a newer
 * link), and otherwise only while hidden.
 */
export function safeToReload(moment: Moment): boolean {
  if (moment.held > 0 || moment.unsaved) return false;
  if (moment.hidden) return true;
  return moment.surface === 'reader' && !moment.showsPublication;
}

type Listener = () => void;
const listeners = new Set<Listener>();
let unsaved = false;
let held = 0;
const changed = () => listeners.forEach((listener) => listener());

/**
 * Studio calls this whenever its unsaved state changes: true from the first edit until the save
 * succeeds, and while a save has failed or conflicts.
 */
export function reportUnsavedWork(value: boolean): void {
  if (unsaved === value) return;
  unsaved = value;
  changed();
}

/** Holds reloads while `work` (a passkey prompt or a publish) runs, and returns it. */
export function holdUpdates<T>(work: Promise<T>): Promise<T> {
  held++;
  const release = () => {
    held--;
    changed();
  };
  work.then(release, release);
  return work;
}

export const workState = () => ({ unsaved, held });

export function onWorkChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
