# Teacher Tools Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans for inline implementation and one final independent review.

**Goal:** Add teacher course, assignment, submission, grade, download and assignment-authoring tools to the existing local MCP service.

**Architecture:** Keep the existing account-bound browser, serial queue, operation journal and file validation. Put teacher UI handling in a separate module, called by BrowserAdapter; expose typed REST routes and MCP tools without changing student contracts.

**Tech Stack:** Existing TypeScript, Zod, Fastify, Playwright and MCP SDK; no new dependencies.

**Spec:** User request in this session: approximately equivalent teacher-side functionality, including courses, assignments, student work, grades and assigning work.

## Global Constraints
- Preserve student tools and the dedicated profile's account binding.
- Unknown mutation outcomes block retries until read-only reconciliation.
- No commits, deployment or changes to real school classes.
- Live sandbox: `teacher@example.test` teacher; `student@example.test` authorized test student (addresses redacted for publication).
- Ruling: directory has no Git metadata; use .work-backups/teacher-tools-2026-10-23 instead of worktrees/commits. Execute authorized local changes without a redundant plan-approval gate.

## Review Focus
- Wrong account or student-only role must fail before mutation.
- Stale grades, state or attachments must fail before mutation.
- Duplicate titles and unknown create outcomes must never produce a blind retry.
- Missing/virtualized rows must not be reported as complete coverage.
- Downloads must resolve a fresh student attachment and preserve file validation.

### Task 1: Contracts and service
Files: src/teacher.ts, src/contracts.ts, src/service.ts, src/journal.ts, src/teacher.test.ts.
- [x] Test teacher routes, validation, optimistic concurrency, idempotency, unknown outcomes and journal blocking (first fail on absent routes).
- [x] Add typed teacher adapter methods, bounded reads and journaled writes: create, grade, return; reuse operations/reconcile.
- [x] Run targeted service tests and typecheck.

### Task 2: Browser adapter
Files: src/teacher-browser.ts, src/browser.ts, src/teacher-browser.test.ts.
- [x] Observe sandbox UI for teacher role, courses, assignments, submissions, work details and grade/return controls.
- [x] Add fixture tests before implementation: role rejection, ambiguous rows, stale grade and account changes.
- [x] Implement teacher reads, authoring, grade and return with fresh readback; expose unsupported files explicitly.
- [x] Run browser fixture tests and perform authorized sandbox UI checks; distinguish fixture proof from adapter live proof.

### Task 3: MCP and documentation
Files: src/mcp.ts, scripts/test-plugin.mjs, plugin/skills/classroom/SKILL.md, README.md, docs/TEACHER_TOOLS.md.
- [x] Add tool registration and package discovery checks, document narrow initial scope and usage.
- [x] Run npm test, npm run typecheck, npm run test:plugin.
- [x] Independent review and fix material findings; record live checks and remaining limitations.

## Verification results
- Full suite: 112/112 passed; typecheck passed.
- Plugin package: fresh-process discovery of 22 tools, moved runtime/CLI and REST health passed.
- Independent review findings fixed: missing attachment IDs and selected-panel scoping, ambiguous assignment rows, confirmation grade verification. Regression coverage also fixes clearing previous multi-student selections.
- Live Computer Use sandbox: synthetic PDF submitted, graded 10/10, returned; student reload confirms Marked 10/10.
- Not deployed or installed. Dedicated teacher-profile login and live execution of the new adapter remain unverified; the existing school profile is preserved.
