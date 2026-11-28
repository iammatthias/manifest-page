// Writes factory/protocol-v2/operations.json and factory/protocol-v2/api.schema.json, the version 2
// overlay of spec/operations.json and spec/schemas/api.schema.json: bun packages/core/test/v2/write-api-schema.ts
// Each entry replaces the spec entry of its name for a format 2 service, or adds one.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACTORY = join(import.meta.dir, '../../../../factory/protocol-v2');
const ID = 'https://manifest.page/schemas/v2/api.schema.json';
const V1 = 'https://manifest.page/schemas/v1/api.schema.json#/$defs/';
const P1 = 'https://manifest.page/schemas/v1/protocol.schema.json#/$defs/';
const P2 = 'https://manifest.page/schemas/v2/protocol.schema.json#/$defs/';
const L1 = 'https://manifest.page/schemas/v1/local-data.schema.json#/$defs/';

type Schema = Record<string, unknown>;
const ref = (to: string): Schema => ({ $ref: to });
const nullable = (schema: Schema): Schema => ({ anyOf: [schema, { type: 'null' }] });
const int = (minimum: number, maximum = 9007199254740991): Schema => ({ type: 'integer', minimum, maximum });
const str = (minLength: number, maxLength: number): Schema => ({ type: 'string', minLength, maxLength });
const obj = (properties: Record<string, Schema>, description?: string): Schema => ({
  type: 'object',
  ...(description ? { description } : {}),
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const arr = (items: Schema, maxItems: number): Schema => ({ type: 'array', items, minItems: 0, maxItems });
const hash = ref(`${P1}Hash`);
const localId = ref(`${V1}LocalId`);
const revision = int(0);
const outputFormat: Schema = { enum: ['url', 'file'] };
const diagnostics = arr(ref(`${V1}Diagnostic`), 64);
const timestamp = ref(`${P1}Timestamp`);
/** MP2-153: seconds a publication's entries last by default, or null for forever. The signed record never holds null: absent means forever. */
const EXPIRY_CHOICES = [86_400, 604_800, 2_592_000, 31_536_000];
const expiryChoice: Schema = { enum: EXPIRY_CHOICES, description: 'One day, one week, 30 days or 365 days, in seconds.' };
const expiry = nullable(expiryChoice);
/** One entry's override of the publication's default (MP2-153, 24.8). */
const expires: Schema = {
  description: 'How long this one entry lasts. default: the publication’s expiry (forever when it has none). never: no expiresAt. after: createdAt plus a choice. at: an exact time, which must be after the entry is created (INVALID_ARGUMENT expires-not-after-created).',
  oneOf: [
    obj({ kind: { const: 'default' } }),
    obj({ kind: { const: 'never' } }),
    obj({ kind: { const: 'after' }, seconds: expiryChoice }),
    obj({ kind: { const: 'at' }, at: timestamp }),
  ],
};
/** An object whose members after the first `required` are optional. */
const objOptional = (properties: Record<string, Schema>, required: string[], description?: string): Schema => ({ ...obj(properties, description), required });
/** The largest value: VALUE_BYTES_MAX, 524,288 bytes (MP2-193 rule 1), as Base64url characters. */
const MAX_VALUE_CHARS = Math.ceil((524_288 * 4) / 3);
const base64url = (maxLength: number): Schema => ({ type: 'string', pattern: '^[A-Za-z0-9_-]*$', maxLength });
const historyKey = obj({ keyId: hash, credentialId: base64url(1366), epoch: { ...int(0, 64), description: 'The first epoch that names the key.' } });
const copyState: Schema = { enum: ['current', 'stale', 'unsupported', 'ahead'] };

const defs: Record<string, Schema> = {
  LocalPublication2: objOptional(
    {
      publicationId: hash,
      seed: hash,
      settingsRevision: revision,
      title: str(1, 160),
      description: str(0, 1024),
      branding: ref(`${P2}Branding`),
      frozenPublicationHash: nullable(hash),
      head: nullable(hash),
      rssEnabled: { type: 'boolean' },
      expiry: { ...expiryChoice, description: 'MP2-153, local until signed into the next head (a publish or publication.sign): how long entries last by default. Absent: they do not expire, and the signed record has no expiry member either.' },
    },
    ['publicationId', 'seed', 'settingsRevision', 'title', 'description', 'branding', 'frozenPublicationHash', 'head', 'rssEnabled'],
    'LocalPublication with the local, not yet signed MP2-153 setting. rssEnabled is kept for version 1 history and ignored by version 2.',
  ),
  LocalPublicationCreated: objOptional(
    {
      publicationId: hash,
      seed: hash,
      settingsRevision: revision,
      title: str(1, 160),
      description: str(0, 1024),
      branding: ref(`${P2}Branding`),
      frozenPublicationHash: nullable(hash),
      head: nullable(hash),
      rssEnabled: { type: 'boolean' },
      expiry: expiryChoice,
    },
    ['publicationId', 'seed', 'settingsRevision', 'title', 'description', 'branding', 'frozenPublicationHash', 'head', 'rssEnabled'],
    'What publication.create returns: the version 1 shape, plus expiry (MP2-153) only when one was set. Absent means forever, here and in publication.list and publication.update.',
  ),
  HashedRecord2: obj({ hash, record: { anyOf: [ref(`${P1}Record`), ref(`${P2}PublicationRecord2`), ref(`${P2}EditionRecord2`)] } }),
  PublicationSummary2: obj({
    publicationId: hash,
    title: str(1, 160),
    publication: { ...nullable(ref('#/$defs/LocalPublication2')), description: 'Null only for a log whose local settings are missing (a damaged restore). A publication taken from a value gets its settings with it.' },
    log: nullable(
      obj({
        headHash: hash,
        revision: int(1),
        size: int(0, 65536),
        signed: { type: 'boolean', description: 'Whether this browser holds the head’s proof by an identity key active in its key history (DESIGN 27.4, MP2-192). False: the entries are listed, link.export refuses head-unsigned, and publication.prepareSign makes the one ceremony that signs it, prepared before a share button is enabled. Not a reason for Save.' },
        provenSize: { ...nullable(int(0, 65536)), description: 'DESIGN 29.3: the size of the last head held here with a counting proof. Entries up to it are covered by a signature here; later ones are not. Null: no proven head counts, and nothing of the publication is covered (Studio marks it Not signed).' },
        needsSignature: { type: 'boolean', description: 'True while publication.prepareSign has work: no head proof covers the head, or the local settings differ from what it names (a rename).' },
        settingsWait: { type: 'boolean', description: 'True while the local settings differ from what the head names (a rename, an expiry default, or settings a merge kept here because the head taken did not carry them), or while an entry deleted here is not named by the head (DESIGN 29.6). publication.prepareSign, or Save, signs them at the next revision.' },
        origin: { enum: ['published', 'adopted', 'value'] },
        heldFrom: int(0, 65536),
        newestEditionId: nullable(hash),
        expired: { ...arr(int(1, 65536), 65536), description: 'Sequences of entries this browser dropped after they expired (MP2-156), ascending. Their rows stay so the tree derives; nothing of them is listed, counted or shared here.' },
        deleted: { ...arr(int(1, 65536), 65536), description: 'Sequences of entries the author deleted (edition.prepareDelete), ascending. Their rows stay so the tree derives.' },
      }),
    ),
  }),
  HeadPreparationResult: obj({
    preparationId: hash,
    headHash: hash,
    publicationId: hash,
    editionId: hash,
    sequence: int(1, 65536),
    revision: int(1),
    outputFormat,
    estimatedUrlCharacters: nullable(int(0)),
    estimatedCompressedBytes: int(0),
    canonicalLinkBytes: int(0),
    requiresInteraction: { const: true },
    state: { enum: ['ready', 'stale'] },
    preview: obj({ verification: { const: 'unsigned-preparation' }, head: ref(`${P2}Head`), records: arr(ref('#/$defs/HashedRecord2'), 9), selectedEditionId: hash }),
    diagnostics,
  }),
  HeadPrepared: {
    ...obj({
      preparationId: hash,
      headHash: hash,
      publicationId: hash,
      editionId: hash,
      sequence: int(1, 65536),
      revision: int(1),
      outputFormat,
      estimatedUrlCharacters: nullable(int(0)),
      estimatedCompressedBytes: int(0),
      canonicalLinkBytes: int(0),
      requiresInteraction: { const: true },
      state: { enum: ['ready', 'stale'] },
      preview: obj({ verification: { const: 'unsigned-preparation' }, head: ref(`${P2}Head`), records: arr(ref('#/$defs/HashedRecord2'), 9), selectedEditionId: hash }),
      diagnostics,
      ceremony: ref('#/$defs/HeadCeremony'),
    }),
    description: 'HeadPreparationResult plus its ceremony: one get() on the identity passkey this browser signs with signs the head and writes the whole value (DESIGN 27). A publication’s first publish needs nothing before it.',
  },
  HeadCeremony: objOptional(
    {
      ceremonyId: base64url(43),
      kind: { enum: ['publish', 'sign'] },
      publicationId: hash,
      credentialId: base64url(1366),
      challenge: base64url(64),
      input: obj({ purpose: { const: 'publication-head' }, commitmentHash: hash, keyId: hash, nonce: hash }),
      write: { ...nullable(base64url(MAX_VALUE_CHARS)), description: 'The whole value (format 6) for largeBlob.write in the same get(), or null when none is offered: the copy is ahead, the host offered 0 (MP2-193 rule 6), or not even the fixed part fits.' },
      deletes: { ...hash, description: 'Only on the ceremony edition.prepareDelete returns (MP2-216): the entry the signed head newly names as deleted. A caller that asks a person to approve shows it.' },
    },
    ['ceremonyId', 'kind', 'publicationId', 'credentialId', 'challenge', 'input', 'write'],
    'One prompt, prepared before the tap (DESIGN 24.12): get() with allowCredentials [credentialId] and this challenge, and largeBlob.write of write when it is set. An identity key signs one publication’s head. publish commits through edition.publish, sign through ceremony.commit. Held in the service until committed or replaced; a reload prepares again.',
  ),
  CloseCeremony: obj(
    {
      ceremonyId: base64url(43),
      kind: { const: 'close' },
      publicationId: hash,
      credentialId: base64url(1366),
      challenge: base64url(64),
      input: obj({ purpose: { const: 'publication-close' }, commitmentHash: { ...hash, description: "The publication's identity under the publisher's epoch 0 (MP2-212), not its publicationId." }, keyId: hash, nonce: hash }),
      write: { ...nullable(base64url(MAX_VALUE_CHARS)), description: 'The whole value (format 6) as it stands, the publication still in it, or null when none is offered.' },
    },
    'One prompt that deletes a published publication (MP2-196): get() with allowCredentials [credentialId] and this challenge, and largeBlob.write of write when it is set. An identity key signs a publication-close proof over the identity of the publication (MP2-212). Committed through ceremony.commit, which deletes the publication here. The value cannot hold the proof made in its own get(), so the close travels in the next write and the copy is stale until then.',
  ),
  SaveCeremony: obj(
    {
      ceremonyId: base64url(43),
      kind: { const: 'save' },
      publicationId: { type: 'null' },
      credentialId: base64url(1366),
      challenge: base64url(64),
      input: { type: 'null' },
      write: base64url(MAX_VALUE_CHARS),
    },
    'One prompt that writes the whole value to the identity passkey credentialId and signs nothing: get() with allowCredentials [credentialId], this random challenge and largeBlob.write. Committed through ceremony.commit with proof null.',
  ),
  Ceremony: { oneOf: [ref('#/$defs/HeadCeremony'), ref('#/$defs/CloseCeremony'), ref('#/$defs/SaveCeremony')] },
  WebAuthnProof3: {
    ...obj({
      profile: { const: 'webauthn-es256-v1' },
      purpose: { enum: ['authority', 'key-accept', 'snapshot', 'publication-head', 'publication-close'] },
      commitmentHash: hash,
      keyId: hash,
      nonce: hash,
      credentialId: { type: 'string', pattern: '^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-]{2}|[A-Za-z0-9_-]{3})?$', minLength: 2, maxLength: 1366 },
      clientDataJSON: { type: 'string', pattern: '^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-]{2}|[A-Za-z0-9_-]{3})?$', minLength: 2, maxLength: 5462 },
      authenticatorData: { type: 'string', pattern: '^[A-Za-z0-9_-]*$', minLength: 50, maxLength: 50 },
      signature: { type: 'string', pattern: '^[A-Za-z0-9_-]*$', minLength: 11, maxLength: 96 },
    }),
    description: 'WebAuthnProof2 with the purposes of MP2-190 and MP2-196: publication-head and publication-close added.',
  },
  CeremonyCommit: obj({
    projectId: localId,
    ceremonyId: base64url(43),
    proof: { ...nullable(ref('#/$defs/WebAuthnProof3')), description: 'The assertion of a sign or close ceremony; null for a save, which signs nothing.' },
    written: { anyOf: [{ type: 'boolean' }, { type: 'null' }], description: 'largeBlob.written from the same get(). For the passkey this browser signs with: true makes the copy current, false stale, null unsupported when a write was offered. A write to another passkey leaves the copy as it was.' },
  }),
  BlockedPreparation: obj({ state: { const: 'blocked' }, preparationId: { type: 'null' }, diagnostics }, 'The draft cannot be frozen; nothing is stored.'),
  Unsigned: obj(
    {
      whole: { type: 'boolean', description: 'Nothing of the publication is covered by a counting proof here: all of it is unsigned, and the lists are empty.' },
      entries: {
        ...arr(obj({ sequence: int(1, 65536), editionId: nullable(hash), title: nullable(str(0, 160)), createdAt: nullable(timestamp) }), 65536),
        description: 'Entries after the proven head, by sequence, with the edition id, title and date this browser holds of each (null when it holds none).',
      },
      settings: { ...arr({ enum: ['title', 'description', 'branding', 'expiry'] }, 4), description: 'Members of the head’s publication record that differ from the proven record’s.' },
      deleted: { ...arr(hash, 65536), description: 'Hashes of deleted entries the head names and the proven head does not.' },
    },
    'What a signature over the held head would cover that no proven head here covers (DESIGN 29.3 item 4, MP2-199).',
  ),
  HeadPublishResult: obj({
    preparationId: hash,
    headHash: hash,
    publicationId: hash,
    editionId: hash,
    sequence: int(1, 65536),
    outputFormat,
    url: nullable(str(1, 32768)),
    linkBytes: base64url(2796203),
    compressedByteLength: int(0),
    urlCharacters: nullable(int(0)),
    projectRevision: revision,
    receiptId: localId,
  }),
  AdoptedPublication: obj({
    publicationId: hash,
    outcome: { enum: ['adopted', 'same', 'extends', 'older', 'conflict', 'unverified'] },
    stored: { type: 'boolean' },
    size: int(0, 65536),
    held: int(0, 65536),
    mayNotBeNewest: { type: 'boolean' },
    reason: nullable(str(1, 2048)),
  }),
  MergedFork: obj(
    {
      publicationId: hash,
      title: str(1, 160),
      kept: { enum: ['this-browser', 'other-browser'] },
      forkPoint: int(0, 65536),
      republished: arr(obj({ from: int(1, 65536), to: int(1, 65536), editionId: hash }), 65536),
    },
    'MP2-126 rule 2: both browsers appended to one publication. The head with the higher revision is kept, and at equal revisions the one with the lower raw head hash; this-browser: the other browser republishes there; other-browser: this browser republished its editions after forkPoint on top (from: old sequence, to: new).',
  ),
  PublicationMergeResult: obj(
    {
      outcome: { enum: ['nothing-new', 'merged', 'refused'] },
      reason: { enum: ['closed', null] },
      changed: { type: 'boolean' },
      forks: arr(ref('#/$defs/MergedFork'), 1),
      needs: { type: 'boolean', description: 'The remote head cannot be related to the one held: open the publication’s newest link.' },
      deleted: { ...int(0, 65536), description: 'Entries dropped here because the remote lists them as deleted.' },
      resign: { type: 'boolean', description: 'The head taken does not carry the settings this browser’s head had signed. They are kept here and wait for publication.prepareSign.' },
      projectRevision: revision,
    },
    'MP2-126 for one publication, as a link brought it. closed: the author deleted it here, and it stays deleted.',
  ),
  AdoptionData: obj({ publications: arr(ref('#/$defs/AdoptedPublication'), 64), merge: ref('#/$defs/PublicationMergeResult'), projectRevision: revision }),
  AuthorityCertificate2: {
    description: 'AuthorityCertificate whose epoch-0 approvals may be empty (DESIGN 24.12): Studio’s gate founds the publisher with one prompt, the create(). Every later epoch keeps one to nine approvals.',
    type: 'object',
    additionalProperties: false,
    required: ['body', 'approvals'],
    properties: { body: ref(`${P1}Authority`), approvals: { type: 'array', items: ref(`${P1}WebAuthnProof`), minItems: 0, maxItems: 9 } },
    if: { properties: { body: { properties: { epoch: { const: 0 } } } } },
    else: { properties: { approvals: { minItems: 1 } } },
  },
};

type Op = { name: string; meta: Schema; params: Schema; data: Schema };
const local = { surfaces: ['studio'], requiresUserGesture: false, requiresPasskey: false, interactionRequirement: 'none' };
const commits = { surfaces: ['studio', 'cli'], persistentMutation: true, requiresUserGesture: false, requiresPasskey: true, interactionRequirement: 'signer-policy' };
const pure = { surfaces: ['studio', 'reader', 'cli'], persistentMutation: false, requiresUserGesture: false, requiresPasskey: false, interactionRequirement: 'none' };
const preparation = obj({ projectId: localId, preparationId: hash });
const publicationData = obj({ publication: ref('#/$defs/PublicationSummary2'), projectRevision: revision });

/** The answer of a prepare in place of a ceremony: what it would sign unsigned, and the head hash that accepts it. */
const unsignedFields = { unsigned: ref('#/$defs/Unsigned'), accept: { ...hash, description: 'The hash of the unproven head. Prepare again with acceptUnsigned equal to it, once the person has been shown unsigned, to get the ceremony.' } } as const;
const acceptUnsigned: Schema = { ...hash, description: 'The accept a prepare returned: the caller showed that unsigned input and the person accepted it. One that no longer names the held head is STALE_PREPARATION unsigned-moved.' };
const unsignedArm = obj({ ceremony: { type: 'null' }, ...unsignedFields }, 'No ceremony is held: the head it would sign covers unsigned input (DESIGN 29.3 item 4).');

const OPS: Op[] = [
  {
    name: 'edition.prepare',
    meta: { ...local, persistentMutation: false },
    params: objOptional({ projectId: localId, draftId: localId, expectedRevision: revision, includeSource: { type: 'boolean' }, outputFormat, expires, acceptUnsigned }, ['projectId', 'draftId', 'expectedRevision', 'includeSource', 'outputFormat']),
    data: {
      oneOf: [
        ref('#/$defs/HeadPrepared'),
        ref('#/$defs/BlockedPreparation'),
        obj({ state: { const: 'unsigned' }, preparationId: { type: 'null' }, diagnostics, ...unsignedFields }, 'The next head would also sign what no proven head here covers: nothing is frozen and no ceremony is held (DESIGN 29.3 item 4).'),
      ],
    },
  },
  { name: 'preparation.read', meta: { ...local, persistentMutation: false }, params: preparation, data: ref('#/$defs/HeadPreparationResult') },
  { name: 'edition.discardPreparation', meta: { ...local, persistentMutation: true }, params: preparation, data: ref(`${V1}edition_discardPreparation_Data`) },
  {
    name: 'edition.publish',
    meta: commits,
    params: { ...obj({ projectId: localId, preparationId: hash, ceremonyId: base64url(43), proof: ref('#/$defs/WebAuthnProof3'), written: { anyOf: [{ type: 'boolean' }, { type: 'null' }] } }), description: 'The proof of the ceremony edition.prepare returned. STALE_PREPARATION when the ceremony no longer matches the stored state (identity-moved, head-changed, ceremony-not-found): prepare again. INVALID_PROOF proof-mismatch when the proof answers another challenge.' },
    data: ref('#/$defs/HeadPublishResult'),
  },
  {
    name: 'edition.prepareDelete',
    meta: { ...local, persistentMutation: false },
    params: objOptional({ projectId: localId, publicationId: hash, editionId: hash, acceptUnsigned }, ['projectId', 'publicationId', 'editionId']),
    data: { oneOf: [obj({ ceremony: nullable(ref('#/$defs/HeadCeremony')) }), unsignedArm], description: 'The ceremony that deletes a published entry with one signature (MP2-216): the identity key this browser signs with signs the next head, which names the entry as deleted, and writes the whole value without the entry\'s content. ceremony.commit stores the head and drops the entry here in one transaction; until then nothing is deleted. Null for an entry no signature here covers: edition.delete drops it with no prompt (DESIGN 29.3 item 6). INVALID_ARGUMENT edition-deleted for one already deleted. When that head covers unsigned input the caller has not accepted: no ceremony, and unsigned with accept (DESIGN 29.3 item 4).' },
  },
  {
    name: 'edition.delete',
    meta: { ...local, persistentMutation: true },
    params: { ...obj({ projectId: localId, publicationId: hash, editionId: hash }), description: 'No prompt, and only for an entry no signature here covers (DESIGN 29.3 item 6): it is dropped with every entry after it, the head falls back toward the proven one, and the copy becomes stale. An entry a signature here covers is refused with INVALID_ARGUMENT delete-needs-signature: edition.prepareDelete and ceremony.commit delete it (MP2-216).' },
    data: obj({ projectRevision: revision }),
  },
  {
    name: 'publication.create',
    meta: { ...local, persistentMutation: true },
    params: objOptional(
      {
        projectId: localId,
        expectedRevision: revision,
        publisherId: hash,
        title: str(1, 160),
        description: str(0, 1024),
        branding: nullable(ref(`${P2}Branding`)),
        rssEnabled: { type: 'boolean', default: false },
        expiry: { ...expiry, description: 'MP2-153: how long entries last by default. Absent or null: forever.' },
      },
      ['projectId', 'expectedRevision', 'publisherId', 'title', 'description', 'branding'],
      'As version 1, plus expiry. Local: its first publish signs its first head and writes the value, with nothing before it.',
    ),
    data: obj({ publication: ref('#/$defs/LocalPublicationCreated'), projectRevision: revision }),
  },
  {
    name: 'publication.update',
    meta: { ...local, persistentMutation: true },
    params: objOptional(
      {
        projectId: localId,
        publicationId: hash,
        expectedRevision: revision,
        title: str(1, 160),
        description: str(0, 1024),
        branding: ref(`${P2}Branding`),
        expiry: { ...expiry, description: 'MP2-153, local until signed into the next head, like a rename. Absent: the stored default stays. null: forever. A choice: entries made from now on last that long.' },
      },
      ['projectId', 'publicationId', 'expectedRevision', 'title', 'description', 'branding'],
    ),
    data: publicationData,
  },
  {
    name: 'publication.list',
    meta: { ...local, persistentMutation: false },
    params: ref(`${V1}publication_list_Params`),
    data: obj({ items: arr(ref('#/$defs/PublicationSummary2'), 50), projectRevision: revision, nextCursor: nullable(str(0, 4096)) }),
  },
  { name: 'publication.adopt', meta: { ...local, persistentMutation: true }, params: obj({ projectId: localId, input: ref(`${V1}ShareInput`) }), data: ref('#/$defs/AdoptionData') },
  {
    name: 'publication.delete',
    meta: { ...local, persistentMutation: true },
    params: { ...obj({ projectId: localId, publicationId: hash }), description: 'A publication never published leaves this browser with no prompt: it was in no value, so nothing is closed. A published one is refused with INVALID_ARGUMENT close-needs-signature: publication.prepareClose and ceremony.commit delete it (MP2-196). One with no proven head here is unsigned input: removed with no prompt and nothing closed, and the copy becomes stale (DESIGN 29.3 item 6).' },
    data: obj({ projectRevision: revision }),
  },
  {
    name: 'publication.prepareClose',
    meta: { ...local, persistentMutation: false },
    params: obj({ projectId: localId, publicationId: hash }),
    data: { ...obj({ ceremony: nullable(ref('#/$defs/CloseCeremony')) }), description: 'The ceremony that deletes a published publication with one signature (MP2-196). Null for a publication never published, or one with no proven head here (DESIGN 29.3 item 6): publication.delete removes it with no prompt.' },
  },
  {
    name: 'publication.prepareSign',
    meta: { ...local, persistentMutation: false },
    params: objOptional({ projectId: localId, publicationId: hash, acceptUnsigned }, ['projectId', 'publicationId']),
    data: { oneOf: [obj({ ceremony: nullable(ref('#/$defs/HeadCeremony')) }), unsignedArm], description: 'Null when nothing waits. Otherwise the identity key this browser signs with signs the same tree at revision + 1 (a head without its proof here, MP2-192) or a head over the current settings (a rename), and writes the whole value. When that head covers unsigned input the caller has not accepted: no ceremony, and unsigned with accept (DESIGN 29.3 item 4).' },
  },
  {
    name: 'ceremony.commit',
    meta: commits,
    params: { ...ref('#/$defs/CeremonyCommit'), description: 'A sign, close or save ceremony (a publish commits through edition.publish). STALE_PREPARATION identity-moved, authority-changed or head-changed when what it was built on moved: prepare again.' },
    data: obj({
      kind: { enum: ['sign', 'close', 'save'] },
      publicationId: nullable(hash),
      projectRevision: revision,
      passkey: { ...copyState, description: 'The copy state after this commit.' },
      publication: { ...nullable(ref('#/$defs/PublicationSummary2')), description: 'The publication signed; null after a close or a save.' },
    }),
  },
  {
    name: 'value.merge',
    meta: { ...local, persistentMutation: true },
    params: objOptional(
      {
        projectId: localId,
        bytes: { ...nullable(base64url(MAX_VALUE_CHARS)), description: 'The identity passkey’s large blob (format 6). Null: read but not handed over; the copy is ahead.' },
        heldValue: { type: 'boolean', description: 'The host has seen this passkey hold a value, or has written one to it (29.9). Then no bytes is unreadable, not empty.' },
      },
      ['projectId', 'bytes'],
    ),
    data: obj(
      {
        outcome: { enum: ['nothing-new', 'merged', 'refused'] },
        reason: { enum: ['another-publisher', 'unreadable', 'newer-format', null], description: 'MP2-202, with outcome refused and the copy ahead: newer-format (a first byte of 7 to 31); unreadable (a first byte of 6 that does not unpack, any other first byte, bytes null, or no bytes when heldValue); another-publisher.' },
        added: int(0, 65536),
        changed: int(0, 65536),
        closed: int(0, 65536),
        deleted: int(0, 65536),
        forks: arr(ref('#/$defs/MergedFork'), 65536),
        needs: { ...arr(hash, 65536), description: 'Publications whose value entry could not be taken (an unrelated head or a damaged entry): Needs its newest link.' },
        resign: { ...arr(hash, 65536), description: 'Publications whose settings signed here are not in the head taken (another browser signed without reading them). They are kept here, and publication.prepareSign signs them at the next revision.' },
        keyHistory: {
          enum: ['same', 'older', 'taken', 'retires-this-key', 'diverged'],
          description: '29.5: same; older (this browser’s is longer: the copy is stale); taken (a longer history whose last epoch keeps the key this browser signs with active, now this browser’s); retires-this-key (a longer one that does not keep it: not taken, the copy is ahead); diverged (not taken, the copy is ahead). A re-dated bare epoch 0 with nothing after it counts as this browser’s own (older).',
        },
        histories: {
          ...nullable(obj({ here: arr(historyKey, 64), passkey: arr(historyKey, 64) })),
          description: 'When keyHistory is diverged: the keys active in the last epoch of this browser’s history and of the passkey’s, for the person to choose (value.overwrite keeps this browser’s). Else null.',
        },
        passkey: copyState,
        projectRevision: revision,
      },
      'MP2-194: a union by publicationId. A close whose publication-close proof verifies under this browser’s key history removes the publication here for ever, and one whose proof fails is dropped (MP2-196); each publication merges by MP2-126 with its head proof verified first (one by a key not active in the key history is dropped); a publication the value does not list stays. passkey: ahead when anything could not be taken; stale exactly when this browser holds a publication, a newer head, a deleted entry, a closed id or a key history the value lacks; else current. Entries the newest-first fit left out and head proofs do not count.',
    ),
  },
  {
    name: 'value.prepareSave',
    meta: { ...local, persistentMutation: false },
    params: { ...objOptional({ projectId: localId, credentialId: base64url(1366), acceptUnsigned }, ['projectId']), description: 'Save: one get() that writes the whole value to an active identity passkey, the one this browser signs with when credentialId is absent. For that passkey a waiting rename is signed in the same prompt.' },
    data: { oneOf: [obj({ ceremony: nullable(ref('#/$defs/Ceremony')) }), unsignedArm], description: 'For the passkey this browser signs with: a close ceremony when a close made here waits because its key is no longer active (29.4: it signs that close again, the first by publicationId), else a sign ceremony when a rename waits, else a save. Null when no write is offered: the host offered 0 (MP2-193 rule 6), not even the fixed part fits, or the copy is ahead. When the sign it would make covers unsigned input the caller has not accepted: no ceremony, and unsigned with accept (DESIGN 29.3 item 4).' },
  },
  {
    name: 'identity.read',
    meta: { ...local, persistentMutation: false },
    params: obj({ projectId: localId }),
    data: obj({
      passkey: copyState,
      unread: { enum: ['newer-format', 'unreadable', 'another-publisher', 'diverged', 'retires-this-key', 'unrelated', null], description: 'Why the copy is ahead; null whenever it is not.' },
      publications: int(0, 65536),
      unsigned: { ...arr(hash, 65536), description: 'Publications whose head lacks its proof here (MP2-192).' },
    }),
  },
  {
    name: 'value.overwrite',
    meta: { ...local, persistentMutation: true },
    params: obj({ projectId: localId }),
    data: { ...obj({ passkey: copyState, projectRevision: revision }), description: 'The person chose to replace what the passkey holds (MP2-202): an ahead copy becomes stale, so the next write replaces it. Nothing in any other state.' },
  },
  {
    name: 'publisher.read',
    meta: { ...local, persistentMutation: false },
    params: ref(`${V1}publisher_read_Params`),
    data: obj({ publisher: nullable(ref(`${L1}LocalPublisher`)), selectedAuthorityChain: arr(ref('#/$defs/AuthorityCertificate2'), 33), projectRevision: revision }, 'As version 1, with an epoch-0 certificate that may carry no approval.'),
  },
  ...(['addCredential', 'retireCredential'] as const).map((op) => ({
    name: `publisher.${op}`,
    meta: { surfaces: ['studio'], persistentMutation: true, requiresUserGesture: false, requiresPasskey: true, interactionRequirement: 'signer-policy' },
    params: ref(`${V1}publisher_${op}_Params`),
    data: obj(
      { publisherId: hash, authorityHash: hash, epoch: int(0, 32), projectRevision: revision, authorityChain: { ...arr(ref('#/$defs/AuthorityCertificate2'), 33), minItems: 1 } },
      'As version 1, with an epoch-0 certificate that may carry no approval. The epoch-1 transition still carries the founding key’s authority approval and the new key’s acceptance.',
    ),
  })),
  {
    name: 'link.export',
    meta: { ...local, persistentMutation: false },
    params: obj({ projectId: localId, publicationId: hash, editionId: hash, outputFormat }),
    data: obj({
      headHash: hash,
      publicationId: hash,
      editionId: hash,
      sequence: int(1, 65536),
      size: int(1, 65536),
      outputFormat,
      url: nullable(str(1, 32768)),
      bytes: base64url(2796203),
      digest: hash,
      byteLength: int(0),
      urlCharacters: nullable(int(0)),
    }),
  },
  {
    name: 'link.inspect',
    meta: pure,
    params: obj({ input: ref(`${V1}ShareInput`) }),
    data: obj({
      valid: { type: 'boolean' },
      publisherId: nullable(hash),
      publicationId: nullable(hash),
      headHash: nullable(hash),
      size: nullable(int(0, 65536)),
      sequence: nullable(int(1, 65536)),
      editionId: nullable(hash),
      publicationTitle: nullable(str(1, 160)),
      editionTitle: nullable(str(0, 160)),
      expiresAt: { ...nullable(timestamp), description: 'The entry’s signed expiry (MP2-153), null when it has none. Also set for an entry that has expired, whose one diagnostic is EXPIRED.' },
      stages: obj({ structure: { enum: ['passed', 'failed'] }, contentPolicy: { enum: ['passed', 'failed', 'not_run'] } }),
      diagnostics,
    }),
  },
];

const UUID = { type: 'string', pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' };
for (const op of OPS) {
  const id = op.name.replace('.', '_');
  const head = { apiVersion: { const: 1 }, operation: { const: op.name }, requestId: UUID };
  defs[`${id}_Params`] = op.params;
  defs[`${id}_Data`] = op.data;
  defs[`${id}_Request`] = obj({ ...head, params: ref(`#/$defs/${id}_Params`) });
  defs[`${id}_Response`] = { oneOf: [obj({ ...head, ok: { const: true }, data: ref(`#/$defs/${id}_Data`) }), obj({ ...head, ok: { const: false }, error: ref(`${V1}Error`) })] };
}

const schema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: ID,
  title: 'Manifest local API, version 2 overlay',
  description:
    'Operations whose shape changes, or which exist, when the author service runs with Host.format 2 (factory/protocol-v2/DESIGN.md). Each replaces the spec/schemas/api.schema.json definition of its name; everything else is the spec unchanged. Generated by packages/core/test/v2/write-api-schema.ts.',
  $defs: defs,
};
const operations = {
  apiVersion: 1,
  description: 'Version 2 overlay of spec/operations.json: these entries replace the spec entry of the same name, or add one, for a format 2 service. Generated by packages/core/test/v2/write-api-schema.ts.',
  operations: OPS.map(({ name, meta }) => {
    const id = name.replace('.', '_');
    return { name, requestSchema: `${ID}#/$defs/${id}_Request`, responseSchema: `${ID}#/$defs/${id}_Response`, ...meta };
  }),
};
writeFileSync(join(FACTORY, 'api.schema.json'), `${JSON.stringify(schema, null, 2)}\n`);
writeFileSync(join(FACTORY, 'operations.json'), `${JSON.stringify(operations, null, 2)}\n`);
console.log(`wrote ${OPS.length} version 2 operations to ${FACTORY}`);
