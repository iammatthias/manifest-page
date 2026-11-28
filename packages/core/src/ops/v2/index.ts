/**
 * Version 2 operations (Host.format 2; factory/protocol-v2/operations.json). A definition whose
 * name is a version 1 operation replaces it for a format 2 service; the rest are added. Their
 * params and results follow factory/protocol-v2/api.schema.json.
 *
 * Every signature is a ceremony the caller performs (DESIGN 24.12, 27): a `prepare` operation
 * returns the challenge for the identity key and the whole value to write, and edition.publish or
 * ceremony.commit takes the proof. None of these calls Host.signer.
 */
import { ProtocolError } from '@manifest/protocol';
import { parseWebAuthnProof2, VALUE_BYTES_MAX, type WebAuthnProof2 } from '@manifest/protocol/v2';
import { base64url, boolean, branding, cursor, expirySeconds, hash, integer, localId, nullable, object, oneOf, outputFormat, revision, text, timestamp, type Parsed, type Parser } from '../../params';
import { fail } from '../../envelope';
import { defineOperation, type ServiceScope } from '../../registry';
import type { Host } from '../../deps';
import type { Expires } from '../../v2/expiry';
import { adoptPublication } from '../../v2/adopt';
import { discardHeadPreparation, prepareHead, publishHead, readHeadPreparation } from '../../v2/edition';
import { mergeValue } from '../../v2/merge';
import { commitCeremony, createPublication2, deleteEdition, deletePublication, listPublications2, overwriteValue, prepareClose, prepareDelete, prepareSave, prepareSign, readIdentityState, updatePublication2 } from '../../v2/publication';
import { mutation } from '../publication';
import { exportLink, inspectShare2 } from '../../v2/share';

export type Context2 = Host & ServiceScope;
const op = defineOperation<Context2>();

const urlInput = object({ kind: oneOf(['url'] as const), url: text(1, 32768) });
const fileInput = object({ kind: oneOf(['file'] as const), bytes: base64url(2796203) });
const inputKind = oneOf(['url', 'file'] as const);
const shareInput: Parser<Parsed<typeof urlInput> | Parsed<typeof fileInput>> = (value, path) => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return fileInput(value, path);
  return inputKind((value as { kind?: unknown }).kind, `${path}/kind`) === 'url' ? urlInput(value, path) : fileInput(value, path);
};

const expires: Parser<Expires> = (value, path) => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return fail('INVALID_ARGUMENT', 'expected an object', { fieldPath: path });
  const kind = oneOf(['default', 'never', 'after', 'at'] as const)((value as { kind?: unknown }).kind, `${path}/kind`);
  if (kind === 'after') return object({ kind: oneOf(['after'] as const), seconds: expirySeconds })(value, path);
  if (kind === 'at') return object({ kind: oneOf(['at'] as const), at: timestamp })(value, path);
  return object({ kind: oneOf([kind] as const) })(value, path) as Expires;
};

/** A WebAuthnProof2 as the protocol parses it; its errors keep their field path under the param. */
const proof: Parser<WebAuthnProof2> = (value, path) => {
  try {
    return parseWebAuthnProof2(value, path);
  } catch (error) {
    if (error instanceof ProtocolError) return fail('INVALID_ARGUMENT', error.message, { fieldPath: error.fieldPath ?? path });
    throw error;
  }
};
const credentialId = base64url(1366);
const commitFields = { projectId: localId, ceremonyId: base64url(43), written: nullable(boolean) };

/** The `accept` a prepare returned for unsigned input (DESIGN 29.3 item 4): the head hash the caller showed and the person accepted. */
const acceptUnsigned = hash;
const prepareParams = object({ projectId: localId, draftId: localId, expectedRevision: revision, includeSource: boolean, outputFormat }, { expires, acceptUnsigned });
const createParams = object(
  { projectId: localId, expectedRevision: revision, publisherId: hash, title: text(1, 160), description: text(0, 1024), branding: nullable(branding) },
  { rssEnabled: boolean, expiry: nullable(expirySeconds) },
);
const preparationParams = object({ projectId: localId, preparationId: hash });
const publishParams = object({ ...commitFields, proof, preparationId: hash });
/** A save signs nothing, so its proof is null. */
const commitParams = object({ ...commitFields, proof: nullable(proof) });
const updateParams = object({ projectId: localId, publicationId: hash, expectedRevision: revision, title: text(1, 160), description: text(0, 1024), branding }, { expiry: nullable(expirySeconds) });
const listParams = object({ projectId: localId, cursor, limit: integer(1, 50) });
const publicationParams = object({ projectId: localId, publicationId: hash });
const deleteParams = object({ projectId: localId, publicationId: hash, editionId: hash });
const prepareDeleteParams = object({ projectId: localId, publicationId: hash, editionId: hash }, { acceptUnsigned });
const exportParams = object({ projectId: localId, publicationId: hash, editionId: hash, outputFormat });
const projectParams = object({ projectId: localId });
const adoptParams = object({ projectId: localId, input: shareInput });
const inspectParams = object({ input: shareInput });
/** The largest value a merge takes, VALUE_BYTES_MAX (MP2-193 rule 1), as Base64url characters. */
const VALUE_CHARS = Math.ceil((VALUE_BYTES_MAX * 4) / 3);
const mergeParams = object({ projectId: localId, bytes: nullable(base64url(VALUE_CHARS)) }, { heldValue: boolean });
const saveParams = object({ projectId: localId }, { credentialId, acceptUnsigned });
const signParams = object({ projectId: localId, publicationId: hash }, { acceptUnsigned });

