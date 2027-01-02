// The publisher's side of short links, for Studio and the `manifest` command (DESIGN 34.4, 34.6): each op asks for a nonce, is signed by one
// passkey sheet and is sent to the Worker on Studio's own origin. Keys are made and kept here: the
// request carries ciphertext and digests, never an issue key, a list key, a seed or a credential ID.
// `sign` is the browser's WebAuthn get(), or a software key in tests.
import { encodeBase64Url, sha256 } from '@manifest/protocol';
import { digestOf, encryptIssue, newKey, randomSlug, wrapKey } from './crypto';
import { challengeJson, type Assertion, type Environment, type ErrorCode, type GrantRow, type ListState, type ManyItem, type Op, type ShortKey } from './shape';

export interface ShortDeps {
  /** A fetch on Studio's origin. */
  fetch: typeof fetch;
  environment: Environment;
  readerOrigin: string;
  /** The key IDs this device can sign with for the open account, the one it signs with most often first. */
  keys: readonly string[];
  /** One passkey sheet over `challenge` by the passkey of `keyId`. `text` is what `challenge` is the SHA-256 of, for a signer that shows or checks it. */
  sign(challenge: Uint8Array<ArrayBuffer>, keyId: string, text: string): Promise<Assertion>;
}

/** A refusal from the Worker by its code, no answer from it, or a browser that could not save a short link. */
export class ShortError extends Error {
  constructor(
    readonly code: ErrorCode | 'network' | 'not-kept' | 'not-settled',
    readonly status: number,
  ) {
    super(code);
  }
}

const post = <T>(deps: ShortDeps, path: string, body: unknown) => ask<T>(deps, path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
export const get = <T>(deps: ShortDeps, path: string) => ask<T>(deps, path, { cache: 'no-store' });

async function ask<T>(deps: ShortDeps, path: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await deps.fetch(path, init);
  } catch {
    throw new ShortError('network', 0);
  }
  const answer = (await response.json().catch(() => ({}))) as T & { error?: ErrorCode };
  if (!response.ok) throw new ShortError(answer.error ?? 'unavailable', response.status);
  return answer;
}

export interface Access {
  /** The key IDs the Worker accepts for this publisher: enrolled at its current grant, or configured for an admin. */
  keyIds: string[];
  admin: boolean;
  nonce: string;
}

/** Publishers the Worker has refused since this page loaded. None asks for a nonce again until the next load reads who is invited (34.15). */
const refused = new Set<string>();

/** Whether this publisher may make short links, and with which keys. Null when it may not; throws on any other failure. */
async function access(deps: ShortDeps, publisher: string): Promise<Access | null> {
  if (refused.has(publisher)) return null;
  try {
    return await post<Access>(deps, '/s/api/nonce', { publisher });
  } catch (error) {
    if (!(error instanceof ShortError && error.code === 'not-allowed')) throw error;
    refused.add(publisher);
    return null;
  }
}

/** One nonce per publisher, asked for before the tap that spends it. */
const waiting = new Map<string, { at: number; answer: Promise<Access | null>; held?: Access | null }>();
/** A nonce lives five minutes (shape.ts NONCE_SECONDS); one this old could lapse while the sheet is open. */
const NONCE_READY_MS = 4 * 60_000;

/**
 * Asks for the next op's nonce now. A screen calls it before it enables a button, so nothing waits on
 * the network between the tap and the passkey sheet: iOS may refuse a sheet that has lost the tap.
 */
export function warm(deps: ShortDeps, publisher: string): Promise<Access | null> {
  const held = waiting.get(publisher);
  if (held && Date.now() - held.at < NONCE_READY_MS) return held.answer;
  const asked: { at: number; answer: Promise<Access | null>; held?: Access | null } = { at: Date.now(), answer: access(deps, publisher) };
  waiting.set(publisher, asked);
  asked.answer.then(
    (granted) => (asked.held = granted),
    () => waiting.delete(publisher),
  );
  return asked.answer;
}

