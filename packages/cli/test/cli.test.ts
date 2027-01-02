// SYNTHETIC: an in-memory vault stands in for the macOS keychain. These cases prove the command
// line's behavior and that the unchanged verifier accepts its proofs; they are not evidence for
// any passkey provider.
import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiFailure, SignerError, type StudioStorePort } from '@manifest/core';
import { credentialPolicy, type KeyVault } from '@manifest/core/signer';
import { closeCommitment, decodeLinkTransport, epochZeroHash, headCommitment, OLDER_FORMAT_MESSAGE, parseLink } from '@manifest/protocol/v2';
import { EXIT, runCli, type ApprovalAnswer, type ApprovalRequest } from '../src/cli';
import { openHost } from '../src/host';
import { terminalSafe } from '../src/review';
import { promptText } from '../src/terminal';
import { ProjectDirectory } from '../src/store';
import { responseErrors } from '../../core/test/schema';
import { offline } from './offline';

// Fails to compile when the directory store stops satisfying core's storage port.
const directorySatisfiesPort = (store: ProjectDirectory): StudioStorePort => store;

/** The built command: `dist/manifest.mjs` under Node, or the standalone binary that MANIFEST_BIN names. */
const DIST = join(import.meta.dir, '../dist/manifest.mjs');
const built = (args: string[]) => (process.env.MANIFEST_BIN ? spawnSync(process.env.MANIFEST_BIN, args, { encoding: 'utf8' }) : spawnSync('node', [DIST, ...args], { encoding: 'utf8' }));
/** A link of the older format, from the conformance corpus. */
const OLDER_LINK = readFileSync(join(import.meta.dir, '../../../spec/conformance/fixtures/valid.url.txt'), 'utf8').trim();

function memoryVault(): KeyVault & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    kind: 'memory (test only)',
    entries,
    put: async (r, s) => void entries.set(r, s),
    get: async (r) => entries.get(r) ?? null,
    remove: async (r) => void entries.delete(r),
  };
}

/** `answer` answers every signature; creating a publisher is approved unless `founding` says otherwise. */
function session(answer: ApprovalAnswer = 'approved', founding: ApprovalAnswer = 'approved', from?: { cwd: string; vault: ReturnType<typeof memoryVault> }) {
  const cwd = from?.cwd ?? mkdtempSync(join(tmpdir(), 'manifest-cli-'));
  const vault = from?.vault ?? memoryVault();
  const output: string[] = [];
  const prompts: ApprovalRequest[] = [];
  let stdin = '';
  const present = async (request: ApprovalRequest) => (prompts.push(request), request.operation === 'publisher.create' ? founding : answer);
  const run = async (...argv: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli(argv, { fetch: offline, cwd, vault, out: (t) => out.push(t), err: (t) => err.push(t), stdin: () => stdin, approve: present });
    output.push(...out, ...err);
    return { code, out: out.join('\n'), err: err.join('\n'), json: () => JSON.parse(out.join('\n')) };
  };
  const host = () => openHost(new ProjectDirectory(cwd), vault, present);
  const state = () => JSON.parse(readFileSync(join(cwd, 'manifest-project.json'), 'utf8'));
  return { cwd, vault, run, output, prompts, host, state, setStdin: (text: string) => (stdin = text) };
}
type Session = ReturnType<typeof session>;

async function newDraft(s: Session, name: string, text: string) {
  writeFileSync(join(s.cwd, `${name}.md`), `# ${name}\n\n${text}\n`);
  const created = await s.run('draft', 'create', '--title', name, '--file', `${name}.md`, '--json');
  expect(created.err).toBe('');
  return created.json().draft.id as string;
}

async function published(policy: 'unattended' | 'approval-required' = 'unattended', answer: ApprovalAnswer = 'approved') {
  const s = session(answer);
  expect((await s.run('init')).code).toBe(EXIT.ok);
  expect((await s.run('publisher', 'create', '--policy', policy, '--owner', 'agent')).code).toBe(EXIT.ok);
  expect((await s.run('publication', 'create', '--title', 'Field Notes')).code).toBe(EXIT.ok);
  writeFileSync(join(s.cwd, 'one.md'), '# Issue one\n\nWe walked to the river.\n');
  const draft = (await s.run('draft', 'create', '--title', 'Issue one', '--file', 'one.md', '--json')).json();
  const result = await s.run('publish', '--draft', draft.draft.id, '--json');
  return { s, draftId: draft.draft.id as string, result };
}

const credentialOf = (s: Session) => s.state().signer.credentialId as string;

describe('publishing from the command line', () => {
  test('an empty directory becomes a published link that verifies, under Bun', async () => {
    const { s, result } = await published();
    expect(result.code).toBe(EXIT.ok);
    const { url } = result.json();
    expect(url).toStartWith('https://manifest.page/read#v=2&p=');
    const verified = await s.run('verify', url, '--json');
    expect(verified.code).toBe(EXIT.ok);
    expect(verified.json().valid).toBe(true);
  });

  test('the same link verifies under Node with the bundled command', async () => {
    const { result } = await published();
    const run = built(['verify', result.json().url]);
    expect(run.status).toBe(EXIT.ok);
    expect(run.stdout).toContain('The signature is valid for the publisher with fingerprint');
  });

  test('a changed character makes verify exit 3', async () => {
    const { s, result } = await published();
    const url: string = result.json().url;
    expect(url).toContain('#v=2&p=');
    const tampered = url.replace(/&p=(.{60})(.)/, (_, head: string, c: string) => `&p=${head}${c === 'A' ? 'B' : 'A'}`);
    const verified = await s.run('verify', tampered, '--json');
    expect(verified.code).toBe(EXIT.invalid);
    expect(verified.json().valid).toBe(false);
  });

  test('a file edition writes .manifest bytes that verify from the file', async () => {
    const { s, draftId } = await published();
    writeFileSync(join(s.cwd, 'one.md'), '# Issue one\n\nWe walked to the river and back.\n');
    expect((await s.run('draft', 'write', '--draft', draftId, '--file', 'one.md')).code).toBe(EXIT.ok);
    expect((await s.run('publish', '--draft', draftId, '--format', 'file', '--out', 'two.manifest')).code).toBe(EXIT.ok);
    const verified = await s.run('verify', 'two.manifest', '--json');
    expect(verified.code).toBe(EXIT.ok);
    expect(verified.json()).toMatchObject({ valid: true, sequence: 2, size: 2, editionTitle: 'Issue one' });
  });

  test('the private key never reaches the project directory or any output', async () => {
    const { s } = await published();
    expect(s.vault.entries.size).toBe(1);
    for (const entry of s.vault.entries.values()) {
      const { d } = JSON.parse(entry) as { d: string };
      for (const file of readdirSync(s.cwd)) expect(readFileSync(join(s.cwd, file), 'utf8')).not.toContain(d);
      expect(s.output.join('\n')).not.toContain(d);
    }
  });

  test('a project link names a local test Studio only when created for that profile', async () => {
    const s = session();
    await s.run('init');
    await s.run('publisher', 'create', '--profile', 'local:8794', '--policy', 'unattended');
    await s.run('publication', 'create', '--title', 'Local');
    writeFileSync(join(s.cwd, 'a.md'), '# A\n\nText.\n');
    const draft = (await s.run('draft', 'create', '--title', 'A', '--file', 'a.md', '--json')).json();
    const { url } = (await s.run('publish', '--draft', draft.draft.id, '--json')).json();
    expect(url).toStartWith('http://manifest.localhost:8794/read#v=2&p=');
    expect((await s.run('verify', url, '--profile', 'local:8794')).code).toBe(EXIT.ok);
    expect((await s.run('verify', url)).code).toBe(EXIT.invalid);
  });
});

