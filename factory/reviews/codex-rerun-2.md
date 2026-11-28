# Conformance rerun 2 — three remaining findings

Model: `gpt-6-astra`, effort `ultra` (runtime turn metadata). Thread: `01a2207a-1454-74e3-a210-5ab0e3447c43`; turn: `01a2207a-242f-7ca3-a8d7-903b8527db60`. Review date: 2026-11-27 Pacific.
Parallel reviewers used the same model: `/root/signer_freshness`, `/root/settings_freshness`, `/root/print_expiry`.
Candidate: **`402370961124697bbf1b7e79ce566087d273117a`**. From `/Users/iam/Developer/manifest-page`, ran `git archive 40237096 | tar -x -C /private/tmp/manifest-rerun-2.ncPYWZ` into a new empty directory. All execution used that snapshot.

**Result: all three findings now match.** No remaining difference demonstrated in this bounded rerun. This report closes these reproductions; it does not establish release or device acceptance.

| Finding | Independent reproduction and observed result |
| --- | --- |
| **CP-02-A — now matches** | `ceremony-paths.ts`: replace publication-sign, edition-delete and publication-close ceremonies before signing or during the second asynchronous vault read; all six refuse `STALE_PREPARATION/ceremony-not-found`, returning no proof. `approval-rerun.ts`: all six draft-change/replacement cases before signing, during approval and during the vault read refuse `draft-changed` or `ceremony-not-found`, returning no proof. `v1-path.ts`: draft mutation during approval succeeds, but no proof returns and publication refuses `STALE_PREPARATION/draft-changed`. |
| **CP-02-B — now matches** | `settings-stale.ts`: publish → expiry `604800` → prepare sign → expiry `86400`; `ceremonyCurrent` and `host.sign` both refuse `STALE_PREPARATION/settings-changed`. Independent commit control obtains the week-setting proof before the settings change, then attempts commit: same refusal, unchanged head, local `expiry:86400,settingsRevision:2,settingsWait:true`. Reprepare signs/commits the day setting successfully; another prepare with unchanged settings yields no ceremony. |
| **CP-05 — now matches** | `expiry-during-prepare.ts`: begin before expiry, advance time while real composition runs; completion refuses `INVALID_ARGUMENT/EXPIRED`. Independent composition and plot controls accept at `expiresAt+300000ms`, refuse at `+300001ms`, and store no expired result. `browser-expiry.ts`: open the signed fixture at `expiresAt−1s`, build 69 paths, advance to `+301s`, invoke native `window.print()` and `Page.printToPDF`. Page becomes `expired`, output has zero children/paths, Print and Export disappear. Both captured expired PDFs are 1,042 bytes and blank. |

Source checks: CP-02-A `packages/core/src/signer/software.ts:326–342`, `packages/core/src/publish.ts:53–55`; CP-02-B `packages/core/src/v2/publication.ts:232,350`, `packages/core/src/v2/edition.ts:423`; CP-05 `packages/print-browser/src/service.ts:184–185,242–243`, `apps/web/src/print/mount.ts:93–110`, `apps/web/src/print/page.ts:484–493`. These match MP-ACT-004, MP-API-009 and DESIGN §24.8 MP2-156 as retained by §27.10.

**Earlier passing checks:** No regression was found among the affected checks repeated from `codex-rerun.md`; the entire earlier matrix was not rerun.

Commands below ran from the snapshot; outputs and temporary probes remain under `.review/`. Required signer probe files and the original service probes retain their previous bytes. Only the signer helper was adapted to fake IndexedDB/in-memory storage, preserving actual `openHost`, software signing and race hooks. The browser probe changed ports and made removed-control selectors optional.

