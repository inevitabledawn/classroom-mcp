# Classroom Local API and MCP implementation plan

> Historical document. For current setup and supported behavior, see the [documentation index](../README.md).

The original requirements remain in `classroom-local-api-task.md`. This document records the accepted implementation decisions and the order of work. A working Google session is a feasibility gate; local tests cannot establish that Google permits this integration.

## Outcome and boundaries

Build a local service for one account that reads Classroom courses and assignments, downloads a selected attachment, attaches one prepared local file, and separately turns in an ordinary assignment. Questions, Forms, external links, and unknown types are read-only. No Google Cloud project, OAuth client, API key, frontend, scheduler, notifications, AI homework generation, remote access, or automatic deletion. Real upload and turn-in require separate authorization identifying the assignment, file, and whether final submission is included.

Do not create courses, alter teacher content or grades, reclaim work, bypass MFA or challenges, or change unrelated account settings. Keep credentials and private Classroom content out of source and ordinary logs. Do not commit, publish, deploy, register Codex MCP configuration, or install a LaunchAgent without separate authorization.

## Architecture

- Node.js 24 LTS, TypeScript, pinned npm dependencies and lockfile; Playwright with installed Chrome and a dedicated persistent profile. Do not change the machine's global Node runtime.
- One local daemon owns the browser, session, serial browser queue, and file operation journal. REST is the execution boundary; a stdio MCP adapter and CLI call the REST API.
- Chrome runs without a window for normal work. Manual `login` is the only action that opens a window for sign-in/MFA. The headed context closes before headless use of the same profile. The first successful login binds the profile to a verified account identity; ambiguity or account change blocks operations.
- UI automation is the initial mechanism. Use an internal request only after observing and verifying that specific operation; label each operation `ui`, `observed_request`, or `hybrid`. Do not invent selectors, payloads, or successful interactions.
- Browser profile, token, journal, and files live outside source under user-only permissions. The installed daemon build must not depend on Desktop access. A user LaunchAgent can start it after macOS login; sleep and logout are outside its availability guarantee.

## REST and data contracts

`GET /health` reports process/browser/queue independently of authentication. `GET /session` reports sign-in, account binding, and last access proof. `POST /session/login` and `/session/login/complete` manage manual sign-in. `GET /courses`, `/courses/:courseId/assignments`, and `/courses/:courseId/assignments/:assignmentId` return source IDs/links, observed fields, explicit unknowns, completeness and observation time. `POST .../attachments/:attachmentId/download`, `POST .../submission/attachments`, and `POST .../submission/turn-in` start durable operations and return 202 plus an operation ID. `GET /operations/:operationId` reads status; `POST /operations/:operationId/reconcile` only checks the result, without repeating a mutation.

Courses, assignments, deadlines, submissions, attachments, capabilities, list results, and operations have common validated schemas. Preserve raw text, Unicode, source IDs and links. Deadline status distinguishes `known`, `none`, `unavailable`, and `parse_error`; normalize a timestamp only with proven timezone semantics. Submission state distinguishes `not_submitted`, `submitted`, `returned`, and `unknown`. Keep teacher and student attachments separate. A list is complete only with positive pagination/lazy-load evidence. Expose operation support and implementation verification separately.

Download ordinary Drive originals and verified exports for Docs (PDF/DOCX), Sheets (PDF/XLSX), and Slides (PDF/PPTX), defaulting to PDF. External links, folders, Forms, and unknown types receive explicit unsupported reasons. Validate response and file type in a temporary file, including a legitimate HTML source case; publish with a unique safe filename, size and SHA-256. Upload one regular readable file by relative path within a configured root, rejecting escapes and symlinks, enforce an initial 100 MiB limit, and stage a private hashed copy before the browser action. Never treat Drive upload alone as a confirmed Classroom attachment.

Serialize all browser actions. A turn-in requires expected state, the full expected attachment ID set, and explicit `allowEmpty` for no attachments. Re-read target/account/type/state before a mutation; compare ID sets; report `state_conflict` or `already_submitted` without a click. Independently read back any result. Every mutation requires an `Idempotency-Key`; one key plus identical payload returns its prior operation, and a changed payload is rejected. Record the stage durably before external action. On restart, interrupted mutations are reconciled, never blindly replayed. Unresolved `outcome_unknown` blocks new mutation of that assignment. Stable error codes include `login_required`, `challenge_required`, `account_mismatch`, `access_denied`, `unsupported_operation`, `state_conflict`, `outcome_unknown`, `browser_unavailable`, and `queue_full`.

HTTP binds only to `127.0.0.1` and requires a local Bearer token on every route, including health. Validate Host, Origin, body type/size and schemas; do not enable CORS. The stdio MCP adapter reads its token from a protected local file, writes diagnostics to stderr, and uses common REST validation. Tool annotations do not grant upload or submission authority.

## Work order and evidence gates

1. **Feasibility:** save this plan; bootstrap local Node/Playwright; open dedicated profile for manual sign-in; close it and prove a headless authenticated Classroom read. If the account is unavailable, record `login_required` precisely and continue independent implementation.
2. **Service foundation:** shared schemas, configuration, secure HTTP boundary, serial queue, durable operation journal; contract and recovery tests.
3. **Session and reads:** verified account binding; courses, assignments, deadlines, submission states, attachments and completeness, checked against actual UI.
4. **Files:** selected downloads/exports and safe upload staging, with local path/response tests and a real selected download when available.
5. **Mutations:** separate attach and turn-in with idempotency, readback and reconciliation; local tests first, real action only on an explicitly authorized target.
6. **Integration:** stdio MCP via the official SDK, CLI, user LaunchAgent installation/uninstallation preserving data; SDK client and restart checks.
7. **Acceptance:** independent review, typecheck/test/build, live read and selected download, authorized upload and turn-in checks, and a mechanism/verification report for every operation. A feature with local tests but no Google proof is labeled accordingly.

One writer owns this checkout at a time. Reviewers may inspect independently. The orchestrator fixes shared contracts before dependent tasks, verifies consequential findings against source or tests, and tracks stage status in `docs/PROGRESS.md`.