describe('an identity key owned by an agent signs every publication', () => {
  test('the first publish asks once with the identity key, and the link verifies', async () => {
    const { s, result } = await published('approval-required');
    expect(result.code).toBe(EXIT.ok);
    expect(s.prompts.map((p) => p.operation)).toEqual(['publisher.create', 'edition.publish']);
    const identity = credentialOf(s);
    expect([...s.vault.entries.keys()]).toEqual([`credential:${identity}`]);
    expect(await credentialPolicy(s.vault, identity)).toEqual({ policy: 'approval-required', owner: 'agent', rpId: 'studio.manifest.page' });
    expect(new Map(s.prompts[1]!.lines).get('Signed by')).toBe('the signing key');
    expect(promptText(s.prompts[1]!)).toContain('Sign and publish with the signing key on this machine?');
    // CP-06: the approval names the key in words, never by its credential id.
    expect(promptText(s.prompts[1]!)).not.toContain(identity);
    const verified = await s.run('verify', result.json().url);
    expect(verified.code).toBe(EXIT.ok);
    expect(verified.out).toContain('The signature is valid for the publisher with fingerprint');
    expect(verified.out).not.toContain('a key this publisher gave');
    // The next entry asks once, with the same key.
    await s.run('publish', '--draft', await newDraft(s, 'Two', 'Again.'));
    expect(s.prompts.map((p) => p.operation).slice(2)).toEqual(['edition.publish']);
  });

  test('a second publication is signed by the same key, and each link verifies', async () => {
    const { s, result } = await published();
    const second = (await s.run('publication', 'create', '--title', 'Recipes', '--json')).json().publication.publicationId as string;
    writeFileSync(join(s.cwd, 'r.md'), '# Bread\n\nFlour and water.\n');
    const draft = (await s.run('draft', 'create', '--title', 'Bread', '--file', 'r.md', '--publication', second, '--json')).json().draft.id;
    const recipes = await s.run('publish', '--draft', draft, '--json');
    expect(recipes.code).toBe(EXIT.ok);
    expect(s.vault.entries.size).toBe(1);
    for (const url of [result.json().url, recipes.json().url]) expect((await s.run('verify', url)).code).toBe(EXIT.ok);
    expect((await s.run('verify', recipes.json().url, '--json')).json()).toMatchObject({ publicationTitle: 'Recipes', sequence: 1, size: 1 });
  });

  test('a declined publish signs nothing, and the next publish signs the same draft', async () => {
    const s = session('denied');
    await s.run('init');
    await s.run('publisher', 'create', '--policy', 'approval-required');
    await s.run('publication', 'create', '--title', 'Field Notes');
    const draftId = await newDraft(s, 'One', 'First.');
    const declined = await s.run('publish', '--draft', draftId, '--json');
    expect(declined.code).toBe(EXIT.interaction);
    expect(JSON.parse(declined.err).error.code).toBe('PASSKEY_CANCELLED');
    expect(s.prompts.map((p) => p.operation)).toEqual(['publisher.create', 'edition.publish']);
    expect((await s.run('publication', 'list', '--json')).json().items[0].log).toBeNull();
    const again = session('approved', 'approved', { cwd: s.cwd, vault: s.vault });
    expect((await again.run('publish', '--draft', draftId)).code).toBe(EXIT.ok);
    expect(s.vault.entries.size).toBe(1);
  });

  test('a missing identity key is reported, not replaced, and the failure never names its credential id (CP-06)', async () => {
    const { s, draftId } = await published();
    const identity = credentialOf(s);
    s.vault.entries.delete(`credential:${identity}`);
    const result = await s.run('publish', '--draft', draftId, '--json');
    expect(result.code).toBe(EXIT.failed);
    const { error } = JSON.parse(result.err);
    expect(error.code).toBe('PASSKEY_UNAVAILABLE');
    expect(result.err).not.toContain(identity);
    const text = await s.run('publish', '--draft', draftId);
    expect(text.err).toContain('cannot sign on this machine');
    expect(text.err).not.toContain(identity);
    expect(s.vault.entries.size).toBe(0);
  });
});

