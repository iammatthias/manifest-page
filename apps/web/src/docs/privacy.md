---
title: Privacy
description: What stays on your device, what your passkey holds, and what the site's server sees.
path: /privacy
nav: Privacy
---

The site's server stores nothing you write. The site sets no cookies.

## What stays on your device

- Your drafts and publications, in this browser's storage for Studio. They are not encrypted.
- Your display settings for reading.
- A backup file, if you save one. It is not encrypted.

## What your passkey holds

- Your private key. It stays with your passkey provider.
- A copy of your publications: their names and looks, and the text and images of your newest issues, up to 512 KB. Studio does not encrypt it. Your provider syncs it with the passkey.

It holds no drafts.

## What a link holds

A link holds the whole issue. Anyone with the link can read it. You cannot take a link back, and an expired link still holds the issue.

## What the site's server sees

- The address of the page, your IP address and your browser's headers.
- Never what comes after the `#` in a link. The issue is there, so the server never sees it.

Cloudflare runs the server.

## Usage counts

The site counts passkeys, publications and issues, created and deleted.

When your passkey signs a publish, a change to a publication or a deletion, Studio sends the site what it signed:

- your passkey's public key and the signed proof
- a hash that stands for the publication, and a hash of its settings
- its number of issues and the time you signed
- hashes of deleted issues
- the day the issue's link expires

Studio sends no title, issue or link, and not the publication's ID.

Someone who has a link to the publication could match a report to it. Someone who has a link to an issue you later delete could tell from a report that it was deleted.

The site checks the proof, adds to the counts, and drops the report. It keeps the counts by day. It keeps the public key and the publication's hash only as keyed hashes, so that nothing counts twice.

Cloudflare uses your IP address to limit how often a browser reports. The site does not store it.

If a report does not arrive, Studio keeps it in this browser and sends it on a later visit. Removing Studio from this browser deletes it.

## Images from other sites

An issue can show an image that another site hosts. When your browser loads it, that site learns your IP address. It does not get the link.

## Contact

Write to [support@manifest.page](mailto:support@manifest.page).
