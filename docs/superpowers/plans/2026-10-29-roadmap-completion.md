# Local Roadmap Completion Implementation Plan

> Execute in the current checkout with one writer. The user's prohibition on commits, deployments and real Classroom writes overrides workflow defaults. Preserve all existing edits. Use focused tests and verification-before-completion; no routine approval gate.

**Goal:** Complete every locally executable TODO criterion and collect exact evidence/blockers for acceptance that requires another installation, account or pilot decision.

**Architecture:** Keep the existing serialized browser queue, operation journal, role routes and source bundle store. Share extraction/storage across student and teacher preparation; keep target resolution read-only and bounded. Existing mutation routes continue fresh validation and independent readback.

**Tech stack:** Installed Node 24, TypeScript, Fastify, Playwright, MCP SDK, native PDF/Office extractors. No new dependencies.

**Spec:** `docs/TODO.md` T01–T15; prior first-slice evidence is historical and remains intact.

## Global constraints

- No commit, push, deployment, service replacement, cloud mutation or real Classroom mutation.
- No cross-role/account/profile reuse; no raw source text or identifiers in metrics.
- Mark a TODO complete only against its original acceptance, with external blockers left explicit.

## Review focus

- Missing runtime headers must fail with an upgrade instruction before a write is executed.
- A unique candidate in incomplete coverage cannot resolve automatically.
- Teacher originals and student answers must retain distinct ownership and cache scope.
- Interrupted jobs and disconnected clients must never duplicate external work or silently lose originals.
- Cleanup is preview-only, confined to verified private cache paths and preserves journal-referenced sources.

## Tasks

- [x] Runtime identity implementation and role fixtures; live pilot remains gated (T02/T13): `src/runtime.ts`, `src/api-client.ts`, `src/service.ts`, `src/mcp-server.ts`, runtime/integration/plugin tests. Identify builds on existing responses; deny mismatches before business handlers. Inspect installed student runtime read-only; require the actual separate teacher installation for live teacher proof.
- [x] Bounded resolver (T03/T06): `src/resolution.ts`, student MCP/REST registration and tests. Accept exact IDs/validated URL or bounded course/title lookup. Return candidates and coverage; only verified exhaustive uniqueness resolves. No course enumeration with a supplied course/URL, no hydration of every result.
- [x] Preparation reliability (T03–T05/T07–T09/T11): `src/preparation.ts`, `src/context.ts`, `src/journal.ts`, `src/service.ts`, native extractors and tests. Preserve source evidence, remove duplicate fields, enforce aggregate budgets, hash visual evidence, resume interrupted reads under the same identity, and coalesce only equivalent scoped in-flight jobs.
- [x] Teacher review implementation/SDK fixtures; live teacher acceptance remains gated (T10): `src/review.ts`, teacher MCP/REST registration and SDK tests. Fetch only the selected assignment/student work, explicitly selected teacher/student files; reuse storage/extraction without student routes. Never grade or return.
- [x] Synthetic costs and accuracy/resource matrix; actual browser/model cost acceptance remains gated (T01/T03/T09/T11): benchmark scripts/fixtures plus tests; cold/warm success/failure, resolver/topic/review and controlled large resources. Report browser/model metrics only when measured, retain unknown fields explicitly.
- [x] Recovery guide, preview retention, pilot decision and read-only cloud proposal; operational changes unexecuted (T12–T15): preview-only retention CLI with tests, one current support guide, source-bound cloud inventory/proposal with harmless live reads when accessible. Record missing teacher OS/client and actual pilot feature choice; do not implement an invented need.
- [x] Final local verification: typecheck, application tests, relocated plugin checks, benchmarks, adversarial/resource checks, final diff and preservation audit. Use one independent read-only review as required by the execution skill; fix correctness findings with targeted regression checks.

## Interface ledger

- Runtime headers: service produces role/version/build; LocalClient sends the expected identity on the same request. Server rejects mismatches before mutations; no extra preflight.
- Resolver produces exact target or candidates; preparation consumes exact IDs only. Incomplete resolution is never passed automatically to preparation.
- Student/review preparation feed the same bundle builder with account/role/owner-scoped source identities. No teacher request calls a student endpoint.
- Journal stores stable operation/account identity; retries/resume reuse it. Read preparation may resume; mutation reconciliation never repeats a write.
- Cleanup reads bundle/journal references but never changes them or reads profile/token contents.

## Evidence ledger

Initial working-tree snapshot: `<local-temp-snapshot>` (local-only receipt; not portable tooling configuration).


Final local evidence: 166/166 application tests, typecheck, relocated plugin with both roles, three benchmark commands and final diff/preservation audit passed. Independent read-only review found two P1 defects (active durable timeout and legacy mutation identity); both were reproduced RED and fixed GREEN. Additional redirect, query/fragment compatibility and result-access-budget regressions passed. No independent actionable finding remained; later fixes were verified by focused and full-suite checks rather than a repeated review.

Ruling: Preserve the user's no-commit/no-deployment/no-real-Classroom-write boundary. Cost: installed/live acceptance cannot be fabricated or completed on an unavailable teacher computer; T01/T02/T10/T13 remain explicit evidence gates.
Ruling: Coalesce identical same-key retries only; distinct keys request independent observations. Cost: different-key requests retain their fresh reads rather than gaining speculative cache reuse.
Ruling: macOS RLIMIT_DATA returned EINVAL, so omit that unsupported setting and claim only implemented bounds and measured resource observations. Cost: no universal hard macOS RSS cap or historical cloud OOM explanation is established.

See `docs/ROADMAP_EVIDENCE.md` for the self-contained receipt and exact next external steps. No commits or cleanup of the existing working tree occurred.