describe('deleting', () => {
  test('R3-7: a delete, and a sign, say which settings changed here the same signature signs', async () => {
    const { s, result } = await published('approval-required');
    await s.run('publish', '--draft', await newDraft(s, 'Two', 'Second.'), '--json');
    // A rename waits: the delete's head signs it too, and its approval says so.
    expect((await s.run('publication', 'update', '--title', 'Renamed here', '--description', 'New words.')).code).toBe(EXIT.ok);
    expect((await s.run('edition', 'delete', '--edition', result.json().editionId)).code).toBe(EXIT.ok);
    expect(s.prompts.at(-1)).toMatchObject({ operation: 'edition.delete' });
    expect(s.prompts.at(-1)!.lines).toContainEqual(['Publication', expect.stringContaining('Renamed here')]);
    expect(s.prompts.at(-1)!.lines).toContainEqual(['Also signs', 'Name “Renamed here”, Description']);
    // A plain sign names what it signs in place of "the settings above".
    expect((await s.run('publication', 'update', '--title', 'Renamed again', '--description', 'New words.')).code).toBe(EXIT.ok);
    expect((await s.run('publication', 'sign')).code).toBe(EXIT.ok);
    expect(s.prompts.at(-1)).toMatchObject({ operation: 'publication.sign' });
    expect(s.prompts.at(-1)!.lines).toContainEqual(['Signs', 'Name “Renamed again”']);
    expect(s.prompts.at(-1)!.lines.map(([label]) => label)).not.toContain('Also signs');
    // CP-06: no review names the key by its credential id.
    expect(s.prompts.map(promptText).join('\n')).not.toContain(credentialOf(s));
  });

  test('CP-03: a changed expiry is named with its signed length, in the words Studio uses, on every path that signs it', async () => {
    const { s, result } = await published('approval-required');
    await s.run('publish', '--draft', await newDraft(s, 'Two', 'Second.'), '--json');
    const asked = async (...argv: string[]) => {
      expect((await s.run('publication', 'update', '--expires', '1w')).code).toBe(EXIT.ok);
      expect((await s.run(...argv)).code).toBe(EXIT.ok);
      const text = promptText(s.prompts.at(-1)!);
      expect((await s.run('publication', 'update', '--expires', 'never')).code).toBe(EXIT.ok);
      expect((await s.run('publication', 'sign')).code).toBe(EXIT.ok);
      return text;
    };
    expect(await asked('publication', 'sign')).toMatch(/Signs\s+Expires after 1 week\n/);
    expect(await asked('publish', '--draft', await newDraft(s, 'Three', 'Third.'))).toMatch(/Also signs\s+Expires after 1 week\n/);
    expect(await asked('edition', 'delete', '--edition', result.json().editionId)).toMatch(/Also signs\s+Expires after 1 week\n/);
    expect(promptText(s.prompts.at(-1)!)).toMatch(/Signs\s+Expires never\n/);
  });

  test('edition delete signs the head that names the entry with the identity key, under its policy; an earlier link still verifies', async () => {
    const { s, result } = await published('approval-required');
    const two = (await s.run('publish', '--draft', await newDraft(s, 'Two', 'Second.'), '--json')).json();
    const asked = s.prompts.length;
    const deleted = await s.run('edition', 'delete', '--edition', result.json().editionId);
    expect(deleted.code).toBe(EXIT.ok);
    expect(deleted.out).toContain('Links already shared still open it.');
    // One approval, and it names the entry (MP2-216).
    expect(s.prompts).toHaveLength(asked + 1);
    expect(s.prompts.at(-1)).toMatchObject({ operation: 'edition.delete' });
    expect(s.prompts.at(-1)!.lines).toContainEqual(['Issue', result.json().editionId]);
    // `manifest call` does not delete a published entry without that signature.
    expect((await s.run('call', 'edition.delete', '--params', JSON.stringify({ projectId: s.state().project.id, publicationId: result.json().publicationId, editionId: two.editionId }), '--json')).json()).toMatchObject({ ok: false, error: { diagnosticCode: 'delete-needs-signature' } });
    expect((await s.run('publication', 'list', '--json')).json().items[0].log).toMatchObject({ size: 2, deleted: [1] });
    expect((await s.run('verify', result.json().url)).code).toBe(EXIT.ok);
    const three = (await s.run('publish', '--draft', await newDraft(s, 'Three', 'Third.'), '--json')).json();
    expect((await s.run('verify', three.url, '--json')).json()).toMatchObject({ valid: true, sequence: 3, size: 3 });
    expect(two.sequence).toBe(2);
  });

  test('publication delete signs the closing with the identity key, removes the publication, and its links still verify', async () => {
    const { s, result } = await published('approval-required');
    const asked = s.prompts.length;
    const deleted = await s.run('publication', 'delete', '--json');
    expect(deleted.code).toBe(EXIT.ok);
    expect(deleted.json()).toMatchObject({ kind: 'close', publication: null });
    // One approval, for the closing of this publication (MP2-196).
    expect(s.prompts).toHaveLength(asked + 1);
    expect(s.prompts.at(-1)!.operation).toBe('publication.delete');
    expect(promptText(s.prompts.at(-1)!)).not.toContain(credentialOf(s));
    // MP2-212: the close commits to the publication's identity under the link's key history, not to its bare id.
    const { authorityChain } = parseLink(JSON.parse(new TextDecoder().decode(await decodeLinkTransport({ form: 'url', url: result.json().url }))));
    expect(s.prompts.at(-1)!.commitment).toBe(await closeCommitment(authorityChain, result.json().publicationId));
    expect((await s.run('publication', 'list', '--json')).json().items).toEqual([]);
    // The identity key belongs to the publisher, not the publication.
    expect(s.vault.entries.size).toBe(1);
    expect((await s.run('verify', result.json().url)).code).toBe(EXIT.ok);
  });
});

describe('approval policy', () => {
  test('approval-required shows the exact preparation with its content and head, and signs after approval', async () => {
    const { s, result } = await published('approval-required', 'approved');
    expect(result.code).toBe(EXIT.ok);
    const prompt = s.prompts.at(-1)!;
    expect(prompt.operation).toBe('edition.publish');
    const published_ = result.json();
    expect(prompt.lines.map(([label]) => label)).toEqual(['Operation', 'Publisher', 'Publication', 'Issue', 'Position', 'Expires', 'Source', 'Output', 'Signed by', 'Signs for', 'Preparation']);
    const rows = new Map(prompt.lines);
    expect(rows.get('Expires')).toBe('never');
    expect(rows.get('Issue')).toBe(`Issue one (${published_.editionId})`);
    expect(rows.get('Position')).toBe('No. 1');
    expect(rows.get('Preparation')).toBe(published_.preparationId);
    expect(rows.get('Output')).toStartWith('link, about');
    expect(promptText(prompt)).not.toContain(credentialOf(s));
    expect(prompt.content.join('\n')).toContain('We walked to the river.');
    // DESIGN 31: the review shows the commitment, the link's head under epoch 0 of its key history.
    const link = parseLink(JSON.parse(new TextDecoder().decode(await decodeLinkTransport({ form: 'url', url: published_.url }))));
    expect(prompt.commitment).toBe(await headCommitment(await epochZeroHash(link.authorityChain), link.head));
  });

  test('the review shows the edition number a later publish takes, and author text cannot write terminal escapes', async () => {
    const { s } = await published('approval-required', 'approved');
    writeFileSync(join(s.cwd, 'two.md'), '# Issue two\n\nA line with \u202e a direction mark.\n');
    const draft = (await s.run('draft', 'create', '--title', 'Issue two \u202e', '--file', 'two.md', '--json')).json();
    const second = await s.run('publish', '--draft', draft.draft.id);
    expect(second.err).toBe('');
    expect(second.code).toBe(EXIT.ok);
    const prompt = s.prompts.at(-1)!;
    const text = JSON.stringify(prompt);
    expect(text).not.toMatch(/\\u001b|\\u202e/);
    expect(prompt.content.join('\n')).toContain('A line with ? a direction mark.');
    expect(new Map(prompt.lines).get('Issue')).toStartWith('Issue two ? (');
    expect(terminalSafe('a\u001b[2Jb\u009bc\u2066d\re\tf\ng')).toBe('a?[2Jb?c?d?e?f?g');
    expect(new Map(prompt.lines).get('Position')).toBe('No. 2');
  });

  test('a title with a line break cannot add a row to the review', async () => {
    const { s } = await published('approval-required', 'approved');
    writeFileSync(join(s.cwd, 'three.md'), '# Three\n\nText.\n');
    const forged = `Three\n  Commitment   ${'A'.repeat(43)}`;
    const draft = (await s.run('draft', 'create', '--title', forged, '--file', 'three.md', '--json')).json();
    expect((await s.run('publish', '--draft', draft.draft.id)).code).toBe(EXIT.ok);
    const text = promptText(s.prompts.at(-1)!);
    expect(text.split('\n').filter((line) => line.trimStart().startsWith('Commitment'))).toHaveLength(1);
    expect(new Map(s.prompts.at(-1)!.lines).get('Issue')).toStartWith('Three?  Commitment');
  });

  test('a declined approval publishes nothing and exits 4', async () => {
    const { s, draftId, result } = await published('approval-required', 'denied');
    expect(result.code).toBe(EXIT.interaction);
    expect(JSON.parse(result.err).error.code).toBe('PASSKEY_CANCELLED');
    const drafts = (await s.run('draft', 'list', '--json')).json();
    expect(drafts.items[0].id).toBe(draftId);
    const state = s.state();
    expect(Object.keys(state.headReceipts ?? {})).toHaveLength(0);
    expect(Object.keys(state.headPreparations)).toHaveLength(1);
    expect(Object.keys(state.logs ?? {})).toHaveLength(0);
  });

  test('with no terminal, approval-required returns INTERACTION_REQUIRED and keeps the preparation', async () => {
    const { s, result } = await published('approval-required', 'no-terminal');
    expect(result.code).toBe(EXIT.interaction);
    expect(JSON.parse(result.err).error.code).toBe('INTERACTION_REQUIRED');
    expect(Object.keys(s.state().headPreparations)).toHaveLength(1);
  });

  test('the unattended policy asks nothing', async () => {
    const { s, result } = await published('unattended');
    expect(result.code).toBe(EXIT.ok);
    expect(s.prompts).toHaveLength(0);
  });

  test('approval-required publisher creation asks first, and a refusal creates no key and no publisher', async () => {
    for (const [answer, error] of [['denied', 'PASSKEY_CANCELLED'], ['no-terminal', 'INTERACTION_REQUIRED']] as const) {
      const s = session('approved', answer);
      await s.run('init');
      const created = await s.run('publisher', 'create', '--policy', 'approval-required', '--json');
      expect(created.code).toBe(EXIT.interaction);
      expect(JSON.parse(created.err).error.code).toBe(error);
      expect(s.prompts.map((p) => [p.operation, new Map(p.lines).get('Policy')])).toEqual([['publisher.create', 'approval-required']]);
      expect(s.vault.entries.size).toBe(0);
      expect(s.state().publisher).toBeNull();
    }
  });
});

