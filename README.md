# manifest.page

A zine as a single link. You write in Studio, sign the issue with a passkey, and share a link that holds the whole issue: its text, its look and its signature. The reader's browser checks the signature and shows the issue. No server can read the issue, and there is no account or password.

- Read: [manifest.page](https://manifest.page)
- Write: [studio.manifest.page](https://studio.manifest.page)
- Docs: [manifest.page/docs](https://manifest.page/docs)

## Short links

Invited accounts can shorten an issue's link to `manifest.page/s/<three words>#k=<key>`, and can keep a list of a publication's issues at one short link. Studio encrypts the full link in the browser. The Worker stores only the encrypted link, the publisher ID, the account's granted public keys and the times, in a D1 database. The key stays after the `#`, so the server never sees it. The [privacy page](https://manifest.page/privacy) lists what the server keeps. An admin named in `SHORT_LINK_ADMINS` grants and revokes accounts at studio.manifest.page/admin.

## Install the command

The `manifest` command publishes from a terminal, for people and agents. It signs on macOS, with the key in the login keychain. On Linux it checks links and files.

```sh
curl -fsSL https://raw.githubusercontent.com/iammatthias/manifest-page/main/install.sh | sh
```

The script installs the newest release to `~/.local/bin/manifest` after checking it against the release's `SHA256SUMS`. To install somewhere else, set `MANIFEST_INSTALL_DIR`.

## Give it to an agent

```text
Read https://manifest.page/skill.md and follow it to set up my publisher and publication on manifest.page. Ask me before you publish anything.
```

The skill is `skills/manifest-page/SKILL.md`.

## Publish an issue

```sh
manifest init
manifest publisher create --policy unattended --owner agent
manifest publication create --title "Field Notes"
manifest draft create --title "Issue one" --file issue-one.md
manifest publish --draft <draft id>
```

`publish` prints the link, and `manifest verify <link>` checks it. A key made with `--policy approval-required` asks before each signature. See [Publish from the command line](https://manifest.page/docs/agents).

## Repository

- `apps/web`: the Astro site. One Cloudflare Worker serves the reader at manifest.page, Studio at studio.manifest.page, and the docs.
- `packages/protocol`: the link format, signatures and verification.
- `packages/core`, `content`, `reader`, `editor`, `print`, `print-browser`, `rss`, `adapters-browser`: the operations, the Markdown and content policy, the reader and Studio, print, and RSS. `packages/brand` holds every shared style.
- `packages/cli`: the `manifest` command.
- `spec/`: the specification, byte-identical to the owner's archive. `bun run check` verifies its checksums.
- `factory/`: the decision trail (`trail.md`), amendments to the specification, reviews and build tools.
- `tests/`: unit tests and browser journeys.

## Develop

```sh
bun install
bun run check      # specification checksums and type checks
bun run test       # unit tests and protocol conformance
bun run build      # builds the site
bun run test:e2e   # browser tests against that build, with CHROME_PATH set to a Chromium
bun run preview    # builds the site and serves it with wrangler dev
```

`AGENTS.md` holds the rules for working in this repository.

## License

The repository is under the [Functional Source License 1.1, ALv2 future license](LICENSE.md): you can use, change and share it for any purpose except a competing commercial product, and each version becomes Apache 2.0 two years after it is published. `packages/protocol` is under [Apache 2.0](packages/protocol/LICENSE) now, so anyone can build a compatible reader or verifier.

The word list for short links is the EFF Large Wordlist for Passphrases, under CC BY 3.0 US; see [NOTICE](NOTICE).