/** Whether the next op's nonce is here and young enough, so that a tap now opens the sheet at once. */
export function isReady(publisher: string): boolean {
  const asked = waiting.get(publisher);
  return asked?.held !== undefined && Date.now() - asked.at < NONCE_READY_MS;
}

/** Takes the waiting nonce, or asks for one: each is spent once. */
function spend(deps: ShortDeps, publisher: string): Promise<Access | null> {
  const answer = warm(deps, publisher);
  waiting.delete(publisher);
  return answer;
}

/** A nonce taken for one op, and the key that will sign it. */
export interface Reserved {
  nonce: string;
  keyId: string;
}

/**
 * Takes the nonce of one op. The challenge names the key, so the key is chosen here: the first of this
 * device's keys that the Worker accepts and, when `within` is given, that is among those too. A link
 * saved after this cannot land more than a nonce's life after the time it is saved with.
 */
export async function reserve(deps: ShortDeps, publisher: string, within?: readonly string[]): Promise<Reserved> {
  const granted = await spend(deps, publisher);
  const keyId = granted && deps.keys.find((id) => granted.keyIds.includes(id) && (!within || within.includes(id)));
  if (!granted || !keyId) throw new ShortError('not-allowed', 403);
  return { nonce: granted.nonce, keyId };
}

/** One op, signed by one sheet. What it returns sends it. */
export async function signed<T = Record<string, unknown>>(deps: ShortDeps, publisher: string, { nonce, keyId }: Reserved, op: Op, bytes: { ciphertext?: Uint8Array; wrappedKey?: Uint8Array; items?: ManyItem[] } = {}): Promise<() => Promise<T>> {
  const challenge = challengeJson({ purpose: 'short-write', v: 1, environment: deps.environment, publisher, keyId, nonce, op });
  const assertion = await deps.sign(await sha256(new TextEncoder().encode(challenge)), keyId, challenge);
  const body = {
    publisher,
    keyId,
    nonce,
    op,
    ...(bytes.ciphertext ? { ciphertext: encodeBase64Url(bytes.ciphertext) } : {}),
    ...(bytes.wrappedKey ? { wrappedKey: encodeBase64Url(bytes.wrappedKey) } : {}),
    ...(bytes.items ? { items: bytes.items } : {}),
    assertion,
  };
  return () =>
    post<T>(deps, '/s/api/write', body).catch((error: unknown) => {
      if (error instanceof ShortError && error.code === 'not-allowed') refused.add(publisher);
      throw error;
    });
}

const write = async <T = Record<string, unknown>>(deps: ShortDeps, publisher: string, op: Op, bytes?: { wrappedKey: Uint8Array }, within?: readonly string[]): Promise<T> => (await signed<T>(deps, publisher, await reserve(deps, publisher, within), op, bytes))();

/** What Studio keeps for each short link it made, in the account's local store. */
export interface KeptShortLink {
  slug: string;
  /** The issue key, the fragment's `k`. */
  key: string;
  url: string;
  publicationId: string;
  editionId: string;
  /** SHA-256 of the stored ciphertext, which "Add to list" signs. */
  ciphertext: string;
  /** The key IDs active in the final epoch of the link this short link holds: only they can list it (34.14 item 2). */
  linkKeys: string[];
  createdAt: string;
  /** The list generation this browser listed it at, or null. It is listed while the list is on at that generation. */
  listed: number | null;
  /** The Worker never answered when it was made, so it may not exist (34.17 item 2). */
  unconfirmed?: true;
}

/** A publication's list: its key and locator, derived from any of its links (crypto.ts `listSecretsOf`). */
export interface ListSecrets {
  listKey: Uint8Array;
  locator: string;
}

export const shortUrl = (readerOrigin: string, slug: string, key: Uint8Array) => `${readerOrigin}/s/${slug}#k=${encodeBase64Url(key)}`;

/** How many times a put tries new words after a clash before it gives up. Each try is one sheet. */
const SLUG_TRIES = 3;

