/**
 * The `manifest` command (API.md MP-API-018, HUMAN-AGENTS.md MP-ACT-008): a publishing client and
 * verifier that runs the same protocol, content and core code as Studio and the reader, with a
 * project directory as its store and a signing key held by this machine as its signer. Only the `short` commands,
 * `publish --short` and `draft image --url` use the network. `--json` prints one JSON value on standard output; prompts go to the terminal device.
 *
 * The project's publisher is one identity, and its key signs the heads of every publication
 * (DESIGN 27). Every signature is a ceremony core prepares and this command performs with the
 * identity key. The command has no stored value: its project directory is its store. A link or file in the older format is reported (EXIT.olderFormat).
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ApiFailure, AuthorService, SignerError, type ApiError, type SignedCeremony, type UnsignedInput, type DataOf2, type OperationName2, type ParamsOf2, type Response } from '@manifest/core';
import { compileInProcess } from '@manifest/core/in-process';
import { foundSoftwarePublisher, type KeyVault, type SoftwarePolicy } from '@manifest/core/signer';
import { operationStatus } from '@manifest/core/system';
import { DITHER_METHODS, TREATMENT_LIMITS } from '@manifest/protocol';
import type { ShortWriteAbout } from '@manifest/core/signer';
import { ShortError, type KeptShortLink } from '@manifest/short/client';
import { OLDER_FORMAT_MESSAGE, type WebAuthnProof2 } from '@manifest/protocol/v2';
import catalog from '../../../spec/operations.json' with { type: 'json' };
import overlay from '../../../factory/protocol-v2/operations.json' with { type: 'json' };
import { FILE_CAPS, readCapped, tooLargeLine } from './files';
import { openHost, type Host } from './host';
import { externalAsset, localAsset, parseTreatmentFlag } from './images';
import { fingerprint, terminalSafe, type ApprovalAnswer, type ApprovalRequest } from './review';
import { defaultExpiry, entryExpires, REFUSED, REFUSED_DEFAULT, shown } from './expires';
import { BEYOND_SURFACE, NOT_IN_RELEASE, servedByCli } from './surface';
import { approvalLinkOf, isApproved, keptLinks, pageOf, pageOff, pageOn, pageSecrets, removeLink, shortenIssue, shortHost, shortProblem, type ShortHost } from './short';
import { parseProfile, ProjectDirectory, profileFor, readerFor, type ProfileName } from './store';

/** Exit statuses. Scripts can rely on these. */
export const EXIT = { ok: 0, usage: 1, failed: 2, invalid: 3, interaction: 4, olderFormat: 5 } as const;

export { fingerprint, type ApprovalAnswer, type ApprovalRequest };

export type Io = {
  cwd: string;
  out: (text: string) => void;
  err: (text: string) => void;
  /** Reads standard input whole, for `-` arguments. */
  stdin: () => string;
  /** The clock `verify` and `inspect` judge expiry by (MP2-156). Absent: the machine's. */
  now?: () => string;
  vault: KeyVault | null;
  approve: (request: ApprovalRequest) => Promise<ApprovalAnswer>;
  /** What the short-link commands reach the site with. */
  fetch: typeof fetch;
};

type Args = { positional: string[]; flags: Map<string, string | true> };

function parseArgs(argv: readonly string[]): Args {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith('--')) {
      const [name, inline] = arg.slice(2).split(/=(.*)/s, 2) as [string, string | undefined];
      const next = argv[i + 1];
      if (inline !== undefined) flags.set(name, inline);
      else if (next !== undefined && !next.startsWith('--') && !BOOLEAN_FLAGS.has(name)) flags.set(name, argv[++i]!);
      else flags.set(name, true);
    } else positional.push(arg);
  }
  return { positional, flags };
}

const BOOLEAN_FLAGS = new Set(['json', 'help', 'include-source', 'short']);

class Usage extends Error {}
class Failed extends Error {
  constructor(
    readonly error: ApiError,
    readonly exit: number = EXIT.failed,
  ) {
    super(error.message);
  }
}

const apiError = (code: ApiError['code'], message: string, extra: Partial<ApiError> = {}): ApiError => ({
  code,
  message,
  retryable: false,
  fieldPath: null,
  diagnosticCode: null,
  resolution: null,
  limitDetails: null,
  ...extra,
});

const flag = (args: Args, name: string): string | undefined => {
  const value = args.flags.get(name);
  if (value === true) throw new Usage(`--${name} needs a value`);
  return value;
};
const required = (args: Args, name: string): string => flag(args, name) ?? (() => { throw new Usage(`--${name} is required`); })();

/**
 * The command line has no passkey and no browser. Core's messages are written for
 * Studio, so the words that would mislead here are replaced in what this tool prints. Error codes
 * keep the contract's names (PASSKEY_CANCELLED is also the code of a declined approval).
 */
function plain(error: ApiError): ApiError {
  const message = error.message
    .replace(/the passkey prompt was cancelled or failed/i, 'the approval was declined or failed')
    .replace(/\(publication\.prepareSign or the next publish\)/, '(run `manifest publication sign` or publish)')
    .replace(/this browser/gi, (m) => (m.startsWith('T') ? 'This project' : 'this project'))
    .replace(/\bpasskey\b/gi, 'signing key');
  return message === error.message ? error : { ...error, message };
}

/** One operation on the host's service, with its failures worded for a terminal. */
async function invoke(host: Host, operation: string, params: unknown): Promise<unknown> {
  const response = (await host.service.call({ apiVersion: 1, operation, requestId: crypto.randomUUID(), params })) as Response<string, unknown>;
  if (!response.ok) throw new Failed(plain(response.error), response.error.code === 'INTERACTION_REQUIRED' || response.error.code === 'PASSKEY_CANCELLED' ? EXIT.interaction : EXIT.failed);
  return response.data;
}

/** An operation typed by its definition. */
const call = <Op extends OperationName2>(host: Host, operation: Op, params: ParamsOf2<Op>) => invoke(host, operation, params) as Promise<DataOf2[Op]>;

/** The vault, or the failure that says this system has none. */
const requireVault = (io: Io): KeyVault => io.vault ?? (() => { throw new Failed(apiError('PASSKEY_UNAVAILABLE', 'No key store on this system. Only macOS is supported.', { resolution: 'use-studio' })); })();

