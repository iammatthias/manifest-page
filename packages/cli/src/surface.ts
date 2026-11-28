/** Which operations the command line serves. No Node imports, so the documentation site can read it. */
import type { OperationName2 } from '@manifest/core';

/**
 * Operations the command line runs although spec/operations.json lists only Studio for them. The
 * spec keeps authoring and publishing in Studio (MP-API-018); the owner asked for a publishing
 * client that works without the site, so this list is the declared difference.
 */
export const BEYOND_SURFACE: readonly OperationName2[] = [
  'publication.create',
  'publication.update',
  'publication.list',
  'draft.create',
  'draft.read',
  'draft.write',
  'draft.list',
  'edition.prepare',
  'preparation.read',
  'edition.discardPreparation',
  'edition.publish',
  'publisher.read',
  // Added by the overlay in factory/protocol-v2/operations.json, which lists only Studio for these.
  'edition.delete',
  'edition.prepareDelete',
  'publication.adopt',
  'publication.delete',
  'publication.prepareClose',
  'publication.prepareSign',
  'identity.read',
  'link.export',
];

/** Every operation `manifest call` runs: registered, offered to the command line, and not under the signer policy (`manifest publish` and the other signing commands sign). */
export const servedByCli = (registered: readonly { name: string; surfaces: readonly string[]; interactionRequirement: string }[]) =>
  registered.filter((o) => (o.surfaces.includes('cli') || (BEYOND_SURFACE as readonly string[]).includes(o.name))).map((o) => ({ name: o.name, signs: o.interactionRequirement === 'signer-policy' }));

/** Operations of the contract that this release leaves out (the reading library, and the catalog list and edition select of the older format). Neither describe nor the docs list them. */
export const NOT_IN_RELEASE: ReadonlySet<string> = new Set(['bundle.import', 'library.remove', 'library.export', 'library.import', 'library.list', 'catalog.list', 'reader.select']);
