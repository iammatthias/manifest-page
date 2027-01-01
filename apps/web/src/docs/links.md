---
title: What a link holds
description: A link is the issue itself, not an address where the issue is stored.
path: /docs/links
---

```text
https://manifest.page/read#v=2&p=…
```

Everything after `#` is the issue: its title, text and images, the publication's name and look, and the signature. A browser never sends that part to a server, so no server receives or stores the issue.

## Who can read an issue

Anyone who has the link or the file. There is no password and no reader list.

## What you cannot undo

- **You cannot change an issue.** To correct one, publish a new one.
- **You cannot take back a link.** Deleting an issue in Studio removes it from Studio. Every copy of the link still opens.
- **Expiry hides an issue.** The link still holds the content.

## How long a link gets

- A few paragraphs make a link of under 1,000 characters.
- Over 8,192 characters, some apps cut the link, and a cut link does not open.
- A link holds at most 32,768 characters. A longer issue goes in a file.

## Short links

Short links are invite-only. A short link is `manifest.page/s/`, three words, and a key after the `#`. It opens the same issue.

To make one:

1. On Studio's home, select **More** beside the issue, then **Short link**. After you publish, **Short link** is beside **Copy link**.
2. Select **Make short link**, then confirm on your device.
3. Select **Copy**.

The server stores the full link encrypted, and the key is only in the short link. A short link cut before its key does not open. [Privacy](/privacy#short-links) lists what the server keeps.

A short link ends when the issue expires. To end it sooner, open **Short link** again and select **Remove short link**. The full link still works.

To share all of a publication's issues at one address, see [List a publication's issues](/docs/publications#list-a-publications-issues).

## Files

A `.manifest` file holds the same issue as a link. A reader opens it with **Open a file**. See [Open a link or a file](/docs/read).

## What a link does not hold

- **The publication's other issues.** A link holds one issue, its number, and how many issues the publication had.
- **Anything newer.** Nothing tells a reader that an issue is the newest one.
- **Your drafts or your passkey.**

## What works offline

After your browser has loaded Studio or a publication's page once, both open with no connection.

Works offline:

- Opening a link or a `.manifest` file.
- Copying a link and downloading a file.
- Writing and previewing drafts.

May need a connection:

- Unlocking, publishing and signing. Some passkey providers need a connection. If a prompt fails, nothing is published and your draft is unchanged.
- Reaching your other devices. Your passkey provider syncs the passkey.

Needs a connection:

- Opening a short link.
- Loading an image from another site.
- Printing. The print page loads its fonts from the site.
