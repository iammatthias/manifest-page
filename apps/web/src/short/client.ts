// Studio's side of short links (DESIGN 34.4, 34.6): each op asks for a nonce, is signed by one
// passkey sheet and is sent to the Worker on Studio's own origin. Keys are made and kept here: the
// request carries ciphertext and digests, never an issue key, a list key, a seed or a credential ID.
// `sign` is the browser's WebAuthn get(), or a software key in tests.
import { decodeBase64Url, encodeBase64Url, sha256 } from '@manifest/protocol';
import { digestOf, encryptIssue, newKey, randomSlug, wrapKey } from './crypto';
import { challengeJson, type Assertion, type Environment, type ErrorCode, type GrantRow, type ListState, type Op, type ShortKey } from './shape';

export interface ShortDeps {
  /** A fetch on Studio's origin. */
  fetch: typeof fetch;
  environment: Environment;
  readerOrigin: string;
  /** The key IDs this device can sign with for the open account, the one it signs with most often first. */
  keys: readonly string[];
  /** One passkey sheet over `challenge` by the passkey of `keyId`. */
  sign(challenge: Uint8Array<ArrayBuffer>, keyId: string): Promise<Assertion>;
}

/** A refusal from the Worker by its code, no answer from it, or a browser that could not save a short link. */
export class ShortError extends Error {
  constructor(
    readonly code: ErrorCode | 'network' | 'not-kept',
    readonly status: number,
  ) {
    super(code);
  }
}

