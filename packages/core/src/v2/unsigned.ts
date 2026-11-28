/**
 * What a signature would cover that no proven head here covers (DESIGN 29.3 item 4, MP2-199). A
 * head taken from a value without its counting proof is unsigned input: its entries after the proven
 * head, its settings where they differ from the proven record, the deletions the proven head does not
 * name, or the whole publication when nothing of it is proven. `edition.prepare`,
 * `publication.prepareSign` and `value.prepareSave` hand that back in place of a ceremony, with
 * `accept`, the hash of the unproven head; prepared again with `acceptUnsigned` equal to it, they sign.
 * So nothing unsigned is signed by a prompt the caller did not first show it for.
 */
import { canonicalize } from '@manifest/protocol';
import { headHash, type PublicationRecord2 } from '@manifest/protocol/v2';
import type { AuthorityCertificate } from '@manifest/protocol';
import { unwrap } from '../boundary';
import type { ProjectLogPort, PublicationLogState } from '../ports/log';
import type { LocalPublication, StudioStorePort } from '../ports/store';
import { isPruned } from './expiry';
import { provenHead, signedHere } from './identity';
import { stale } from './sign';
import { loadRecord2 } from './state';
import { deletionsOf } from './value';

/** One entry after the proven head: its sequence, and its edition id, title and date as far as this browser holds them. */
export type UnsignedEntry = { sequence: number; editionId: string | null; title: string | null; createdAt: string | null };

/** The settings a publication record signs, by member. */
export type SettingsMember = 'title' | 'description' | 'branding' | 'expiry';
export const SETTINGS_MEMBERS: readonly SettingsMember[] = ['title', 'description', 'branding', 'expiry'];

/** The look a publication record signs, by member of its `branding`. */
export type LookMember = 'palette' | 'typeface' | 'layout' | 'accent' | 'publisherMark';
export const LOOK_MEMBERS: readonly LookMember[] = ['palette', 'typeface', 'layout', 'accent', 'publisherMark'];

type Settings = Pick<PublicationRecord2, SettingsMember>;
/** One settings member as compared: its canonical form, with an absent member as null. */
export const settingsMember = (record: Settings, m: SettingsMember) => canonicalize((record[m] ?? null) as never);

/**
 * What no proven head here covers. `whole`: nothing of the publication is proven here, so all of it
 * is unsigned and the other lists are empty. Else `entries` after the proven head by sequence,
 * `settings` of the head's record that differ from the proven record, and `deleted`, the hashes of
 * the deleted entries the head names and the proven head does not: this browser keeps those entries,
 * and a signature here does not name them. `look` is the same for each member of the look, and
 * `branding` is in `settings` exactly when `look` is not empty (fix review 3, R3-2): a look the
 * person changed in part still carries the members they left as they arrived.
 */
export type Unsigned = { whole: boolean; entries: UnsignedEntry[]; settings: SettingsMember[]; look: LookMember[]; deleted: string[] };

/** A prepare's answer in place of a ceremony: what is unsigned, and the head hash that accepts it. */
export type UnsignedInput = { unsigned: Unsigned; accept: string };

/**
 * What signing over `state`'s head would cover unsigned, or null when a counting proof covers all of
 * it. A settings member is unsigned when the head's record differs from the proven record there and
 * the signature would carry the head's value: `local` (this browser's settings) does not change it.
 * A member the person changed here, or settings kept here because the head taken did not carry them
 * (27.16), are this browser's own, not unsigned input. The look is judged member by member, never
 * as one value: changing its typeface here does not make the ground that arrived this browser's own.
 */
export async function unsignedOf(store: StudioStorePort, log: ProjectLogPort, state: PublicationLogState, chain: readonly AuthorityCertificate[], local: LocalPublication | null): Promise<UnsignedInput | null> {
  // A head a counting proof covers, or one taken vouched from a vouched value (32.4), is signed state: nothing to show.
  if (signedHere(state, chain)) return null;
  const { head, publication } = state.continuation;
  const accept = await headHash(head);
  const proven = provenHead(state, chain);
  if (proven === null) return { unsigned: { whole: true, entries: [], settings: [], look: [], deleted: [] }, accept };
  const rows = new Map(unwrap(await log.readRows(head.publicationId, proven.head.size + 1, head.size)).map((r) => [r.sequence, r] as const));
  const entries: UnsignedEntry[] = [];
  for (let sequence = proven.head.size + 1; sequence <= head.size; sequence++) {
    const row = rows.get(sequence);
    const record = row && !isPruned(row) ? await loadRecord2(store, row.editionHash, 'edition').catch(() => null) : null;
    entries.push({ sequence, editionId: row?.editionHash ?? null, title: record?.title ?? null, createdAt: record?.createdAt ?? null });
  }
  const look = LOOK_MEMBERS.filter((m) => publication.branding[m] !== proven.publication.branding[m] && (local === null || local.branding[m] === publication.branding[m]));
  const settings = SETTINGS_MEMBERS.filter((m) =>
    m === 'branding' ? look.length > 0 : settingsMember(publication, m) !== settingsMember(proven.publication, m) && (local === null || settingsMember(local, m) === settingsMember(publication, m)),
  );
  // Deletions only the held head names: no proven head names them and the person did not delete them here (MP2-213). This
  // browser keeps those entries (29.6), and the next head would name them, so they are listed for the caller to show.
  const { unsigned: deleted } = await deletionsOf(log, state, chain);
  if (entries.length === 0 && settings.length === 0 && deleted.length === 0) return null;
  return { unsigned: { whole: false, entries, settings, look, deleted }, accept };
}

/** The gate's answer: `waiting`, what to show in place of a ceremony, or `accepted`, the unsigned input the ceremony may sign (null: none). */
export type Gate = { waiting: UnsignedInput; accepted?: never } | { waiting: null; accepted: Unsigned | null };

/**
 * The gate every prepare that signs a held head passes: to go on (nothing unsigned, or the caller
 * accepted exactly this head) with what was accepted, which the ceremony then carries in `covers`,
 * else what to show. An `acceptUnsigned` that names another head is STALE_PREPARATION
 * `unsigned-moved`: what the caller was shown is not what would be signed.
 */
export async function gateUnsigned(
  store: StudioStorePort,
  log: ProjectLogPort,
  state: PublicationLogState,
  chain: readonly AuthorityCertificate[],
  local: LocalPublication | null,
  acceptUnsigned: string | undefined,
): Promise<Gate> {
  const input = await unsignedOf(store, log, state, chain, local);
  if (input === null || acceptUnsigned === input.accept) return { waiting: null, accepted: input?.unsigned ?? null };
  if (acceptUnsigned !== undefined) stale('unsigned-moved');
  return { waiting: input };
}

/** The titles of the deleted entries `unsigned` names, in its order, as far as this browser holds their records: what `covers` names them by. */
export async function deletedTitles(store: StudioStorePort, unsigned: Unsigned | null): Promise<(string | null)[]> {
  return Promise.all((unsigned?.deleted ?? []).map(async (hash) => (await loadRecord2(store, hash, 'edition').catch(() => null))?.title ?? null));
}
