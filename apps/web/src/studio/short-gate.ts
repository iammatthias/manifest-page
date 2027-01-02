// DESIGN 34.6: nothing of short links is on screen, and none of its code is loaded, until the
// Worker's nonce endpoint accepts this account's publisher. Only an account whose tag is on the
// Worker's list asks it (34.15), so no other account sends its publisher ID. Each is asked once per
// account per page load. "Not invited" is remembered; any other failure (offline, a limit) shows
// nothing and is asked again the next time.
import type { LocalId, StudioStore } from '@manifest/adapters-browser';
import { invitedTag } from '@manifest/short/invited';
import type { ShortUi } from './short';

const asked = new Map<string, Promise<ShortUi | null>>();

export function shortLinks(store: StudioStore, projectId: string): Promise<ShortUi | null> {
  let known = asked.get(projectId);
  if (!known) {
    known = open(store, projectId).catch(() => {
      asked.delete(projectId);
      return null;
    });
    asked.set(projectId, known);
  }
  return known;
}

/** Whether the Worker's list names this publisher. Asking sends nothing about it. */
export async function isInvited(publisher: string): Promise<boolean> {
  const list = await fetch('/s/api/invited');
  if (!list.ok) throw new Error('unavailable');
  const { invited } = (await list.json()) as { invited: string[] };
  return invited.includes(await invitedTag(publisher));
}

async function open(store: StudioStore, projectId: string): Promise<ShortUi | null> {
  const project = await store.project(projectId as LocalId).load();
  const publisher = project.kind === 'ok' ? project.value?.publisher?.publisherId : undefined;
  if (!publisher) throw new Error('no publisher');
  if (!(await isInvited(publisher))) return null;
  const response = await fetch('/s/api/nonce', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ publisher }) });
  if (response.status === 403) return null;
  if (!response.ok) throw new Error('unavailable');
  const { admin } = (await response.json()) as { admin: boolean };
  const { shortUi } = await import('./short');
  return shortUi(store, publisher, admin);
}
