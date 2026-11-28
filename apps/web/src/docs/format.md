---
title: Link format
description: How a link and a .manifest file are encoded, what a page checks, the records a link holds, passkey proofs, and the HTML an issue may use.
path: /docs/format
---

This page uses the protocol's names. An `edition` record holds one issue. A head is the signed state of a publication. A proof is a recorded passkey signature.

## How a page checks a link

A publication's page shows nothing from a link until every check passes. The checks run in the reader's browser and use no network. `manifest verify` runs the same checks.

1. **Unpack.** Read the text after `#`, or the file. Input that is cut, damaged or over a limit stops here.
2. **Match the schema.** An unknown member or version is refused.
3. **Recompute the hashes.** Each record is named by a hash of its own content, so no record can be swapped.
4. **Follow the key history.** Start from the publisher's founding key and check each later change. The result is the keys that may sign now.
5. **Check the proof.** One of those keys must have signed the head, with a passkey signature made at `studio.manifest.page`. See [Passkey proofs](#passkey-proofs).
6. **Tie the edition to the head.** The head's tree must hold this edition at this sequence.
7. **Check the content.** See [Content policy](#content-policy).
8. **Check the expiry.** After `expiresAt`, the page shows only the date.

A failed check gives an [error code](/docs/errors) and nothing from the issue.

The checks do not show who holds a key, whether an issue is the newest, or whether its content is true. See [What a signature proves](/docs/signatures).

## Link

```text
https://manifest.page/read#v=2&p=<pack>
```

- The fragment has exactly `v` then `p`, each once. A reader rejects any other parameter.
- `<pack>` is unpadded Base64url of the pack bytes.

## Pack

- The pack is one format byte, 4, then a raw DEFLATE stream (RFC 1951) with a fixed 4,094-byte preset dictionary.
- The stream holds one CBOR item in the deterministic encoding of RFC 8949 section 4.2.1. Each link has exactly one valid encoding.
- Members that the rest of the link determines, such as hashes, are left out of the pack and rebuilt.
- Unpacking gives the canonical JSON of the link.

## File

A `.manifest` file holds the same pack bytes with no URL and no Base64url. A file can hold an issue too large for a link. See [Limits](/docs/limits).

## Members of a link

The unpacked link is one JSON object. A reader refuses any other member.

- `authorization`: the passkey proof over the head. See [Passkey proofs](#passkey-proofs).
- `authorityChain`: the key history, from epoch zero.
- `head`: the signed state of the publication.
- `records`: the records, sorted by raw record hash. They are the publisher, the head's publication record, the edition, the edition's own publication record when it differs, the document, its assets and the optional source. See [Records](#records).
- `path`: the inclusion path of the edition in the head's tree.

A link holds one edition and nothing about the publication's other issues.

## Older links

A link whose fragment starts `#p=`, and a `.manifest` file that is a gzip file, are in an older format. The reader does not open them. It says "This link uses an older format" and shows nothing of the issue. Ask the publisher for a new link.

## Records

- **Publisher** holds `publisherId`, the founding key and `createdAt`. A key is ES256 on P-256, with `x` and `y` of 32 bytes each, its `keyId` and its passkey `credentialId`.
- **Authority** holds the active keys of one epoch, 1 to 8 of them, sorted by `keyId`. Epoch zero names the publisher record and holds only the founding key. Each later epoch names the one before it. The key history is the list of these records with the proofs that approved them.
- **Publication** has `v` equal to 2. It holds a random 32-byte `seed`, a `revision`, the `previous` revision's hash, a title of 1 to 160 characters, a description of up to 1,024 characters, and the branding. See [Branding](#branding).
- **Edition** is one issue. It holds its `sequence`, the `previous` edition's record hash, a title, `createdAt`, and the hashes of its publication record, document, assets and optional source. `previous` is `null` for the first edition.
- **Document** holds the issue's HTML, up to 262,144 bytes, under the content policy `manifest-html/1`. See [Content policy](#content-policy).
- **Source** holds the Markdown, in the dialect `manifest-markdown/1`, when the author chose to include it.
- **Asset** holds one PNG, JPEG or WebP image with its width, height and byte length. An edition lists at most 3.
- **Head** holds `publisherId`, `publicationId`, the `publicationHash` of the current publication record, a `revision`, the `size` (the number of editions), the `root` of the edition tree, and `createdAt`.

A field with no value is `null`, except `expiresAt`, `expiry` and `externalImages`, which are left out when unset.

An edition is never edited. New writing is a new edition. A head's `size` and `revision` only grow.

## Branding

The branding is a publication's look. It has exactly 6 members.

| Member | Values |
| --- | --- |
| `version` | `1` |
| `palette` | The ground. One of `paper`, `night`, `newsprint`, `wheat`, `sage`, `mist`, `clay`, `dusk`, `deep`, `ember`, or the ground's own color as `#RRGGBB` |
| `typeface` | `serif`, `sans`, `mono`, `display`, `book` or `gazette` |
| `layout` | `column`, `folio`, `broadsheet`, `margin`, `cover`, `chapbook`, `card` or `letter` |
| `accent` | Any color as `#RRGGBB` |
| `publisherMark` | `true` or `false`: whether the page shows the publication's mark |

A color is `#` and 6 uppercase hex digits. Any other value is refused.

Only these values are signed. A reader works out the rest: the text colors for a ground, the ground for light or dark, and a shade of the accent that reads on it. A page shows a signed ground color exactly as signed.

## Image treatments

An asset with `v` equal to 2 has a `treatment` that says how the reader draws it:

- `dots`: a gray tone map, at most 384 pixels on its longer side. Drawn as 45 degree dots at display size.
- `dither`: a PNG or WebP bitmap, with a `method` and 2 or 4 `tones`. Drawn pixel for pixel.
- `duotone`: an image. Drawn in two tones.
- `photo`: an image. Drawn as it is.

Dots, dithers and duotone use the publication's accent on its ground. Where the accent's contrast is under 3:1, the page draws the same hue at 4.5:1.

## External images

An asset's `external` member is `null`, or an image on another site: its `https` address of up to 2,048 characters, the SHA-256 of its bytes, its type, size and byte length. The asset's own data is then a `dots` placeholder of at most 128 pixels.

A reader fetches the image when the person selects it, or on opening when the publication record has `externalImages: "open"`. It draws the image only when the hash matches.

## Expiry

An edition may hold `expiresAt`, a time after its `createdAt`. A publication may hold `expiry`, the default Studio offers: 86,400, 604,800, 2,592,000 or 31,536,000 seconds.

- 5 minutes after `expiresAt`, a reader shows only the date the issue expired.
- 24 hours after `expiresAt`, by its own clock, each device drops the issue's content and keeps its hash.

`expiresAt` is part of the signed edition. A link with it changed or removed does not verify.

## Identifiers and hashes

Each identifier is the SHA-256 digest of a domain string, one NUL byte, and the canonical JSON of its input, written as Base64url. A digest is 32 bytes, or 43 characters. Every comparison uses the full digest. A shortened fingerprint is for display only.

- `keyId`: `manifest:key:1` and the public key.
- `publisherId`: `manifest:publisher:1` and the founding public key. The fingerprint a reader sees is this value.
- `publicationId`: `manifest:publication:1`, with `publisherId` and `seed`.
- Record hash: `manifest:record:1` and the complete record.
- Head hash: `manifest:head:2` and the complete head.
- Passkey challenge: `manifest:webauthn:1`, with `purpose`, `commitmentHash`, `keyId` and `nonce`.

Hashes cover canonical JSON, never the packed bytes. A signature is not part of any hash it signs.

## Encoding

- Canonical JSON is UTF-8 serialized with the JSON Canonicalization Scheme of RFC 8785.
- A reader rejects duplicate member names, malformed UTF-8, unpaired surrogates, unknown members and unknown versions.
- Numbers are whole numbers from 0 to 9,007,199,254,740,991. A reader rejects fractions, negative numbers and exponents, including inside the passkey's client data.
- Binary values are unpadded Base64url, the URL-safe alphabet of RFC 4648. A reader rejects padding, whitespace, other alphabets and nonzero trailing bits.
- Timestamps have the form `YYYY-MM-DDTHH:mm:ss.SSSZ` in UTC and name a real date and second. They are the publisher's claim.
- Strings keep their exact code points. Nothing normalizes them.

## Edition tree

The tree is built as in RFC 9162 section 2.1.

- Each leaf is SHA-256 of the byte `0x00` followed by a 32-byte hash.
- Each inner node is SHA-256 of the byte `0x01` followed by its left and right children.
- An empty tree's root is SHA-256 of nothing.

A publication's tree has one leaf per edition, in order: leaf i is the record hash of the edition with sequence i + 1. It holds at most 65,536 editions.

An inclusion path holds at most 16 sibling hashes and must use all of them. The tree size comes from the signed head, never from the path.

## Passkey proofs

A proof records one WebAuthn assertion.

### Members

A proof holds:

- `profile`, equal to `webauthn-es256-v1`,
- a `purpose`,
- the `commitmentHash` it signs,
- the `keyId`,
- a 32-byte random `nonce`,
- the `credentialId`,
- the exact `clientDataJSON`, `authenticatorData` and `signature` bytes.

### Purposes

- `publication-head` signs a digest of the head, for a publish or a settings change. A link carries it. The digest covers every field of the head and the first record of the key history.
- `authority` signs a key history change, and `key-accept` signs a new key accepting its place. A link's key history carries them.
- `publication-close` signs a digest of the `publicationId`, the `publisherId` and the first record of the key history, to delete a publication. The passkey's stored copy and a backup carry it. A link never does.
- `snapshot` signs a snapshot of the older format.

The key of a `publication-head` proof must be active in the last record of the link's key history.

### Verification

A verifier accepts a proof only when all of these hold:

1. The purpose, commitment hash, nonce and key match what the verifier expects.
2. The client data has `type` equal to `webauthn.get` and `origin` equal to `https://studio.manifest.page`, with no cross-origin flag.
3. The challenge equals the recomputed passkey challenge. See [Identifiers and hashes](#identifiers-and-hashes).
4. The authenticator data is exactly 37 bytes, and its RP ID hash is SHA-256 of `studio.manifest.page`.
5. The user presence and user verification flags are set. The attested data, extension and reserved flags are not. The backup state flag is set only with the backup eligible flag.
6. The credential ID equals the one the key history gives that key.
7. The ES256 signature, in strict DER, verifies over the authenticator data followed by SHA-256 of the client data.

The signature counter is kept but not checked.

### What a valid proof shows

A valid proof shows that the holder of that key signed the head. A software key that writes the same bytes passes the same checks.

## Content policy

An issue's HTML is the document record's content, under the policy `manifest-html/1`. A reader checks it before it shows anything.

### Elements

- Headings: `h1` to `h6`
- Text blocks: `p`, `blockquote`, `pre`
- Lists: `ol`, `ul`, `li`
- Inline text: `strong`, `em`, `code`, `a`, `br`
- A rule: `hr`
- An image: `img`

### Attributes

- `a` may have `href` and `title`. The `href` is an `https`, `http` or `mailto` address, or an anchor in the issue.
- `img` has `data-asset`, naming one of the edition's assets, and `alt`.
- `code` may have `data-language`.
- Headings may have an `id` that starts with `zine-`.
- `ol` may have `start`.

### Images

The images an issue shows must be exactly its listed assets. The HTML never names a remote image. Only a signed external asset does. See [External images](#external-images).

### What fails

Scripts, styles, forms, frames, SVG, video, audio, comments and every other element or attribute fail with `CONTENT_POLICY_VIOLATION`, even under a valid signature.
