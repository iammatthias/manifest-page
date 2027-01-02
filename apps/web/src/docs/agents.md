---
title: Publish from the command line
description: For developers and agents. Install the manifest command, publish an issue, approve its signature, check a link or a file, and look up every command.
path: /docs/agents
nav: Publish from the command line
---

The `manifest` command signs on macOS only. It checks links and files on macOS and Linux. It makes [short links](#short-links) for publishers approved for them. The command calls an issue an `edition`.

## Set up with an agent

Give your agent this prompt:

```text
Follow
https://manifest.page/skill.md
to set up my publisher and
publication on manifest.page.
Ask me before you publish.
```

The [skill](/skill.md) installs the command and asks you three things: the publication's name, how long issues last, and whether you approve each signature. Then it creates both. To keep it, save the file as `manifest-page/SKILL.md` in your agent's skills folder.

To do it yourself, follow the steps below.

An agent can also publish in a browser. See [Publish an issue](/docs/publish). Studio and the command do not share a publisher, and a reader cannot tell their links apart. See [What a signature proves](/docs/signatures#passkeys-and-software-keys).

## Install the command

On macOS or Linux, run:

```sh
curl -fsSL https://raw.githubusercontent.com/iammatthias/manifest-page/main/install.sh | sh
```

The script installs the newest release to `~/.local/bin/manifest` after checking it against the release's `SHA256SUMS`.

- To install somewhere else, set `MANIFEST_INSTALL_DIR`.
- To install one version, name it: `sh -s -- 0.1.0`.
- `manifest --version` prints the version.

To build it from source instead, clone the [manifest.page repository](https://github.com/iammatthias/manifest-page). The command is in `packages/cli`. Then run:

```sh
bun install
bun run --cwd packages/cli build
alias manifest="node $PWD/packages/cli/dist/manifest.mjs"
```

## Publish an issue

```sh
mkdir zine && cd zine
manifest init
manifest publisher create --policy approval-required --owner agent
manifest publication create --title "Field Notes"
manifest draft create --title "Issue one" --file issue-one.md
manifest publish --draft <draft id>
```

- `init` writes `manifest-project.json`. It holds no private key.
- `publisher create` makes the signing key in the macOS login keychain and prints its fingerprint.
- `draft create` reads Markdown from a file, or from standard input with `--file -`. It prints the draft's ID.
- `publish` signs the draft and prints the link.

To get one JSON value, add `--json`. For `publish`, the value has `url`, `editionId`, `sequence` and `headHash`.

To write a `.manifest` file, add `--format file --out <file>`.

## Approve a signature

A key made with `--policy approval-required` asks before each signature. The command prints what it signs and waits. To approve, type `sign`.

- The approval covers this content, once. If the draft changes afterward, publishing fails with `STALE_PREPARATION`.
- The prompt shows the text, cut after 4,000 characters. `manifest call preparation.read` shows all of it.
- Piped text cannot answer the prompt. A program that controls the terminal can, so a typed answer does not show that a person approved.
- With no terminal attached, the command exits 4 with `INTERACTION_REQUIRED` and keeps the draft.
- A declined prompt exits 4 with `PASSKEY_CANCELLED`.

`publisher create`, `publication sign`, `edition delete` and `publication delete` ask the same way. A key made with `--policy unattended` never asks.

### What else a signature covers

One signature covers a whole publication as it stands: every issue, its settings and its deleted issues. A project can hold some of these with no signature it counts.

- The approval names the publication. An `Also signs` line lists what no signature in the project covers, and the settings changed here.
- A command that would sign something unsigned stops first. It lists what is unsigned, signs nothing, prints a hash, and exits 4 with `INTERACTION_REQUIRED`.
- To sign it as well, run the same command with `--accept-unsigned <hash>`. `publish`, `publication sign` and `edition delete` take the flag. A hash from before the publication changed is refused.
- This holds for a key made with `--policy unattended` too.
- With `--json`, the list is in `unsigned` and the hash in `accept`. A ceremony carries the same list in `covers`. See [Operations](/docs/sdk).

## Check a link or file

```sh
manifest verify "https://manifest.page/read#v=2&p=…"
manifest verify issue-one.manifest
pbpaste | manifest verify -
```

The command exits 0 when the signature is valid for the publisher with the fingerprint it prints. It exits 3 when the link or file does not verify, or when the issue expired.

- **Pass the whole link.** The issue is the text after `#`.
- **Do not fetch a link to read it.** A fetch returns only an empty page.
- **Never paste a link into a remote tool.** The link is the whole issue.

## Commands

### Options for every command

- `--json`: prints one JSON value instead of text.
- `--dir <path>`: runs the command on a project in another directory.

### Project and key

- `init`: writes `manifest-project.json` in the current directory. The file holds the project's publications, drafts and published issues, and no private key.
- `publisher create`: makes the signing key and prints its fingerprint.
  - `--policy`: `approval-required` (the default) asks before each signature. `unattended` never asks. The policy is fixed when the key is made.
  - `--owner`: records who the key is for: `human`, `agent` or `unspecified`.
  - `--profile`: signs for a test site. See [Test sites](#test-sites).
- `describe`: lists every operation, the image methods, and the signer with its key store, policy and origin.

### Publications

- `publication create --title <title>`: names a publication. Takes `--expires` as the default for its issues.
- `publication list`: lists each publication with its issue count and whether its settings are signed.
- `publication update --publication <id> [--title] [--description] [--expires]`: changes the settings. They take effect at the next `publication sign` or `publish`.
- `publication sign [--publication <id>]`: signs changed settings. Prints `Nothing to sign` when there are none.
- `publication delete [--publication <id>]`: deletes a publication. A published one takes a signature. Links already shared still open.
- `publication adopt <link, file or ->`: continues one of your publications from its newest link or file, in a copy of the project that has not seen it.

### Drafts

- `draft create --title <title> --file <file>`: makes a draft from Markdown. `--file -` reads standard input.
- `draft write --draft <id> --file <file>`: replaces a draft's text.
- `draft list`: lists the drafts.
- `draft image --draft <id> --file <image> --treatment <t>`: adds an image to the end of a draft, stored as given. `<t>` is one of:
  - `dots`: a gray tone map of at most 384 px.
  - `dither:<method>:<2 or 4>`: a bitmap.
  - `duotone` or `photo`: an image of at most 16 KB.
- `draft image --draft <id> --url <https address> --placeholder <map>`: adds an image on another site. The command fetches it once, checks that a reader's browser may load it, and signs its address and SHA-256.

Only `draft image --url`, `publish --short` and the `short` commands make network requests.

### Publish

`publish --draft <id>` signs a draft and prints the link.

- `--publication <id>`: chooses the publication when the project has several.
- `--format file --out <file>`: writes a `.manifest` file instead of a link.
- `--include-source`: includes the Markdown in the issue.
- `--expires`: `1d`, `1w`, `1m` (30 days), `1y` (365 days), `never`, or a date. `publication create` and `publication update` take the same values, without a date.
- `--short`: also makes a [short link](#short-links). Without approval for short links, nothing is published.
- `--accept-unsigned <hash>`: also signs what the project holds with no signature. See [What else a signature covers](#what-else-a-signature-covers).

`edition delete --edition <id>` deletes an issue. A published one takes a signature. Links already shared still open.

### Short links

Short links are by invitation. An issue with one is stored on manifest.page, encrypted, and its key stays in the link. The publication can have a public page that lists them. [Privacy](/privacy#short-links) lists what the server holds.

- `short request`: prints a link for the person who approves short links. Send it to them.
- `short status`: says whether this publisher is approved, and lists the public page and the short links.
- `short on`: turns the publication's public page on and prints its link. It works before the first issue.
- `short off`: turns the page off. Short links still open.
- `short add --edition <id>`: makes a short link for a published issue.
- `short remove --edition <id>`: removes an issue's short links. The full link still opens.

While the page is on, each new short link joins it. All of these take `--publication <id>` except `short remove`. Short links are kept in `manifest-short-links` beside the project. Back that folder up: the server cannot open or list a link whose key is lost.

If a short link fails after the issue is published, `publish --json` returns the reason in `shortProblem`. Do not publish again. Run `short add`.

### Check

- `verify <link, file or ->`: checks a link or file.
- `inspect <link, file or ->`: prints the same check and exits 0 unless the issue expired.

### Call one operation

`call <operation> --params '<json>'` runs one operation and prints its result. It refuses operations that sign. See [Operations](/docs/sdk).

## Exit status

- `0`: done.
- `1`: usage error.
- `2`: the operation failed.
- `3`: the link or file does not verify, or the issue expired.
- `4`: a signature needs approval, or was declined.
- `5`: the link or file is in the older format, which the command does not read.

## Where the key is kept

- The private key is in the macOS login keychain, under the service `page.manifest.cli` and the name `manifest.page signing key`. It never appears in the project directory, in output, or in a backup.
- Any program that runs as your macOS user, and that the keychain allows, can read the key. It is not in a hardware enclave.
- The command's signature says a person was present and verified. That records only that the command ran, and `system.describe` reports the key as unverified.
- Copying the project directory does not copy the key. Without the key, earlier links still verify, and `publish` fails with `PASSKEY_UNAVAILABLE`.

## Test sites

`publisher create --profile local:8794` makes a key whose signatures name `http://studio.manifest.localhost:8794`. Its links open on `http://manifest.localhost:8794` and do not verify on manifest.page. `--profile staging` does the same for the staging site.

`verify`, `inspect` and `publication adopt` take the same option.
