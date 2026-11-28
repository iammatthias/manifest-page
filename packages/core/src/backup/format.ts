/**
 * The .manifest-project file (DATA.md MP-LOC-004, MP-LOC-005): one gzip member holding the JCS
 * JSON of `{ body, checksum }`. The checksum and component digests detect alteration only; signed
 * objects inside are verified on their own (import.ts).
 *
 * The protocol's gzip reader stops at the 2 MiB bundle tier, so this file reads the 40 MiB backup
 * tier itself: header at most 1,024 bytes, one member and nothing after it, output counted while
 * it streams, then CRC32 and length.
 */
import type { IdentityRow, LogRow, PublicationLogState } from '../ports/log';
import type { Draft, HashedRecord, LocalPublication, LocalPublisher, ProjectMetadata, Receipt, StoredSnapshot } from '../ports/store';
import { canonicalize, encodeBase64Url, gzip, parseProtocolJson, sha256, type AuthorityCertificate, type JsonValue } from '@manifest/protocol';
import { ApiFailure, fail } from '../envelope';

export const BACKUP_LIMITS = {
  decodedBytes: 33_554_432,
  compressedBytes: 41_943_040,
  gzipHeaderBytes: 1_024,
  records: 65_536,
  snapshots: 4_096,
  drafts: 4_096,
  publications: 1_024,
  receipts: 4_096,
  authorityChains: 4_096,
  /** Format 2: one log per publication, and one row list per log. */
  logs: 1_024,
} as const;

export const BACKUP_EXTENSION = '.manifest-project';

/**
 * The versions a later build reads before inflating anything: the backup format (body.v) and the
 * protocol version of the signed records inside. They sit in the gzip header's FEXTRA field as
 * subfield "MP", whose data is the ASCII JCS of this object, so a build that cannot read the body
 * can still refuse or convert the file by its first bytes. The JSON stays exactly the schema's
 * ProjectBackup.
 */
export type BackupHeader = { format: number; protocol: number; kind: 'project-backup' };
/** Format 1: version 1 snapshots and records. Written by a format 1 host, and by a format 2 host whose project has no logs. */
export const BACKUP_HEADER_1: BackupHeader = { format: 1, protocol: 1, kind: 'project-backup' };
/** Format 2: format 1's body plus the version 2 publication logs and their rows. */
export const BACKUP_HEADER_2: BackupHeader = { format: 2, protocol: 2, kind: 'project-backup' };
/** The newest header this build reads. */
export const BACKUP_HEADER: BackupHeader = BACKUP_HEADER_2;

/** The header a host reads up to: a format 1 host refuses a format 2 file by its first bytes. */
export const headerFor = (format: 1 | 2 | undefined): BackupHeader => (format === 2 ? BACKUP_HEADER_2 : BACKUP_HEADER_1);

export type Counts = { records: number; snapshots: number; drafts: number; publications: number; items: number };
/** Format 2 also counts its logs and their rows. The API's import summary reports only `Counts`. */
export type Counts2 = Counts & { logs: number; logRows: number };

export const COMPONENTS = ['metadata', 'publisher', 'publications', 'drafts', 'records', 'snapshots', 'authorityChains', 'receipts'] as const;
export type Component = (typeof COMPONENTS)[number];
/** Format 2's components: format 1's, then the logs, their rows and the identity row. */
export const COMPONENTS_2 = [...COMPONENTS, 'logs', 'logRows', 'identity'] as const;
export type Component2 = (typeof COMPONENTS_2)[number];

export type ProjectInventory = { counts: Counts; componentHashes: Record<Component, string> };
export type ProjectInventory2 = { counts: Counts2; componentHashes: Record<Component2, string> };

/** One publication's rows of the edition log, as the backup carries them (ports/log.ts LogRow). */
export type LogBackup = { publicationId: string; rows: LogRow[] };

type BodyCommon = {
  kind: 'project-backup';
  createdAt: string;
  metadata: ProjectMetadata;
  publisher: LocalPublisher | null;
  publications: LocalPublication[];
  drafts: Draft[];
  records: HashedRecord[];
  snapshots: StoredSnapshot[];
  authorityChains: AuthorityCertificate[][];
  receipts: Receipt[];
};

/** local-data.schema.json ProjectBackupBody, with Draft.publicationId nullable as amended. */
export type ProjectBackupBody1 = BodyCommon & { v: 1; inventory: ProjectInventory };

/**
 * Format 2 (DESIGN.md sections 14, 19, 20, 27): format 1's members and
 * - `logs`: one PublicationLogState per publication, by publicationId. Each holds the head and its
 *   proof by an identity key (null while none covers it yet), the PublicationRecord2, the tree's
 *   right edge, the newest edition, the held range and the origin;
 * - `logRows`: for each log the rows it holds, sequence ascending, by the same publicationId;
 * - `identity`: the identity row (the ids of the publications the author deleted, and the value's
 *   copy state), or null before the first.
 * Every row's edition record, its document, assets, source when held and its PublicationRecord are in `records`.
 */
