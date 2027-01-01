// Studio's short-link controls (DESIGN 34.6), loaded by short-gate.ts once the Worker accepts the
// account's publisher.
import type { StudioStore } from '@manifest/adapters-browser';
import { mount, unmount } from 'svelte';
import type { Author } from '../author';
import type { EditionSource } from '../shelf';
import IssueDialog from './IssueDialog.svelte';
import ListSetting from './ListSetting.svelte';

export interface ShortUi {
  /** Whether `SHORT_LINK_ADMINS` names this publisher: home then links to /admin. */
  admin: boolean;
  /** "Short link" on one issue. `number` is null for an issue without a publication. */
  openIssue(author: Author, source: EditionSource, edition: { editionId: string; number: number | null; title: string }, opener: HTMLElement): void;
  /** "List of issues" in one publication's settings, drawn into `target`. Returns what takes it down. */
  mountList(target: HTMLElement, author: Author, publicationId: string): () => void;
}

export function shortUi(store: StudioStore, publisher: string, admin: boolean): ShortUi {
  return {
    admin,
    openIssue(author, source, edition, opener) {
      const dialog = mount(IssueDialog, { target: document.body, props: { author, store, publisher, source, edition, opener, onClosed: () => void unmount(dialog) } });
    },
    mountList(target, author, publicationId) {
      const list = mount(ListSetting, { target, props: { author, store, publisher, publicationId } });
      return () => void unmount(list);
    },
  };
}
