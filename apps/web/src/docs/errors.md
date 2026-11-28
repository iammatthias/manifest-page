---
title: Error codes
description: The codes a publication's page and the manifest command report, and what each means.
path: /docs/errors
---

A publication's page shows one of these codes under **Details**. `manifest verify` prints the same codes. An expired issue is not an error.

The operations report their own codes, and name one of these as `diagnosticCode`. See [the operation errors](/docs/api#errors).

## The link or file cannot be read

- `INVALID_TRANSPORT`: The link or file is malformed.
- `SIZE_LIMIT`: Input exceeds a limit. See [Limits](/docs/limits).
- `INVALID_GZIP`: The compressed data is damaged.
- `INVALID_UTF8`: The text is not valid UTF-8.
- `INVALID_JSON`: The JSON or the packed item is malformed or not canonical.
- `UNSUPPORTED_VERSION`: The version or pack format is not supported. An older link or file gets this code too.
- `SCHEMA_INVALID`: An object does not match the schema.
- `PROCESSING_LIMIT`: The check took too long.

For a reader: ask the sender for the whole link, or for the file.

## The content is not what was signed

- `INVALID_HASH`: A record does not match its hash.
- `INVALID_PROOF`: An inclusion path fails, a proof has the wrong purpose or flags, or an issue contradicts its tree.
- `INVALID_AUTHORITY`: The key history is invalid.
- `INVALID_SIGNATURE`: A passkey signature fails.
- `WRONG_ORIGIN`: A proof names another origin or RP ID.

For a reader: do not trust the content. Ask the publisher for a new link.

## The content cannot be shown

- `CONTENT_POLICY_VIOLATION`: The HTML breaks the [content policy](/docs/format#content-policy).
- `INVALID_ASSET`: An image is malformed or exceeds its limits.
- `MISSING_CONTENT`: A record needed to show an issue is absent.

## Older links only

- `CONTINUITY_UNVERIFIED`: An earlier issue or snapshot is not available to check.
- `BRANCH_CONFLICT`: Two valid histories disagree.

## While publishing

- `STALE_PREPARATION`: A draft or setting changed after preparation.
- `INTERACTION_REQUIRED`: The step needs a person.
- `PASSKEY_CANCELLED`: The passkey prompt was cancelled.
- `CREDENTIAL_UNAVAILABLE`: Reserved. This build reports `PASSKEY_UNAVAILABLE` instead.
- `STORAGE_QUOTA`: Browser storage is full.