/** Where the device keeps its short links. */
export interface LinkStore {
  /** Throws when the link cannot be saved. */
  keep(link: KeptShortLink): void;
  drop(slug: string): void;
  /** Words this device already has a link for: saving new ones under them would lose its key. */
  has(slug: string): boolean;
}

/** A nonce lasts five minutes, so a put nobody answered cannot land after this. */
const LANDED_BY = 6 * 60_000;
/** Whether "no such link" is final for a link this device made. Until then, one sent by another tab may still be on its way. */
export const isSettled = (link: KeptShortLink, now = Date.now()): boolean => !link.unconfirmed || now - Date.parse(link.createdAt) > LANDED_BY;

/** The Worker did not say what became of an op it was sent: no answer came, or a fault did. A refusal has a code of its own. */
export const unanswered = (error: unknown) => !(error instanceof ShortError) || error.code === 'network' || error.code === 'unavailable';

export interface ShortenInput {
  publisher: string;
  link: string;
  publicationId: string;
  editionId: string;
  expiresAt: string | null;
  linkKeys: string[];
  list: (ListSecrets & { generation: number }) | null;
}

/**
 * Shortens one issue link (34.6): a new issue key, the link's fragment under it, one sheet. When the
 * publication's list is on at `list.generation`, the same op lists it, signed by a key of the link.
 * Words already used answer 409, and new ones are tried with a new sheet. `store` has the link before
 * anything is sent, and not after a refusal; with no answer it stays, unconfirmed, and is never sent
 * again (34.17 item 2).
 */
export async function shorten(deps: ShortDeps, input: ShortenInput, store: LinkStore): Promise<KeptShortLink> {
  const { publicationId, editionId, linkKeys, list } = input;
  for (let attempt = 1; ; attempt++) {
    let slug = randomSlug();
    while (store.has(slug)) slug = randomSlug();
    const issueKey = newKey();
    const ciphertext = await encryptIssue(issueKey, slug, input.link.slice(input.link.indexOf('#') + 1));
    const wrappedKey = list ? await wrapKey(list.listKey, slug, issueKey) : undefined;
    const digest = await digestOf(ciphertext);
    const op: Op = { kind: 'put-issue', slug, ciphertext: digest, expiresAt: input.expiresAt, locator: list?.locator ?? null, wrappedKey: wrappedKey ? await digestOf(wrappedKey) : null, listGeneration: list?.generation ?? null };
    const reserved = await reserve(deps, input.publisher, list ? linkKeys : undefined);
    const link: KeptShortLink = { slug, key: encodeBase64Url(issueKey), url: shortUrl(deps.readerOrigin, slug, issueKey), publicationId, editionId, ciphertext: digest, linkKeys, createdAt: new Date().toISOString(), listed: op.listGeneration };
    const unconfirmed = { ...link, unconfirmed: true as const };
    // Before the sheet: a browser that cannot save asks for no passkey.
    store.keep(unconfirmed);
    let sent = false;
    try {
      const send = await signed(deps, input.publisher, reserved, op, { ciphertext, ...(wrappedKey ? { wrappedKey } : {}) });
      sent = true;
      await send();
    } catch (error) {
      if (sent && unanswered(error)) return unconfirmed;
      store.drop(slug);
      if (error instanceof ShortError && error.code === 'slug-taken' && attempt < SLUG_TRIES) continue;
      throw error;
    }
    try {
      store.keep(link);
    } catch {
      // The link works and the unconfirmed copy has its key: it must not read as a link that was never made.
      return unconfirmed;
    }
    return link;
  }
}

/** "Add to list" for a short link this device made (34.6, 34.14 item 2): one sheet, by a key active in the link's own final epoch. */
export async function addToList(deps: ShortDeps, publisher: string, kept: KeptShortLink, list: ListSecrets & { generation: number }, issueKey: Uint8Array): Promise<void> {
  const wrapped = await wrapKey(list.listKey, kept.slug, issueKey);
  const op: Op = { kind: 'list-issue', slug: kept.slug, locator: list.locator, ciphertext: kept.ciphertext, wrappedKey: await digestOf(wrapped), listGeneration: list.generation };
  await write(deps, publisher, op, { wrappedKey: wrapped }, kept.linkKeys);
}

