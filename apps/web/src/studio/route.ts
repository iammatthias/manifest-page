// Studio's two pages and their addresses: home at `/`, the writing page at `/write?draft=<id>`.
import type { DraftId } from '@manifest/editor';

export type View = { kind: 'home' } | { kind: 'write'; draftId: DraftId };

/**
 * The page an address names. `/write` without a draft names the writing page with the draft still
 * to be chosen, which is null here. An older `/?draft=<id>` address still opens that draft.
 */
export function viewOf(url: URL): View | null {
  const draft = url.searchParams.get('draft');
  if (draft) return { kind: 'write', draftId: draft as DraftId };
  return url.pathname === '/write' ? null : { kind: 'home' };
}

export const pathOf = (view: View) => (view.kind === 'home' ? '/' : `/write?draft=${encodeURIComponent(view.draftId)}`);
