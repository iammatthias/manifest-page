import type { LocalId, StudioStore } from '@manifest/adapters-browser';

/** An account (DESIGN 33.1): a project that holds a publisher. */
export type HeldPublisher = { projectId: LocalId; publisherId: string; createdAt: string };

/** Every project in this browser, oldest first, and the accounts among them. */
export async function accountsIn(store: StudioStore): Promise<{ kind: 'ok'; projects: LocalId[]; accounts: HeldPublisher[] } | { kind: 'unavailable' }> {
  const projects = await store.listProjects();
  if (projects.kind !== 'ok') return { kind: 'unavailable' };
  const accounts: HeldPublisher[] = [];
  const oldest = [...projects.value].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  for (const { id } of oldest) {
    const project = await store.project(id).load();
    if (project.kind !== 'ok') return { kind: 'unavailable' };
    const publisher = project.value?.publisher;
    if (!publisher) continue;
    const record = await store.getRecord(publisher.publisherHash);
    if (record.kind !== 'ok') return { kind: 'unavailable' };
    if (record.value?.record.kind === 'publisher') accounts.push({ projectId: id, publisherId: publisher.publisherId, createdAt: record.value.record.createdAt });
  }
  return { kind: 'ok', projects: oldest.map((p) => p.id), accounts };
}

/** The short fingerprint shown wherever the publisher is named: the first six bytes in hex groups. */
export function fingerprint(publisherId: Uint8Array): string {
  const hex = Array.from(publisherId.subarray(0, 6), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return (hex.match(/.{4}/g) ?? []).join(' ');
}