/** Whether the Worker accepts a key that can list this short link: if not, Studio offers "Make a new short link". */
export const canList = (deps: Pick<ShortDeps, 'keys'>, granted: Access, kept: Pick<KeptShortLink, 'linkKeys'>) => deps.keys.some((id) => granted.keyIds.includes(id) && kept.linkKeys.includes(id));

export const unlist = (deps: ShortDeps, publisher: string, slug: string) => write(deps, publisher, { kind: 'unlist-issue', slug });

/** "Remove short link": this URL only. */
export const removeShortLink = (deps: ShortDeps, publisher: string, slug: string) => write(deps, publisher, { kind: 'delete', slug });

/** The list's state, which every device reads before it shows the setting. */
export async function listState(deps: ShortDeps, publisher: string, locator: string): Promise<ListState> {
  const state = await post<ListState>(deps, '/s/api/list-state', { publisher, locator });
  // An answer cut short must not read as a list that is off.
  if (typeof state.on !== 'boolean' || !Number.isSafeInteger(state.generation)) throw new ShortError('unavailable', 0);
  return state;
}

/** "On": a new list row and its short link, one sheet. */
export async function listOn(deps: ShortDeps, publisher: string, list: ListSecrets, expectedGeneration: number): Promise<ListState & { url: string }> {
  for (let attempt = 1; ; attempt++) {
    const slug = randomSlug();
    try {
      const answer = await write<{ list: ListState }>(deps, publisher, { kind: 'list-on', locator: list.locator, slug, expectedGeneration });
      return { ...answer.list, url: shortUrl(deps.readerOrigin, slug, list.listKey) };
    } catch (error) {
      if (error instanceof ShortError && error.code === 'slug-taken' && attempt < SLUG_TRIES) continue;
      throw error;
    }
  }
}

export async function listOff(deps: ShortDeps, publisher: string, list: ListSecrets, expectedGeneration: number): Promise<ListState> {
  return (await write<{ list: ListState }>(deps, publisher, { kind: 'list-off', locator: list.locator, expectedGeneration })).list;
}

// ---- /admin ----

export const adminRead = async (deps: ShortDeps, admin: string) => (await write<{ grants: GrantRow[] }>(deps, admin, { kind: 'admin-read' })).grants;
export const grant = (deps: ShortDeps, admin: string, target: { publisher: string; keys: ShortKey[]; epoch: number }, expectedGeneration: number) =>
  write(deps, admin, { kind: 'grant', ...target, expectedGeneration });
export const revoke = (deps: ShortDeps, admin: string, publisher: string, expectedGeneration: number) => write(deps, admin, { kind: 'revoke', publisher, expectedGeneration });
export const purge = (deps: ShortDeps, admin: string, publisher: string, expectedGeneration: number) => write(deps, admin, { kind: 'purge', publisher, expectedGeneration });

/** The words Studio shows for a refusal. */
export function refusalText(error: unknown): string {
  const code = error instanceof ShortError ? error.code : 'unavailable';
  switch (code) {
    case 'not-allowed':
      return 'This account cannot make short links.';
    case 'rate-limited':
      return 'Too many requests. Wait a minute and try again.';
    case 'quota':
      return 'This account has as many short links as it can hold. Remove one first.';
    case 'list-changed':
    case 'generation':
    case 'changed':
      return 'This changed on another device. Try again.';
    case 'slug-taken':
      return 'Those words were taken. Try again.';
    case 'epoch':
      return 'This link is older than the grant. Use a newer link.';
    case 'not-settled':
      return 'Studio cannot tell yet whether this short link was made. Try again in a few minutes.';
    case 'not-kept':
      return 'This browser could not save the short link. Free some space and try again.';
    case 'network':
      return 'Studio could not reach manifest.page. Check your connection and try again.';
    default:
      return 'That did not work. Try again.';
  }
}