describe('a failed publisher creation leaves no key', () => {
  test('a key store that keeps the key but reports failure has the key removed', async () => {
    const s = session();
    await s.run('init');
    const put = s.vault.put;
    s.vault.put = async (reference, secret) => {
      await put(reference, secret);
      throw new Error('kept, but the read back failed');
    };
    const created = await s.run('publisher', 'create', '--policy', 'unattended', '--json');
    expect(created.code).toBe(EXIT.failed);
    expect(JSON.parse(created.err).error.code).toBe('PASSKEY_UNAVAILABLE');
    expect(s.vault.entries.size).toBe(0);
    expect(JSON.parse(readFileSync(join(s.cwd, 'manifest-project.json'), 'utf8')).publisher).toBeNull();
  });

  test('a project file that cannot be written has the key removed', async () => {
    const s = session();
    await s.run('init');
    chmodSync(s.cwd, 0o500);
    try {
      const created = await s.run('publisher', 'create', '--policy', 'unattended', '--json');
      expect(created.code).toBe(EXIT.failed);
      expect(JSON.parse(created.err).error.code).toBe('STORAGE_UNAVAILABLE');
    } finally {
      chmodSync(s.cwd, 0o700);
    }
    expect(s.vault.entries.size).toBe(0);
    expect(JSON.parse(readFileSync(join(s.cwd, 'manifest-project.json'), 'utf8')).publisher).toBeNull();
  });

  test('a key that cannot be removed is named, so it can be removed by hand', async () => {
    const s = session();
    await s.run('init');
    s.vault.remove = async () => {
      throw new Error('the keychain refused the change');
    };
    chmodSync(s.cwd, 0o500);
    try {
      const created = await s.run('publisher', 'create', '--policy', 'unattended', '--json');
      const { error } = JSON.parse(created.err);
      expect([error.diagnosticCode, error.resolution]).toEqual(['key-remains', [...s.vault.entries.keys()][0]]);
      expect(error.message).toContain(`account ${[...s.vault.entries.keys()][0]}`);
    } finally {
      chmodSync(s.cwd, 0o700);
    }
  });
});

/**
 * A project with one entry published and a second draft, with a
 * service on it to call operations and perform ceremonies directly.
 */
async function prepared(policy: 'unattended' | 'approval-required', answer: ApprovalAnswer = 'approved') {
  const { s } = await published(policy, answer);
  const draftId = await newDraft(s, 'Two', 'Text.');
  const host = await s.host();
  const projectId = s.state().project.id as string;
  const call = (operation: string, params: unknown, requestId: string = crypto.randomUUID(), on = host) =>
    on.service.call({ apiVersion: 1, operation, requestId, params }) as unknown as Promise<{ ok: boolean; data: any; error: any }>;
  const prepare = async (outputFormat: 'url' | 'file', revision = 0, on = host) =>
    (await call('edition.prepare', { projectId, draftId, expectedRevision: revision, includeSource: false, outputFormat }, crypto.randomUUID(), on)).data as { preparationId: string; headHash: string; key: string; ceremony: any };
  /** Performs a prepared publish with `on`'s signer and commits it. */
  const publish = async (p: Awaited<ReturnType<typeof prepare>>, on = host, requestId: string = crypto.randomUUID()) =>
    call('edition.publish', { projectId, preparationId: p.preparationId, ceremonyId: p.ceremony.ceremonyId, proof: await on.sign(projectId, p.ceremony, p.preparationId), written: null }, requestId, on);
  return { s, host, projectId, draftId, call, prepare, publish, answered: (a: ApprovalAnswer) => session(a, 'approved', { cwd: s.cwd, vault: s.vault }) };
}