/** One head ceremony signed with the identity key it names, under that key's policy. */
async function signed(host: Host, projectId: string, ceremony: SignedCeremony, preparationId: string | null): Promise<WebAuthnProof2> {
  try {
    return await host.sign(projectId, ceremony, preparationId);
  } catch (error) {
    // What it signs changed, or it was prepared again, after it was prepared: nothing was signed.
    if (error instanceof ApiFailure) throw new Failed(plain(error.error));
    if (!(error instanceof SignerError)) throw error;
    if (error.reason === 'cancelled') throw new Failed(apiError('PASSKEY_CANCELLED', 'The approval was declined or failed. Nothing was signed.'), EXIT.interaction);
    if (error.reason === 'interaction-required') {
      throw new Failed(apiError('INTERACTION_REQUIRED', 'This key\'s policy needs approval at a terminal, and none is attached. Nothing was signed.', { resolution: 'approve-at-terminal' }), EXIT.interaction);
    }
    throw new Failed(apiError('PASSKEY_UNAVAILABLE', `The signing key of this project cannot sign on this machine: ${error.message}.`));
  }
}

/**
 * A signature that would also sign what this project holds with no signature it counts (DESIGN 29.3
 * item 4): a head taken without its proof, from a file or a link's fork. Nothing is signed. The text
 * names what is unsigned, and the run signs it only when given `--accept-unsigned` with the hash
 * printed here, so the approval covers exactly what was shown.
 */
function unsignedRefusal(title: string, { unsigned, accept }: UnsignedInput): Failed {
  const name = (e: UnsignedInput['unsigned']['entries'][number]) => `No. ${e.sequence}${e.title === null ? '' : ` "${terminalSafe(e.title)}"`}${e.createdAt === null ? '' : ` (${shown(e.createdAt)})`}`;
  const parts = unsigned.whole
    ? [`all of "${terminalSafe(title)}"`]
    : [
        ...unsigned.entries.map(name),
        ...(unsigned.settings.length > 0 ? [`its settings (${unsigned.settings.map((m) => (m === 'branding' ? `look: ${unsigned.look.join(', ')}` : m)).join(', ')})`] : []),
        ...(unsigned.deleted.length > 0 ? [`${unsigned.deleted.length} deleted ${unsigned.deleted.length === 1 ? 'issue' : 'issues'}`] : []),
      ];
  const text = [
    `Signing "${terminalSafe(title)}" would also sign what this project holds with no signature: ${parts.join('; ')}. Nothing was signed.`,
    `To sign it as well, run the same command again with \`--accept-unsigned ${accept}\`.`,
  ].join('\n');
  const error = apiError('INTERACTION_REQUIRED', text, { diagnosticCode: 'unsigned-input', resolution: 'accept-unsigned' });
  return Object.assign(new Failed(error, EXIT.interaction), { printed: { json: { ok: false, error, unsigned, accept }, text } });
}

/** The project in this directory with its publisher, or a structured failure an agent can act on. */
async function project(host: Host) {
  if (!host.directory.exists()) throw new Failed(apiError('STORAGE_UNAVAILABLE', `No project in ${host.directory.directory}. Run \`manifest init\` there first.`, { resolution: 'run-init' }));
  const listed = await host.directory.listProjects();
  if (listed.kind !== 'ok') throw new Failed(apiError('STORAGE_UNAVAILABLE', 'The project file cannot be read.'));
  const projectId = listed.value[0]!.id;
  const read = await host.directory.project(projectId).load();
  const publisher = read.kind === 'ok' ? (read.value?.publisher ?? null) : null;
  return { projectId, revision: listed.value[0]!.revision, publisher };
}

/** What a short-link command works on, or the failure that says why this project has none. */
async function shortOf(host: Host, io: Io, about: ShortWriteAbout): Promise<ShortHost> {
  const { projectId, publisher } = await project(host);
  if (!publisher) throw new Usage('This project has no signing key. Run `manifest publisher create` first.');
  const vault = requireVault(io);
  const signer = await host.directory.signer();
  if (signer.kind !== 'ok' || !signer.value) throw new Failed(apiError('PASSKEY_UNAVAILABLE', 'This project has no signing key on this machine.'));
  const read = await call(host, 'publisher.read', { projectId });
  const chain = read.selectedAuthorityChain;
  return shortHost(host, { projectId, publisherId: publisher.publisherId, publicKey: chain.at(-1)!.body.activeKeys.find((key) => key.credentialId === signer.value!.credentialId)!.publicKey, chain }, { ...signer.value, vault }, io.fetch, about);
}

async function approvalUrlOf(short: ShortHost, title: string): Promise<string> {
  const link = await approvalLinkOf(short, title);
  if (!link) throw new Failed(apiError('INVALID_ARGUMENT', 'This project signs with a later key of its publisher, which an approval link cannot name. Send the person who approves short links its newest full link instead.', { diagnosticCode: 'not-founding-key' }));
  return link;
}

/** The same, for a publisher an admin has approved. Otherwise the failure carries the link that asks for it. */
async function approvedShort(host: Host, io: Io, about: ShortWriteAbout & { title: string }): Promise<ShortHost> {
  const short = await shortOf(host, io, about);
  if (await isApproved(short)) return short;
  const approvalUrl = await approvalUrlOf(short, about.title);
  const text = `This publisher is not approved for short links, so nothing was done. Send this link to the person who approves it:\n${approvalUrl}`;
  const error = apiError('INTERACTION_REQUIRED', text, { diagnosticCode: 'not-approved', resolution: 'request-approval' });
  throw Object.assign(new Failed(error, EXIT.interaction), { printed: { json: { ok: false, error, approvalUrl }, text } });
}

/** The seed of a publication, which its page's key comes from. */
async function pageKeys(host: Host, short: ShortHost, publicationId: string) {
  const read = await host.directory.project(short.project.projectId).loadPublication(publicationId);
  if (read.kind !== 'ok' || !read.value) throw new Failed(apiError('INVALID_ARGUMENT', `This project does not hold the settings of ${publicationId}.`, { fieldPath: '/publication' }));
  return pageSecrets(short, read.value);
}

const shortLine = (link: KeptShortLink) => (link.unconfirmed ? `${link.url}\nNo answer came when it was made. Open it to check that it works.` : link.url);

/** The publication a command is for: the one named, or the project's only one. Null when that is not decided yet. */
async function chosenPublication(host: Host, projectId: string, chosen: string | undefined): Promise<string | null> {
  if (chosen) return chosen;
  const ids = (await call(host, 'publication.list', { projectId, cursor: null, limit: 50 })).items.map((i) => i.publicationId);
  return ids.length === 1 ? ids[0]! : null;
}

