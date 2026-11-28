import csv, sys
root = '/Users/iam/Developer/manifest-page-worktrees/audit'
WP = {
 'WP0 Core operation registry and contract checks': (
  ['packages/core/src/service.ts','packages/core/src/params.ts','packages/core/src/boundary.ts','packages/core/src/wire.ts','packages/core/src/index.ts','packages/core/tsconfig.json','tests/unit/boundaries.test.ts','tests/api-fixtures/'],
  'API-002 API-016 API-020 API-025 API-028 API-029 ARC-002 ARC-003'),
 'WP1 Protocol residuals and proof tests': (
  ['packages/protocol/'],
  'PRO-010 PRO-011 PRO-013 PRO-020 PRO-041 PRO-070 SEC-001 SEC-005 QA-001'),
 'WP2 Content policy and Markdown corpus': (
  ['packages/content/','fixtures/markdown/'],
  'ARC-013 PRO-003 PRO-080 CNT-002 CNT-003 CNT-004 CNT-006 EDT-003'),
 'WP3 Editor fidelity and one preview builder': (
  ['packages/editor/'],
  'EDT-001 EDT-002 EDT-004 EDT-005 EDT-006 EDT-007 PRO-082'),
 'WP4 Image pipeline and edition freeze': (
  ['packages/core/src/freeze.ts','packages/core/src/content-policy.ts','packages/core/src/measure.ts','packages/core/src/ops/asset.ts','packages/adapters-browser/src/media/','apps/web/src/studio/images.ts'],
  'EDT-008 EDT-009 CNT-001 CNT-005 PRO-081 SEC-009 ARC-015 API-008 API-032 LOC-002 DRF-001'),
 'WP5 Storage lifecycle, backup and import': (
  ['packages/adapters-browser/src/storage/','packages/adapters-browser/test/','packages/core/src/ops/project.ts','packages/core/src/ops/library.ts','apps/web/src/studio/backup.ts','apps/web/src/pages/studio/import-project.astro'],
  'ARC-004 ARC-011 ARC-012 SEC-007 DAT-001 DAT-003 DAT-004 DAT-005 DAT-007 LOC-004 LOC-005 LOC-006 LOC-007 LOC-008 API-005 API-011 API-021 API-022 API-026 PRO-050 PRO-060 PUB-006 PUB-009 ACT-010'),
 'WP6 Draft links and draft import': (
  ['packages/core/src/draft-share/','packages/core/src/ops/draft-share.ts','apps/web/src/pages/draft.astro','apps/web/src/draft/','apps/web/src/pages/studio/import.astro'],
  'DRF-002 DRF-003 DRF-004 DRF-005 DRF-006 DRF-007 DRF-008 API-033'),
 'WP7 Reader, catalog pagination and library view': (
  ['packages/reader/','apps/web/src/reader/','apps/web/src/pages/read.astro','apps/web/src/pages/library.astro','packages/core/src/ops/catalog-list.ts'],
  'RDR-001 RDR-003 RDR-004 RDR-005 RDR-009 RDR-010 CAT-001 CAT-002 CAT-003 CAT-005 CAT-006 CAT-007 API-007 A11Y-006 A11Y-008 PRO-006 PRO-084 SEC-003 SEC-006 CNT-007'),
 'WP8a Core publishing, catalogs and credentials': (
  ['packages/core/src/publish.ts','packages/core/src/publish-state.ts','packages/core/src/editions.ts','packages/core/src/bundles.ts','packages/core/src/review.ts','packages/core/src/workspace.ts','packages/core/src/author-state.ts','packages/core/src/envelope.ts','packages/core/src/thaw.ts','packages/core/src/deps.ts','packages/core/src/ops/catalog.ts','packages/core/src/ops/credential.ts','packages/core/src/ops/publisher.ts','packages/core/test/'],
  'PUB-005 PRO-004 PRO-030 PRO-031 LOC-003 API-009 API-012 API-013 API-014 API-015 API-023 API-024 API-027 API-031 CAT-004 EDT-010 DAT-002 SEC-002 ACT-006 ACT-012 RSS-001 RSS-004'),
 'WP8b Studio publishing and settings UI': (
  ['apps/web/src/studio/publish.ts','apps/web/src/studio/PublishDialog.svelte','apps/web/src/studio/SettingsDialog.svelte','apps/web/src/studio/passkey.ts','apps/web/src/studio/setup.ts','apps/web/src/studio/publisher.ts','apps/web/src/studio/Studio.svelte','apps/web/src/studio/writing.ts','apps/web/src/studio/author.ts','apps/web/src/studio/dialog.css','apps/web/src/pages/studio/index.astro','apps/web/src/pages/studio/publications.astro','apps/web/src/pages/studio/settings.astro','tests/e2e/journey.ts','tests/e2e/signin.ts','tests/e2e/studio-enroll.ts'],
  'PUB-001 PUB-003 PUB-004 PUB-007 PUB-008 LOC-001 ARC-010 ARC-016 CNT-008 EDT-011 API-001 API-030 RSS-002'),
 'WP9 Worker routes, public docs and discoverability': (
  ['apps/web/src/worker.ts','apps/web/src/middleware.ts','apps/web/src/surfaces.ts','apps/web/src/layouts/','apps/web/src/pages/index.astro','apps/web/src/pages/docs/','apps/web/src/pages/about.astro','apps/web/src/pages/privacy.astro','apps/web/src/pages/contact.astro','apps/web/public/','apps/web/astro.config.ts','apps/web/wrangler.jsonc','tests/e2e/worker-gate.test.ts','tests/unit/surfaces.test.ts'],
  'ARC-001 ARC-005 ARC-006 ARC-014 SEC-004 SEC-008 SEC-010 AGT-001 AGT-003 AGT-004 PRO-001 PRO-002 OPS-001 ACT-013'),
 'WP10 Agent surfaces: describe, bridge, CLI, WebMCP, provider adapter': (
  ['packages/cli/','apps/web/src/bridge/','packages/core/src/ops/system.ts','packages/core/src/signer/'],
  'API-003 API-004 API-006 API-010 API-017 API-018 API-019 AGT-005 AGT-006 PRO-032 A11Y-009 ACT-001 ACT-002 ACT-003 ACT-004 ACT-005 ACT-007 ACT-008 ACT-009 ACT-011 ACT-014'),
 'WP11 Offline service worker and storage durability': (
  ['apps/web/src/sw/','apps/web/src/studio/persistence.ts','apps/web/src/studio/update.ts'],
  'ARC-007 ARC-009 OPS-002 OPS-003 DAT-006 DAT-008 LOC-009 EDT-012'),
 'WP12 Accessibility, journey suites, CI and diagnostics': (
  ['package.json','.github/','tests/e2e/a11y/','tests/e2e/sizes.ts','tests/e2e/network.ts','tests/e2e/offline-journey.ts','packages/brand/test/','apps/web/src/studio/diagnostics.ts'],
  'A11Y-001 A11Y-002 A11Y-003 A11Y-004 A11Y-005 A11Y-007 AGT-002 AGT-007 QA-002 QA-003 QA-005 QA-006 OPS-004 OPS-006 DAT-009 PRO-083 RSS-003'),
 'WP13 Print (core)': (
  ['packages/print/','packages/print-browser/','apps/web/src/pages/studio/print.astro','apps/web/src/print/'],
  ' '.join(f'PRT-{n:03d}' for n in range(1, 29))),
 'WP14 Factory records and release gates (coordinator)': (
  ['factory/gates/','factory/evidence/','factory/checkpoints/','factory/release-manifest.json'],
  'FAC-001 FAC-002 FAC-003 FAC-004 FAC-005 FAC-006 FAC-007 FAC-008 FAC-009 FAC-010 QA-008 QA-009 OPS-005'),
}
rows = {r['id']: r for r in csv.DictReader(open(f'{root}/factory/coverage.tsv'), delimiter='\t', quoting=csv.QUOTE_NONE)}
open_core = {i for i, r in rows.items() if r['scope'] == 'core' and r['status'] not in ('done', 'blocked-owner')}
seen = {}
bad = []
for name, (paths, ids) in WP.items():
    for i in ids.split():
        i = 'MP-' + i
        if i in seen: bad.append(f'{i} in {seen[i]} and {name}')
        seen[i] = name
        if i not in rows: bad.append(f'{i} unknown')
        elif i not in open_core: bad.append(f'{i} is not open core ({rows[i]["status"]})')
bad += [f'{i} not in any package' for i in sorted(open_core - set(seen))]
allp = [(p, n) for n, (ps, _) in WP.items() for p in ps]
for a, na in allp:
    for b, nb in allp:
        if na != nb and (a == b or (a.endswith('/') and b.startswith(a))):
            bad.append(f'path {b} ({nb}) overlaps {a} ({na})')
if bad:
    print('\n'.join(bad)); sys.exit(1)
print(f'{len(open_core)} open core ids, each in exactly one of {len(WP)} packages; no shared paths')
if '-v' in sys.argv:
    for name, (paths, ids) in WP.items():
        print(f'\n{name} [{len(ids.split())}]\n  ids: {" ".join("MP-"+i for i in ids.split())}\n  paths: {"; ".join(paths)}')