const local = { surfaces: ['studio'], requiresUserGesture: false, requiresPasskey: false, interactionRequirement: 'none' } as const;
/** Takes a proof the caller's passkey made for a ceremony this service prepared. */
const commits = { surfaces: ['studio', 'cli'], persistentMutation: true, requiresUserGesture: false, requiresPasskey: true, interactionRequirement: 'signer-policy' } as const;
const pure = { surfaces: ['studio', 'reader', 'cli'], persistentMutation: false, requiresUserGesture: false, requiresPasskey: false, interactionRequirement: 'none' } as const;

export const editionOperations2 = [
  op({ name: 'edition.prepare', meta: { ...local, persistentMutation: false }, params: prepareParams, run: (ctx, params) => prepareHead(ctx, ctx.transactions, params) }),
  op({ name: 'preparation.read', meta: { ...local, persistentMutation: false }, params: preparationParams, run: (ctx, params) => readHeadPreparation(ctx, ctx.transactions, params) }),
  op({ name: 'edition.discardPreparation', meta: { ...local, persistentMutation: true }, params: preparationParams, run: (ctx, params) => discardHeadPreparation(ctx, ctx.transactions, params) }),
  op({ name: 'edition.publish', meta: commits, params: publishParams, run: (ctx, params, call) => publishHead(ctx, ctx.transactions, params, call.requestId) }),
  op({ name: 'edition.prepareDelete', meta: { ...local, persistentMutation: false }, params: prepareDeleteParams, run: (ctx, params) => prepareDelete(ctx, ctx.transactions, params) }),
  op({ name: 'edition.delete', meta: { ...local, persistentMutation: true }, params: deleteParams, run: (ctx, params) => deleteEdition(ctx, params) }),
] as const;

export const publicationOperations2 = [
  op({ name: 'publication.create', meta: mutation, params: createParams, run: (ctx, params) => createPublication2(ctx, params) }),
  op({ name: 'publication.update', meta: { ...local, persistentMutation: true }, params: updateParams, run: (ctx, params) => updatePublication2(ctx, params) }),
  op({ name: 'publication.list', meta: { ...local, persistentMutation: false }, params: listParams, run: (ctx, params) => listPublications2(ctx, params) }),
  op({ name: 'publication.adopt', meta: { ...local, persistentMutation: true }, params: adoptParams, run: (ctx, params: Parsed<typeof adoptParams>) => adoptPublication(ctx, params) }),
  op({ name: 'publication.delete', meta: { ...local, persistentMutation: true }, params: publicationParams, run: (ctx, params) => deletePublication(ctx, params) }),
  op({ name: 'publication.prepareClose', meta: { ...local, persistentMutation: false }, params: publicationParams, run: (ctx, params) => prepareClose(ctx, ctx.transactions, params) }),
  op({ name: 'publication.prepareSign', meta: { ...local, persistentMutation: false }, params: signParams, run: (ctx, params) => prepareSign(ctx, ctx.transactions, params) }),
] as const;

export const ceremonyOperations2 = [op({ name: 'ceremony.commit', meta: commits, params: commitParams, run: (ctx, params) => commitCeremony(ctx, ctx.transactions, params) })] as const;

export const identityOperations2 = [
  op({ name: 'value.merge', meta: { ...local, persistentMutation: true }, params: mergeParams, run: (ctx, params) => mergeValue(ctx, params) }),
  op({ name: 'value.prepareSave', meta: { ...local, persistentMutation: false }, params: saveParams, run: (ctx, params) => prepareSave(ctx, ctx.transactions, params) }),
  op({ name: 'value.overwrite', meta: { ...local, persistentMutation: true }, params: projectParams, run: (ctx, params) => overwriteValue(ctx, params) }),
  op({ name: 'identity.read', meta: { ...local, persistentMutation: false }, params: projectParams, run: (ctx, params) => readIdentityState(ctx, params) }),
] as const;

export const linkOperations2 = [
  op({ name: 'link.export', meta: { ...local, persistentMutation: false }, params: exportParams, run: (ctx, params) => exportLink(ctx, params) }),
  op({ name: 'link.inspect', meta: pure, params: inspectParams, run: (ctx, params: Parsed<typeof inspectParams>) => inspectShare2(ctx, params) }),
] as const;

export const DOMAINS2 = [editionOperations2, publicationOperations2, ceremonyOperations2, identityOperations2, linkOperations2] as const;
