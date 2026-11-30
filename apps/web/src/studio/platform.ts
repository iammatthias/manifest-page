// Every belief Studio holds about the platform's passkey behavior, one function each (DESIGN 32.18,
// "Platform assumptions"; 32.19 part 5; 32.20). Each is an ASSUMPTION, or READ FROM THE PAGE (an
// answer the browser gives at the time), and the source is named in its comment. The device page
// `/prompts` measures them. When a device shows otherwise, the answer here changes and the product
// follows; no other file repeats a belief.

/**
 * ASSUMPTION, MEASURED on the owner's two devices only (Chromium on the Mac, Safari on the iPhone,
 * one passkey): a large-blob read and write cannot go in one `get()`; both engines refused before
 * any prompt. Source: `factory/experiments/publication-keys/results.md`, "Passkey prompts: the
 * owner's runs". Still a belief for every other device. If a device shows otherwise: the read of a
 * pair rides the write's own call, so every pair becomes one prompt and the first visit two.
 */
export const readAndWriteShareOnePrompt = (): boolean => false;

/**
 * ASSUMPTION, MEASURED on the same two devices and one passkey: a second `get()` followed the first
 * from one tap with no new tap, once focus was back. Source: results.md, same section. Still a belief
 * for every other device. If a device shows otherwise: every pair shows "Continue" between its prompts.
 */
export const nextPromptNeedsNoTap = (): boolean => true;

/**
 * ASSUMPTION: an awaited signature may stand between the tap and `get()` at no cost. Source:
 * results.md, "Passkey prompts". If a device shows otherwise: writes are sealed when armed, and the
 * tap's checks stay as they are.
 */
export const sealsAtTheTap = (): boolean => true;

/**
 * DESIGN 33.12, assumptions a login rests on, each unverified on a device. `discoveryReadCarriesPrf`:
 * a `get()` with no allow list evaluates PRF for whichever passkey the person picks; if not, a held
 * account opens and its first write reads again (2 from one tap), and one not held goes to recovery.
 * `discoverySheetListsEveryPasskey`: with no allow list the sheet offers every manifest.page passkey on
 * the device, synced ones included; if not, a passkey made elsewhere is not reachable on that platform.
 * `userHandleIsTheOneCreated`: an assertion returns the `user.id` set at the creation; if not, a
 * founding passkey opens its account only through its value. Named here; no code branches on them.
 */
export const discoveryReadCarriesPrf = (): boolean => true;
export const discoverySheetListsEveryPasskey = (): boolean => true;
export const userHandleIsTheOneCreated = (): boolean => true;

/**
 * READ FROM THE PAGE: `PublicKeyCredential.signalCurrentUserDetails` exists (Chrome and Edge 132 and
 * later, Safari 26; DESIGN 33.5, 33.12). Where it does not, no Rename is offered. ASSUMPTION,
 * unverified: a resolved call renames that one passkey in the sheet and the passwords app; Apple 26 is
 * reported to touch only that user id. If a device shows otherwise, the sheet keeps the old name.
 */
export const canRenamePasskey = (): boolean => typeof (globalThis.PublicKeyCredential as { signalCurrentUserDetails?: unknown } | undefined)?.signalCurrentUserDetails === 'function';

/**
 * READ FROM THE PAGE, with an ASSUMPTION for engines that cannot say: `getClientCapabilities()`
 * answers `'extension:prf'` before the "Create passkey" button is enabled (32.19 part 5). Only an
 * answer of `false` (or no `true`) from an engine that answers means no PRF. An engine without
 * `getClientCapabilities` gives `undefined`, and unknown is not unsupported: it answers true, and
 * the creation's own result decides (`keyAtCreation`). If an engine says `true` and returns none:
 * the same `no-prf` path, after the passkey was made.
 */
export function prfSupported(capabilities: Record<string, boolean> | undefined): boolean {
  if (capabilities === undefined) return true;
  return capabilities['extension:prf'] === true;
}

/** What `create()` returned for the PRF extension: `getClientExtensionResults().prf`. */
type PrfCreation = { prf?: { enabled?: boolean; results?: { first?: ArrayBuffer | Uint8Array } } } | undefined;

/**
 * READ FROM THE PAGE: what the creation's PRF result is (32.19 part 5, 32.20). A result is a key
 * for the first write. `enabled` with no result is a passkey that has PRF and gave none at creation
 * (Safari is not measured here): the first write runs a read first. `enabled` false or absent: the
 * passkey has no PRF, so Studio signs and does not write ("This browser cannot save to your passkey").
 */
