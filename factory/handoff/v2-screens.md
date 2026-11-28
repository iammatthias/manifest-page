# Version 2 screens: Studio on linked passkeys

Studio's screens follow `factory/reference/flow.md` and `factory/handoff/linked-passkeys.md`, which hold every string and prompt count.

## Files

| File | What it does |
| --- | --- |
| `Gate.svelte`, `gate.ts` | Create a passkey (identity), unlock, "Use a passkey you already have" (identity or publication passkey), restore a backup. |
| `Home.svelte`, `home.ts`, `notices.ts` | Account menu (Identity, Publications), Refresh, per-publication Unlock, Refresh and Sign, "Replace passkey", entry list. |
| `EditionRow.svelte` | An entry's Copy link, More menu, and "Delete" with its confirm. |
| `SettingsDialog.svelte` | Name and description, "Delete publication" (dialog and "Delete with passkey"), "Replace passkey" (2 steps). |
| `PublishDialog.svelte`, `publish.ts` | "Sign and publish", and the three steps for a publication with no passkey. |
| `PasskeysDialog.svelte`, `credentials.ts` | Identity passkeys under "Identity", publication passkeys under "Publications"; add and remove. |
| `passkey.ts`, `passkey-name.ts`, `passkey-value.ts`, `capacity.ts` | `armCeremony`/`sign`, `armRead`/`read`, `armIdentity`, `armPublicationKey`; names; the value read at the gate; learned capacity. |
| `shelf.ts` | Maps `publication.list` items to rows and entries. |

## Rules

A prompt is caused by a tap on a button that names it, with nothing but microtask work before `get()` or `create()`. Everything is prepared before the button is enabled. A cancelled or refused prompt leaves the same button with one line.

## Evidence

Chromium virtual authenticator with a synthetic large blob, so none of it is evidence about a real provider or Safari. Journeys in `tests/e2e`: `linked.ts` (prompt counts, names, two publications, new device, Refresh, deletes, rename), `signin.ts` (gate sign-in by either kind of passkey, recovery), `refusals.ts` (cancelled and refused prompts, Passkeys groups, a value too large), `replace-passkey.ts` and `retired-key.ts` (Replace passkey, a head signed by the old key), `custody.ts` (add and remove an identity passkey, backup, restore), `studio-enroll.ts` (gate), `bridge-publish.ts` (the operations bridge).
