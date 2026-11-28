/**
 * What one head signature covers, and the one function that puts it into words (DESIGN 29.3 item 9,
 * fix review 3 R3-1, R3-2, R3-7). Core builds `covers` beside the head a ceremony signs, from the
 * same records, so a caller that asks a person to approve never rebuilds it and never has to
 * remember a part of it: Studio's screens, its review of a script's request and the command-line
 * approval all draw `coverLines(ceremony, ...)`, and Studio's one door to a passkey prompt refuses a
 * ceremony whose `coveredKeys` were not all drawn (apps/web/src/studio/shown.ts).
 *
 *   signed head ─┬─ publication: its id, the name its record carries, its size
 *                ├─ unsigned: what no proven head here covers (unsigned.ts), accepted at the prepare
 *                └─ changed: the settings this browser changed that the head signs for the first time
 */
import type { ExpirySeconds, PublicationRecord2 } from '@manifest/protocol/v2';
import type { HeadCeremony } from './ceremony';
import { LOOK_MEMBERS, SETTINGS_MEMBERS, settingsMember, type LookMember, type SettingsMember, type Unsigned } from './unsigned';

export type Covers = {
  publicationId: string;
  /** The name the record under the signed head carries. */
  title: string;
  /** The entries under the signed head. */
  size: number;
  /** The default expiry that record carries, null for none: what names an unsigned or changed `expiry`. */
  expiry: ExpirySeconds | null;
  /** What the signed head names that no proven head here covers (29.3 item 4), as accepted at the prepare. Null: nothing. */
  unsigned: Unsigned | null;
  /** The titles of `unsigned.deleted`, in its order; null where this browser holds no record of the entry. */
  deletedTitles: (string | null)[];
  /** The settings members changed in this browser that the signed record carries and the head held does not (a waiting rename). */
  changed: SettingsMember[];
  /** The same for each member of the look; `branding` is in `changed` exactly when this is not empty. */
  changedLook: LookMember[];
};

type Record2 = Pick<PublicationRecord2, 'publicationId' | 'title' | 'expiry' | 'description' | 'branding'>;

/**
 * `covers` for a head of `size` entries that names `next`, signed over the head that names `held`
 * (null: the publication's first head, where nothing was held and so nothing is `changed`).
 */
export function coversOf(next: Record2, held: Record2 | null, size: number, unsigned: Unsigned | null, deletedTitles: (string | null)[]): Covers {
  const changedLook = held === null ? [] : LOOK_MEMBERS.filter((m) => next.branding[m] !== held.branding[m]);
  const changed = held === null ? [] : SETTINGS_MEMBERS.filter((m) => (m === 'branding' ? changedLook.length > 0 : settingsMember(next, m) !== settingsMember(held, m)));
  return { publicationId: next.publicationId, title: next.title, size, expiry: next.expiry ?? null, unsigned, deletedTitles, changed, changedLook };
}

/** What a head ceremony is for: a new entry, a deletion, or the head alone (settings, or a head with no signature here). */
export type Act = 'publish' | 'delete' | 'sign';
export const actOf = (ceremony: Pick<HeadCeremony, 'kind' | 'deletes'>): Act => (ceremony.kind === 'publish' ? 'publish' : ceremony.deletes ? 'delete' : 'sign');

/**
 * One key for each thing the signature covers that a person has to be shown before the prompt. The
 * publication is always one. A plain "Sign" is itself the act of signing the settings changed here,
 * so `changed` is a key only for a publish or a delete, whose prompt signs them besides.
 */
export function coveredKeys(ceremony: Pick<HeadCeremony, 'kind' | 'deletes' | 'covers'>): string[] {
  const { covers } = ceremony;
  const keys = ['publication'];
  const u = covers.unsigned;
  if (u) {
    if (u.whole) keys.push('whole');
    keys.push(...u.entries.map((e) => `entry:${e.sequence}`));
    keys.push(...u.settings.filter((m) => m !== 'branding').map((m) => `unsigned:${m}`));
    keys.push(...u.look.map((m) => `unsigned:look:${m}`));
    keys.push(...u.deleted.map((hash) => `deleted:${hash}`));
  }
  if (actOf(ceremony) !== 'sign') {
    keys.push(...covers.changed.filter((m) => m !== 'branding').map((m) => `changed:${m}`));
    keys.push(...covers.changedLook.map((m) => `changed:look:${m}`));
  }
  return keys;
}

const EXPIRY_NAMES: Record<ExpirySeconds, string> = { 86400: 'After 1 day', 604800: 'After 1 week', 2592000: 'After 1 month', 31536000: 'After 1 year' };

/** The words every surface uses for a publication's default expiry: Studio's choice and the command line's review. */
export const expiryLabel = (expiry: ExpirySeconds | null): string => (expiry === null ? 'Never' : EXPIRY_NAMES[expiry]);

/** What the surface that draws already shows, as data: never a claim that something was shown. */
export type CoverSurface = {
  /** The text of the element on this surface that names the publication, or null when none does. */
  named: string | null;
  /** The numbers of the entries this surface lists, each with its own "Not signed here" mark when it is unsigned. Null: it lists none. */
  marked: ReadonlySet<number> | null;
  /** The surface's word for a default expiry ("After 1 day"), when it has one. */
  expiryLabel?: (expiry: ExpirySeconds | null) => string | undefined;
};

/** What to draw, and the keys those words and the surface's own marks account for. */
export type CoverLines = { name: string | null; also: string | null; /** The settings changed here that the head signs, in words; null when none. Part of `also` for a publish or a delete; a plain sign's own subject. */ changed: string | null; shown: string[] };