/** A log as a file carries it: no vouch (DESIGN 32.4, 32.19 part 4). A restored head is proven by its own proof or unsigned. */
export type FileLogState = Omit<PublicationLogState, 'vouched'>;
export type ProjectBackupBody2 = BodyCommon & { v: 2; logs: FileLogState[]; logRows: LogBackup[]; identity: IdentityRow | null; inventory: ProjectInventory2 };

export type ProjectBackupBody = ProjectBackupBody1 | ProjectBackupBody2;
type WithoutInventory<B> = B extends unknown ? Omit<B, 'inventory'> : never;

export type ProjectBackup = { body: ProjectBackupBody; checksum: string };

const utf8 = (text: string) => new TextEncoder().encode(text);
const domainHash = async (domain: string, value: unknown) =>
  encodeBase64Url(await sha256(utf8(`${domain}\u0000${canonicalize(value as JsonValue)}`)));

/** Base64url SHA-256 of `manifest:backup-component:1`, NUL and JCS({ name, value }). */
export const componentHash = (name: Component2, value: unknown) => domainHash('manifest:backup-component:1', { name, value });

/** Base64url SHA-256 of `manifest:backup:1`, NUL and JCS(body). */
export const backupChecksum = (body: ProjectBackupBody) => domainHash('manifest:backup:1', body);

export async function inventoryOf(body: WithoutInventory<ProjectBackupBody1>): Promise<ProjectInventory>;
export async function inventoryOf(body: WithoutInventory<ProjectBackupBody2>): Promise<ProjectInventory2>;
export async function inventoryOf(body: WithoutInventory<ProjectBackupBody>): Promise<ProjectInventory | ProjectInventory2>;
export async function inventoryOf(body: WithoutInventory<ProjectBackupBody>): Promise<ProjectInventory | ProjectInventory2> {
  const counts = { records: body.records.length, snapshots: body.snapshots.length, drafts: body.drafts.length, publications: body.publications.length, items: 0 };
  if (body.v === 1) {
    const componentHashes = {} as Record<Component, string>;
    for (const name of COMPONENTS) componentHashes[name] = await componentHash(name, body[name]);
    return { counts, componentHashes };
  }
  const componentHashes = {} as Record<Component2, string>;
  for (const name of COMPONENTS_2) componentHashes[name] = await componentHash(name, body[name]);
  return { counts: { ...counts, logs: body.logs.length, logRows: body.logRows.reduce((sum, { rows }) => sum + rows.length, 0) }, componentHashes };
}

const sizeLimit = (resource: string, measured: number, allowed: number, unit: 'bytes' | 'records' | 'items', message: string): never =>
  fail('SIZE_LIMIT', message, { fieldPath: '/params/bytes', diagnosticCode: resource, resolution: 'split-project', limitDetails: { resource, measured, allowed, unit } });

/** The file bytes of a backup, or SIZE_LIMIT. History is never dropped to make it fit. */
export async function encodeBackup(backup: ProjectBackup): Promise<Uint8Array<ArrayBuffer>> {
  const json = utf8(canonicalize(backup as unknown as JsonValue));
  if (json.length > BACKUP_LIMITS.decodedBytes) sizeLimit('backup-decoded-bytes', json.length, BACKUP_LIMITS.decodedBytes, 'bytes', 'the project is larger than a backup can hold (32 MiB)');
  const file = withHeader(await gzip(json), backup.body.v === 2 ? BACKUP_HEADER_2 : BACKUP_HEADER_1);
  if (file.length > BACKUP_LIMITS.compressedBytes) sizeLimit('backup-compressed-bytes', file.length, BACKUP_LIMITS.compressedBytes, 'bytes', 'the backup file would be larger than 40 MiB');
  return file;
}

/** Rewrites a plain 10-byte gzip header to carry the "MP" FEXTRA subfield. */
export function withHeader(plain: Uint8Array, header: BackupHeader): Uint8Array<ArrayBuffer> {
  const data = utf8(canonicalize(header as unknown as JsonValue));
  const extra = [0x4d, 0x50, data.length & 0xff, data.length >> 8, ...data];
  const out = new Uint8Array(plain.length + 2 + extra.length);
  out.set(plain.subarray(0, 10));
  out[3] = FLAG.FEXTRA;
  out.set([extra.length & 0xff, extra.length >> 8, ...extra], 10);
  out.set(plain.subarray(10), 12 + extra.length);
  return out;
}

// ---- Reading ----

const encoding = (diagnosticCode: string, message: string): never => fail('INVALID_ENCODING', message, { fieldPath: '/params/bytes', diagnosticCode });

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const FLAG = { FHCRC: 2, FEXTRA: 4, FNAME: 8, FCOMMENT: 16 } as const;