export function keyAtCreation(results: PrfCreation): { kind: 'key'; prf: Uint8Array } | { kind: 'read-first' } | { kind: 'no-prf' } {
  const first = results?.prf?.results?.first;
  if (first !== undefined) return { kind: 'key', prf: first instanceof Uint8Array ? first : new Uint8Array(first) };
  return results?.prf?.enabled === true ? { kind: 'read-first' } : { kind: 'no-prf' };
}

/**
 * ASSUMPTION, MEASURED in Chromium on the owner's Mac only: the PRF result at creation is the result
 * of every later read (one fingerprint across creation and later calls, and on the iPhone). Not
 * measured in Safari, Firefox or any other engine, so those answer false. Chromium-family means a
 * user agent that contains `Chrome/`. `learnedOtherwise`: this browser saw a `rekey` or a creation
 * key a read did not return. If false: the creation's result is not used, and the first write runs a
 * read first (one more prompt).
 */
export const creationKeyIsTheReadKey = (userAgent: string, learnedOtherwise: boolean): boolean => !learnedOtherwise && userAgent.includes('Chrome/');

/**
 * ASSUMPTION: a key derived while the answer came through another device (`cross-platform`) may
 * differ from the key on the passkey's own device. Source: 32.19 part 2; not measured for the QR or
 * hybrid path. If a path is measured to give the same key: this becomes true for that path, and it
 * may make the first write.
 */
export const keyThroughAnotherDeviceIsTheSame = (): boolean => false;

/**
 * ASSUMPTION (32.20 C11): the passkey's own authenticator answered when the credential the browser
 * returned says `platform`, or when this browser made it as a roaming key (a creation here that
 * reported only `usb`, `nfc` or `ble` transports), which can never be reached through another
 * device. Unmeasured: the transports a real security key reports. If a roaming key shows another
 * transport list: it answers `cross-platform` and takes the cautious rows of `judge`.
 */
export const ownAuthenticatorAnswered = (attachment: string | null | undefined, madeHereAsRoamingKey: boolean): 'platform' | 'cross-platform' =>
  attachment === 'platform' || madeHereAsRoamingKey ? 'platform' : 'cross-platform';

declare global {
  /** Chromium engines only (User-Agent Client Hints). */
  interface Navigator {
    readonly userAgentData?: unknown;
  }
}

/**
 * GUESS, before any passkey exists (owner, 2026-11-30): whether a passkey made here may carry issues
 * to another device. Only Apple Passwords on iPhone, iPad and Mac is measured to carry a large value
 * (results.md; the owner's post of 2026-11-29). Chromium caps every write at 2 KB on any system, and
 * only Chromium-family engines expose `navigator.userAgentData`, so its presence or `Chrome/` in the
 * user agent answers no; otherwise the user agent must name an Apple device (iPadOS reports
 * `Macintosh`). It is a guess: a user agent can be changed, and the provider that holds the passkey
 * (another password manager on a Mac) is not visible to the page. What the passkey then does decides
 * (`carryOf` in passkey-value.ts).
 */
export const mayCarry = (userAgent: string, userAgentData: unknown): boolean => userAgentData === undefined && !userAgent.includes('Chrome/') && /iPhone|iPad|Macintosh/.test(userAgent);

// ---- A second passkey call that follows a first ----

export type Focus = { hasFocus(): boolean; whenFocused(timeoutMs: number): Promise<boolean> };

/** The longest the chain waits for focus before it asks anyway. */
const FOCUS_WAIT_MS = 2000;
const FOCUS_POLL_MS = 50;

/** The browser's focus: `document.hasFocus()`, and a poll until it holds, since a document has no event for it that every engine sends. */
export function documentFocus(document: Pick<Document, 'hasFocus'>): Focus {
  return {
    hasFocus: () => document.hasFocus(),
    async whenFocused(timeoutMs) {
      const from = performance.now();
      while (!document.hasFocus()) {
        if (performance.now() - from >= timeoutMs) return false;
        await new Promise((resolve) => setTimeout(resolve, FOCUS_POLL_MS));
      }
      return true;
    },
  };
}

/** No person can answer a sheet in this time, so a call refused sooner never showed one. */
const NO_SHEET_UNDER_MS = 400;