describe('approval binds one ceremony', () => {
  test('two preparations of one head are approved one by one, each with its own output', async () => {
    const { s, prepare, publish } = await prepared('approval-required');
    const url = await prepare('url');
    const file = await prepare('file');
    expect(url.preparationId).not.toBe(file.preparationId);
    const published = await publish(file);
    expect(published.data.outputFormat).toBe('file');
    const review = s.prompts.at(-1)!;
    expect(new Map(review.lines).get('Preparation')).toBe(file.preparationId);
    expect(new Map(review.lines).get('Output')).toStartWith('file');
  });

  test('a declined review signs nothing', async () => {
    const { s, projectId, prepare, answered } = await prepared('approval-required');
    const url = await prepare('url');
    const denied = await answered('denied').host();
    const refused = await denied.sign(projectId, url.ceremony, url.preparationId).then(() => null, (e: unknown) => e);
    expect(refused).toBeInstanceOf(SignerError);
    expect((refused as SignerError).reason).toBe('cancelled');
    expect(Object.values(s.state().logRows)[0]).toHaveLength(1);
  });

  test('two hosts publishing different preparations of one head: one commits, the other is stale and keeps no row', async () => {
    const { s, prepare, publish, host } = await prepared('unattended');
    const second = await s.host();
    const url = await prepare('url');
    const file = await prepare('file', 0, second);
    const results = await Promise.all([publish(url, host), publish(file, second)]);
    expect(results.map((r) => r.ok).sort()).toEqual([false, true]);
    expect(results.find((r) => !r.ok)!.error.code).toBe('STALE_PREPARATION');
    const state = s.state();
    expect(Object.keys(state.headReceipts)).toHaveLength(2);
    expect(Object.values(state.logRows)[0]).toHaveLength(2);
  });

  test('CP-02: a preparation whose draft changed, or one prepared again since, is never signed', async () => {
    const { s, projectId, draftId, call, prepare, host } = await prepared('approval-required');
    const refusal = (pending: Promise<unknown>) => pending.then(() => null, (e: unknown) => e as ApiFailure);
    const first = await prepare('url');
    expect((await call('draft.write', { projectId, draftId, expectedRevision: 0, title: 'Two', markdown: '# Two\n\nChanged.\n' })).ok).toBe(true);
    const changed = await refusal(host.sign(projectId, first.ceremony, first.preparationId));
    expect(changed).toBeInstanceOf(ApiFailure);
    expect(changed!.error).toMatchObject({ code: 'STALE_PREPARATION', diagnosticCode: 'draft-changed' });
    // A preparation replaced by a newer one of the same head.
    const older = await prepare('url', 1);
    await prepare('url', 1);
    const replaced = await refusal(host.sign(projectId, older.ceremony, older.preparationId));
    expect(replaced).toBeInstanceOf(ApiFailure);
    expect(replaced!.error).toMatchObject({ code: 'STALE_PREPARATION', diagnosticCode: 'ceremony-not-found' });
    expect(Object.values(s.state().logRows)[0]).toHaveLength(1);
  });

  test('CP-02: content that changes while the review is on screen is never signed, and publish reports STALE_PREPARATION', async () => {
    const { s, draftId } = await prepared('approval-required');
    // The person approves only after the draft was written again.
    const changing = await openHost(new ProjectDirectory(s.cwd), s.vault, async () => {
      const current = await changing.service.call({ apiVersion: 1, operation: 'draft.read', requestId: crypto.randomUUID(), params: { projectId: s.state().project.id, draftId } }) as { ok: true; data: { draft: { revision: number } } };
      await changing.service.call({ apiVersion: 1, operation: 'draft.write', requestId: crypto.randomUUID(), params: { projectId: s.state().project.id, draftId, expectedRevision: current.data.draft.revision, title: 'Two', markdown: '# Two\n\nChanged during the review.\n' } });
      return 'approved';
    });
    const projectId = s.state().project.id as string;
    const p = (await changing.service.call({ apiVersion: 1, operation: 'edition.prepare', requestId: crypto.randomUUID(), params: { projectId, draftId, expectedRevision: 0, includeSource: false, outputFormat: 'url' } })) as { ok: true; data: any };
    const refused = await changing.sign(projectId, p.data.ceremony, p.data.preparationId).then(() => null, (e: unknown) => e as ApiFailure);
    expect(refused).toBeInstanceOf(ApiFailure);
    expect(refused!.error).toMatchObject({ code: 'STALE_PREPARATION', diagnosticCode: 'draft-changed' });
    // The same from `manifest publish`: a structured failure, and nothing published.
    const writer = session('approved', 'approved', { cwd: s.cwd, vault: s.vault });
    const run = await runCli(['publish', '--draft', draftId, '--json'], { fetch: offline, cwd: s.cwd, vault: s.vault, out: () => {}, err: (t) => void (writer.output.push(t)), stdin: () => '', approve: async () => {
      await writer.run('draft', 'write', '--draft', draftId, '--file', 'Two.md', '--title', 'Two again');
      return 'approved';
    } });
    expect(run).toBe(EXIT.failed);
    expect(JSON.parse(writer.output.at(-1)!).error).toMatchObject({ code: 'STALE_PREPARATION', diagnosticCode: 'draft-changed' });
    expect(Object.values(s.state().logRows)[0]).toHaveLength(1);
  });

  test('CP-02-A: a ceremony changed or replaced while its assertion is made is never returned, for every kind', async () => {
    /** Runs `change` inside the second vault read of the signature (the one after the approval), then signs. */
    const signDuring = async (s: Session, host: Awaited<ReturnType<Session['host']>>, projectId: string, ceremony: any, preparationId: string | null, change: () => Promise<unknown>) => {
      const get = s.vault.get;
      let gets = 0;
      let changed = false;
      s.vault.get = async (reference) => {
        if (++gets === 2) await change().then(() => (changed = true));
        return get(reference);
      };
      const refused = await host.sign(projectId, ceremony, preparationId).then(() => null, (e: unknown) => e as ApiFailure);
      s.vault.get = get;
      expect(changed).toBe(true);
      return refused instanceof ApiFailure ? `${refused.error.code}/${refused.error.diagnosticCode}` : 'signed';
    };
    const outcomes: string[] = [];
    const publishing = await prepared('approval-required');
    {
      const { s, host, projectId, draftId, call, prepare } = publishing;
      const first = await prepare('url');
      outcomes.push(`publish, draft written: ${await signDuring(s, host, projectId, first.ceremony, first.preparationId, () => call('draft.write', { projectId, draftId, expectedRevision: 0, title: 'Two', markdown: '# Two\n\nChanged.\n' }))}`);
      const older = await prepare('url', 1);
      outcomes.push(`publish, prepared again: ${await signDuring(s, host, projectId, older.ceremony, older.preparationId, () => prepare('url', 1))}`);
      expect(Object.values(s.state().logRows)[0]).toHaveLength(1);
    }
    for (const operation of ['publication.prepareSign', 'edition.prepareDelete', 'publication.prepareClose'] as const) {
      const { s, result } = await published('approval-required');
      const { publicationId, editionId } = result.json();
      if (operation === 'publication.prepareSign') await s.run('publication', 'update', '--expires', '1w');
      const host = await s.host();
      const projectId = s.state().project.id as string;
      const params = { projectId, publicationId, ...(operation === 'edition.prepareDelete' ? { editionId } : {}) };
      const prepare = async () => ((await host.service.call({ apiVersion: 1, operation, requestId: crypto.randomUUID(), params } as never)) as unknown as { data: { ceremony: any } }).data.ceremony;
      const ceremony = await prepare();
      outcomes.push(`${operation}, prepared again: ${await signDuring(s, host, projectId, ceremony, null, prepare)}`);
      expect(Object.keys(s.state().headReceipts)).toHaveLength(1);
    }
    expect(outcomes).toEqual([
      'publish, draft written: STALE_PREPARATION/draft-changed',
      'publish, prepared again: STALE_PREPARATION/ceremony-not-found',
      'publication.prepareSign, prepared again: STALE_PREPARATION/ceremony-not-found',
      'edition.prepareDelete, prepared again: STALE_PREPARATION/ceremony-not-found',
      'publication.prepareClose, prepared again: STALE_PREPARATION/ceremony-not-found',
    ]);
  });

  test('the signer refuses a ceremony for another key, and a publish whose head is not the stored preparation', async () => {
    const { projectId, prepare, host, s } = await prepared('unattended');
    const url = await prepare('url');
    const refused = async (ceremony: unknown, preparationId: string | null) => {
      const error = await host.sign(projectId, ceremony as never, preparationId).then(() => null, (e: unknown) => e);
      expect(error).toBeInstanceOf(SignerError);
      return (error as SignerError).reason;
    };
    expect(await refused({ ...url.ceremony, input: { ...url.ceremony.input, commitmentHash: 'B'.repeat(43) } }, url.preparationId)).toBe('cancelled');
    expect(await refused({ ...url.ceremony, kind: 'sign' }, url.preparationId)).toBe('cancelled');
    expect(await refused(url.ceremony, 'B'.repeat(43))).toBe('cancelled');
    expect(await refused({ ...url.ceremony, credentialId: 'C'.repeat(43) }, url.preparationId)).toBe('unavailable');
    // The right ceremony signs exactly its challenge.
    expect(await host.sign(projectId, url.ceremony, url.preparationId)).toMatchObject({ purpose: 'publication-head', commitmentHash: url.ceremony.input.commitmentHash, credentialId: url.ceremony.credentialId });
  });
});

