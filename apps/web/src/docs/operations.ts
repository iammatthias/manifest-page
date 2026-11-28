/**
 * The operation catalog as the documentation shows it: spec/operations.json overlaid by name with
 * factory/protocol-v2/operations.json (as core's service does) for the metadata, the real
 * registries for what this build runs, and one plain sentence per operation for what it does. /docs/api, the table on /docs/sdk and /docs/operations.json are all made from this.
 *
 * "Built" comes from code, never from a hand-kept list: Studio runs core's registered operations,
 * the publication page's bridge runs system.describe and READER_OPERATIONS, and
 * the command line runs what `servedByCli` selects from core's registry.
 */
import { AuthorService } from '@manifest/core';
import { NOT_IN_RELEASE, servedByCli } from '@manifest/cli/surface';
import catalog from '../../../../spec/operations.json';
import overlay from '../../../../factory/protocol-v2/operations.json';
import { READER_OPERATIONS } from '../bridge/reader-operations';
import { OFF_STUDIO_BRIDGE } from '../bridge/studio-surface';

export type Surface = 'studio' | 'reader' | 'cli';
export type Interaction = 'none' | 'browser-activation' | 'signer-policy';

export type CatalogEntry = {
  name: string;
  domain: string;
  summary: string;
  surfaces: Surface[];
  persistentMutation: boolean;
  requiresUserGesture: boolean;
  requiresPasskey: boolean;
  interactionRequirement: Interaction;
  /** Where this build runs it: Studio's page and bridge, the publication page's bridge, the `manifest` command. */
  built: Record<Surface, boolean>;
  requestSchema: string;
  responseSchema: string;
};

/** What each operation does and when to use it. */
const SUMMARIES: Record<string, string> = {
  'system.describe': 'Lists the operations, limits and signer of the place you call it from. Call it first.',
  'system.cancel': 'Stops a long operation, such as a preparation, before it saves anything.',
  'project.create': 'Creates an empty project.',
  'project.open': 'Opens a project and reports what it holds.',
  'project.export': 'Writes a backup file of a project. The backup holds no passkey and no key.',
  'project.import': 'Previews a backup file, then adds it to a project.',
  'project.delete': 'Deletes a project from this device. Links and files already shared still open.',
  'project.list': 'Lists the projects on this device.',
  'project.selectBranch': 'Chooses which of two known histories this project continues.',
  'publisher.create': 'Creates a publisher: a new passkey or key, its key history, and a proof that it signs.',
  'publisher.addCredential': 'Adds another passkey or key that can sign for a publisher.',
  'publisher.retireCredential': 'Retires a passkey or key: this browser, and browsers that read the change, stop accepting it. Links it made, or makes later, still verify. One must remain.',
  'publisher.read': 'Reads the publisher of a project, with its key history and the project revision.',
  'publication.create': 'Creates a publication with its title, description and look.',
  'publication.update': 'Changes a publication’s settings. The change waits for one signature: publication.prepareSign or the next publish. Published issues keep the settings they were signed with.',
  'publication.prepareSign': 'Prepares a head for signing: over changed settings, or over a head this project holds without a proof. Commit it with ceremony.commit. When that head holds issues, settings or deletions no signature here covers, it returns them as unsigned with accept instead; prepare again with acceptUnsigned once they were shown.',
  'ceremony.commit': 'Checks the signature for a prepared settings change, deletion or save, and applies it.',
  'identity.read': 'Reports whether the passkey’s stored copy is current, how many publications this project holds, and which of them have a head without a proof.',
  'publication.delete': 'Deletes a publication that has no published issue, with its drafts and settings. No signature. Delete a published one with publication.prepareClose.',
  'publication.prepareClose': 'Prepares the one signature that deletes a published publication. Commit it with ceremony.commit. Links already shared still open. Other devices learn of it at the next write to the passkey.',
  'value.merge': 'Merges the passkey’s stored copy, as read from it, into this project: its key history, publications and issues. Nothing is signed.',
  'value.overwrite': 'Records that the person chose to replace what the passkey holds when Studio could not read it. The next write replaces it.',
  'value.prepareSave': 'Prepares one read of the passkey that writes everything this project holds to it. When a settings change waits, or a deletion signed here that another device has since signed over, or a deletion made here whose passkey was removed, the same read signs it. Commit it with ceremony.commit. A signature that would cover unsigned input is returned as unsigned with accept, as for publication.prepareSign.',
  'edition.prepareDelete': 'Prepares the one signature that deletes a published issue. Commit it with ceremony.commit. Until then nothing is deleted. Links already shared still open. Other devices drop the issue after the next write to the passkey. When that signature would cover unsigned input, it returns unsigned with accept, as for publication.prepareSign.',
  'edition.delete': 'Deletes an issue that no signature in this project covers, with every issue after it. No signature. Delete any other published issue with edition.prepareDelete.',
  'publication.adopt': 'Takes up a publication from one of its links or files, so the next issue continues it here.',
  'link.export': 'Writes the link or .manifest file of one published issue.',
  'link.inspect': 'Checks a complete link or .manifest file: structure, key history, signatures and content. Nothing is saved.',
  'publication.list': 'Lists the publications of a project.',
  'draft.create': 'Creates a draft from a title and Markdown.',
  'draft.read': 'Reads a draft’s Markdown, title and revision.',
  'draft.write': 'Replaces a draft’s Markdown and title. Pass the revision you read. A newer one fails with STALE_REVISION.',
  'draft.delete': 'Deletes a draft. Published issues stay.',
  'draft.restore': 'Brings back a draft deleted in this session.',
  'draft.list': 'Lists drafts with their titles and revisions. Use draft.read for the Markdown.',
  'asset.optimize': 'Turns an image into a small image the format accepts.',
  'asset.attach': 'Adds an optimized image to a draft with its alt text.',
  'asset.detach': 'Removes an image from a draft.',
  'asset.read': 'Reads an image attached to a draft.',
  'edition.prepare': 'Freezes a draft into an unsigned issue, measures it, and reports what blocks it. Nothing is signed. When the publication holds issues, settings or deletions no signature here covers, it returns state unsigned with what they are and accept; prepare again with acceptUnsigned once they were shown.',
  'preparation.read': 'Reads a preparation again and checks that nothing it froze has changed.',
  'edition.discardPreparation': 'Discards a preparation.',
  'edition.publish': 'Checks the signature over a prepared issue and saves it. Returns the link or file.',
  'catalog.prepare': 'Freezes a new selection of published issues, without a new issue.',
  'catalog.publish': 'Signs and saves a prepared selection.',
  'bundle.inspect': 'Checks a complete link or .manifest file in the older format. Nothing is saved.',
  'bundle.export': 'Writes a signed snapshot of the older format again as a link or file.',
  'reader.preferences': 'Changes the text size, colors and contrast a publication’s page uses.',
  'draftShare.encode': 'Turns a draft into an unsigned draft link or file.',
  'draftShare.inspect': 'Reads an unsigned draft link or file.',
  'draftShare.import': 'Saves an unsigned draft link or file as a new draft.',
  'print.prepare': 'Lays out a checked issue for paper. It accepts A4 and A3. An issue’s print page uses A4 only.',
  'print.preview': 'Returns up to 4 laid-out pages or sheet sides of a print job.',
  'print.proof': 'Makes a numbered test sheet with no content, to check folding.',
  'print.open': 'Opens the browser’s print dialog for a print job. The page cannot know what reached paper.',
};