/** The listed publication a command is for, or the usage error that says how to name it. */
async function publicationItem(host: Host, projectId: string, args: Args) {
  const { items } = await call(host, 'publication.list', { projectId, cursor: null, limit: 50 });
  const id = flag(args, 'publication') ?? (items.length === 1 ? items[0]!.publicationId : undefined);
  if (!id) throw new Usage('Choose the publication: pass --publication <id>. `manifest publication list` shows them.');
  return items.find((i) => i.publicationId === id) ?? (() => { throw new Failed(apiError('INVALID_ARGUMENT', `No publication ${id} in this project.`, { fieldPath: '/publication' })); })();
}

/** `--expires` for one entry, or undefined when the flag is absent. A value that is none of the choices is refused in one line (exit 1). */
function expiresOf(args: Args): ReturnType<typeof entryExpires> | undefined {
  const text = flag(args, 'expires');
  if (text === undefined) return undefined;
  return entryExpires(text) ?? (() => { throw new Failed(apiError('INVALID_ARGUMENT', REFUSED, { fieldPath: '/expires' }), EXIT.usage); })();
}

/** `--expires` for a publication's default: a length in seconds, null for never, undefined when the flag is absent (the stored default stays). */
function defaultExpiryOf(args: Args): ReturnType<typeof defaultExpiry> {
  const text = flag(args, 'expires');
  if (text === undefined) return undefined;
  const expiry = defaultExpiry(text);
  if (expiry === undefined) throw new Failed(apiError('INVALID_ARGUMENT', REFUSED_DEFAULT, { fieldPath: '/expires' }), EXIT.usage);
  return expiry;
}

const lengthName = (seconds: number) => ({ 86_400: '1 day', 604_800: '1 week', 2_592_000: '30 days', 31_536_000: '365 days' })[seconds] ?? `${seconds} seconds`;

/** A file a command names, refused with a structured error when it is larger than `cap`. */
function inputFile(io: Io, argument: string, cap: number): Uint8Array {
  const read = readCapped(resolve(io.cwd, argument), cap);
  if (read.kind === 'too-large') throw new Failed(apiError('SIZE_LIMIT', tooLargeLine(`The file ${argument}`, read), { resolution: 'reduce-input' }));
  return read.bytes;
}

const readSource = (io: Io, argument: string) => (argument === '-' ? io.stdin() : new TextDecoder().decode(inputFile(io, argument, FILE_CAPS.markdown)));

