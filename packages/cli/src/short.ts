/**
 * Short links and a publication's public page from the command line (DESIGN 34.21), by the same client
 * code as Studio. The server takes an op only from a publisher an admin has approved, signed by that
 * publisher's key. Each short link's key is kept here, one file to a link, so two commands never write
 * the same file: without it nobody, the server included, can open the link again.
 */
import { linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SoftwareCredential, type Approver, type KeyVault, type ShortWriteAbout } from '@manifest/core/signer';
import { keyIdOf, publisherIdOf, type PublicKey } from '@manifest/protocol';
import { epochZeroHash, inspectLink, publicationIdentity } from '@manifest/protocol/v2';
import { ShortError, isSettled, listOff, listOn, listState, removeShortLink, shorten, shortUrl, warm, type KeptShortLink, type LinkStore, type ListSecrets, type ShortDeps } from '@manifest/short/client';
import { listSecrets, listSecretsOf } from '@manifest/short/crypto';
import { invitedTag } from '@manifest/short/invited';
import { approvalLink } from '@manifest/short/request';
import { environmentOf } from '@manifest/short/shape';
import type { Host } from './host';
import { profileFor, readerFor, type ProfileName } from './store';

export const LINKS_DIRECTORY = 'manifest-short-links';

/** The short links this project made. */
export function keptLinks(directory: string): LinkStore & { all(): KeptShortLink[] } {
  const folder = join(directory, LINKS_DIRECTORY);
  const fileOf = (slug: string) => join(folder, `${slug}.json`);
  const names = () => {
    try {
      return readdirSync(folder).filter((name) => /^[a-z-]+\.json$/.test(name));
    } catch {
      return [];
    }
  };
  return {
    all: () => names().map((name) => JSON.parse(readFileSync(join(folder, name), 'utf8')) as KeptShortLink),
    has: (slug) => names().includes(`${slug}.json`),
    keep(link) {
      try {
        mkdirSync(folder, { recursive: true, mode: 0o700 });
        const temporary = join(folder, `.${link.slug}.${crypto.randomUUID()}`);
        writeFileSync(temporary, JSON.stringify(link, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
        if (!link.unconfirmed) return renameSync(temporary, fileOf(link.slug));
        // The first save claims the words: another command that chose the same ones must not lose its only key to this one.
        try {
          linkSync(temporary, fileOf(link.slug));
        } finally {
          rmSync(temporary);
        }
      } catch (error) {
        throw new ShortError((error as NodeJS.ErrnoException).code === 'EEXIST' ? 'slug-taken' : 'not-kept', 0);
      }
    },
    drop: (slug) => rmSync(fileOf(slug), { force: true }),
  };
}

/** What the commands need of one project: its publisher, its key and where its links go. */
export interface ShortProject {
  projectId: string;
  publisherId: string;
  publicKey: PublicKey;
  /** The publisher's key history. */
  chain: Parameters<typeof epochZeroHash>[0];
}

export interface ShortHost {
  deps: ShortDeps;
  studioOrigin: string;
  project: ShortProject;
  links: ReturnType<typeof keptLinks>;
}

export async function shortHost(host: Host, project: ShortProject, signer: { vault: KeyVault; credentialId: string; profile: ProfileName }, network: typeof fetch, about: ShortWriteAbout): Promise<ShortHost> {
  const profile = profileFor(signer.profile);
  const environment = environmentOf(profile.origin);
  const credential = new SoftwareCredential({ vault: signer.vault, credentialId: signer.credentialId, profile, store: host.directory });
  const approver: Approver = host.approver;
  return {
    studioOrigin: profile.origin,
    project,
    links: keptLinks(host.directory.directory),
    deps: {
      // The server takes a write only from Studio's own origin, which is also the origin the key signs for.
      fetch: ((path: string, init: RequestInit = {}) => network(new URL(path, profile.origin), { ...init, redirect: 'error', headers: { ...(init.headers as Record<string, string>), Origin: profile.origin } })) as typeof fetch,
      environment,
      readerOrigin: readerFor(signer.profile),
      keys: [await keyIdOf(project.publicKey)],
      sign: (_challenge, _keyId, text) => credential.signShortWrite(text, about, approver),
    },
  };
}

/** Whether an admin has approved this publisher with the key this project signs with. The list names nobody, and asking it does not say who asks (34.15). */
export async function isApproved({ deps, project }: ShortHost): Promise<boolean> {
  let list: Response;
  try {
    list = await deps.fetch('/s/api/invited');
  } catch {
    throw new ShortError('network', 0);
  }
  if (!list.ok) throw new ShortError(list.status === 429 ? 'rate-limited' : 'unavailable', list.status);
  const { invited } = (await list.json()) as { invited: string[] };
  if (!invited.includes(await invitedTag(project.publisherId))) return false;
  const granted = await warm(deps, project.publisherId);
  return granted !== null && deps.keys.some((key) => granted.keyIds.includes(key));
}

/** The link an admin opens to approve this publisher, before or after it has published anything. Null when this project signs with a later key. */
export async function approvalLinkOf({ studioOrigin, project }: ShortHost, title: string): Promise<string | null> {
  // The link names the publisher by its founding key, so any other key would name another publisher.
  return (await publisherIdOf(project.publicKey)) === project.publisherId ? approvalLink(studioOrigin, project.publicKey, title) : null;
}

/** A publication's page: its secrets come from its seed, which a publication has before its first issue. */
export async function pageSecrets({ project }: ShortHost, publication: { publicationId: string; seed: string }): Promise<ListSecrets> {
  return listSecrets(publication.seed, await publicationIdentity(await epochZeroHash(project.chain), project.publisherId, publication.publicationId));
}

const pageUrl = ({ deps }: ShortHost, slug: string, secrets: ListSecrets) => shortUrl(deps.readerOrigin, slug, secrets.listKey);

/** The publication's page as the server has it: its address, or null when it is off. */
export async function pageOf(short: ShortHost, secrets: ListSecrets): Promise<string | null> {
  const state = await listState(short.deps, short.project.publisherId, secrets.locator);
  return state.on && state.slug ? pageUrl(short, state.slug, secrets) : null;
}

export async function pageOn(short: ShortHost, secrets: ListSecrets): Promise<string> {
  const { publisherId } = short.project;
  const state = await listState(short.deps, publisherId, secrets.locator);
  if (state.on && state.slug) return pageUrl(short, state.slug, secrets);
  return (await listOn(short.deps, publisherId, secrets, state.generation)).url;
}

/** False when it was off already. */
export async function pageOff(short: ShortHost, secrets: ListSecrets): Promise<boolean> {
  const { publisherId } = short.project;
  const state = await listState(short.deps, publisherId, secrets.locator);
  if (!state.on) return false;
  await listOff(short.deps, publisherId, secrets, state.generation);
  return true;
}

/** A short link for an issue's link, which joins the publication's page when that is on. Everything it signs is read from the link itself. */
export async function shortenIssue(short: ShortHost, host: Host, issue: { publicationId: string; editionId: string; url: string }): Promise<KeptShortLink> {
  const { deps, project } = short;
  const inspection = await inspectLink({ form: 'url', url: issue.url }, { profile: host.profile, readerOrigin: deps.readerOrigin, now: Date.now() });
  if (inspection.status === 'expired') throw new ShortError('expired', 0);
  if (inspection.status === 'rejected') throw inspection.error;
  const { verified } = inspection;
  const secrets = await listSecretsOf(verified);
  const state = await listState(deps, project.publisherId, secrets.locator);
  return shorten(
    deps,
    {
      publisher: project.publisherId,
      link: issue.url,
      publicationId: issue.publicationId,
      editionId: issue.editionId,
      expiresAt: verified.expiresAt === null ? null : new Date(verified.expiresAt).toISOString(),
      linkKeys: [...verified.authority.keys.keys()],
      list: state.on ? { ...secrets, generation: state.generation } : null,
    },
    short.links,
  );
}

/** Removes one short link from the server, then from this project. One the server no longer has is only dropped here, once it can no longer arrive. */
export async function removeLink(short: ShortHost, link: KeptShortLink): Promise<void> {
  await removeShortLink(short.deps, short.project.publisherId, link.slug).catch((error: unknown) => {
    if (!(error instanceof ShortError && error.code === 'not-found')) throw error;
    if (!isSettled(link)) throw new ShortError('not-settled', 0);
  });
  short.links.drop(link.slug);
}

/** A refusal's words for a terminal. */
export function shortProblem(error: ShortError): string {
  switch (error.code) {
    case 'network':
      return 'manifest.page could not be reached.';
    case 'not-allowed':
      return 'This publisher is not approved for short links.';
    case 'rate-limited':
      return 'Too many requests. Wait a minute and try again.';
    case 'quota':
      return 'This publisher has as many short links as it can hold. Remove one first.';
    case 'list-changed':
    case 'generation':
    case 'changed':
      return 'The publication’s page changed elsewhere. Try again.';
    case 'slug-taken':
      return 'The chosen words were taken. Try again.';
    case 'not-kept':
      return `The short link could not be saved in ${LINKS_DIRECTORY}, so none was made.`;
    case 'not-settled':
      return 'It is not known yet whether this short link was made. Try again in a few minutes.';
    case 'expired':
      return 'This issue has expired.';
    default:
      return 'manifest.page did not take the request. Try again later.';
  }
}
