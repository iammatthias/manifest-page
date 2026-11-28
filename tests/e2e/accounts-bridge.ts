// DESIGN 33, journey accounts-bridge (33.8, L1, M2): from A's page, Studio's bridge (window.manifest)
// lists A only, and answers B's project as it answers one that does not exist; a ceremony handed out
// before a Lock is void after it, with no prompt. VIRTUAL AUTHENTICATOR EVIDENCE with the synthetic PRF
// and large blob (accounts-support.ts).
//
//   CHROME_PATH=... CDP_PORT_OFFSET=... bun tests/e2e/accounts-bridge.ts
import { closeAll, counted } from './key-support';
import { bridgeCall, check, createAccount, home, lock, loggedInto, person, signInOn, switchTo, words, type Person } from './accounts-support';
import { acceptDialogs } from './bridge';
import * as S from './studio';

const opened: Person[] = [];
let closeDialogs: (() => void) | null = null;
try {
  const p = await person('P', 9558);
  opened.push(p);
  closeDialogs = await acceptDialogs(9558);
  await S.openGate(p.tab, '/');
  const b = await createAccount(p, 'B', 'Bo Reyes', 'Harbour Log');
  await S.writeDraft(p.tab, { title: 'B1', body: 'First of B.' });
  await S.publish(p.tab);
  await S.closePublish(p.tab);
  const projectB = (await loggedInto(p.tab))!;
  const listedB = await bridgeCall(p.tab, 'publication.list', { projectId: projectB, cursor: null, limit: 10 });
  if (!listedB.ok) throw new Error(`publication.list in B: ${JSON.stringify(listedB.error)}`);
  const publicationB = listedB.data.items[0].publicationId as string;

  // A ceremony handed out in B before a Lock.
  const revision = (await bridgeCall(p.tab, 'publisher.read', { projectId: projectB })).data.projectRevision as number;
  const { draft } = (await bridgeCall(p.tab, 'draft.create', { projectId: projectB, publicationId: publicationB, expectedRevision: revision, title: 'Handed out', markdown: 'Prepared before the Lock.' })).data;
  const prepared = (await bridgeCall(p.tab, 'edition.prepare', { projectId: projectB, draftId: draft.id, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url' })).data;
  check(!!prepared.ceremony, 'B: a script is handed a ceremony');
  await lock(p.tab);
  await signInOn(p.tab, p.devices.values(), b.device);
  await home(p.tab);
  await counted(p);
  const stale = await bridgeCall(p.tab, 'edition.publish', { projectId: projectB, preparationId: prepared.preparationId, ceremonyId: prepared.ceremony.ceremonyId });
  const madeByStale = await counted(p);
  check(!stale.ok && madeByStale.length === 0, `a ceremony handed out before a Lock is void after it, with no prompt: ${stale.error?.code} (${words(madeByStale)})`);

  // A beside B: the bridge in A's tab sees A only.
  await lock(p.tab);
  await createAccount(p, 'A', 'Ana Field', 'Field Notes');
  await home(p.tab);
  const projectA = (await loggedInto(p.tab))!;
  const listed = (await bridgeCall(p.tab, 'project.list', { cursor: null, limit: 10 })).data.items.map((i: { projectId: string }) => i.projectId);
  check(JSON.stringify(listed) === JSON.stringify([projectA]), `from A's page, project.list lists A only: ${JSON.stringify(listed)}`);
  const missing = crypto.randomUUID();
  for (const [operation, params] of [
    ['draft.list', (projectId: string) => ({ projectId, publicationId: null, cursor: null, limit: 10 })],
    ['publication.list', (projectId: string) => ({ projectId, cursor: null, limit: 10 })],
    ['publisher.read', (projectId: string) => ({ projectId })],
    ['project.open', (projectId: string) => ({ projectId })],
  ] as const) {
    const [forB, forNone] = [await bridgeCall(p.tab, operation, params(projectB)), await bridgeCall(p.tab, operation, params(missing))];
    const shape = (r: typeof forB) => JSON.stringify({ ok: r.ok, code: r.error?.code, message: r.error?.message.replace(projectB, 'ID').replace(missing, 'ID'), diagnostic: r.error?.diagnosticCode ?? null });
    check(!forB.ok && shape(forB) === shape(forNone), `${operation} for B answers as for a project that does not exist: ${shape(forB)}`);
  }

  // A switch keeps the page (33.6): what A was handed is void in B, and void again back in A, as after a Lock.
  const handOut = async (projectId: string, title: string) => {
    const rev = (await bridgeCall(p.tab, 'publisher.read', { projectId })).data.projectRevision as number;
    const publicationId = (await bridgeCall(p.tab, 'publication.list', { projectId, cursor: null, limit: 10 })).data.items[0]?.publicationId ?? null;
    const made = (await bridgeCall(p.tab, 'draft.create', { projectId, publicationId, expectedRevision: rev, title, markdown: 'Prepared before a switch.' })).data.draft;
    const ready = await bridgeCall(p.tab, 'edition.prepare', { projectId, draftId: made.id, expectedRevision: made.revision, includeSource: false, outputFormat: 'url' });
    return ready.data as { preparationId: string; ceremony: { ceremonyId: string } | null; state?: string };
  };
  const inA = await handOut(projectA, 'Handed out in A');
  check(!!inA.ceremony, 'A: a script is handed a ceremony');
  await switchTo(p, b.device);
  {
    await counted(p);
    const fromB = await bridgeCall(p.tab, 'edition.publish', { projectId: projectA, preparationId: inA.preparationId, ceremonyId: inA.ceremony!.ceremonyId });
    check(!fromB.ok && (await counted(p)).length === 0, `a ceremony A was handed, committed after a switch to B, is refused with no prompt: ${fromB.error?.code}`);
    await switchTo(p, p.devices.get('A')!);
    await counted(p);
    const backInA = await bridgeCall(p.tab, 'edition.publish', { projectId: projectA, preparationId: inA.preparationId, ceremonyId: inA.ceremony!.ceremonyId });
    check(!backInA.ok && (await counted(p)).length === 0 && !(await p.tab.evaluate<boolean>(`!!document.querySelector('dialog[data-part="bridge-review"]')?.open`)), `the same ceremony, committed back in A after the switches, is refused with no review and no prompt: ${backInA.error?.code} ${backInA.error?.diagnosticCode ?? ''}`);
  }
  check(p.tab.problems.length === 0, `no console errors, exceptions or CSP violations${p.tab.problems.length ? `: ${p.tab.problems.join(' | ')}` : ''}`);
} finally {
  closeDialogs?.();
  closeAll(opened);
}
