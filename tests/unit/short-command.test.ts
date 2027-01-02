// The command's short links against the real handler and a real local D1, with the command's own
// software key. Synthetic keys throughout.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXIT, runCli, type ApprovalRequest } from '../../packages/cli/src/cli';
import { LINKS_DIRECTORY, keptLinks } from '../../packages/cli/src/short';
import { ProjectDirectory } from '../../packages/cli/src/store';
import { SoftwareCredential } from '../../packages/core/src/signer';
import type { KeptShortLink } from '../../packages/short/src/client';
import { readApprovalLink } from '../../packages/short/src/request';
import { challengeJson, type Environment, type Op } from '../../packages/short/src/shape';
import { READER, STUDIO, adminsText, anyId, client, localD1, signer, type Client } from './short-fixtures';
import type { ShortEnv } from '../../apps/web/src/short/server';

let d1: Awaited<ReturnType<typeof localD1>>;
const folders: string[] = [];
beforeAll(async () => void (d1 = await localD1()));
afterAll(async () => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
  await d1.dispose();
});

/** A rate limiter that never refuses. */
const open = { limit: async () => ({ success: true }) };

async function journal(policy: 'unattended' | 'approval-required' = 'unattended') {
  const admin = { publisher: anyId(), signer: await signer() };
  const c: Client = client({ SHORT: d1.db, SHORT_LIMIT_WRITE: open, SHORT_LIMIT_READ: open, SHORT_NONCE_KEY: Buffer.alloc(32, 7).toString('base64url'), SHORT_LINK_ADMINS: adminsText([{ publisher: admin.publisher, keys: [admin.signer.key] }]) } as unknown as ShortEnv);
  const cwd = mkdtempSync(join(tmpdir(), 'manifest-short-cli-'));
  folders.push(cwd);
  const entries = new Map<string, string>();
  const vault = { kind: 'memory (test only)', put: async (r: string, s: string) => void entries.set(r, s), get: async (r: string) => entries.get(r) ?? null, remove: async (r: string) => void entries.delete(r) };
  const asked: ApprovalRequest[] = [];
  const site = (async (input: URL, init: RequestInit = {}) => {
    const { status, body } = await c.call(init.method ?? 'GET', input.origin === READER ? 'reader' : 'studio', input.pathname + input.search, init.body ?? undefined, init.headers as Record<string, string>);
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  const run = async (...argv: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli([...argv, '--json'], { cwd, vault, fetch: site, out: (t) => out.push(t), err: (t) => err.push(t), stdin: () => '', approve: async (r) => (asked.push(r), r.operation === 'short.write' && policy === 'approval-required' ? 'denied' : 'approved') });
    return { code, err: err.join('\n'), text: out.join('\n'), json: () => JSON.parse(out.join('\n') || err.join('\n')) };
  };
  const draft = async (title: string) => {
    writeFileSync(join(cwd, 'issue.md'), `# ${title}\n\nA day of work.\n`);
    return (await run('draft', 'create', '--title', title, '--file', 'issue.md')).json().draft.id as string;
  };
  const approve = async () => {
    const request = await readApprovalLink(STUDIO, (await run('short', 'request')).json().approvalUrl);
    const answer = await c.write(admin, { kind: 'grant', publisher: request!.publisher, keys: [request!.key], epoch: 0, expectedGeneration: 0 });
    expect(answer.status).toBe(200);
    return request!;
  };
  for (const argv of [['init'], ['publisher', 'create', '--policy', policy, '--owner', 'agent'], ['publication', 'create', '--title', 'Night Shift']]) expect((await run(...argv)).code).toBe(EXIT.ok);
  const ownKey = () => ({ vault, credentialId: JSON.parse(readFileSync(join(cwd, 'manifest-project.json'), 'utf8')).signer.credentialId as string });
  return { c, cwd, run, draft, approve, asked, admin, ownKey };
}

test('a publisher asks, is approved, turns its page on before its first issue, and each issue joins the page', async () => {
  const j = await journal();
  const first = await j.draft('Day one');

  const refused = await j.run('publish', '--draft', first, '--short');
  expect(refused.code).toBe(EXIT.interaction);
  expect(refused.json().approvalUrl).toStartWith(`${STUDIO}/admin#`);
  expect((await j.run('publication', 'list')).json().items[0].log?.size ?? 0).toBe(0);
  expect((await j.run('short', 'on')).code).toBe(EXIT.interaction);

  expect((await j.approve()).name).toBe('Night Shift');
  const { page } = (await j.run('short', 'on')).json();
  expect(page).toStartWith(`${READER}/s/`);
  expect((await j.run('short', 'on')).json().page).toBe(page);

  const published = (await j.run('publish', '--draft', first, '--short')).json();
  expect(published).toMatchObject({ listed: true, shortProblem: null });
  expect(published.shortUrl).toStartWith(`${READER}/s/`);
  const slug = new URL(published.shortUrl).pathname.split('/').at(-1)!;
  expect((await j.c.call('GET', 'reader', `/s/api/${slug}`)).status).toBe(200);

  const status = (await j.run('short', 'status')).json();
  expect(status).toMatchObject({ approved: true, page, links: [{ url: published.shortUrl, editionId: published.editionId }] });

  const file = join(j.cwd, LINKS_DIRECTORY, readdirSync(join(j.cwd, LINKS_DIRECTORY))[0]!);
  expect(statSync(file).mode & 0o777).toBe(0o600);
  // The link's key reaches this folder and the owner, never the server.
  const key = new URL(published.shortUrl).hash.slice('#k='.length);
  expect(readFileSync(file, 'utf8')).toContain(key);
  expect(j.c.traffic.requests.join('\n')).not.toContain(key);

  expect((await j.run('short', 'remove', '--edition', published.editionId)).json().removed).toBe(1);
  expect((await j.c.call('GET', 'reader', `/s/api/${slug}`)).status).toBe(404);
  expect((await j.run('short', 'status')).json().links).toEqual([]);
  expect((await j.run('short', 'off')).json().changed).toBe(true);
  expect((await j.run('short', 'status')).json().page).toBeNull();
}, 30_000);

test('an issue whose short link fails is published once, and says how to make the link', async () => {
  const j = await journal();
  await j.approve();
  const draft = await j.draft('Day one');
  // The site refuses the write, after the approval check passed.
  const before = j.c.handle.bind(j.c);
  j.c.handle = async (host, request) => (new URL(request.url).pathname === '/s/api/write' ? Response.json({ error: 'rate-limited' }, { status: 429, headers: { 'Cache-Control': 'no-store' } }) : before(host, request));
  const run = await j.run('publish', '--draft', draft, '--short');
  expect(run.code).toBe(EXIT.ok);
  const published = run.json();
  expect(published.url).toStartWith(`${READER}/read#`);
  expect(published.shortUrl).toBeNull();
  expect(published.shortProblem).toBeString();
  j.c.handle = before;
  const added = await j.run('short', 'add', '--edition', published.editionId);
  expect(added.json()).toMatchObject({ listed: false });
  expect((await j.run('publication', 'list')).json().items[0].log.size).toBe(1);
}, 30_000);

test('a write whose answer is lost keeps its link, marked as unconfirmed', async () => {
  const j = await journal();
  await j.approve();
  const draft = await j.draft('Day one');
  const before = j.c.handle.bind(j.c);
  j.c.handle = async (host, request) => {
    const answer = await before(host, request);
    if (new URL(request.url).pathname === '/s/api/write') throw new TypeError('connection lost');
    return answer;
  };
  const published = (await j.run('publish', '--draft', draft, '--short')).json();
  expect(published).toMatchObject({ unconfirmed: true, shortProblem: null });
  j.c.handle = before;
  const slug = new URL(published.shortUrl).pathname.split('/').at(-1)!;
  expect((await j.c.call('GET', 'reader', `/s/api/${slug}`)).status).toBe(200);
}, 30_000);

test('a key that needs approval asks before each short-link write, and a no sends nothing', async () => {
  const j = await journal('approval-required');
  await j.approve();
  const before = j.c.traffic.requests.length;
  expect((await j.run('short', 'on')).code).toBe(EXIT.interaction);
  const shown = j.asked.at(-1)!;
  expect(shown.operation).toBe('short.write');
  const { publicationId } = (await j.run('publication', 'list')).json().items[0];
  expect(Object.fromEntries(shown.lines)).toMatchObject({ Operation: 'turn on a public page for one publication', Publication: `Night Shift (${publicationId})` });
  expect(shown.commitment).toBeString();
  expect(j.c.traffic.requests.slice(before).some((text) => text.includes('assertion'))).toBe(false);
}, 30_000);

test('an approval link names only the publisher of its own key', async () => {
  const j = await journal();
  const { approvalUrl, publisherId } = (await j.run('short', 'request')).json();
  const other = (await signer()).key;
  expect((await readApprovalLink(STUDIO, approvalUrl))!.publisher).toBe(publisherId);
  const swapped = new URL(approvalUrl);
  const params = new URLSearchParams(swapped.hash.slice(1));
  params.set('x', other.x);
  expect(await readApprovalLink(STUDIO, `${STUDIO}/admin#${params}`)).toBeNull();
  params.set('y', other.y);
  expect((await readApprovalLink(STUDIO, `${STUDIO}/admin#${params}`))!.publisher).not.toBe(publisherId);
  expect(await readApprovalLink(STUDIO, `${approvalUrl}&publisher=${publisherId}`)).toBeNull();
  expect(await readApprovalLink('https://studio.staging.manifest.page', approvalUrl)).toBeNull();
}, 30_000);

test('an --out that cannot be written leaves the published link in the answer', async () => {
  const j = await journal();
  const draft = await j.draft('Day one');
  const bare = await j.run('publish', '--draft', draft, '--out');
  expect(bare.code).toBe(EXIT.usage);
  const run = await j.run('publish', '--draft', draft, '--out', 'missing/link.txt');
  expect(run.code).toBe(EXIT.ok);
  expect(run.json()).toMatchObject({ outProblem: 'missing/link.txt could not be written.' });
  expect(run.json().url).toStartWith(`${READER}/read#`);
  expect((await j.run('publication', 'list')).json().items[0].log.size).toBe(1);
}, 30_000);

test('a publisher approved with another key only is not approved, and nothing is published', async () => {
  const j = await journal();
  const { approvalUrl } = (await j.run('short', 'request')).json();
  const { publisher } = (await readApprovalLink(STUDIO, approvalUrl))!;
  expect((await j.c.write(j.admin, { kind: 'grant', publisher, keys: [(await signer()).key], epoch: 0, expectedGeneration: 0 })).status).toBe(200);
  const draft = await j.draft('Day one');
  expect((await j.run('publish', '--draft', draft, '--short')).code).toBe(EXIT.interaction);
  expect((await j.run('publication', 'list')).json().items[0].log?.size ?? 0).toBe(0);
}, 30_000);

test('two commands that chose the same words: the second save is refused and the first key stays', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'manifest-short-kept-'));
  folders.push(cwd);
  const link = (key: string): KeptShortLink => ({ slug: 'apple-brick-cloud', key, url: `${READER}/s/apple-brick-cloud#k=${key}`, publicationId: 'p', editionId: 'e', ciphertext: 'c', linkKeys: [], createdAt: new Date().toISOString(), listed: null, unconfirmed: true });
  keptLinks(cwd).keep(link('first'));
  expect(() => keptLinks(cwd).keep(link('second'))).toThrow('slug-taken');
  const { unconfirmed: _, ...confirmed } = link('first');
  keptLinks(cwd).keep(confirmed);
  expect(keptLinks(cwd).all()).toEqual([confirmed]);
  expect(readdirSync(join(cwd, LINKS_DIRECTORY))).toEqual(['apple-brick-cloud.json']);
});

