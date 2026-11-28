# Screens for backup, restore and passkeys

Engine and client functions are on branch `task/custody` (c63a3d2), landing on `main`. Screens are not built. Whoever builds them needs:

- **One wiring line** in `apps/web/src/studio/write.ts`: `const credentials = passkeyCredentials(profile)`; pass `credentials: credentials.port` to `new AuthorService({...})` beside `signer`, and pass `credentials` to `addPasskey` and `retirePasskey`. Without it both report `PASSKEY_UNAVAILABLE`.
- **Backup** (`apps/web/src/studio/backup.ts`): `downloadBackup(service, projectId)`, `previewRestore(service, file)`, `applyRestore(service, preview)`. Each returns a state with a `message`. Strings are in `BACKUP_COPY`; cut them per design rule 9.
- **Passkeys** (`apps/web/src/studio/credentials.ts`): `listPasskeys`, `addPasskey` (three prompts; `onPrompt` reports each), `retirePasskey` (never the last one; needs another passkey's approval), `findPasskeyHere` (run after a restore so Studio asks for the passkey this device holds). Strings are in `PASSKEY_COPY`.
- **Home page placement**: "Back up" and "Restore" in the home footer; "Back up first" in the remove-everything dialog; passkeys in the publisher details; a prompt to add a second passkey while there is only one.
- **Known limits to show honestly**: an added passkey cannot sign in on a new browser without a backup (its sign-in message should read "This passkey was added to a publisher. Restore a backup in this browser to use it."); a forked passkey history blocks a merge and there is no branch chooser.
- `tests/e2e/custody.ts` drives all of it through the client functions; add it to the root `test:e2e` script and switch it to the screens when they exist. `tests/e2e/studio-enroll.ts` uses a fixed debug port 9333 and defaults `STUDIO_URL` to 8787: make it use `debugPort()` and `BASE_PORT`.