describe('the directory store keeps the service rules', () => {
  test('edition.publish refuses a preparation whose draft changed, and replays a committed one', async () => {
    const { projectId, draftId, call, prepare, publish, host } = await prepared('unattended');
    const first0 = await prepare('url');
    // Signed while current; the draft changes before the commit.
    const signed0 = { projectId, preparationId: first0.preparationId, ceremonyId: first0.ceremony.ceremonyId, proof: await host.sign(projectId, first0.ceremony, first0.preparationId), written: null };
    await call('draft.write', { projectId, draftId, expectedRevision: 0, title: 'Two', markdown: '# Two\n\nChanged.\n' });
    expect((await call('edition.publish', signed0)).error.code).toBe('STALE_PREPARATION');
    const again = await prepare('url', 1);
    const params = { projectId, preparationId: again.preparationId, ceremonyId: again.ceremony.ceremonyId, proof: await host.sign(projectId, again.ceremony, again.preparationId), written: null };
    const requestId = crypto.randomUUID();
    const first = await call('edition.publish', params, requestId);
    expect(first.ok).toBe(true);
    const replay = await call('edition.publish', params, requestId);
    expect(replay.data.url).toBe(first.data.url);
    expect((await call('edition.publish', signed0, requestId)).ok).toBe(false);
  });

  test('a missing identity key is reported, not replaced with a new publisher', async () => {
    const { s } = await published();
    s.vault.entries.clear();
    await s.run('publication', 'create', '--title', 'Recipes');
    const recipes = (await s.run('publication', 'list', '--json')).json().items.find((i: { title: string }) => i.title === 'Recipes').publicationId;
    writeFileSync(join(s.cwd, 'r.md'), '# Bread\n\nFlour.\n');
    const draft = (await s.run('draft', 'create', '--title', 'Bread', '--file', 'r.md', '--publication', recipes, '--json')).json().draft.id;
    const result = await s.run('publish', '--draft', draft, '--json');
    expect(result.code).toBe(EXIT.failed);
    expect(JSON.parse(result.err).error.code).toBe('PASSKEY_UNAVAILABLE');
    expect((await s.run('publisher', 'create')).code).toBe(EXIT.failed);
  });

  expect(directorySatisfiesPort).toBeFunction();
});

describe('describe', () => {
  test('reports the signing key and its policy in the capability record, and every operation with a state', async () => {
    const { s } = await published('approval-required');
    const { describe: data, signer, operations } = (await s.run('describe', '--json')).json();
    expect(data.capabilities.surface).toBe('cli');
    expect(data.capabilities.signer.adapterId).toBe('manifest-cli-software-credential');
    expect(data.capabilities.signer.evidenceStatus).toBe('unverified');
    expect(data.capabilities.signer.unattendedSupport).not.toBe('supported');
    expect(signer).toMatchObject({ kind: 'software-credential', policy: 'approval-required' });
    expect(signer).not.toHaveProperty('holds');
    expect(operations.some((o: { name: string }) => o.name === 'catalog.list' || o.name === 'reader.select')).toBe(false);
    expect(operations.some((o: { name: string }) => o.name.startsWith('library.'))).toBe(false);
    const byName = new Map(operations.map((o: { name: string; state: string; beyondSurface: boolean }) => [o.name, o]));
    expect(byName.get('bundle.inspect')).toMatchObject({ state: 'available', beyondSurface: false });
    expect(byName.get('draft.create')).toMatchObject({ state: 'available', beyondSurface: true });
    expect(byName.get('link.inspect')).toMatchObject({ state: 'available', beyondSurface: false });
    for (const name of ['publication.delete', 'publication.prepareSign', 'publication.adopt', 'edition.delete', 'edition.prepareDelete']) {
      expect({ name, ...(byName.get(name) as object) }).toMatchObject({ name, state: 'available', beyondSurface: true });
    }
    expect(byName.get('ceremony.commit')).toMatchObject({ state: 'available', beyondSurface: false });
    expect(byName.get('value.merge')).toMatchObject({ state: 'other-surface' });
    for (const gone of ['publisher.sign', 'publication.sign', 'publisher.pointer', 'publisher.merge', 'identity.merge', 'publication.addKey']) expect(byName.has(gone)).toBe(false);
    expect(byName.get('project.selectBranch')).toMatchObject({ state: 'not-built' });
    expect(data.capabilities.operations).toContain('publication.prepareSign');
  });

  test('system.describe reports each configured policy in the same record describe prints', async () => {
    for (const policy of ['unattended', 'approval-required'] as const) {
      const s = session();
      await s.run('init');
      await s.run('publisher', 'create', '--policy', policy, '--owner', 'agent');
      const described = (await s.run('describe', '--json')).json().describe.capabilities.signer;
      const called = (await s.run('call', 'system.describe', '--params', '{}', '--json')).json().data.capabilities.signer;
      expect(called).toEqual(described);
      expect(called).toMatchObject({ approvalMode: policy, credentialOwner: 'agent', executionContext: 'unavailable', unattendedSupport: 'unverified', evidenceStatus: 'unverified' });
    }
  });

  test('outside a project, describe works and reports no signer', async () => {
    const s = session();
    const { describe: data, signer } = (await s.run('describe', '--json')).json();
    expect(signer).toEqual({ kind: 'none', reason: 'no-publisher' });
    expect(data.capabilities.signer.adapterId).toBeNull();
  });

  test('usage errors exit 1 and name the fix', async () => {
    const s = session();
    const result = await s.run('draft', 'create', '--title', 'x', '--file', 'x.md');
    expect(result.code).toBe(EXIT.failed);
    expect(result.err).toContain('manifest init');
    expect((await s.run('nonsense')).code).toBe(EXIT.usage);
    expect((await s.run('publisher', 'sign')).code).toBe(EXIT.usage);
  });
});

describe('call', () => {
  test('runs a served operation and prints its response envelope', async () => {
    const { s, draftId } = await published();
    const projectId = s.state().project.id;
    const result = await s.run('call', 'draft.read', '--params', JSON.stringify({ projectId, draftId }), '--json');
    expect(result.code).toBe(EXIT.ok);
    expect(result.json()).toMatchObject({ apiVersion: 1, operation: 'draft.read', ok: true });
  });

  test('refuses operations that commit a signature, and operations it does not serve', async () => {
    const { s } = await published();
    for (const operation of ['edition.publish', 'ceremony.commit']) {
      const refused = await s.run('call', operation, '--params', '{}');
      expect(refused.code).toBe(EXIT.interaction);
      expect(refused.out).toContain('manifest publication sign');
    }
    expect((await s.run('call', 'reader.preferences', '--params', '{}')).code).toBe(EXIT.failed);
  });

  test('CP-07: a refused call prints the failure envelope the schema requires on standard output', async () => {
    const { s } = await published();
    const refused = await s.run('call', 'edition.publish', '--params', '{}', '--json');
    expect(refused.code).toBe(EXIT.interaction);
    expect(refused.err).toBe('');
    expect(refused.json()).toMatchObject({ apiVersion: 1, operation: 'edition.publish', ok: false, error: { code: 'INTERACTION_REQUIRED' } });
    expect(responseErrors('edition.publish', refused.json(), 2)).toBeNull();
    // Parameters that are missing or not JSON are refused in the same envelope.
    for (const argv of [['call', 'draft.read', '--json'], ['call', 'draft.read', '--params', '{', '--json']]) {
      const bad = await s.run(...argv);
      expect(bad.code).toBe(EXIT.usage);
      expect(responseErrors('draft.read', bad.json(), 2)).toBeNull();
    }
  });

  test('a failed operation prints the failure envelope and exits 2', async () => {
    const { s } = await published();
    const result = await s.run('call', 'draft.read', '--params', '{"projectId":"nope"}', '--json');
    expect(result.code).toBe(EXIT.failed);
    expect(result.json().error.code).toBe('INVALID_ARGUMENT');
  });
});

