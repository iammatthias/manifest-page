---
title: Operations
description: For developers and agents. How to call an operation, and the list of operations.
path: /docs/sdk
---

An operation is one named action, such as `draft.read` or `edition.publish`. Every operation runs on your device. None is an HTTP endpoint.

## Names

- An `edition` is an issue.
- A `project` is the data Studio keeps in one browser, or one project directory of the `manifest` command.
- A `publisher` is the identity that a passkey or key signs for.

## Where to call an operation

- **Studio**, at `studio.manifest.page`: `window.manifest.call(request)` reaches the drafts and publications in that browser.
- **A publication's page**, at `manifest.page/read`: `window.manifest.call(request)` answers `system.describe` only.
- **The `manifest` command**: `manifest call <operation> --params '<json>'` reaches a project directory on your computer. See [Publish from the command line](/docs/agents).

Call `system.describe` first. It returns the operations that place runs, the limits, and the signer it has.

## Requests

A request is one JSON object:

```json
{
  "apiVersion": 1,
  "operation": "draft.read",
  "requestId": "0b6f7a52-3c1e-4d8a-9f2b-6e5d4c3b2a19",
  "params": {
    "projectId": "5c2e8f41-7a3b-4c9d-8e1f-2a6b9c0d3e47",
    "draftId": "9d4a1b7e-2f6c-4e8a-b3d5-7c1e0f9a8b26"
  }
}
```

- `requestId` and the local IDs are lowercase version 4 UUIDs.
- Binary values are unpadded Base64url.
- An operation rejects unknown members in `params`.

## Results

A result repeats `apiVersion`, `operation` and `requestId`, and adds `ok`:

- When `ok` is `true`, the result has `data`.
- When `ok` is `false`, it has `error` with `code`, `message`, `retryable`, `fieldPath`, `diagnosticCode`, `resolution` and `limitDetails`. See [the operation errors](/docs/api#errors).

The [JSON schemas](/docs/site#json-schemas) define the params and data of each operation. The [Operation reference](/docs/api) shows them with an example.

## In a browser

`window.manifest` has `apiVersion`, `surface` and `call`. It accepts calls only from scripts in its own page. No other site and no network request can reach it.

- While Studio is locked, every operation except `system.describe` answers `INTERACTION_REQUIRED`.
- A call that changes local data runs the same checks as Studio's own controls. To see a change from `draft.write` in an open editor, reload the page.
- A call cannot make a passkey prompt. A ceremony that `edition.prepare`, `edition.prepareDelete`, `publication.prepareSign`, `publication.prepareClose` or `value.prepareSave` returns here has `write` set to `null`.
- To commit one, call `edition.publish` or `ceremony.commit` without `proof` or `written`. Studio shows the person what the passkey would sign: the publisher's fingerprint, the operation, the publication and the issue. Its button makes the prompt, then the call goes on.
- A ceremony that signs a head carries `covers`: the publication's name as the signature signs it, what no signature in this browser covers (`unsigned`), and the settings changed here that the same signature signs (`changed`). Studio's review shows it. `publication.list` reports the same `unsigned` in `log` without preparing anything.
- A call that carries `proof` or `written` fails `INVALID_ARGUMENT`. A declined review answers `PASSKEY_CANCELLED`, and nothing is signed or written. A ceremony a later prepare replaced answers `STALE_PREPARATION` before any prompt.

## Signing

Studio signs with a passkey at `studio.manifest.page`. Every proof names that origin, and no other origin can use the passkey.

The `manifest` command signs with a software key in your computer's key store. See [What a signature proves](/docs/signatures#passkeys-and-software-keys).

Publishing has two steps:

1. `edition.prepare` freezes the exact records.
2. `edition.publish` checks the signature over that preparation and saves the issue.

When the draft or a setting changes in between, publishing fails with `STALE_PREPARATION`.

## Operations

Each name links to its section in the [Operation reference](/docs/api). [operations.json](/docs/operations.json) is the same list as data.

<!-- operations-table -->
