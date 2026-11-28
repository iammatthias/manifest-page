/**
 * `@manifest/core/custody`: what hosts and Studio screens need for project backup and restore
 * and for adding and retiring passkeys, beside the operations themselves.
 */
export type * from './ports/custody';
export type { AuthorityResult, CredentialPort, Registration } from './credentials';
export { keyHistory, shortKeyId, type KeyEntry } from './key-history';
export { BACKUP_EXTENSION, BACKUP_HEADER, BACKUP_LIMITS, type BackupHeader } from './backup/format';

/** DESIGN 33.4: what a backup file names as its publisher and selected key history, read by the one backup reader, which loads on first use. */
export const backupClaim = async (bytes: string, profile: { origin: string; rpId: string }) => (await import('./backup/import')).backupClaim(bytes, profile as Parameters<typeof import('./backup/import').backupClaim>[1]);