/** A share link as text, or a .manifest file as bytes. */
function shareInput(io: Io, argument: string): { kind: 'url'; url: string } | { kind: 'file'; bytes: string } {
  const text = argument === '-' ? io.stdin().trim() : argument;
  if (/^https?:\/\//.test(text)) return { kind: 'url', url: text };
  const bytes = inputFile(io, argument, FILE_CAPS.link);
  return { kind: 'file', bytes: Buffer.from(bytes).toString('base64url') };
}

const profileOf = (args: Args): ProfileName => parseProfile(flag(args, 'profile') ?? 'production') ?? (() => { throw new Usage('--profile is production, staging or local:PORT'); })();

type Printed = { json: unknown; text: string };

/** The operations of the contract: the spec's catalog with the overlay applied by name (replaced in place, then added). */
const CATALOG = (() => {
  const replaced = new Map(overlay.operations.map((o) => [o.name, o]));
  const specNames = new Set(catalog.operations.map((o) => o.name));
  return [...catalog.operations.map((o) => replaced.get(o.name) ?? o), ...overlay.operations.filter((o) => !specNames.has(o.name))].filter((o) => !NOT_IN_RELEASE.has(o.name));
})();

/** Opens the host for the run. */
type Open = () => Promise<Host>;

const COMMANDS: Record<string, { summary: string; run: (args: Args, io: Io, open: Open) => Promise<Printed> }> = {
  init: {
    summary: 'init [--dir DIR]                  Create an empty project in DIR (default: this directory)',
    async run(args, io, open) {
      const directory = new ProjectDirectory(resolve(io.cwd, flag(args, 'dir') ?? '.'));
      const made = directory.init(crypto.randomUUID(), '');
      if (made.kind !== 'ok') throw new Failed(apiError('STALE_REVISION', `${directory.directory} already holds a project.`));
      return { json: { project: made.value, file: directory.file }, text: `Created a project in ${directory.directory}.` };
    },
  },

  'publisher create': {
    summary: 'publisher create [--profile production|staging|local:PORT] [--policy approval-required|unattended] [--owner human|agent]   Make the signing key',
    async run(args, io, open) {
      const host = await open();
      const { publisher } = await project(host);
      if (publisher) throw new Failed(apiError('STALE_REVISION', 'This project already has a signing key.'));
      const vault = requireVault(io);
      const profileName = profileOf(args);
      const policy = (flag(args, 'policy') ?? 'approval-required') as SoftwarePolicy;
      if (policy !== 'approval-required' && policy !== 'unattended') throw new Usage('--policy is approval-required or unattended');
      const owner = (flag(args, 'owner') ?? 'unspecified') as 'human' | 'agent' | 'unspecified';
      if (!['human', 'agent', 'unspecified'].includes(owner)) throw new Usage('--owner is human, agent or unspecified');
      const profile = profileFor(profileName);
      const outcome = await foundSoftwarePublisher({
        vault,
        profile,
        policy,
        owner,
        now: () => new Date(),
        random: (n) => crypto.getRandomValues(new Uint8Array(n)),
        approver: host.approver,
        commit: async (founded) => {
          const saved = await host.directory.commitFoundedPublisher(founded, { adapter: 'software-credential', vault: vault.kind, credentialId: founded.credentialId, profile: profileName });
          return saved.kind === 'ok' ? { ok: saved.value } : { failed: 'the project file could not be written' };
        },
      });
      if (outcome.kind === 'refused') {
        throw outcome.reason === 'cancelled'
          ? new Failed(apiError('PASSKEY_CANCELLED', 'Creating the signing key was declined. Nothing was created.'), EXIT.interaction)
          : new Failed(apiError('INTERACTION_REQUIRED', 'This policy needs approval at a terminal, and none is attached. Nothing was created.', { resolution: 'approve-at-terminal' }), EXIT.interaction);
      }
      if (outcome.kind === 'failed') {
        const key =
          outcome.key.kind === 'remains'
            ? ` The new key could not be removed from the ${vault.kind}: remove the item for account ${outcome.key.vaultReference} (service page.manifest.cli) by hand.`
            : '';
        throw new Failed(
          apiError(outcome.stage === 'vault' ? 'PASSKEY_UNAVAILABLE' : outcome.stage === 'commit' ? 'STORAGE_UNAVAILABLE' : 'INTERNAL_ERROR', `No signing key was created: ${outcome.detail}.${key}`, {
            diagnosticCode: outcome.key.kind === 'remains' ? 'key-remains' : null,
            resolution: outcome.key.kind === 'remains' ? outcome.key.vaultReference : null,
          }),
        );
      }
      const { publisherId } = outcome.founded.publisher;
      const { credentialId } = outcome.founded;
      return {
        json: { publisherId, fingerprint: fingerprint(publisherId), credentialId, profile: profileName, origin: profile.origin, policy, owner, vault: vault.kind },
        text: [
          `Created the signing key ${fingerprint(publisherId)} (${publisherId}).`,
          `It is in the ${vault.kind}, under policy ${policy}. It signs for ${profile.origin}.`,
          'A project backup does not contain the key. If the key store loses it, this machine cannot publish again.',
        ].join('\n'),
      };
    },
  },

  'publication create': {
    summary: 'publication create --title TITLE [--description TEXT] [--expires 1d|1w|1m|1y|never]',
    async run(args, _io, open) {
      const expiry = defaultExpiryOf(args);
      const host = await open();
      const { projectId, revision, publisher } = await project(host);
      if (!publisher) throw new Usage('This project has no signing key. Run `manifest publisher create` first.');
      const data = await call(host, 'publication.create', { projectId, expectedRevision: revision, publisherId: publisher.publisherId, title: required(args, 'title'), description: flag(args, 'description') ?? '', branding: null, ...(expiry === undefined ? {} : { expiry }) });
      return { json: data, text: `Created publication "${data.publication.title}" (${data.publication.publicationId}).` };
    },
  },

  'publication list': {
    summary: 'publication list                 List publications and whether each needs a signature',
    async run(_args, _io, open) {
      const host = await open();
      const { projectId } = await project(host);
      const data = await call(host, 'publication.list', { projectId, cursor: null, limit: 50 });
      const line = (item: (typeof data.items)[number]) => {
        const { log, publication } = item;
        const editions = log ? `${log.size} ${log.size === 1 ? 'issue' : 'issues'}${log.signed ? '' : ', not signed'}${log.needsSignature ? ', needs `manifest publication sign`' : ''}` : 'nothing published yet';
        const expiry = publication?.expiry === undefined ? '' : `, issues expire after ${lengthName(publication.expiry)}`;
        return `${item.publicationId}  ${item.title}  ${editions}${expiry}`;
      };
      return { json: data, text: data.items.map(line).join('\n') || 'No publications.' };
    },
  },

  'publication update': {
    summary: 'publication update --publication ID [--title TITLE] [--description TEXT] [--expires 1d|1w|1m|1y|never]   Changes settings; `publication sign` signs them',
    async run(args, _io, open) {
      const expiry = defaultExpiryOf(args);
      const host = await open();
      const { projectId } = await project(host);
      const item = await publicationItem(host, projectId, args);
      const current = item.publication ?? (() => { throw new Failed(apiError('INVALID_ARGUMENT', `This project does not hold the settings of ${item.publicationId}.`, { fieldPath: '/publication' })); })();
      const title = flag(args, 'title') ?? current.title;
      const description = flag(args, 'description') ?? current.description;
      const data = await call(host, 'publication.update', { projectId, publicationId: item.publicationId, expectedRevision: current.settingsRevision, title, description, branding: current.branding, ...(expiry === undefined ? {} : { expiry }) });
      const needs = data.publication.log?.needsSignature;
      return { json: data, text: `Saved the settings of "${data.publication.title}".${needs ? ' They take effect when signed: run `manifest publication sign`, or publish an issue.' : ''}` };
    },
  },

  'publication sign': {
    summary: 'publication sign [--publication ID] [--accept-unsigned HASH]   Sign changed settings',
    async run(args, _io, open) {
      const host = await open();
      const { projectId, publisher } = await project(host);
      if (!publisher) throw new Usage('This project has no signing key. Run `manifest publisher create` first.');
      const item = await publicationItem(host, projectId, args);
      const acceptUnsigned = flag(args, 'accept-unsigned');
      const prepared = await call(host, 'publication.prepareSign', { projectId, publicationId: item.publicationId, ...(acceptUnsigned ? { acceptUnsigned } : {}) });
      if ('accept' in prepared) throw unsignedRefusal(item.title, prepared);
      const { ceremony } = prepared;
      if (!ceremony) return { json: { signed: false, publication: item }, text: `Nothing to sign: "${item.title}" is up to date.` };
      const data = await call(host, 'ceremony.commit', { projectId, ceremonyId: ceremony.ceremonyId, proof: await signed(host, projectId, ceremony, null), written: null });
      const log = data.publication?.log;
      return { json: { signed: true, ...data }, text: `Signed "${item.title}": ${log?.size} ${log?.size === 1 ? 'issue' : 'issues'}.` };
    },
  },

  'publication delete': {
    summary: 'publication delete [--publication ID]   Delete a publication; a published one needs a signature',
    async run(args, _io, open) {
      const host = await open();
      const { projectId } = await project(host);
      const item = await publicationItem(host, projectId, args);
      const { ceremony } = await call(host, 'publication.prepareClose', { projectId, publicationId: item.publicationId });
      // Never published: nothing holds it, so nothing is signed.
      const data = ceremony
        ? await call(host, 'ceremony.commit', { projectId, ceremonyId: ceremony.ceremonyId, proof: await signed(host, projectId, ceremony, null), written: null })
        : await call(host, 'publication.delete', { projectId, publicationId: item.publicationId });
      return { json: data, text: `Deleted publication "${terminalSafe(item.title)}" from this project. Links already shared still open.` };
    },
  },

  'publication adopt': {
    summary: 'publication adopt LINK|FILE|- [--profile ...]   Continue a publication from its newest link or file',
    async run(args, io, open) {
      const target = args.positional[0];
      if (!target) throw new Usage('Pass a complete link, a .manifest file, or - for standard input.');
      const host = await open();
      const { projectId, publisher } = await project(host);
      if (!publisher) throw new Usage('This project has no signing key. Run `manifest publisher create` first.');
      const input = shareInput(io, target);
      const adopted = await call(host, 'publication.adopt', { projectId, input });
      const data = { ...adopted, publications: adopted.publications.map((p) => (p.reason ? { ...p, reason: plain(apiError('INVALID_ARGUMENT', p.reason)).message } : p)) };
      const refused = data.publications.find((p) => !p.stored && p.outcome !== 'same');
      const text = data.publications
        .map((p) => {
          const what = { adopted: 'Now holds', extends: 'Moved forward to', same: 'Already held', older: 'Kept the newer version of', conflict: 'Refused a different version of', unverified: 'Could not check' }[p.outcome];
          return `${what} publication ${p.publicationId}, ${p.size} ${p.size === 1 ? 'issue' : 'issues'}.${p.reason ? ` ${p.reason}` : ''}${p.mayNotBeNewest && p.stored ? ' Issues published elsewhere after this link are not included.' : ''}`;
        })
        .join('\n');
      if (refused) throw Object.assign(new Failed(apiError('INVALID_ARGUMENT', text, { diagnosticCode: `adopt-${refused.outcome}` })), { printed: { json: data, text } });
      return { json: data, text };
    },
  },

  'draft create': {
    summary: 'draft create --title TITLE --file FILE.md|- [--publication ID]   Works before any signing key or publication exists',
    async run(args, io, open) {
      const host = await open();
      const { projectId } = await project(host);
      const publicationId = await chosenPublication(host, projectId, flag(args, 'publication'));
      // Read after the publication list: the first call moves an older project's publications and so changes its revision.
      const { revision } = await project(host);
      const data = await call(host, 'draft.create', { projectId, publicationId, expectedRevision: revision, title: required(args, 'title'), markdown: readSource(io, required(args, 'file')) });
      return { json: data, text: `Created draft "${data.draft.title}" (${data.draft.id}).` };
    },
  },

  'draft write': {
    summary: 'draft write --draft ID --file FILE.md|- [--title TITLE]',
    async run(args, io, open) {
      const host = await open();
      const { projectId } = await project(host);
      const draftId = required(args, 'draft');
      const current = await call(host, 'draft.read', { projectId, draftId });
      const data = await call(host, 'draft.write', { projectId, draftId, expectedRevision: current.draft.revision, title: flag(args, 'title') ?? current.draft.title, markdown: readSource(io, required(args, 'file')) });
      return { json: data, text: `Saved draft ${draftId}.` };
    },
  },

  'draft image': {
    summary: 'draft image --draft ID (--file IMAGE [--treatment T] | --url https://... --placeholder MAP) [--alt TEXT]   Add an image to the end of a draft',
    async run(args, io, open) {
      const host = await open();
      const { projectId } = await project(host);
      const draftId = required(args, 'draft');
      const url = flag(args, 'url');
      let made: Awaited<ReturnType<typeof localAsset>>;
      if (url) {
        made = await externalAsset(url, inputFile(io, required(args, 'placeholder'), FILE_CAPS.image));
      } else {
        const treatment = parseTreatmentFlag(flag(args, 'treatment') ?? 'photo');
        if (typeof treatment === 'string') throw new Usage(treatment);
        made = await localAsset(inputFile(io, required(args, 'file'), FILE_CAPS.image), treatment);
      }
      if (typeof made === 'string') throw new Failed(apiError('INVALID_ARGUMENT', made, { diagnosticCode: 'image-refused' }));
      const alt = flag(args, 'alt') ?? '';
      const current = await call(host, 'draft.read', { projectId, draftId });
      const markdown = `${current.draft.markdown.replace(/\s*$/, '')}\n\n![${alt.replace(/[[\]\\]/g, '\\$&')}](asset:${made.hash})\n`;
      const data = await call(host, 'asset.attach', { projectId, draftId, expectedRevision: current.draft.revision, asset: made.asset, alt, markdown });
      const kind = made.asset.external ? `external image from ${new URL(made.asset.external.url).host}, ${made.asset.byteLength} byte placeholder` : `${made.asset.treatment.kind}, ${made.asset.byteLength} bytes`;
      return { json: { ...data, assetHash: made.hash }, text: `Added image ${made.hash} (${kind}) to draft ${draftId}.` };
    },
  },

  'draft list': {
    summary: 'draft list',
    async run(_args, _io, open) {
      const host = await open();
      const { projectId } = await project(host);
      const data = await call(host, 'draft.list', { projectId, publicationId: null, cursor: null, limit: 50 });
      return { json: data, text: data.items.map((d) => `${d.id}  ${d.title}`).join('\n') || 'No drafts.' };
    },
  },

  'edition delete': {
    summary: 'edition delete --edition ID [--publication ID] [--accept-unsigned HASH]   Delete an issue; a published one needs a signature',
    async run(args, _io, open) {
      const host = await open();
      const { projectId } = await project(host);
      const item = await publicationItem(host, projectId, args);
      const editionId = required(args, 'edition');
      const acceptUnsigned = flag(args, 'accept-unsigned');
      const prepared = await call(host, 'edition.prepareDelete', { projectId, publicationId: item.publicationId, editionId, ...(acceptUnsigned ? { acceptUnsigned } : {}) });
      if ('accept' in prepared) throw unsignedRefusal(item.title, prepared);
      const { ceremony } = prepared;
      // No signature here covers the entry: nothing names it, so nothing is signed (DESIGN 29.3 item 6).
      const data = ceremony
        ? await call(host, 'ceremony.commit', { projectId, ceremonyId: ceremony.ceremonyId, proof: await signed(host, projectId, ceremony, null), written: null })
        : await call(host, 'edition.delete', { projectId, publicationId: item.publicationId, editionId });
      return { json: data, text: `Deleted issue ${editionId} of "${terminalSafe(item.title)}" from this project. Links already shared still open it.` };
    },
  },

  publish: {
    summary: 'publish --draft ID [--publication ID] [--format url|file] [--out FILE] [--include-source] [--expires 1d|1w|1m|1y|never|DATE] [--short] [--accept-unsigned HASH]',
    async run(args, io, open) {
      const expires = expiresOf(args);
      const host = await open();
      const { projectId, publisher } = await project(host);
      if (!publisher) throw new Usage('This project has no signing key. Run `manifest publisher create` first.');
      requireVault(io);
      const draftId = required(args, 'draft');
      const outputFormat = (flag(args, 'format') ?? 'url') as 'url' | 'file';
      if (outputFormat !== 'url' && outputFormat !== 'file') throw new Usage('--format is url or file');
      const out = flag(args, 'out');
      const wantsShort = args.flags.has('short');
      if (wantsShort && outputFormat === 'file') throw new Usage('--short needs a link, not --format file');
      let { draft } = await call(host, 'draft.read', { projectId, draftId });
      if (draft.publicationId === null) {
        // A draft written before its publication existed is bound to it now.
        const publicationId = await chosenPublication(host, projectId, flag(args, 'publication'));
        if (!publicationId) throw new Usage('Choose the publication for this draft: run `manifest publication create --title ...`, or pass --publication <id> when the project has several.');
        ({ draft } = await call(host, 'draft.write', { projectId, draftId, expectedRevision: draft.revision, title: draft.title, markdown: draft.markdown, publicationId }));
      }
      const publicationId = draft.publicationId!;
      const prepare = async () => {
        const acceptUnsigned = flag(args, 'accept-unsigned');
        const prepared = await call(host, 'edition.prepare', { projectId, draftId, expectedRevision: draft.revision, includeSource: args.flags.has('include-source'), outputFormat, ...(expires ? { expires } : {}), ...(acceptUnsigned ? { acceptUnsigned } : {}) });
        if (prepared.state === 'blocked') {
          const why = prepared.diagnostics.map((d) => d.message).join(' ');
          throw new Failed(apiError('INVALID_ARGUMENT', `The draft cannot be published.${why ? ` ${why}` : ''}`, { diagnosticCode: 'preparation-blocked' }));
        }
        if (prepared.state === 'unsigned') {
          const title = (await call(host, 'publication.list', { projectId, cursor: null, limit: 50 })).items.find((i) => i.publicationId === publicationId)?.title ?? publicationId;
          throw unsignedRefusal(title, prepared);
        }
        return prepared;
      };
      // Before anything is signed: an issue that was to have a short link is not published without the approval for one.
      const short = wantsShort ? await approvedShort(host, io, { ...(await publicationItem(host, projectId, { ...args, flags: new Map([['publication', publicationId]]) })), editionId: null }) : null;
      const prepared = await prepare();
      const { ceremony } = prepared;
      const proof = await signed(host, projectId, ceremony, prepared.preparationId);
      const published = await call(host, 'edition.publish', { projectId, preparationId: prepared.preparationId, ceremonyId: ceremony.ceremonyId, proof, written: null });
      // The issue is published whatever happens from here: a failure is reported beside it, because publishing again would publish it twice.
      let unwritten: string | null = null;
      if (out) {
        try {
          writeFileSync(resolve(io.cwd, out), published.outputFormat === 'file' ? Buffer.from(published.linkBytes, 'base64url') : `${published.url}\n`);
        } catch {
          unwritten = `${out} could not be written.`;
        }
      }
      let made: KeptShortLink | null = null;
      let problem: string | null = null;
      if (short && !published.url) problem = 'This issue is too long for a link, so it has no short link.';
      else if (short) {
        try {
          made = await shortenIssue(short, host, { publicationId, editionId: published.editionId, url: published.url! });
        } catch (error) {
          problem = error instanceof ShortError ? shortProblem(error) : 'The short link could not be made.';
        }
      }
      const expiresAt = (prepared.preview.records.find((r) => r.hash === published.editionId)?.record as { expiresAt?: string } | undefined)?.expiresAt;
      const lines = [
        `Published "${draft.title}" as No. ${published.sequence} (${published.editionId}).`,
        ...(expiresAt ? [`The link stops opening after ${shown(expiresAt)}.`] : []),
        published.url ? published.url : out && !unwritten ? `Wrote ${published.compressedByteLength} bytes to ${out}.` : `${published.compressedByteLength} bytes of file output: pass --out FILE to write them.`,
        ...(unwritten ? [`${unwritten} The issue is published: do not publish it again. \`manifest call link.export\` prints it.`] : []),
        ...(made ? [shortLine(made)] : []),
        ...(problem ? [`Published, with no short link. ${problem} Do not publish it again: run \`manifest short add --edition ${published.editionId}\`.`] : []),
      ];
      return { json: { ...published, expiresAt: expiresAt ?? null, ...(unwritten ? { outProblem: unwritten } : {}), ...(short ? { shortUrl: made?.url ?? null, listed: made ? made.listed !== null : false, unconfirmed: made?.unconfirmed ?? false, shortProblem: problem } : {}) }, text: lines.join('\n') };
    },
  },

  'short request': {
    summary: 'short request [--publication ID]   Print the link that asks for short links, for the person who approves it',
    async run(args, io, open) {
      const host = await open();
      const item = await publicationItem(host, (await project(host)).projectId, args);
      const short = await shortOf(host, io, { ...item, editionId: null });
      const approved = await isApproved(short);
      const approvalUrl = approved ? null : await approvalUrlOf(short, item.title);
      return { json: { approved, approvalUrl, publisherId: short.project.publisherId, fingerprint: fingerprint(short.project.publisherId) }, text: approvalUrl ?? 'This publisher is approved for short links.' };
    },
  },

  'short status': {
    summary: 'short status [--publication ID]   Whether this publisher is approved, the public page and the short links',
    async run(args, io, open) {
      const host = await open();
      const item = await publicationItem(host, (await project(host)).projectId, args);
      const short = await shortOf(host, io, { ...item, editionId: null });
      const approved = await isApproved(short);
      const page = approved ? await pageOf(short, await pageKeys(host, short, item.publicationId)) : null;
      const links = short.links.all().filter((link) => link.publicationId === item.publicationId);
      return {
        json: { approved, page, links: links.map(({ url, editionId, createdAt, unconfirmed }) => ({ url, editionId, createdAt, unconfirmed: unconfirmed ?? false })) },
        text: [approved ? 'Approved for short links.' : 'Not approved for short links. Run `manifest short request`.', `Public page: ${page ?? 'off'}`, ...links.map((link) => `${link.editionId}  ${link.url}`)].join('\n'),
      };
    },
  },

  'short on': {
    summary: 'short on [--publication ID]        Turn on the publication\'s public page, which lists its short links',
    async run(args, io, open) {
      const host = await open();
      const item = await publicationItem(host, (await project(host)).projectId, args);
      const short = await approvedShort(host, io, { ...item, editionId: null });
      const page = await pageOn(short, await pageKeys(host, short, item.publicationId));
      return { json: { page }, text: page };
    },
  },

  'short off': {
    summary: 'short off [--publication ID]       Turn the public page off. Short links still open',
    async run(args, io, open) {
      const host = await open();
      const item = await publicationItem(host, (await project(host)).projectId, args);
      const short = await approvedShort(host, io, { ...item, editionId: null });
      const changed = await pageOff(short, await pageKeys(host, short, item.publicationId));
      return { json: { page: null, changed }, text: changed ? 'The public page is off.' : 'The public page was off already.' };
    },
  },

  'short add': {
    summary: 'short add --edition ID [--publication ID]   Make a short link for a published issue',
    async run(args, io, open) {
      const host = await open();
      const { projectId } = await project(host);
      const item = await publicationItem(host, projectId, args);
      const editionId = required(args, 'edition');
      const short = await approvedShort(host, io, { ...item, editionId });
      const { url } = await call(host, 'link.export', { projectId, publicationId: item.publicationId, editionId, outputFormat: 'url' });
      if (!url) throw new Failed(apiError('SIZE_LIMIT', 'This issue is too long for a link, so it has no short link.'));
      const link = await shortenIssue(short, host, { publicationId: item.publicationId, editionId, url });
      return { json: { shortUrl: link.url, listed: link.listed !== null, unconfirmed: link.unconfirmed ?? false }, text: shortLine(link) };
    },
  },

  'short remove': {
    summary: 'short remove --edition ID          Remove an issue\'s short links. The full link still opens',
    async run(args, io, open) {
      const host = await open();
      const editionId = required(args, 'edition');
      const links = keptLinks(host.directory.directory).all().filter((link) => link.editionId === editionId);
      if (links.length === 0) throw new Failed(apiError('INVALID_ARGUMENT', 'This project made no short link for that issue.', { fieldPath: '/edition' }));
      const short = await shortOf(host, io, { publicationId: links[0]!.publicationId, title: null, editionId });
      for (const link of links) await removeLink(short, link);
      return { json: { removed: links.length }, text: `Removed ${links.length} short ${links.length === 1 ? 'link' : 'links'}.` };
    },
  },

  inspect: {
    summary: 'inspect LINK|FILE|- [--profile production|staging|local:PORT]   Check a link or .manifest file',
    run: (args, io, open) => inspect(args, io, open, false),
  },

  verify: {
    summary: 'verify LINK|FILE|- [--profile ...]   Like inspect; exits 3 when the issue does not verify or has expired, 5 for a link in the older format',
    run: (args, io, open) => inspect(args, io, open, true),
  },

  call: {
    summary: 'call OPERATION --params JSON|-            Run one operation with a request envelope\'s params; prints the response envelope',
    async run(args, io, open) {
      const operation = args.positional[0];
      if (!operation) throw new Usage('Name the operation, such as `manifest call draft.read --params \'{...}\'`.');
      const requestId = crypto.randomUUID();
      /** Every failure of a named call, refusals here included, is the response envelope (MP-API-002, MP-API-003). */
      const failure = (error: ApiError, exit: number) => {
        const json = { apiVersion: 1, operation, requestId, ok: false, error };
        return Object.assign(new Failed(error, exit), { printed: { json, text: `${error.message} (${error.code})` } });
      };
      try {
        const host = await open();
        const served = servedByCli(host.service.describe()).find((o) => o.name === operation);
        if (!served) throw new Failed(apiError('INVALID_ARGUMENT', `The command line does not run ${operation}. Run \`manifest describe\` for the list.`, { fieldPath: '/operation', diagnosticCode: 'not-on-this-surface' }));
        if (served.signs) {
          throw new Failed(apiError('INTERACTION_REQUIRED', `${operation} signs. Use \`manifest publish\` or \`manifest publication sign\`, which apply the key's approval policy.`, { resolution: 'use-manifest-publish' }), EXIT.interaction);
        }
        const raw = required(args, 'params');
        let params: unknown;
        try {
          params = JSON.parse(raw === '-' ? io.stdin() : raw);
        } catch {
          throw new Usage('--params is not JSON.');
        }
        const response = await host.service.call({ apiVersion: 1, operation, requestId, params });
        if (!response.ok) throw new Failed(plain(response.error));
        return { json: response, text: JSON.stringify(response.data, null, 2) };
      } catch (error) {
        if (error instanceof Usage) throw failure(apiError('INVALID_ARGUMENT', error.message, { fieldPath: '/params' }), EXIT.usage);
        if (error instanceof Failed) throw failure(error.error, error.exit);
        throw error;
      }
    },
  },

  describe: {
    summary: 'describe                           Operations, limits and the signing key on this machine',
    async run(_args, _io, open) {
      const host = await open();
      const data = await call(host, 'system.describe', {});
      const statuses = operationStatus(CATALOG as never, host.service.describe(), data.capabilities, BEYOND_SURFACE);
      const { signer } = host;
      const text = [
        `API ${data.apiVersion}, policy ${data.policyVersion}, surface ${data.capabilities.surface}.`,
        signer.kind === 'software-credential'
          ? `Signing key: a software key (unverified), in the ${signer.vault}, policy ${signer.policy}, signs for ${signer.origin}.`
          : `Signing key: none (${signer.kind === 'none' ? (signer.reason === 'no-publisher' ? 'not made' : 'no key store') : 'key missing'}).`,
        '',
        ...statuses.map((s) => `${s.name.padEnd(28)} ${s.state}${s.beyondSurface ? ' (beyond the spec surface)' : ''}`),
        '',
        `Image treatments (draft image --treatment): ${IMAGE_TREATMENTS.treatments.join(', ')}; dither methods ${IMAGE_TREATMENTS.ditherMethods.join(', ')}.`,
        `A dots tone map is at most ${IMAGE_TREATMENTS.dotsMaxEdge} px; an external image's placeholder at most ${IMAGE_TREATMENTS.placeholderMaxEdge} px and its address at most ${IMAGE_TREATMENTS.urlCharacters} characters.`,
      ].join('\n');
      return { json: { describe: data, signer, operations: statuses, images: IMAGE_TREATMENTS }, text };
    },
  },
};

/** What `draft image` takes (DESIGN.md section 25), for `describe`. */
const IMAGE_TREATMENTS = {
  treatments: ['dots', 'duotone', 'photo', 'dither:METHOD:2', 'dither:METHOD:4'],
  ditherMethods: [...DITHER_METHODS],
  dotsMaxEdge: TREATMENT_LIMITS.dotsMaxEdge,
  placeholderMaxEdge: TREATMENT_LIMITS.placeholderMaxEdge,
  urlCharacters: TREATMENT_LIMITS.urlCharacters,
  externalNeeds: 'an https address whose site sends Access-Control-Allow-Origin: * or https://manifest.page',
} as const;

async function inspect(args: Args, io: Io, open: Open, strict: boolean): Promise<Printed> {
  const target = args.positional[0];
  if (!target) throw new Usage('Pass a complete link, a .manifest file, or - for standard input.');
  const profileName = parseProfile(flag(args, 'profile') ?? 'production');
  if (!profileName) throw new Usage('--profile is production, staging or local:PORT');
  const host = await open();
  const verifier = await openVerifier(host, profileName, io.now ?? (() => new Date().toISOString()));
  const data = await call(verifier, 'link.inspect', { input: shareInput(io, target) });
  const origin = profileFor(profileName).origin;
  // Links and files in the older format are refused by the protocol with one fixed message; that message is how they are told from other unsupported versions.
  const older = !data.valid && data.diagnostics.some((d) => d.code === 'UNSUPPORTED_VERSION' && d.message === OLDER_FORMAT_MESSAGE);
  const where = data.sequence !== null && data.size !== null ? ` No. ${data.sequence} of ${data.size}${data.editionTitle ? `, "${terminalSafe(data.editionTitle)}"` : ''}.` : '';
  const stages = Object.entries(data.stages).map(([stage, result]) => `${stage} ${result}`).join(', ');
  const text = data.valid
    ? `The signature is valid for the publisher with fingerprint ${fingerprint(data.publisherId!)}.${where}\nChecked against ${origin}. ${stages}.${data.expiresAt ? `\nexpires ${shown(data.expiresAt)}` : ''}`
    : older
      ? `${OLDER_FORMAT_MESSAGE}\nThis tool reads only the current format.`
      : `This does not verify: ${data.diagnostics.map((d) => `${d.code} ${d.message}`).join('; ') || stages}.\nChecked against ${origin}.`;
  const json = { ...data, olderFormat: older };
  // An entry past its time (MP2-156) is refused by inspect as well as verify: one line, and nothing of the entry.
  if (data.diagnostics.some((d) => d.code === 'EXPIRED')) {
    const line = `This issue expired on ${shown(data.expiresAt!)}.`;
    throw Object.assign(new Failed(apiError('INVALID_ARGUMENT', line, { diagnosticCode: 'EXPIRED' }), EXIT.invalid), { printed: { json, text: line } });
  }
  if (strict && older) throw Object.assign(new Failed(apiError('UNSUPPORTED_VERSION', OLDER_FORMAT_MESSAGE, { resolution: 'request-new-copy' }), EXIT.olderFormat), { printed: { json, text } });
  if (strict && !data.valid) throw Object.assign(new Failed(apiError('INVALID_PROOF', text.split('\n')[0]!), EXIT.invalid), { printed: { json, text } });
  return { json, text };
}

/** A verifier for the chosen profile: the author service's link.inspect with that profile and no project. */
async function openVerifier(host: Host, profileName: ProfileName, now: () => string): Promise<Host> {
  return {
    ...host,
    service: new AuthorService({
      store: host.directory,
      signer: async () => {
        throw new Error('verification never signs');
      },
      compile: compileInProcess,
      format: host.format,
      profile: profileFor(profileName),
      readerOrigin: readerFor(profileName),
      now,
      random: (n) => crypto.getRandomValues(new Uint8Array(n)),
    }),
  };
}

export function usage(): string {
  return [
    'manifest: write, sign and check manifest.page issues on this machine. Only the `short` commands, `publish --short` and `draft image --url` use the network.',
    'Signing needs the macOS keychain. On Linux the command checks links and files.',
    '',
    'Usage: manifest <command> [options] [--dir DIR] [--json]',
    '',
    ...Object.values(COMMANDS).map((c) => `  ${c.summary}`),
    '',
    'Exit status: 0 done, 1 usage, 2 operation failed, 3 does not verify or the issue has expired, 4 needs approval or was declined, 5 a link or file in the older format.',
    'Guide: https://manifest.page/docs/agents',
  ].join('\n');
}

export async function runCli(argv: readonly string[], io: Io): Promise<number> {
  const args = parseArgs(argv);
  const json = args.flags.has('json');
  const pair = args.positional.slice(0, 2).join(' ');
  const name = COMMANDS[pair] ? pair : args.positional[0] ?? '';
  const command = COMMANDS[name];
  if (!command || args.flags.has('help')) {
    io.out(usage());
    return command || args.flags.has('help') ? EXIT.ok : EXIT.usage;
  }
  args.positional.splice(0, name.split(' ').length);
  const directory = new ProjectDirectory(resolve(io.cwd, (args.flags.get('dir') as string | undefined) ?? '.'));
  const open: Open = () => {
    const oversized = directory.oversized();
    if (oversized) throw new Failed(apiError('STORAGE_UNAVAILABLE', tooLargeLine(`The project file ${directory.file}`, oversized), { resolution: 'reduce-input' }));
    return openHost(directory, io.vault, io.approve);
  };
  try {
    const printed = await command.run(args, io, open);
    io.out(json ? JSON.stringify(printed.json, null, 2) : printed.text);
    return EXIT.ok;
  } catch (error) {
    if (error instanceof Usage) {
      io.err(json ? JSON.stringify({ error: apiError('INVALID_ARGUMENT', error.message) }) : `${error.message}\nRun \`manifest --help\` for usage.`);
      return EXIT.usage;
    }
    if (error instanceof Failed) {
      const printed = (error as Failed & { printed?: Printed }).printed;
      if (printed) io.out(json ? JSON.stringify(printed.json, null, 2) : printed.text);
      else io.err(json ? JSON.stringify({ error: error.error }, null, 2) : `${error.error.message} (${error.error.code})`);
      return error.exit;
    }
    if (error instanceof ShortError) {
      const failure = apiError(error.code === 'network' ? 'STORAGE_UNAVAILABLE' : 'INVALID_ARGUMENT', shortProblem(error), { diagnosticCode: `short-${error.code}`, retryable: error.code === 'network' || error.code === 'rate-limited' });
      io.err(json ? JSON.stringify({ error: failure }, null, 2) : failure.message);
      return EXIT.failed;
    }
    if (error instanceof SignerError) {
      const waits = error.reason === 'interaction-required';
      const failure = apiError(waits ? 'INTERACTION_REQUIRED' : error.reason === 'cancelled' ? 'PASSKEY_CANCELLED' : 'PASSKEY_UNAVAILABLE', waits ? 'This key\'s policy needs approval at a terminal, and none is attached. Nothing was signed.' : error.reason === 'cancelled' ? 'The approval was declined. Nothing was signed.' : 'The signing key of this project cannot sign on this machine.');
      io.err(json ? JSON.stringify({ error: failure }, null, 2) : `${failure.message} (${failure.code})`);
      return error.reason === 'unavailable' ? EXIT.failed : EXIT.interaction;
    }
    const internal = apiError('INTERNAL_ERROR', error instanceof Error ? error.message : String(error));
    io.err(json ? JSON.stringify({ error: internal }) : `Unexpected failure: ${internal.message}`);
    return EXIT.failed;
  }
}