type SpecOperation = Omit<CatalogEntry, 'domain' | 'summary' | 'built'>;


const registered = new Set<string>(AuthorService.operations2);
const replacements = new Map((overlay.operations as SpecOperation[]).map((o) => [o.name, o]));
const spec = catalog.operations as SpecOperation[];
/** The spec's order with replacements in place, then the added operations. */
const specOperations = [...spec.map((o) => replacements.get(o.name) ?? o), ...[...replacements.values()].filter((o) => !spec.some((s) => s.name === o.name))].filter(
  (o) => !NOT_IN_RELEASE.has(o.name),
);
const cli = new Set(servedByCli(specOperations.filter((o) => registered.has(o.name))).map((o) => o.name));
const reader = new Set<string>(['system.describe', ...READER_OPERATIONS]);

export const OPERATIONS: readonly CatalogEntry[] = specOperations.map((operation) => {
  const summary = SUMMARIES[operation.name];
  if (!summary) throw new Error(`No summary for ${operation.name}`);
  return {
    ...operation,
    domain: operation.name.split('.')[0]!,
    summary,
    built: {
      studio: registered.has(operation.name) && operation.surfaces.includes('studio') && !OFF_STUDIO_BRIDGE.has(operation.name),
      reader: reader.has(operation.name),
      cli: cli.has(operation.name),
    },
  };
});

export const builtCount = OPERATIONS.filter((o) => o.built.studio || o.built.reader || o.built.cli).length;

/** The machine-readable index served at /docs/operations.json. */
export function operationIndex(origin: string) {
  return {
    apiVersion: 1,
    description:
      'The manifest.page operations. Each runs on your device: in Studio or on a publication’s page through window.manifest.call, or with the manifest command. None is an HTTP endpoint. built says where this build runs each one. In operation names, an edition is an issue.',
    schemaBase: `${origin}/schemas/v1/`,
    reference: `${origin}/docs/api`,
    operations: OPERATIONS.map(({ name, domain, summary, surfaces, persistentMutation, requiresUserGesture, requiresPasskey, interactionRequirement, built, requestSchema, responseSchema }) => ({
      name,
      domain,
      summary,
      surfaces,
      persistentMutation,
      requiresUserGesture,
      requiresPasskey,
      interactionRequirement,
      built,
      requestSchema,
      responseSchema,
    })),
  };
}
