# Independent review brief: commit cce9e1d

Goal: the owner wants manifest.page built to the specification in `spec/`. This review is the independent adversarial check that `AGENTS.md` requires for protocol, signing and deployment-header code. The author was Claude. Do not edit source files. Write findings to `factory/reviews/codex-cce9e1d.md`.

## Scope

- `packages/protocol/src` and `packages/protocol/test`
- `apps/web/src/studio`, `apps/web/src/middleware.ts`, `apps/web/src/surfaces.ts`
- `tests/e2e/studio-enroll.ts`

## Contracts

- `spec/PROTOCOL.md` sections 2, 3.1, 4, 5.3 and 9. `spec/conformance/` (schema, vectors, fixtures, `reference.py`).
- `spec/ARCHITECTURE.md` MP-ARC-005 to MP-ARC-007 and MP-SEC-004.
- `spec/policy.json` origins.

## Questions to answer with evidence

1. Does `verifyProof` implement every MP-PRO-041 check, in a safe order, and agree with `reference.py` on accept and reject? Try to construct a proof that one accepts and the other rejects.
2. Is `derSignatureToRaw` correct for every DER edge case (long-form lengths, minimal integers, range, trailing bytes)?
3. Is `canonicalize` RFC 8785 for the restricted value set, and does `parseJsonRejectingDuplicates` reject everything it must (duplicate members including `__proto__`, depth, invalid escapes, lone surrogates)?
4. `verifyRegistration` does not check credential identity as MP-PRO-030 lists. What exactly must it check, and what attack does the gap allow?
5. Enrollment in `apps/web/src/studio/passkey.ts`: can a cancelled, failed or replayed ceremony leave a usable publisher, or a stored publisher whose proof does not verify?
6. Host gate in `middleware.ts`: can any request reach the wrong surface, bypass the gate through static assets, or flip surface through headers? Is the CSP sufficient for MP-SEC-004?
7. The verifier profile (origin and RP ID) comes from Worker vars and reaches the client through data attributes. Can a production build ever accept a development origin?

## Bar

Report only defects a user or attacker could hit, or contradictions with the spec. For each: severity, file and line, a failing input or reproduction, and the spec clause. Run `bun run test` and add a failing test as a code block in the report where one proves the finding. State what you checked and found sound, in one line each.
