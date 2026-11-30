---
title: Move to another device
description: Continue on another device with the same passkey, see what the passkey stores, and back up and restore the rest.
path: /docs/devices
---

Your passkey provider syncs your passkey to your other devices. The passkey stores a copy of your publications. The copy lives with your passkey provider, not on the site's server.

## Sign in on the other device

1. On the other device, open Studio.
2. Select **Sign in**, then confirm on your device. Studio lists your publications.

## What the passkey stores

- Each publication's name, description and look.
- The text and images of your newest issues, up to 512 KB.
- Which issues and publications you deleted.
- Your passkeys' public keys.

It does not store:

- **Drafts.** A draft stays in the browser where you wrote it.
- **Older issues, once the copy is full.** Their links still open.

To move drafts and older issues, save a backup on the first device and restore it on the other.

Studio does not encrypt the copy. Your passkey provider syncs it under its own terms.

## Keep two devices in step

Nothing syncs in the background. Studio reads your passkey when you sign in. It writes to it when you publish, sign a settings change, or select **Save**.

- To read what another device saved, select **Sign in** when you open Studio. Or select **Menu**, then **Passkeys**, then **Check passkey**.
- When home shows **Save**, select it. This browser holds something your passkey lacks.
- When home shows **Sign again**, select it to keep this browser's settings.

## Share an issue another device published

Home marks the newest issue from another device **Not signed here**. The first time you share it, your device asks for your passkey. Then select **Copy link**, **Open** or **Download file** again.

When a prompt would sign something this browser has not signed, Studio names it beside the button: **Also signs:**. Check that line. Anyone who can change what your passkey stores can add to it. To leave an issue out, delete it from home.

## When the passkey cannot store your publications

Studio shows **Your issues and drafts stay in this browser. Back up to move them.** or **This browser cannot save to your passkey. Keep a backup.** Publishing still works, as the same publisher on every device that has the passkey. Move your issues to another device with a backup. [Where your issues travel](/docs/passkeys#where-your-issues-travel) lists the browsers.

## Start from a link

When home shows **Open one of your links, or restore a backup.**:

1. Select **Open a link**.
2. Paste the newest link of your publication, or select **Choose a file**.
3. Select **Open**. Studio lists the publication.

Studio refuses a link that another passkey signed.

## Save a backup

A backup holds your drafts, publications and issues. It holds no passkey, and it is not encrypted. Anyone who has the file can read your drafts.

1. On Studio's home, select **Menu**, then **Back up**. Studio downloads the file.

Back up before you move drafts, before you remove Studio from a browser, and when the menu shows **This browser may delete drafts.**

## Restore a backup

You need the passkey that made the backup. Restoring adds what is missing and keeps what is already here.

In a browser you already use:

1. On Studio's home, select **Menu**, then **Restore**.
2. Choose the backup file.
3. Select **Restore**. Studio shows **Restored.**

In a new browser:

1. Open Studio and select **Restore a backup**.
2. Choose the backup file, then select **Restore**. Studio shows **Sign in to restore this backup.**
3. Select **Sign in**, then choose your passkey. Studio restores the backup into its publisher.

If Studio shows **This backup is for another publisher.**, sign in with that publisher's passkey, or choose another file.
