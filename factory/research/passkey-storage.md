# Study: can the passkey carry the author's pointer

Researched 2026-11-21 from the WebAuthn and CTAP specifications, Apple, Chrome, Firefox and Yubico documentation, MDN's compatibility data, and vendor tests. Labels: documented (a fetched primary source says it), inferred, unconfirmed.

## Findings

1. **largeBlob stores opaque bytes with a passkey.** It is written or read only during a sign-in call, one or the other, never both. A write needs exactly one allowed credential (documented, WebAuthn Level 2 section 10.5).
2. **One prompt can sign and write.** The write runs after a successful assertion over the site's challenge. The blob cannot contain that same ceremony's signature. If the write fails, the signature is still valid and the blob is stale (documented and inferred).
3. **Size.** The only documented floor is 1,024 bytes for a security key's whole array, about 960 usable. Apple and Google state no limit for synced passkeys (unconfirmed).
4. **Support is fixed when the passkey is created.** A passkey made without it can never gain it (documented, Apple).
5. **Safari conflicts.** Apple's Safari 17 release notes and Apple staff say largeBlob shipped in iOS 17 and Safari 17. MDN's data marks reading and writing in Safari as unsupported. No source shows a blob written on one Apple device and read on another. A device test decides this.
6. **Chrome 113 and later supports it** (documented). A vendor test in August 2026 saw Google Password Manager and iCloud Keychain in Chrome store and return a blob; Windows Hello, 1Password, Bitwarden, Dashlane and Proton Pass declined it (unconfirmed).
7. **No compare-and-swap.** Two devices writing means the last writer wins, and a whole value can be lost. No source documents how a synced blob resolves conflicts.
8. **Moving a passkey between providers may drop the blob.** The credential exchange format has a field for it but does not require importers to keep it. It does require them to keep the PRF secret.
9. **The user handle** (64 bytes, fixed at creation, returned at sign-in) can carry a fixed identifier, not a changing head. Names are never returned to the site.
10. **PRF** gives a stable 32-byte secret per passkey and has broader support. It stores nothing, so it cannot bring heads to a new browser. It can derive keys or identifiers, or decrypt something the author carries.

Also: a second browser that uses a different passkey provider holds a different passkey. No blob crosses that gap.

## How the platform already packs it

On a security key each entry is DEFLATE-compressed, then encrypted with a key bound to the credential, framed in CBOR with a checksum over the array. So we hand over compact binary and add no compression of our own.

## Sizes for our value

Per publication, in binary: about 250 bytes when the tree's right edge is short, about 700 at the worst case of 16 hashes. The root need not be stored: it is derivable from the right edge. Under about 960 bytes that is one publication at worst and about three small ones. The limit on synced passkeys is unknown and may be larger.

## Assessment

The passkey's blob cannot be the record of truth: unknown size, no conflict handling, support fixed at creation, declined by most third-party managers, contradicted for Safari. It can be a best-effort pointer that follows the passkey, beside links, files and backups, which always work.

What decides it for the owner's devices is a test: create a passkey in Mac Safari with largeBlob, write values of growing size, read them back, then read on the iPhone.

## Prior art for packing

- **CTAP's own large-blob array**: DEFLATE, AES-GCM, CBOR, truncated SHA-256.
- **EU Digital COVID Certificate**: CBOR, a COSE signature, zlib, Base45 with a version prefix, for QR codes. A deployed, audited example of signed data in a tight text carrier with small decoders.
- **Compression Dictionary Transport (RFC 9842)**: names a shared dictionary by its hash inside the payload. A Brotli decoder in page script is large.
- **itty.bitty**: documents in link fragments; publishes carrier limits (QR 2,953 bytes, iMessage 4,000, Android 8,192).
- **lz-string**: changed its encoding between versions; the lesson is to version the codec inside the payload.
- **libfido2 and Yubico**: raw blobs per credential, about 960 bytes usable.

Sources are listed in the session's research report; the main ones: https://www.w3.org/TR/webauthn-2/ , https://fidoalliance.org/specs/fido-v2.2-rd-20241003/fido-client-to-authenticator-protocol-v2.2-rd-20241003.html , https://developer.apple.com/forums/thread/730133 , https://raw.githubusercontent.com/mdn/browser-compat-data/main/api/CredentialsContainer.json , https://www.corbado.com/blog/webauthn-l3-credential-manager-support.md , https://github.com/ehn-dcc-development/eu-dcc-hcert-spec/blob/main/hcert_spec.md , https://www.rfc-editor.org/rfc/rfc9842.html .