describe('links and files in the older format', () => {
  test('verify reports the older format with its own exit status, and inspect reports it without failing', async () => {
    const s = session();
    const verified = await s.run('verify', OLDER_LINK, '--json');
    expect(verified.code).toBe(EXIT.olderFormat);
    expect(verified.json()).toMatchObject({ valid: false, olderFormat: true });
    expect(verified.json().diagnostics[0]).toMatchObject({ code: 'UNSUPPORTED_VERSION', message: OLDER_FORMAT_MESSAGE });
    const text = await s.run('verify', OLDER_LINK);
    expect(text.code).toBe(5);
    expect(text.out).toContain(OLDER_FORMAT_MESSAGE);
    const inspected = await s.run('inspect', OLDER_LINK, '--json');
    expect(inspected.code).toBe(EXIT.ok);
    expect(inspected.json().olderFormat).toBe(true);
  });

  test('a link with a version this tool does not read is not called an older format', async () => {
    const s = session();
    const result = await s.run('verify', 'https://manifest.page/read#v=3&p=AAAA', '--json');
    expect(result.code).toBe(EXIT.invalid);
    expect(result.json().olderFormat).toBe(false);
  });

  test('an older-format .manifest file is the older format too', async () => {
    const s = session();
    writeFileSync(join(s.cwd, 'old.manifest'), new Uint8Array([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 3]));
    expect((await s.run('verify', 'old.manifest')).code).toBe(EXIT.olderFormat);
  });
});

describe('drafts before a publication', () => {
  test('a draft written before the publisher exists is bound to the publication at publish', async () => {
    const s = session();
    await s.run('init');
    writeFileSync(join(s.cwd, 'one.md'), '# One\n\nWritten first.\n');
    const created = await s.run('draft', 'create', '--title', 'One', '--file', 'one.md', '--json');
    expect(created.code).toBe(EXIT.ok);
    expect(created.json().draft.publicationId).toBeNull();
    await s.run('publisher', 'create', '--policy', 'unattended');
    const publication = (await s.run('publication', 'create', '--title', 'Field Notes', '--json')).json().publication.publicationId;
    const published = await s.run('publish', '--draft', created.json().draft.id, '--json');
    expect(published.code).toBe(EXIT.ok);
    expect((await s.run('verify', published.json().url)).code).toBe(EXIT.ok);
    const drafts = (await s.run('draft', 'list', '--json')).json();
    expect(drafts.items[0].publicationId).toBe(publication);
  });

  test('publishing an unbound draft with no publication says what to do', async () => {
    const s = session();
    await s.run('init');
    await s.run('publisher', 'create', '--policy', 'unattended');
    writeFileSync(join(s.cwd, 'one.md'), '# One\n\nText.\n');
    const draft = (await s.run('draft', 'create', '--title', 'One', '--file', 'one.md', '--json')).json().draft;
    const result = await s.run('publish', '--draft', draft.id);
    expect(result.code).toBe(EXIT.usage);
    expect(result.err).toContain('manifest publication create');
  });
});

describe('continuing a publication from its link', () => {
  async function twoEditions() {
    const s = session('approved');
    await s.run('init');
    await s.run('publisher', 'create', '--policy', 'unattended');
    await s.run('publication', 'create', '--title', 'Field Notes');
    return s;
  }
  const copyOf = (s: ReturnType<typeof session>) => {
    const dir = mkdtempSync(join(tmpdir(), 'manifest-copy-'));
    cpSync(s.cwd, dir, { recursive: true });
    return session('approved', 'approved', { cwd: dir, vault: s.vault });
  };

  test('a copy that never held the publication adopts the newest link and publishes the next edition', async () => {
    const s = await twoEditions();
    const copy = copyOf(s);
    const one = (await s.run('publish', '--draft', await newDraft(s, 'One', 'First.'), '--json')).json();
    const two = (await s.run('publish', '--draft', await newDraft(s, 'Two', 'Second.'), '--json')).json();
    const adopted = await copy.run('publication', 'adopt', two.url, '--json');
    expect(adopted.code).toBe(EXIT.ok);
    expect(adopted.json().publications[0]).toMatchObject({ outcome: 'adopted', stored: true, size: 2, held: 1, mayNotBeNewest: true });
    expect((await copy.run('publication', 'adopt', two.url)).out).toContain('Already held');
    const three = await copy.run('publish', '--draft', await newDraft(copy, 'Three', 'Third.'), '--json');
    expect(three.code).toBe(EXIT.ok);
    expect(three.json().sequence).toBe(3);
    expect((await copy.run('verify', three.json().url, '--json')).json()).toMatchObject({ valid: true, sequence: 3, size: 3 });
    expect(one.sequence).toBe(1);
  });

  test('a copy that holds an older head moves forward to the newer link, and refuses to go back', async () => {
    const s = await twoEditions();
    const one = (await s.run('publish', '--draft', await newDraft(s, 'One', 'First.'), '--json')).json();
    const copy = copyOf(s);
    const two = (await s.run('publish', '--draft', await newDraft(s, 'Two', 'Second.'), '--json')).json();
    const moved = await copy.run('publication', 'adopt', two.url, '--json');
    expect(moved.json().publications[0]).toMatchObject({ outcome: 'extends', stored: true, size: 2 });
    const back = await copy.run('publication', 'adopt', one.url, '--json');
    expect(back.code).toBe(EXIT.failed);
    expect(JSON.parse(back.out).publications[0]).toMatchObject({ outcome: 'older', stored: false });
    expect(JSON.parse(back.out).publications[0].reason).toContain('newer version');
    expect(back.out).not.toContain('browser');
  });

  test('after a fork, the side that republished on the other head names its unsigned entry, signs nothing, and signs it with --accept-unsigned (DESIGN 29.3 item 4)', async () => {
    const s = await twoEditions();
    await s.run('publish', '--draft', await newDraft(s, 'One', 'First.'));
    const copy = copyOf(s);
    const there = (await s.run('publish', '--draft', await newDraft(s, 'Two there', 'There.'), '--json')).json();
    const here = (await copy.run('publish', '--draft', await newDraft(copy, 'Two here', 'Here.'), '--json')).json();
    await copy.run('publication', 'adopt', there.url);
    await s.run('publication', 'adopt', here.url);
    const signs = await Promise.all([s, copy].map((x) => x.run('publication', 'sign', '--json')));
    const loser = signs[0]!.code === EXIT.interaction ? s : copy;
    const refused = signs[0]!.code === EXIT.interaction ? signs[0]! : signs[1]!;
    expect(signs.map((r) => r.code).sort()).toEqual([EXIT.ok, EXIT.interaction].sort());
    const shown = JSON.parse(refused.out);
    expect(shown).toMatchObject({ error: { code: 'INTERACTION_REQUIRED', diagnosticCode: 'unsigned-input' }, unsigned: { whole: false, entries: [{ sequence: 3 }] } });
    const text = await loser.run('publication', 'sign');
    expect(text.out).toContain('No. 3 "Two ');
    expect(text.out).toContain(`--accept-unsigned ${shown.accept}`);
    const signed = await loser.run('publication', 'sign', '--accept-unsigned', shown.accept, '--json');
    expect([signed.code, signed.json().signed]).toEqual([EXIT.ok, true]);
    const next = await loser.run('publish', '--draft', await newDraft(loser, 'Four', 'Fourth.'), '--json');
    expect([next.code, next.json().sequence]).toEqual([EXIT.ok, 4]);
  });

  test('a link from another publisher is refused, and an older-format link says the older format', async () => {
    const s = await twoEditions();
    const link = (await s.run('publish', '--draft', await newDraft(s, 'One', 'First.'), '--json')).json();
    const other = session('approved');
    await other.run('init');
    await other.run('publisher', 'create', '--policy', 'unattended');
    const refused = await other.run('publication', 'adopt', link.url, '--json');
    expect(refused.code).toBe(EXIT.failed);
    expect(JSON.parse(refused.err).error.diagnosticCode).toBe('another-publisher');
    const older = await other.run('publication', 'adopt', OLDER_LINK, '--json');
    expect(older.code).toBe(EXIT.failed);
    expect(JSON.parse(older.err).error.code).toBe('UNSUPPORTED_VERSION');
  });
});

