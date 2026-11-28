/**
 * mountReader: a link or file opens the publication's page. The host passes the share URL or file
 * bytes it received; this package never reads location, writes history, fetches, logs, or stores
 * anything itself. Selection changes go back to the host through onNavigate so it can keep history
 * in step (MP-CAT-006). The only state kept between visits is the reader's display preferences, and
 * only through the store the host passes in.
 */
import type { Branding, Digest, VerifierProfile } from '@manifest/protocol';
import { shortFingerprint } from './mark';
import { actionBar, downloadBytes, type Clipboard } from './page/actions';
import { hideOnScroll } from './page/afloat';
import { displayDialog } from './page/display';
import type { DateFormat } from './page/dom';
import { editionSheet } from './page/edition';
import { errorCopy, expiredLine, RENDER_FAILED } from './page/messages';
import { shell } from './page/shell';
import type { DetailsHooks } from './page/signature';
import { contentRejectedView, emptyView, expiredView, rejectedView, renderFailedView, verifyingView, type KeepHooks, type OpenHooks } from './page/views';
import { applyPreferences, DEFAULT_READER_PREFERENCES, type PreferencesStore, type ReaderPreferences } from './preferences';
import { editionHref, payloadOf, type ReaderSource } from './source';
import { heldEdition } from './opened';
import { editionView, selectEdition, verifySource, type ReaderState, type Session } from './state';
import type { CreateVerifierWorker } from './verification';

type Sheet = { element: HTMLElement; branding: Branding | null };

export type MountOptions = {
  /** The verifier profile: the Studio origin and RP ID the signatures must name. */
  profile: VerifierProfile;
  /** The origin share links point at. Defaults to the production site. */
  readerOrigin?: string;
  /** Where a publication's mark and "manifest.page" in its footer line go. Defaults to the reader origin's home. */
  readerHome?: string;
  /** The link or file to open now; omit for the paste form. */
  source?: ReaderSource | null;
  /** Defaults to the window's navigator.clipboard. */
  clipboard?: Clipboard;
  /** Where Display choices are kept between visits. Omit to keep them for this page only. */
  preferencesStore?: PreferencesStore;
  /** Locale and time zone for dates. Defaults to the reader's own. */
  dates?: DateFormat;
  /** The clock for entry expiry, epoch milliseconds. Defaults to the page's clock, read when each link opens; tests set it. */
  now?: number;
  /** The reader selected another edition. `link` is its reader link, when the source was a link. */
  onNavigate?(edition: Digest | null, link: string | null): void;
  onStateChange?(state: ReaderState): void;
  /**
   * Starts a fresh module Worker on `src/worker.ts`. Verification then runs there and the page
   * terminates it at the 10-second ceiling. Omit it only where Workers are unavailable.
   */
  createWorker?: CreateVerifierWorker;
};

export type ReaderHandle = {
  readonly state: ReaderState;
  readonly preferences: ReaderPreferences;
  /** Opens a link or file (null shows the paste form). Resolves with the settled state. */
  open(source: ReaderSource | null): Promise<ReaderState>;
  /** Selects a listed edition of the open catalog. Returns false when the hash is not listed. */
  select(edition: Digest): boolean;
  setPreferences(preferences: ReaderPreferences): void;
  /** Removes the reader's DOM and listeners and revokes every Blob URL it created. */
  destroy(): void;
};