async function post<T>(deps: ShortDeps, path: string, body: unknown): Promise<T> {
  let response: Response;
  try {
    response = await deps.fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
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
const waiting = new Map<string, { at: number; answer: Promise<Access | null> }>();
/** A nonce lives five minutes (shape.ts NONCE_SECONDS); one this old could lapse while the sheet is open. */
const NONCE_READY_MS = 4 * 60_000;

/**
 * Asks for the next op's nonce now. A screen calls it before it enables a button, so nothing waits on
 * the network between the tap and the passkey sheet: iOS may refuse a sheet that has lost the tap.
 */
export function warm(deps: ShortDeps, publisher: string): Promise<Access | null> {
  const held = waiting.get(publisher);
  if (held && Date.now() - held.at < NONCE_READY_MS) return held.answer;
  const answer = access(deps, publisher);
  waiting.set(publisher, { at: Date.now(), answer });
  answer.catch(() => waiting.delete(publisher));
  return answer;
}

/** Takes the waiting nonce, or asks for one: each is spent once. */
function spend(deps: ShortDeps, publisher: string): Promise<Access | null> {
  const answer = warm(deps, publisher);
  waiting.delete(publisher);
  return answer;
}

/**
 * One op: a fresh nonce, one sheet, one write. The challenge names the key, so the key is chosen
 * first: the first of this device's keys that the Worker accepts and, when `within` is given, that is
 * among those too.
 */
async function write<T = Record<string, unknown>>(deps: ShortDeps, publisher: string, op: Op, bytes: { ciphertext?: Uint8Array; wrappedKey?: Uint8Array } = {}, within?: readonly string[]): Promise<T> {
  const granted = await spend(deps, publisher);
  const keyId = granted && deps.keys.find((id) => granted.keyIds.includes(id) && (!within || within.includes(id)));
  if (!granted || !keyId) throw new ShortError('not-allowed', 403);
  const { nonce } = granted;
  const challenge = challengeJson({ purpose: 'short-write', v: 1, environment: deps.environment, publisher, keyId, nonce, op });
  const assertion = await deps.sign(await sha256(new TextEncoder().encode(challenge)), keyId);
  return post<T>(deps, '/s/api/write', {
    publisher,
    keyId,
    nonce,
    op,
    ...(bytes.ciphertext ? { ciphertext: encodeBase64Url(bytes.ciphertext) } : {}),
    ...(bytes.wrappedKey ? { wrappedKey: encodeBase64Url(bytes.wrappedKey) } : {}),
    assertion,
  }).catch((error: unknown) => {
    if (error instanceof ShortError && error.code === 'not-allowed') refused.add(publisher);
    throw error;
  });
}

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
}

/** A publication's list: its key and locator, derived from any of its links (crypto.ts `listSecretsOf`). */
export interface ListSecrets {
  listKey: Uint8Array;
  locator: string;
}

export const shortUrl = (readerOrigin: string, slug: string, key: Uint8Array) => `${readerOrigin}/s/${slug}#k=${encodeBase64Url(key)}`;

/** How many times a put tries new words after a clash before it gives up. Each try is one sheet. */
const SLUG_TRIES = 3;

/**
 * A put as it is kept before it is sent: the short link it makes, and the exact op and bytes. An
 * answer can be lost after the row was made, and only the same bytes are an exact retry (34.14 item 4).
 */
export interface Put {
  link: KeptShortLink;
  op: Extract<Op, { kind: 'put-issue' }>;
  ciphertext: string;
  wrappedKey: string | null;
}

/** Where the device keeps a put that has not been answered. */
export interface PutStore {
  /** Throws when the put cannot be kept: then nothing is sent. */
  keep(put: Put): void;
  drop(put: Put): void;
}

/** Refusals that show the put has no live row, so its words and bytes are of no more use. After any other failure it may have one. */
const NO_ROW: ReadonlySet<string> = new Set<ErrorCode>(['slug-taken', 'quota', 'list-changed', 'bad-request']);

export interface ShortenInput {
  publisher: string;
  link: string;
  publicationId: string;
  editionId: string;
  expiresAt: string | null;
  linkKeys: string[];
  list: (ListSecrets & { generation: number }) | null;
}

async function newPut(deps: ShortDeps, input: ShortenInput, now: Date): Promise<Put> {
  const slug = randomSlug();
  const issueKey = newKey();
  const ciphertext = await encryptIssue(issueKey, slug, input.link.slice(input.link.indexOf('#') + 1));
  const wrapped = input.list ? await wrapKey(input.list.listKey, slug, issueKey) : null;
  const digest = await digestOf(ciphertext);
  return {
    link: { slug, key: encodeBase64Url(issueKey), url: shortUrl(deps.readerOrigin, slug, issueKey), publicationId: input.publicationId, editionId: input.editionId, ciphertext: digest, linkKeys: input.linkKeys, createdAt: now.toISOString() },
    op: { kind: 'put-issue', slug, ciphertext: digest, expiresAt: input.expiresAt, locator: input.list?.locator ?? null, wrappedKey: wrapped ? await digestOf(wrapped) : null, listGeneration: input.list?.generation ?? null },
    ciphertext: encodeBase64Url(ciphertext),
    wrappedKey: wrapped ? encodeBase64Url(wrapped) : null,
  };
}

/**
 * Shortens one issue link (34.6): a new issue key, the link's fragment under it, one sheet. When the
 * publication's list is on at `list.generation`, the same op lists it. Words already used answer 409,
 * and new ones are tried with a new sheet. `unanswered` is a put of this issue that was sent before
 * and never answered: it is sent again as it was, under any key the Worker accepts. `store` holds the
 * put it returns until the caller has kept the link.
 */
export async function shorten(deps: ShortDeps, input: ShortenInput, store: PutStore, unanswered: Put | null = null, now = new Date()): Promise<Put> {
  let put = unanswered ?? (await newPut(deps, input, now));
  for (let attempt = 1; ; attempt++) {
    store.keep(put);
    try {
      const { op, ciphertext, wrappedKey } = put;
      await write(deps, input.publisher, op, { ciphertext: decodeBase64Url(ciphertext), ...(wrappedKey ? { wrappedKey: decodeBase64Url(wrappedKey) } : {}) }, op.locator && put !== unanswered ? put.link.linkKeys : undefined);
      return put;
    } catch (error) {
      // Any other error is the passkey sheet's: a put made here was not sent.
      if (error instanceof ShortError ? NO_ROW.has(error.code) : put !== unanswered) store.drop(put);
      if (!(error instanceof ShortError && error.code === 'slug-taken' && attempt < SLUG_TRIES)) throw error;
      put = await newPut(deps, input, now);
    }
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
export const listState = (deps: ShortDeps, publisher: string, locator: string) => post<ListState>(deps, '/s/api/list-state', { publisher, locator });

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
    case 'not-kept':
      return 'This browser could not save the short link. Free some space and try again.';
    case 'network':
      return 'Studio could not reach manifest.page. Check your connection and try again.';
    default:
      return 'That did not work. Try again.';
  }
}