describe('publishing a file edition and signing settings', () => {
  test('a file edition verifies from the file, and the key is never shown as a passkey', async () => {
    const { s, draftId } = await published();
    writeFileSync(join(s.cwd, 'one.md'), '# Issue one\n\nAgain.\n');
    await s.run('draft', 'write', '--draft', draftId, '--file', 'one.md');
    const file = await s.run('publish', '--draft', draftId, '--format', 'file', '--out', 'two.manifest', '--json');
    expect(file.json()).toMatchObject({ outputFormat: 'file', url: null, sequence: 2 });
    const text = await s.run('verify', 'two.manifest');
    expect(text.out).toContain('No. 2 of 2');
    expect(s.output.join('\n').toLowerCase()).not.toContain('passkey');
    const { signer } = (await s.run('describe', '--json')).json().describe.capabilities;
    expect(signer.evidenceStatus).toBe('unverified');
  });

  test('changed settings are signed by publication sign with the identity key, and show in the next link', async () => {
    const { s } = await published('approval-required');
    expect((await s.run('publication', 'sign')).out).toContain('Nothing to sign');
    const asked = s.prompts.length;
    const updated = await s.run('publication', 'update', '--title', 'Field Notes, renamed', '--description', 'New words.');
    expect(updated.code).toBe(EXIT.ok);
    expect(updated.out).toContain('publication sign');
    expect((await s.run('publication', 'list', '--json')).json().items[0].log.needsSignature).toBe(true);
    const signed = await s.run('publication', 'sign', '--json');
    expect(signed.code).toBe(EXIT.ok);
    expect(signed.json()).toMatchObject({ signed: true, kind: 'sign' });
    const review = s.prompts.at(-1)!;
    expect(s.prompts).toHaveLength(asked + 1);
    expect(review.operation).toBe('publication.sign');
    const rows = new Map(review.lines);
    expect(rows.get('Publication')).toStartWith('Field Notes, renamed (');
    expect(rows.get('Description')).toBe('New words.');
    expect(rows.get('Signed by')).toBe('the signing key');
    expect(promptText(review)).toContain('Sign this publication’s settings with the signing key on this machine?');
    expect((await s.run('publication', 'list', '--json')).json().items[0].log.needsSignature).toBe(false);
    const link = (await s.run('publish', '--draft', await newDraft(s, 'After rename', 'Text.'), '--json')).json();
    expect((await s.run('verify', link.url, '--json')).json()).toMatchObject({ valid: true, publicationTitle: 'Field Notes, renamed', sequence: 2 });
  });

  test('CP-02-B: a publication sign prepared before the settings changed again is refused, and the newer setting stays waiting', async () => {
    const { s, result } = await published('approval-required');
    const { publicationId } = result.json();
    expect((await s.run('publication', 'update', '--expires', '1w')).code).toBe(EXIT.ok);
    const host = await s.host();
    const projectId = s.state().project.id as string;
    const call = async (operation: string, params: unknown) => (await host.service.call({ apiVersion: 1, operation, requestId: crypto.randomUUID(), params } as never)) as unknown as { ok: boolean; data: any; error: any };
    const { ceremony } = (await call('publication.prepareSign', { projectId, publicationId })).data;
    expect(ceremony.covers.expiry).toBe(604800);
    expect((await s.run('publication', 'update', '--expires', '1d')).code).toBe(EXIT.ok);
    const before = (await s.run('publication', 'list', '--json')).json().items[0];
    expect(await host.service.ceremonyCurrent(projectId, ceremony.ceremonyId, null)).toMatchObject({ code: 'STALE_PREPARATION', diagnosticCode: 'settings-changed' });
    const refused = await host.sign(projectId, ceremony, null).then(() => null, (e: unknown) => e as ApiFailure);
    expect(refused).toBeInstanceOf(ApiFailure);
    expect(refused!.error).toMatchObject({ code: 'STALE_PREPARATION', diagnosticCode: 'settings-changed' });
    const after = (await s.run('publication', 'list', '--json')).json().items[0];
    expect([after.publication.expiry, after.log.settingsWait, after.log.headHash]).toEqual([86400, true, before.log.headHash]);
  });

  test('CP-02-B: a commit of a publication sign whose settings changed after it was signed is refused', async () => {
    const { s, result } = await published('unattended');
    const { publicationId } = result.json();
    await s.run('publication', 'update', '--expires', '1w');
    const host = await s.host();
    const projectId = s.state().project.id as string;
    const call = async (operation: string, params: unknown) => (await host.service.call({ apiVersion: 1, operation, requestId: crypto.randomUUID(), params } as never)) as unknown as { ok: boolean; data: any; error: any };
    const { ceremony } = (await call('publication.prepareSign', { projectId, publicationId })).data;
    const proof = await host.sign(projectId, ceremony, null);
    await s.run('publication', 'update', '--expires', '1d');
    const commit = await call('ceremony.commit', { projectId, ceremonyId: ceremony.ceremonyId, proof, written: null });
    expect(commit.error).toMatchObject({ code: 'STALE_PREPARATION', diagnosticCode: 'settings-changed' });
    const after = (await s.run('publication', 'list', '--json')).json().items[0];
    expect([after.publication.expiry, after.log.settingsWait]).toEqual([86400, true]);
  });

  test('a declined publication sign signs nothing and exits 4, and a missing key is reported', async () => {
    const { s } = await published('approval-required');
    await s.run('publication', 'update', '--title', 'Renamed');
    const declined = session('denied', 'approved', { cwd: s.cwd, vault: s.vault });
    const result = await declined.run('publication', 'sign', '--json');
    expect(result.code).toBe(EXIT.interaction);
    expect(JSON.parse(result.err).error.code).toBe('PASSKEY_CANCELLED');
    expect((await s.run('publication', 'list', '--json')).json().items[0].log.needsSignature).toBe(true);
    s.vault.entries.clear();
    const missing = await s.run('publication', 'sign', '--json');
    expect(missing.code).toBe(EXIT.failed);
    expect(JSON.parse(missing.err).error.code).toBe('PASSKEY_UNAVAILABLE');
  });
});
