// The command's short links against the real handler and a real local D1, with the command's own
// software key. Synthetic keys throughout.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXIT, runCli, type ApprovalRequest } from '../../packages/cli/src/cli';
import { LINKS_DIRECTORY } from '../../packages/cli/src/short';
import { readApprovalLink } from '../../packages/short/src/request';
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
  return { c, cwd, run, draft, approve, asked };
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
  expect(j.asked.at(-1)).toMatchObject({ operation: 'short.write' });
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
