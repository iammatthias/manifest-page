---
title: What a signature proves
description: What the line "Signature valid" on an issue means, and what it does not mean.
path: /docs/signatures
---

**Signature valid** means the signature is valid for the publisher with this fingerprint, for exactly this content.

A publisher is whoever holds a passkey that signs for it. A fingerprint is a code that names the publisher's first passkey. It stays the same when the publisher adds or removes a passkey.

## What it does not prove

- **Who the publisher is.** A publication's name is plain text that anyone can reuse.
- **That the content is true.**
- **That this is the publisher's newest issue.**
- **That a passkey signed it.** A software key that writes the same kind of signature passes the same check.
- **That a person wrote it.**
- **That the passkey is still in use.** Links signed by a passkey that was removed still open.

## Compare fingerprints

To tell that two issues come from one publisher, compare the full fingerprints.

1. On the issue's page, select the short code after **Signature valid**. The page shows the full **Publisher fingerprint**.
2. Compare it with the other issue's full fingerprint.

- The same full fingerprint means the same publisher signed both.
- The short code is not proof. It is short enough to imitate.

To know whose fingerprint it is, get it from that person another way: in person, or from a site you already trust.

## What the page checked

Your browser checks the issue before the page shows any of it, and uses no network to do so. If a check fails, the page shows an error and nothing from the issue.

The page checks that the content is exactly what was signed, and that the signature comes from one of the publisher's keys. It does not check what the issue says. The exact rules are in [Link format](/docs/format#how-a-page-checks-a-link).

## Passkeys and software keys

A link signed by the `manifest` command checks the same as a link signed in Studio. A reader cannot tell them apart.

- **In Studio**, the passkey provider keeps the key and checks the person before it signs.
- **The command** keeps a software key in the computer's key store. Its signature says a person was present and verified, but that records only that the command ran.