/**
 * ASSUMPTION: a failure after under 400 ms is the engine refusing before any prompt (WebKit refuses
 * while "the document is not focused", which holds just after a sheet closes), and a person needs
 * longer to cancel. Source: results.md, "Passkey prompts", question 2; the 400 ms itself is a guess
 * (the experiment page used 1500 ms). If a device shows otherwise: a refusal is mistaken for a
 * cancel (the chain gives up and the person taps again) or a cancel for a refusal (one repeat
 * prompt). No logic depends on an error's NAME: the engines differ.
 */
export const refusedByElapsedTime = (_error: unknown, elapsedMs: number): boolean => elapsedMs < NO_SHEET_UNDER_MS;

/**
 * ASSUMPTION: a get() that carried a write was refused whole for the write's size (Chromium's own
 * check, made before it asks the authenticator, DESIGN 27.6 and 32.18 N9) when all of these hold: it
 * failed before any person could answer a sheet (`refusedByElapsedTime`), the page had focus at the
 * call (so it was not WebKit's refusal of an unfocused document), and the write was larger than 2 KB
 * and than any value this browser saw the passkey hold. No logic reads the error's NAME: Chromium says
 * `NotSupportedError` and WebKit `NotAllowedError` (32.18). The caller then makes the same call
 * without the write, and learns the limit only once that call is answered. If a device shows
 * otherwise: a fast cancel of a first, large write is asked once more without its write (one more
 * prompt), or a refusal over a size already written is shown as a cancel.
 *
 * MEASURED in Helium (the owner's post, 2026-11-29) and on the virtual authenticator: a write over
 * 2 KB fails with `NotSupportedError`, never a person's cancel (`NotAllowedError`), so that name on a
 * write over 2 KB is a refusal of the size whatever the time, focus or sizes seen (`sizeRefused`).
 */
export const refusedWholeForItsWrite = (at: { error: unknown; elapsedMs: number; focused: boolean; bytes: number; largestWritten: number }): boolean =>
  sizeRefused(at.error, at.bytes) || (refusedByElapsedTime(at.error, at.elapsedMs) && at.focused && at.bytes > Math.max(at.largestWritten, WHOLE_REFUSAL_FLOOR));

/** Chromium's own refusal of a write over 2 KB: certain, so it is learned before any call is made again. */
export const sizeRefused = (error: unknown, bytes: number): boolean => bytes > WHOLE_REFUSAL_FLOOR && errorName(error) === 'NotSupportedError';

/** The browser's error name, also where passkey.ts has wrapped it in a cancel (its detail is the name). */
const errorName = (error: unknown) => (error instanceof Error && error.name === 'Error' ? error.message : (error as { name?: unknown } | null)?.name);

/** MEASURED on Chromium (DESIGN 27.6): its whole-request check refuses writes over 2 KB, so a write no larger is never refused whole for its size. */
const WHOLE_REFUSAL_FLOOR = 2048;

export type Chained<T> ={ ok: true; value: T } | { ok: false; reason: 'needs-tap' };

/**
 * Runs a second passkey call that follows a first with no new tap. It waits for focus and calls. When
 * the call fails in a way `refusedWithoutPrompt` says was a refusal before any prompt, it waits for
 * focus and calls once more; a second refusal answers `needs-tap`, and the surface shows "Continue".
 * Any other failure (the person cancelled) is rethrown. Where `nextPromptNeedsNoTap` is false it
 * answers `needs-tap` at once.
 */
export async function chained<T>(
  call: () => Promise<T>,
  focus: Focus,
  refusedWithoutPrompt: (error: unknown, elapsedMs: number) => boolean = refusedByElapsedTime,
  options: { noTapNeeded?: () => boolean; clock?: () => number } = {},
): Promise<Chained<T>> {
  const { noTapNeeded = nextPromptNeedsNoTap, clock = () => performance.now() } = options;
  if (!noTapNeeded()) return { ok: false, reason: 'needs-tap' };
  for (let attempt = 0; attempt < 2; attempt++) {
    await focus.whenFocused(FOCUS_WAIT_MS);
    const started = clock();
    try {
      return { ok: true, value: await call() };
    } catch (error) {
      if (!refusedWithoutPrompt(error, clock() - started)) throw error;
    }
  }
  return { ok: false, reason: 'needs-tap' };
}
