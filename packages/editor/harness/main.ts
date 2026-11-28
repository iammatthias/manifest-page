import '@fontsource-variable/fraunces/opsz.css';
import '@manifest/brand/kit.css';
import '@manifest/brand/shell.css';
import '../../brand/src/studio.css';
import '@manifest/brand/publication.css';
import { LAYOUT_ORDER, PALETTE_ORDER, TYPEFACE_ORDER, resolveLook } from '@manifest/content/reader';
import { mount } from 'svelte';
import Workspace from '../src/components/Workspace.svelte';
import { workerAnalysis } from '../src/markdown/analysis';
import { renderInert } from '@manifest/reader/render';
import type { DraftId } from '../src/services';
import type { DraftPublication } from '../src/workspace';
import { HILLS, MemoryDrafts, fakeConversions, fakePreview, harnessAssets } from './fakes';

// Query parameters pick the draft and the publication, so every state can be opened by URL:
// ?draft=draft-2&palette=night&typeface=sans&layout=folio&fail=1&unbound=1
const params = new URLSearchParams(location.search);
const pick = <T extends string>(name: string, allowed: readonly T[], fallback: T): T => {
  const value = params.get(name);
  return allowed.includes(value as T) ? (value as T) : fallback;
};
const publication: DraftPublication | null = params.has('unbound')
  ? null
  : {
      name: 'Valley Almanac',
      look: resolveLook({
        palette: pick('palette', PALETTE_ORDER, 'paper'),
        typeface: pick('typeface', TYPEFACE_ORDER, 'serif'),
        layout: pick('layout', LAYOUT_ORDER, 'column'),
        accent: '#3A6B4A',
      }),
      markSeed: 4242,
      nextNumber: 3,
    };

const drafts = new MemoryDrafts();
drafts.failing = params.has('fail');
const hostAssets = await harnessAssets();
// ?external=refuse stands in for an image site that does not allow the fetch.
const assets = params.get('external') === 'refuse' ? { ...hostAssets, external: async () => ({ refused: 'This site does not allow it. Download the image and add the file.' }) } : hostAssets;
const calls: string[] = [];

// Exposed for the driver script and for poking at states from the console.
Object.assign(window, { harness: { drafts, calls } });

const workspace = mount(Workspace, {
  target: document.getElementById('app')!,
  props: {
    draftId: (params.get('draft') ?? 'draft-1') as DraftId,
    drafts,
    // ?analysis=0 reads on the page thread.
    ...(params.get('analysis') === '0' ? {} : { analysis: workerAnalysis(() => new Worker(new URL('../src/markdown/analysis-worker.ts', import.meta.url), { type: 'module' })) }),
    preview: fakePreview,
    // ?convert=0 runs without the host converter.
    ...(params.get('convert') === '0' ? {} : { conversions: fakeConversions }),
    assets,
    publication,
    // The reader's renderer, with the harness's own images as Blob URLs.
    renderEdition: (nodes, { document, onAnchor }) =>
      renderInert(nodes, {
        document,
        asset: (hash) => {
          const url = assets.resolve(`asset:${hash}`);
          return url ? { url } : null;
        },
        editions: { kind: 'inert' },
        ...(onAnchor ? { onAnchor } : {}),
      }),
    note: params.has('long') ? { text: 'Too long for some apps. It will still work as a file.' } : null,
    onOpenShelf: () => calls.push('shelf'),
    onPublish: (draft) => calls.push(`publish ${draft.id} ${draft.revision}`),
    onSaveState: (save) => calls.push(`save ${save.status}`),
    images: {
      accept: 'image/*',
      // ?slow=1 keeps the picture pending long enough to see.
      add: async () => {
        if (params.has('slow')) await new Promise((resolve) => setTimeout(resolve, 1500));
        return { kind: 'image', image: { src: `asset:${HILLS}`, alt: 'Rolling hills under a low sun' } };
      },
      replace: async () => ({ kind: 'image', image: { src: `asset:${HILLS}`, alt: '' } }),
    },
    onDraftChange: (id) => {
      const url = new URL(location.href);
      url.searchParams.set('draft', id);
      history.replaceState(null, '', url);
    },
  },
});
Object.assign(window, { workspace });
