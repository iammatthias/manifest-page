---
title: Limits
description: Every size and count limit of the format.
path: /docs/limits
---

A reader rejects input over any of these limits with `SIZE_LIMIT`, `INVALID_ASSET` or `PROCESSING_LIMIT`. See [Error codes](/docs/errors).

## Links and files

- Complete link: 32,768 characters
- Link size warning: 8,192 characters
- Packed bytes in a link: 24,000 bytes
- Unpacked link: 1,048,576 bytes
- `.manifest` file: 2,097,152 bytes packed
- Unpacked file: 8,388,608 bytes
- Records in a link: 9
- JSON nesting: 32 levels
- Time to check one link: 10,000 milliseconds

## Publications and keys

- Issues in a publication: 65,536
- Hashes in an inclusion path: 16
- Key history changes: 32
- Active keys: 8
- Copy stored with a passkey: 524,288 bytes packed

## Content

- HTML in an issue: 262,144 bytes
- Rendered nodes in an issue: 20,000
- Rendered element nesting: 32 levels
- Images in an issue: 3
- Image in an issue: 16,384 bytes, at most 1,024 pixels on each side
- Image pixels in a link: 12,000,000

## Proofs

- Client data in a proof: 4,096 bytes
- Authenticator data: 37 bytes
- DER signature: 8 to 72 bytes
- Credential ID: 1 to 1,024 bytes