/** The "MP" subfield of FEXTRA, or null when absent. Other subfields are skipped. */
export function readHeader(extra: Uint8Array): unknown {
  for (let at = 0; at + 4 <= extra.length; ) {
    const length = extra[at + 2]! | (extra[at + 3]! << 8);
    if (extra[at] === 0x4d && extra[at + 1] === 0x50) {
      try {
        return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(extra.subarray(at + 4, at + 4 + length)));
      } catch {
        return encoding('INVALID_GZIP', 'the backup version header is damaged');
      }
    }
    at += 4 + length;
  }
  return null;
}

/** Refuses a file made by a newer format or protocol than `supported` before anything is inflated. */
function checkHeader(extra: Uint8Array, supported: BackupHeader) {
  const header = readHeader(extra) as Partial<BackupHeader> | null;
  if (header === null) return;
  const { format, protocol, kind } = header;
  if (kind !== undefined && kind !== 'project-backup') fail('INVALID_ARGUMENT', 'this file is not a Studio project backup', { fieldPath: '/params/bytes', diagnosticCode: 'backup-kind' });
  if (!Number.isSafeInteger(format) || !Number.isSafeInteger(protocol)) return encoding('INVALID_GZIP', 'the backup version header is damaged');
  if (format! > supported.format || protocol! > supported.protocol) {
    fail('UNSUPPORTED_VERSION', `this file is backup format ${format} with protocol ${protocol} records; this build reads format ${supported.format}, protocol ${supported.protocol}`, {
      fieldPath: '/params/bytes',
      diagnosticCode: format! > supported.format ? 'backup-format-version' : 'backup-protocol-version',
      resolution: 'update-app',
    });
  }
}

/** The gzip header's length, refusing anything that is not one bounded deflate member header. */
function headerLength(data: Uint8Array, supported: BackupHeader): number {
  if (data.length < 18 || data[0] !== 0x1f || data[1] !== 0x8b) return encoding('INVALID_GZIP', 'not a gzip file');
  if (data[2] !== 8 || (data[3]! & 0xe0) !== 0) return encoding('INVALID_GZIP', 'unsupported gzip header');
  const flags = data[3]!;
  let at = 10;
  const within = () => at <= Math.min(data.length - 8, BACKUP_LIMITS.gzipHeaderBytes) || encoding('INVALID_GZIP', 'gzip header longer than 1,024 bytes');
  if (flags & FLAG.FEXTRA) {
    at += 2 + (data[10]! | (data[11]! << 8));
    within();
    checkHeader(data.subarray(12, at), supported);
  }
  within();
  for (const flag of [FLAG.FNAME, FLAG.FCOMMENT]) {
    if (!(flags & flag)) continue;
    while (at < data.length && data[at] !== 0) at++;
    at++;
    within();
  }
  if (flags & FLAG.FHCRC) at += 2;
  within();
  return at;
}

/** The backup format a file's header states; 1 when it has none. Call after gunzipBackup accepted the file. */
export function formatOf(data: Uint8Array): number {
  if (!(data[3]! & FLAG.FEXTRA)) return 1;
  const header = readHeader(data.subarray(12, 12 + (data[10]! | (data[11]! << 8)))) as Partial<BackupHeader> | null;
  return Number.isSafeInteger(header?.format) ? header!.format! : 1;
}

/** Inflates one gzip member of at most 40 MiB to at most 32 MiB, verifying its trailer. */
export async function gunzipBackup(data: Uint8Array, supported: BackupHeader = BACKUP_HEADER): Promise<Uint8Array> {
  if (data.length > BACKUP_LIMITS.compressedBytes) sizeLimit('backup-compressed-bytes', data.length, BACKUP_LIMITS.compressedBytes, 'bytes', 'the file is larger than 40 MiB');
  const start = headerLength(data, supported);
  const body = data.slice(start, data.length - 8);
  const reader = new Blob([body]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > BACKUP_LIMITS.decodedBytes) {
        await reader.cancel().catch(() => {});
        sizeLimit('backup-decoded-bytes', total, BACKUP_LIMITS.decodedBytes, 'bytes', 'the backup holds more than 32 MiB');
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof ApiFailure) throw error;
    return encoding('INVALID_GZIP', 'the gzip data is damaged, truncated or followed by more data');
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) output.set(chunk, (offset += chunk.length) - chunk.length);
  const view = new DataView(data.buffer, data.byteOffset + data.length - 8, 8);
  if (view.getUint32(0, true) !== crc32(output) || view.getUint32(4, true) !== output.length >>> 0) encoding('INVALID_GZIP', 'the gzip trailer does not match its data');
  return output;
}

/** Strict UTF-8, duplicate-free protocol JSON, and bytes equal to their JCS form. */
export function parseBackupJson(bytes: Uint8Array): unknown {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return encoding('INVALID_UTF8', 'the backup is not UTF-8 text');
  }
  let value: unknown;
  try {
    value = parseProtocolJson(text);
  } catch {
    return encoding('INVALID_JSON', 'the backup is not valid JSON');
  }
  if (canonicalize(value as JsonValue) !== text) encoding('INVALID_JSON', 'the backup is not in canonical JSON form');
  return value;
}