/** Up to this many entries are named by title; more are a count and their numbers. */
const NAMED = 3;
/** A name longer than this is named "Name" alone in a list. */
const SHORT = 40;

const quoted = (title: string) => `“${title}”`;

/** "No. 1–2, 4": entry numbers as short ranges. */
export function numbersText(numbers: readonly number[]): string {
  const groups: string[] = [];
  for (let i = 0; i < numbers.length; ) {
    let j = i;
    while (j + 1 < numbers.length && numbers[j + 1] === numbers[j]! + 1) j++;
    groups.push(j === i ? `${numbers[i]}` : `${numbers[i]}–${numbers[j]}`);
    i = j + 1;
  }
  return `No. ${groups.join(', ')}`;
}

const LOOK_WORD: Record<LookMember, string> = { palette: 'ground', typeface: 'type', layout: 'layout', accent: 'accent', publisherMark: 'mark' };

/** "Look" when every member of it is meant, else "Look (ground, accent)". */
const lookText = (members: readonly LookMember[]) => (members.length === LOOK_MEMBERS.length ? 'Look' : `Look (${LOOK_MEMBERS.filter((m) => members.includes(m)).map((m) => LOOK_WORD[m]).join(', ')})`);

function settingsItems(covers: Covers, members: readonly SettingsMember[], look: readonly LookMember[], surface: CoverSurface): string[] {
  const items: string[] = [];
  for (const member of SETTINGS_MEMBERS) {
    if (!members.includes(member)) continue;
    if (member === 'title') items.push(covers.title.length <= SHORT ? `Name ${quoted(covers.title)}` : 'Name');
    if (member === 'description') items.push('Description');
    if (member === 'branding') items.push(lookText(look));
    if (member === 'expiry') {
      const label = surface.expiryLabel?.(covers.expiry);
      items.push(label ? `Expires ${label.toLowerCase()}` : 'Expiry');
    }
  }
  return items;
}

/**
 * Whether the marks a surface already draws are all the showing the unsigned entries need (29.3
 * item 5, a share tap): each is on a row the surface lists, or the publication is one listed entry
 * with no signature here. Settings, deletions and a whole publication of more entries are never
 * shown by marks.
 */
function entriesMarked(unsigned: Unsigned, size: number, marked: ReadonlySet<number> | null): boolean {
  if (marked === null) return false;
  if (unsigned.whole) return size === 1 && marked.has(1);
  return unsigned.entries.every((entry) => marked.has(entry.sequence));
}

/**
 * The words for what `ceremony` covers on `surface`. `name` is null when the surface already names
 * the publication (its text is the name, with or without quotation marks). `also` lists, in a fixed
 * order: the whole publication, its unsigned entries, its unsigned settings, its unsigned deletions,
 * then the settings changed here that a publish or a delete signs besides. Unsigned entries a
 * surface marks on their own rows are left out of the line. `shown` is every key of `coveredKeys`
 * these words and those marks account for: all of them, by construction, so a caller that draws
 * `name` and `also` has shown the covered set.
 */
export function coverLines(ceremony: Pick<HeadCeremony, 'kind' | 'deletes' | 'covers'>, surface: CoverSurface): CoverLines {
  const { covers } = ceremony;
  const named = surface.named !== null && (surface.named.trim() === covers.title.trim() || surface.named.trim() === quoted(covers.title));
  const items: string[] = [];
  const u = covers.unsigned;
  /** Whether the settings changed here are part of the "Also signs" line: for every act but a plain sign. */
  const also = actOf(ceremony) !== 'sign';
  if (u) {
    // The entries that were there before this signature: a publish adds one, which is the act itself and not unsigned input.
    const held = actOf(ceremony) === 'publish' ? covers.size - 1 : covers.size;
    const byMarks = entriesMarked(u, held, surface.marked);
    const numbers = Array.from({ length: held }, (_, i) => i + 1);
    if (u.whole && !byMarks) items.push(held > 0 ? `This publication, ${numbersText(numbers)}` : 'This publication');
    if (!byMarks) {
      if (u.entries.length > NAMED) items.push(`${u.entries.length} issues, ${numbersText(u.entries.map((e) => e.sequence))}`);
      else items.push(...u.entries.map((e) => (e.title ? quoted(e.title) : `No. ${e.sequence}`)));
    }
    // A publish or a delete also signs the look members changed here: one "Look" item names both kinds.
    items.push(...settingsItems(covers, u.settings, also ? [...u.look, ...covers.changedLook] : u.look, surface));
    const titles = u.deleted.map((_, i) => covers.deletedTitles[i] ?? null);
    if (titles.length > 0 && titles.length <= NAMED && titles.every((t) => t !== null)) items.push(...titles.map((t) => `Deleting ${quoted(t!)}`));
    else if (titles.length > 0) items.push(titles.length === 1 ? 'Deleting 1 issue' : `Deleting ${titles.length} issues`);
  }
  // No member is in both lists: an unsigned member is one the signed record carries as the held head has it, a changed one is not.
  const changed = settingsItems(covers, covers.changed, covers.changedLook, surface);
  if (also) items.push(...(u?.settings.includes('branding') ? settingsItems(covers, covers.changed.filter((m) => m !== 'branding'), [], surface) : changed));
  // A delete's confirm asks about the entry, so its line says where the entry is; every other act signs the publication.
  const name = actOf(ceremony) === 'delete' ? `From ${quoted(covers.title)}` : `Signs ${quoted(covers.title)}`;
  return { name: named ? null : name, also: items.length > 0 ? `Also signs: ${items.join(', ')}` : null, changed: changed.length > 0 ? changed.join(', ') : null, shown: coveredKeys(ceremony) };
}
