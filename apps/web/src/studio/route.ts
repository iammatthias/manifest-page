// Studio's pages and their addresses: home at `/`, the writing page at `/write?draft=<id>`, and a
// publication's settings at `/settings?publication=<id>` (`&show=look` for its look alone).
import type { DraftId } from '@manifest/editor';

export type SettingsView = { kind: 'settings'; publicationId: string; show: 'all' | 'look' };
export type View = { kind: 'home' } | { kind: 'write'; draftId: DraftId } | SettingsView;

/**
 * The page an address names. `/write` without a draft names the writing page with the draft still
 * to be chosen, which is null here. An older `/?draft=<id>` address still opens that draft.
 */
export function viewOf(url: URL): View | null {
  const publicationId = url.searchParams.get('publication');
  if (url.pathname === '/settings') return publicationId ? { kind: 'settings', publicationId, show: url.searchParams.get('show') === 'look' ? 'look' : 'all' } : { kind: 'home' };
  const draft = url.searchParams.get('draft');
  if (draft) return { kind: 'write', draftId: draft as DraftId };
  return url.pathname === '/write' ? null : { kind: 'home' };
}

export function pathOf(view: View): string {
  if (view.kind === 'home') return '/';
  if (view.kind === 'write') return `/write?draft=${encodeURIComponent(view.draftId)}`;
  return `/settings?publication=${encodeURIComponent(view.publicationId)}${view.show === 'look' ? '&show=look' : ''}`;
}