export function mountReader(root: HTMLElement, options: MountOptions): ReaderHandle {
  const doc = root.ownerDocument;
  const view = doc.defaultView!;
  const clipboard = options.clipboard ?? view.navigator.clipboard;
  const dates = options.dates ?? {};
  const readerHome = options.readerHome ?? `${options.readerOrigin ?? 'https://manifest.page'}/`;
  const hostTitle = doc.title;

  let state: ReaderState = { kind: 'empty' };
  let preferences = options.preferencesStore?.load() ?? DEFAULT_READER_PREFERENCES;
  let generation = 0;
  let controller: AbortController | null = null;
  let blobUrls: string[] = [];
  let sheet: Sheet | null = null;
  let placedActions: HTMLElement | null = null;

  const frame = shell(doc, (bytes, name) => void open({ kind: 'file', bytes, name }, true));
  const display = displayDialog(doc, (next) => setPreferences(next));
  const floating = hideOnScroll(view);
  const openHooks: OpenHooks = { chooseFile: frame.chooseFile };
  const details: DetailsHooks = {
    copy: (text) => (clipboard ? clipboard.writeText(text).then(() => true, () => false) : Promise.resolve(false)),
    dates,
    proves: `${readerHome}docs/signatures`,
  };
  root.classList.add('mr-reader');
  root.replaceChildren(frame.element);

  const revokeBlobs = () => {
    for (const url of blobUrls) view.URL.revokeObjectURL(url);
    blobUrls = [];
  };

  /** Keeps the bytes as received: the file unchanged, or the link text as a file (MP-RDR-010). */
  const keepHooks = (source: ReaderSource): KeepHooks => ({
    saveReceived() {
      if (source.kind === 'file') downloadBytes(doc, source.bytes, source.name || 'edition.manifest');
      else downloadBytes(doc, new TextEncoder().encode(source.url.trim()), 'entry-link.txt');
      frame.status('Saved as a file.');
    },
  });

  const hrefFor = (session: Session) => (hash: Digest) => editionHref(session, hash, options.readerOrigin);

  function readingView(session: Session, edition: Digest) {
    const urls = new Map<Digest, string>();
    const title = editionView(session.opened, edition)?.listing.title ?? 'entry';
    const actions = actionBar(doc, session, edition, title, {
      clipboard,
      readerOrigin: options.readerOrigin,
      status: frame.status,
      openDisplay: (opener) => display.open(opener),
    });
    const built = editionSheet(doc, session, edition, {
      render: {
        asset(hash) {
          const asset = session.content.asset(hash);
          if (!asset) return null;
          let url = urls.get(hash);
          if (url === undefined) {
            url = view.URL.createObjectURL(new view.Blob([asset.bytes as Uint8Array<ArrayBuffer>], { type: asset.mediaType }));
            urls.set(hash, url);
            blobUrls.push(url);
          }
          return { url, width: asset.width, height: asset.height, treatment: asset.treatment, external: asset.external };
        },
        // The publication's signed setting (DESIGN.md MP2-173); absent means a tap per image.
        externalImages: (heldEdition(session.opened, edition)?.publication as { externalImages?: string } | undefined)?.externalImages === 'open' ? 'open' : 'tap',
        editions: {
          kind: 'navigate',
          isListed: (hash) => session.opened.listings.has(hash),
          href: hrefFor(session),
          open: (hash) => void select(hash),
        },
      },
      dates,
      dialogs: [display.dialog, ...actions.dialogs],
      home: readerHome,
      details,
    });
    return { element: built.element, focus: built.focus, sheet: { element: built.element, branding: built.branding }, title: built.title, actions: actions.element };
  }

  /** A screen in the site's own look is titled like the site's other pages. */
  const siteTitle = (line: string) => `${line} · manifest.page`;

  /** Every view, and the tab's title for it: the issue's own, a refusal's plain line, or Open a file. */
  function content(): { element: HTMLElement; focus: HTMLElement | null; title: string; sheet?: Sheet; actions?: HTMLElement } {
    switch (state.kind) {
      case 'empty':
        return { element: emptyView(doc, openHooks), focus: null, title: siteTitle('Open a file') };
      case 'verifying':
        return { element: verifyingView(doc), focus: null, title: hostTitle };
      case 'rejected': {
        const retry = state.source;
        return { element: rejectedView(doc, state.error, { ...openHooks, ...keepHooks(retry), retry: () => void open(retry, true) }), focus: null, title: siteTitle(errorCopy(state.error).title) };
      }
      case 'expired':
        return { element: expiredView(doc, state.expiresAt, dates), focus: null, title: siteTitle('This issue has expired') };
      case 'content-rejected':
        return { element: contentRejectedView(doc, state.error, state.opened, { ...openHooks, ...keepHooks(state.source), details }), focus: null, title: siteTitle(errorCopy(state.error).title) };
      case 'render-failed':
        return { element: renderFailedView(doc, state.opened, state.failure, { ...openHooks, ...keepHooks(state.source), details }), focus: null, title: siteTitle(RENDER_FAILED) };
      case 'verified':
        return readingView(state.session, state.edition);
    }
  }

  function render(focus: boolean) {
    revokeBlobs();
    let built: ReturnType<typeof content>;
    try {
      built = content();
    } catch (error) {
      // Building the page from verified content failed: keep the bytes, show nothing of the edition.
      if (state.kind !== 'verified') throw error;
      revokeBlobs();
      state = { kind: 'render-failed', source: state.session.source, opened: state.session.opened, failure: error instanceof Error ? error.name : 'Error' };
      built = content();
    }
    sheet = built.sheet ?? null;
    frame.main.replaceChildren(built.element);
    // The entry's menu exists only while an entry shows, floating over its page; every other view clears it.
    placedActions?.remove();
    placedActions = built.actions ?? null;
    if (placedActions) frame.element.prepend(placedActions);
    floating.follow(placedActions);
    root.setAttribute('data-reader-state', state.kind);
    // Whether the page is the publication's own (the host shows no site header) or the site's.
    root.setAttribute('data-reader-look', sheet ? 'publication' : 'site');
    doc.title = built.title;
    applyPreferences(root, sheet?.element ?? null, sheet?.branding ?? null, preferences);
    if (focus) (built.focus ?? built.element.querySelector<HTMLElement>('h1[tabindex]') ?? frame.main).focus({ preventScroll: true });
    if (focus) view.scrollTo?.(0, 0);
    options.onStateChange?.(state);
  }

  function announce() {
    switch (state.kind) {
      case 'verified':
        frame.status(`Signature valid for publisher ${shortFingerprint(state.session.opened.publisherId)}.`, 'quiet');
        break;
      case 'expired':
        frame.status(expiredLine(state.expiresAt, dates), 'quiet');
        break;
      case 'rejected':
      case 'content-rejected':
      case 'render-failed':
        {
          const copy = state.kind === 'render-failed' ? { title: RENDER_FAILED } : errorCopy(state.error);
          frame.status([copy.title, 'Nothing is shown', ...(copy.action ? [copy.action.replace(/\.$/, '')] : [])].join('. ') + '.', 'quiet');
        }
        break;
    }
  }

  // ---- Opening ----

  async function open(source: ReaderSource | null, focus: boolean): Promise<ReaderState> {
    // The same received link again (back or forward) shows the same entry without checking it again.
    if (source?.kind === 'url' && state.kind === 'verified' && state.session.payload !== null && payloadOf(source) === state.session.payload) {
      generation++;
      render(focus);
      return state;
    }
    return verifyAndShow(source, focus);
  }

  async function verifyAndShow(source: ReaderSource | null, focus: boolean): Promise<ReaderState> {
    const mine = ++generation;
    controller?.abort();
    controller = null;
    if (source === null) {
      state = { kind: 'empty' };
      render(focus);
      return state;
    }
    controller = new view.AbortController();
    state = { kind: 'verifying', source };
    render(false);
    const settled = await verifySource(source, {
      profile: options.profile,
      ...(options.now === undefined ? {} : { now: options.now }),
      signal: controller.signal,
      ...(options.createWorker ? { createWorker: options.createWorker } : {}),
    });
    if (mine !== generation) return state;
    state = settled;
    render(focus);
    announce();
    return state;
  }

  function select(edition: Digest): boolean {
    if (state.kind !== 'verified') return false;
    const next = selectEdition(state.session, edition);
    if (next === null) {
      frame.status('That issue is not in this link.', 'failure');
      return false;
    }
    state = next;
    render(true);
    options.onNavigate?.(edition, editionHref(next.session, edition, options.readerOrigin));
    return true;
  }

  function setPreferences(next: ReaderPreferences) {
    preferences = next;
    display.show(next);
    applyPreferences(root, sheet?.element ?? null, sheet?.branding ?? null, next);
    options.preferencesStore?.save(next);
  }

  display.show(preferences);
  if (options.source) {
    render(false);
    void verifyAndShow(options.source, false);
  } else {
    render(false);
  }

  return {
    get state() {
      return state;
    },
    get preferences() {
      return preferences;
    },
    open: (source) => open(source, true),
    select,
    setPreferences,
    destroy() {
      generation++;
      controller?.abort();
      revokeBlobs();
      frame.stop();
      floating.stop();
      placedActions?.remove();
      root.replaceChildren();
      root.classList.remove('mr-reader');
      root.removeAttribute('data-reader-state');
      root.removeAttribute('data-reader-look');
    },
  };
}