| Procedure | Outcome |
| --- | --- |
| `bun install --frozen-lockfile --cache-dir /private/tmp/manifest-rerun-2.ncPYWZ/.bun-cache` | 471 packages installed; sandbox network failure was followed by a successful escalated retry. |
| `ASTRO_TELEMETRY_DISABLED=1 WRANGLER_SEND_METRICS=false WRANGLER_LOG_PATH=<snapshot>/.review/root/wrangler.log bun run build`; `bun run check:spec` | Both pass; local build ID `0aa1ae6766fe2a75`. Spec check verifies archived checksums, not application correctness. |
| `bun .review/cli-signer-a/ceremony-paths.ts`; `approval-rerun.ts`; `v1-path.ts` (each separately with the same path prefix) | All required CP-02-A cases above; both expiry approval rows still say “Expires after 1 week.” |
| `bun test packages/core/test/signer.test.ts packages/core/test/signer-v1-stale.test.ts` | 21 pass, 101 expectations, including valid signing, approval binding/single use, denial and wrong-RP controls. |
| `bun .review/cli-signer-b/settings-stale.ts`; `bun test ./.review/cli-signer-b/settings-memory.test.ts` | CP-02-B reproductions above; independent commit/fresh controls: 1 test, 13 assertions pass. |
| `bun test packages/cli/test/cli.test.ts -t 'CP-02-B\|changed settings are signed\|declined publication sign\|deleting'` | 8 pass, 105 expectations. These existing CLI tests use temporary project files and memory key vaults. |
| `bun .review/print/expiry-during-prepare.ts`; `completion-boundaries.ts`; `expiry.ts`; `probe.ts` (each separately with the same path prefix) | Expiry checks above; all six A4/A3 × mini8/booklet/reading compositions preserve 85/85 source units; preview isolation, layout digest and explicit-break controls pass. |
| `bun test packages/print-browser/test/service.test.ts packages/print-browser/test/render.test.ts` | 30 pass, 30,274 expectations. |
| `CHROME_PATH=<cached shell 1243> bun .review/print/browser-expiry.ts` | Native expiry reproduction now clears the print surface; no console errors, exceptions or CSP violations. |
| `CHROME_PATH=<cached shell 1243> BASE_PORT=8936 CDP_PORT_OFFSET=200 SHOTS=<snapshot>/.review/print/repo-journey bun tests/e2e/print-expiry.ts` | 36 checks pass: beforeprint-only, direct PDF and timer-only expiry. Ready PDF: 133 painting operators; expired PDFs: zero. |
| `qlmanage -t -s 1000 -o <snapshot>/.review/print <snapshot>/.review/print/browser-expired.pdf <snapshot>/.review/print/repo-journey/ready.pdf` | Rendered images visually inspected: ready PDF contains the fixture issue; expired PDF is entirely blank. Expired UI screenshot shows the notice without Print/Export. |

All **2,223 archived files** matched their Git blob hashes after execution. Generated bindings contain `ASSETS`, the sole D1 database `USAGE`, and `USAGE_LIMIT`; no KV/session, R2 or Images binding. Bun 1.4.4, Node v22.23.4, Chromium headless shell 1243. Local Worker used ports 8936/8937; browser debug ports 9646 and 9721–9723. No prohibited port was used. Server PIDs 77684/77686/77687/77688/77689 were terminated by PID and confirmed absent; browser PIDs were closed and checked by the print reviewer.

Evidence SHA-256 anchors under `/private/tmp/manifest-rerun-2.ncPYWZ`:

| Artifact | SHA-256 |
| --- | --- |
| `.review/cli-signer-a/SHA256SUMS` | `4c48cc07a0142f0abee9381be9439a4befe85231f05964e6d007f160ce2296b6` |
| `.review/cli-signer-b/SHA256SUMS` | `c078c771a578ce8f9cb0759b99eb6f147e2408e1caf9dbb84980dda1d579de04` |
| `.review/print/SHA256SUMS` | `23185a469df1e0d8858d2f03aababb26ae63b90c6a22b1f68b0304ba97dab277` |
| `.review/print/browser-expired.pdf` | `d5ec3c174f9fff1d8fb89db65d704b4f7b86f7e766a83272700ac31b8586603c` |
| `.review/root/archive-integrity.json` | `dc60e7174b92d656a100c73ac9edbff3103d8fbcea4ef68f0ee3754dabaf18c9` |

Limits: software signatures and in-memory/fake-IndexedDB reproductions are synthetic. No keychain items, real passkey ceremony, visible OS print dialog, physical paper, Safari/iOS, full-suite run, production deployment or deployed-binding attestation. No staging requests were needed. These omissions follow the three-finding scope. Source and `spec/` were not edited; the only owner-checkout write is this report.

**Next action:** coordinator may record these three differences as resolved for this exact candidate, preserving other release conditions and unexecuted gates.
