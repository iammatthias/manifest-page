---
title: Manage passkeys and publishers
description: Add a second passkey, remove one, lock Studio, switch to another publisher, remove one from a browser, and delete one.
path: /docs/passkeys
---

If you lose your only passkey, nobody can publish to your publications again. Links you shared still open. With a second passkey, you sign in with that one.

## Add a passkey

Keep the new passkey somewhere other than the first: another device, another password manager, or a security key.

1. On Studio's home, select **Menu**, then **Passkeys**.
2. Select **Add a passkey**.
3. Select **Create passkey**. Choose where to keep the new passkey, then confirm.
4. Select **Confirm**. The new passkey answers.
5. Select **Approve**. The passkey you already have answers.
6. Select **Save to new passkey**. Studio shows **Passkey added.**

The new passkey takes your publisher's name. If this browser does not know it, Studio asks for **Publisher name** first. To change the name, select **Menu**, then **Rename** beside it. A browser that cannot rename a passkey does not show **Rename**.

If you cancel a prompt, select **Try again**.

If Studio shows **Passkey added. Save to store your publications on it.**, open **Passkeys** and select **Save to new passkey**. If that fails, the new passkey's provider cannot store your publications. Keep a [backup](/docs/devices#save-a-backup).

You can have up to 8 passkeys.

## Where your issues travel

Every device that has your passkey publishes as the same publisher. Whether your publications and issues travel with the passkey depends on the browser and where the passkey is kept. Drafts never travel with a passkey.

| Browser and passkey | What travels with the passkey |
| --- | --- |
| Safari, with the passkey in Apple Passwords on iPhone, iPad or Mac | Your publications and issues, up to 512 KB |
| Chrome, Edge and other Chromium browsers on a computer or Android, with the passkey in the browser's own password manager | Your issues stay in the browser: it stores at most 2 KB on a passkey |
| Other browsers, password managers and security keys | Varies |

When the passkey cannot carry your issues, Studio says **Your issues and drafts stay in this browser. Back up to move them.** To move everything to another device, [save a backup](/docs/devices#save-a-backup) and restore it there. A backup works with every passkey.

## Remove a passkey

1. On Studio's home, select **Menu**, then **Passkeys**.
2. Select **Remove** beside the passkey.
3. Select **Remove**, then **Approve**. A passkey that you keep answers.

Removing a passkey does not take back links. Links it signed still open, and so do links it signs later.

This browser stops accepting the removed passkey. Each other browser stops the next time it reads your passkey.

Studio does not remove your only passkey.

After you add or remove a passkey, select **Save** when home shows it. Your other devices then learn of the change.

## Lock Studio, or switch to another publisher

One browser can hold several publishers. Each tab shows one of them.

1. On Studio's home, select **Menu**, then **Lock**. Studio locks this publisher in every tab.
2. To open a publisher, select **Sign in**, then choose its passkey.

To go to another publisher in one step, select **Menu**, then **Switch account**, and choose its passkey.

Studio also starts locked in each new tab, and locks a publisher after 30 minutes with no input in any of its tabs.

Locking hides Studio. It does not encrypt what this browser stores.

## Remove a publisher from this browser

Use this on a shared device. It removes the publisher that is open, and leaves any other in this browser as it was.

1. On Studio's home, select **Menu**, then **Remove from this browser**.
2. Optional: To keep your drafts, select **Back up**.
3. Select **Remove**. Studio shows **Removed.**

Studio deletes that publisher's drafts, publications and issues in this browser.

To remove every publisher at once, close Studio in other tabs, then select **Remove everything from this browser** on the sign-in screen.

Studio keeps your passkey, what the passkey stores, and the links you shared. To get your publications back, select **Sign in**. To use a different passkey, select **Sign in** or **Create a passkey**.

## Delete a publisher

Studio deletes this publisher's data in this browser and asks your device to delete the passkeys this browser made for it.

1. If it is the only publisher in this browser and Studio is open in another tab, close that tab.
2. On Studio's home, select **Menu**, then **Delete account**.
3. Optional: To keep your drafts, select **Back up**.
4. Select **Delete account**, then confirm on your device. Studio shows its first screen, with one line that says what happened.

If you cancel the passkey prompt, or the passkey is gone from this device, Studio deletes nothing. To clear this browser without the passkey, select **Remove from this browser**.

Your device decides whether to delete the passkey. The line on the first screen says which happened:

- **Publisher deleted here. Your device was asked to delete the passkey.**
- **Publisher deleted here. Delete the passkey in your device's passwords settings.** Delete the passkey there yourself.

After you delete a publisher:

- You cannot publish as this publisher again. To start over, select **Create a passkey**.
- Links you shared keep opening. Nobody can take them back.
- Other browsers signed in with the same passkey keep their own copy until they next use the passkey.
- A passkey on another device that your passkey provider does not sync stays there. Delete it on that device.
