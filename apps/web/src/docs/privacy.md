---
title: Privacy
description: What stays on your device, what your passkey holds, and what the site's server sees.
path: /privacy
nav: Privacy
---

The site's server stores nothing you write that it can read. The site sets no cookies.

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

## Short links

Short links are invite-only. When Studio opens an account, it downloads a list of hashed publisher IDs that may make them and looks for the account's own on your device. An account that is not on the list sends nothing about itself.

A short link such as `manifest.page/s/apple-brick-cloud#k=…` stands for an issue's full link.

Studio or the `manifest` command encrypts the full link on your device with a new key, and the key goes after the `#` in the short link. The server stores the encrypted link, never the key, so it cannot read the issue or the full link. Anyone who has the short link can.

For each short link the server keeps:

- the three words and the encrypted link
- your publisher ID, and the public keys your account was granted
- when it was made, and the day the issue's link expires, if it does

When a short link expires or is removed, the server deletes the encrypted link. It keeps the three words, your publisher ID, when the link was made and ended, and the day it expired, if it did. It keeps these for good, so that nobody can use the same words again.

**Lists of issues.** A publication's list has its own short link, and its key comes from the publication's secret seed, which Studio never sends. Every full issue link holds that seed. So anyone who has a full link to any issue of the publication can find the list and open every issue on it, and so can anyone who has the list's short link.

For each listed issue the server also keeps the issue's key, encrypted under the list's key, a signed proof that you listed it, and a code that is the same for every issue on the list. So the server can tell which listed issues belong together.

Taking an issue off the list, or turning the list off, removes the entries from the server. It cannot take back a key or a copy that someone already has.

A key that opens an issue exists in only three places: the short link itself, the browser storage or the `manifest` command's project that made it, and, for a listed issue, the list's entry, which only the list's key opens.

A publication imported from a file keeps the seed it came with. Whoever made that file knows the seed, and so can open its list.

**What else the server learns.** It sees when you make, list and remove short links, how big each encrypted link is, and which short links a browser opens. Anyone can ask the server whether a publisher ID may make short links. Cloudflare keeps earlier copies of the database for 7 or 30 days, including publisher IDs, public keys and encrypted links.

Removing a short link stops that short link only. The full link still works, and so does any other short link for the same issue. A few minutes after an issue expires, its short link shows only the day it expired. The server deletes the encrypted links of expired ones every day.

Cloudflare limits how often a browser can use short links. Its limits are approximate and counted separately in each of its locations.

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
