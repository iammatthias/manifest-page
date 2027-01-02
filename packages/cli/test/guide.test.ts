// The /docs/agents guide and the public skill, each followed from an empty directory: every `manifest`
// line of their setup and publish blocks runs through the command with an in-memory key store
// (SYNTHETIC: never the login keychain), so the guide cannot drift from the command.
import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { KeyVault } from '@manifest/core/signer';
import { EXIT, runCli, type ApprovalRequest } from '../src/cli';
import { offline } from './offline';

const read = (path: string) => readFileSync(join(import.meta.dir, '../../..', path), 'utf8');
const GUIDE = read('apps/web/src/docs/agents.md');
const SKILL = read('skills/manifest-page/SKILL.md');

/** The shell lines of the fenced block after `heading`. */
function block(text: string, heading: string): string[] {
  const after = text.slice(text.indexOf(heading));
  const body = /```sh\n([\s\S]*?)```/.exec(after)![1]!;
  return body.trim().split('\n').map((line) => line.trim());
}

/** Splits a shell line into words, keeping double-quoted words whole. */
const words = (line: string) => [...line.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]!);

test.each([
  { name: 'the guide', first: 'mkdir zine && cd zine', lines: block(GUIDE, '## Publish an issue'), verify: block(GUIDE, '## Check a link or file')[0]!, asks: ['publisher.create', 'edition.publish'] as const },
  { name: 'the skill', first: 'mkdir -p ~/manifest-page && cd ~/manifest-page', lines: [...block(SKILL, '### 4. Create'), ...block(SKILL, '## Publish an issue')], verify: block(SKILL, '4. Check the link')[0]!, asks: [] as const },
])('$name publishes from an empty directory, and its link verifies', async ({ first, lines, verify, asks }) => {
  const cwd = mkdtempSync(join(tmpdir(), 'manifest-guide-'));
  const entries = new Map<string, string>();
  const vault: KeyVault = { kind: 'memory (test only)', put: async (r, s) => void entries.set(r, s), get: async (r) => entries.get(r) ?? null, remove: async (r) => void entries.delete(r) };
  const prompts: ApprovalRequest[] = [];
  const run = async (argv: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli([...argv, '--json'], { fetch: offline, cwd, vault, out: (t) => out.push(t), err: (t) => err.push(t), stdin: () => '', approve: async (r) => (prompts.push(r), 'approved') });
    expect({ argv, code, err: err.join('\n') }).toEqual({ argv, code: EXIT.ok, err: '' });
    return JSON.parse(out.join('\n'));
  };

  expect(lines[0]).toBe(first);
  writeFileSync(join(cwd, 'issue-one.md'), '# Issue one\n\nWe walked to the river.\n');
  let draftId = '';
  let published: { url: string } | null = null;
  for (const line of lines.slice(1)) {
    const [command, ...argv] = words(line.replace('<draft id>', draftId));
    expect(command).toBe('manifest');
    const result = await run(argv);
    if (argv[0] === 'draft') draftId = result.draft.id;
    if (argv[0] === 'publish') published = result;
  }
  expect(prompts.map((p) => p.operation)).toEqual([...asks]);

  const [command, ...argv] = words(verify.replace(/"[^"]*"/, `"${published!.url}"`));
  expect(command).toBe('manifest');
  expect((await run(argv)).valid).toBe(true);
});