test('a page answer cut short makes no unlisted link', async () => {
  const j = await journal();
  await j.approve();
  await j.run('short', 'on');
  const draft = await j.draft('Day one');
  const before = j.c.handle.bind(j.c);
  j.c.handle = async (host, request) => (new URL(request.url).pathname === '/s/api/list-state' ? Response.json({}, { headers: { 'Cache-Control': 'no-store' } }) : before(host, request));
  expect((await j.run('publish', '--draft', draft, '--short')).json()).toMatchObject({ shortUrl: null, listed: false });
}, 30_000);

test('the software key signs only its own publisher ops, for its own environment', async () => {
  const j = await journal();
  const { vault, credentialId } = j.ownKey();
  const { key, publisher } = (await readApprovalLink(STUDIO, (await j.run('short', 'request')).json().approvalUrl))!;
  const credential = new SoftwareCredential({ vault, credentialId, profile: { origin: STUDIO, rpId: 'studio.manifest.page' }, store: new ProjectDirectory(j.cwd) });
  await j.approve();
  const nonce = await j.c.nonce(publisher);
  const sign = (op: Op, environment: Environment = 'production', keyId = key.keyId) =>
    credential.signShortWrite(challengeJson({ purpose: 'short-write', v: 1, environment, publisher, keyId, nonce, op }), { publicationId: 'p', title: null, editionId: null }, async () => 'approved').then(() => 'signed', () => 'refused');
  const remove: Op = { kind: 'delete', slug: 'apple-brick-cloud' };
  expect(await sign(remove)).toBe('signed');
  expect(await sign(remove, 'staging')).toBe('refused');
  expect(await sign(remove, 'production', anyId())).toBe('refused');
  for (const op of [{ kind: 'admin-read' }, { kind: 'revoke', publisher, expectedGeneration: 1 }, { kind: 'purge', publisher, expectedGeneration: 1 }, { kind: 'grant', publisher, keys: [key], epoch: 0, expectedGeneration: 1 }] satisfies Op[]) expect(await sign(op)).toBe('refused');
}, 30_000);
