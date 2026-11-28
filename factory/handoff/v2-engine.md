# Version 2 engine: what the screens call

Version 2 is the only format Studio and the CLI publish. The shapes are in `factory/protocol-v2/operations.json` and `api.schema.json` (`bun packages/core/test/v2/write-api-schema.ts`). The record shapes, ceremony type and full operation table are in `factory/handoff/linked-passkeys.md`; DESIGN 24.12 records the departures.

## Model

One identity passkey lists the publications (its value, format byte 4). Each publication has its own passkey, which signs its heads and holds its entries (format byte 5). Every signature is a ceremony: `*.prepare` returns `{ ceremonyId, credentialId, challenge, input, write }` before the tap, the page calls `navigator.credentials.get()`, then `ceremony.commit` verifies and commits. Core never calls a signer on version 2.

## Calls

| Screen need | Calls |
| --- | --- |
| Shelf | `publication.list`: items gain `key` (`none`, `created`, `delegated`, `listed`) and `passkey` (`current`, `stale`, `ahead`, `unsupported`, or null). A closed publication is not listed. |
| Publish | `edition.prepare` returns `key: 'ready' \| 'create' \| 'delegate'` and a `ceremony` (non-null when `ready`); `edition.publish` with the proof. For `create`: `publication.addKey`, then `publication.prepareDelegation` (the identity approves), then `edition.prepare` again. |
| Replace passkey | `publication.addKey` for a delegated publication is a re-key; then `publication.prepareDelegation`. A head signed by the old key after the re-key is refused `retired-key` at merge. |
| Delete an entry | `edition.prepareDelete`, then `ceremony.commit`: one prompt signs the head that names the deletion and writes the value (DESIGN 29.6, MP2-216). `edition.delete` drops only an entry no proven head covers, with no prompt. |
| Delete a publication | `publication.prepareClose`, then `ceremony.commit`. The identity row stays, closed, so a merge cannot bring it back. |
| Read the identity's list | `identity.merge { bytes }` after an identity read (Refresh, sign-in, Unlock at the gate). Closed rows remove the publication here. |
| Read one publication | `publication.merge { publicationId, bytes }` after a read of its passkey (its "Unlock" and "Refresh"). Accepts a chain older than this browser's and holds the head to `retired-key`. |
| Settings change | `publication.update`, then `publication.prepareSign` (home's "Sign"). |
| Links | `link.export`, `link.inspect`, `publication.adopt` as before. A version 1 link is `valid: false` with UNSUPPORTED_VERSION. |

Removed: `publisher.pointer`, `publisher.merge`, `publisher.sign`, `publication.sign`, and every author-head type.

## Expiry

`publication.create`/`update` take `expiry` (86400, 604800, 2592000, 31536000, or null for forever). `edition.prepare` takes `expires`: `{kind:'default'}`, `{kind:'never'}`, `{kind:'after', seconds}` or `{kind:'at', at}`. A device prunes at `expiresAt` + 24 h by its own clock: rows stay, content goes, a stub stays in the value. `link.inspect` reports an expired link as `valid: false` with EXPIRED. Tests: `packages/core/test/v2/expiry-store.test.ts`.
