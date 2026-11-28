# Production deploy, 2026-11-27

- Commit 402370961124697bbf1b7e79ce566087d273117a, build id 7283048426409fa0, `bun.lock` SHA-256 in `bun.lock.sha256`.
- Worker `manifest-page`, version c931d421-b242-4427-bec8-a62187b6fa6e at 100%, on the custom domains `manifest.page` and `studio.manifest.page`. First production deploy: there is no earlier version to roll back to.
- Bindings: `USAGE` (D1 `manifest-usage`, 0cf198de-2759-43d7-9eec-2afcc83e11e8, created by this deploy), `USAGE_LIMIT` (namespace 4203, 10 per 60 s), `ASSETS`, five variables and the secret `USAGE_HASH_KEY` (from a file outside the repository; a copy is in the owner's password manager). Observability off.
- Before: `deploy-preflight.sh production` passed in a clean clone; rehearsal under the production names passed (`rehearsal-deploy-check.out`, 156 ok, 0 failed; `rehearsal-hosts.out`). The whole `test:e2e` chain passed in one run on this commit (2,130 ok lines, /write 383,589 of 384,000). Codex's reviews of 2026-11-26 and 2026-11-27 have every finding matched or settled by a recorded ruling (`factory/reviews/codex-rerun-2.md`).
- After: `deploy-check.sh` 120 ok, PASS (`deploy-check.out`); `hosts.ts` PASS (`hosts.out`). That journey made a virtual passkey and published one issue, so production's usage counts hold one synthetic passkey, publication and issue.
- Email: MX and TXT the same before and after (`dns-before.txt`, `dns-after.txt`; only the order dig printed differs).
- D1: before, only `manifest-usage-staging`; after, that and `manifest-usage` (`d1-before.txt`, `d1-after.txt`).
- Authorization: the owner's words of 2026-11-23 and 2026-11-27 in `factory/trail.md`.
- Ran by Claude Opus 5.5 (claude-opus-5-5), coordinator.
