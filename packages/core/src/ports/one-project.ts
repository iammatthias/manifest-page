/**
 * The store as one account sees it (DESIGN 33.8, L1), for a service whose caller is confined to that
 * account: Studio's operations bridge, whose page script runs in the view of the project the tab is
 * logged into. Every other project id is sent on as an id no project has, so the store answers it by
 * the very path of a project that does not exist, in every method that takes one. The list holds the
 * open project alone, so an operation that searches every project (bundle.export) searches that one.
 * Nothing makes or imports a project: a restore merges into the open one (N7). A record is found by
 * its hash only while the open project references it, and a certificate only when it is of the open
 * project's publisher, so another account's hash answers as one no record has (build review 33, F1).
 * A member this list does not name is not passed on, so a store method added later reaches no other
 * project until it is named here.
 */
import type { HashedRecord, Outcome, StoredAuthority, StudioStorePort } from './store';

/** The lookups by hash a store answers for one project, which the view puts in place of getRecord and getAuthority. */
export type ProjectLookups = {
  projectRecord(projectId: string, hash: string): Promise<Outcome<HashedRecord | null>>;
  projectAuthority(projectId: string, hash: string): Promise<Outcome<StoredAuthority | null>>;
};

/** A version 4 UUID that `newLocalId` never draws: its random bits are all zero. */
const NONE = '00000000-0000-4000-8000-000000000000';
const BY_PROJECT = ['project', 'readArchive', 'loadPendingCredential', 'savePendingCredential', 'preferCredential', 'commitAuthority', 'deleteProject'];
const BY_HASH = new Map([
  ['getRecord', 'projectRecord'],
  ['getAuthority', 'projectAuthority'],
]);

export function oneProjectStore<S extends StudioStorePort & ProjectLookups>(store: S, open: () => string | null): S {
  const only = (id: unknown) => (id === open() && id !== null ? id : NONE);
  const call = (name: string) => (store as unknown as Record<string, (...args: unknown[]) => unknown>)[name]?.bind(store);
  return new Proxy(store, {
    get(_, name) {
      if (typeof name !== 'string') return undefined;
      const method = call(BY_HASH.get(name) ?? name);
      if (!method) return undefined;
      if (BY_HASH.has(name)) return (hash: unknown) => method(only(open()), hash);
      if (BY_PROJECT.includes(name)) return (projectId: unknown, ...rest: unknown[]) => method(only(projectId), ...rest);
      if (name === 'listProjects') return async () => {
        const listed = await store.listProjects();
        return listed.kind === 'ok' ? { kind: 'ok', value: listed.value.filter((p) => p.id === open()) } : listed;
      };
      if (name === 'commitImport') return (commit: { target: { kind: string; projectId?: string } }) => method(commit.target.kind === 'merge' ? { ...commit, target: { ...commit.target, projectId: only(commit.target.projectId) } } : { ...commit, target: { kind: 'merge', projectId: NONE, expectedRevision: 0, selectedSnapshotHash: null } });
      return undefined;
    },
  });
}
