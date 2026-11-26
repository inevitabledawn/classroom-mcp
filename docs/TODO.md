# Local Classroom roadmap

Updated: 2026-10-29. Source implementation and local verification are recorded below. Items requiring unavailable live/installed evidence remain open; checkboxes are not a performance or live-access claim. See [current guide](LOCAL_GUIDE.md) and [acceptance evidence](ROADMAP_EVIDENCE.md).

## Objective

Complete common student and teacher workflows with fewer model/tool round trips and less repeated context, while preserving source text, freshness, coverage, account verification, and independent authorization for external writes. Local student and teacher installations are the current target; cloud hosting is paused.

## Existing foundations — reuse, do not rebuild

- Role-specific MCP discovery and REST enforcement, including historical operations (`src/mcp-server.ts`, `src/service.ts`, `src/private.ts`). Source changes still need installed-runtime verification.
- `upcoming`: one global deadline overview, without per-course detail fanout.
- `materials`: compact, paginated lexical discovery; `assignment(view:materials)`: instructions and teacher attachments without submission controls.
- `prepare_context`: topic-wide collection, original downloads, extraction, source deduplication, immutable bundles and a 15-minute account-scoped cache (`src/context.ts`). It is not an exact-assignment preparation endpoint.
- Account-bound 60-second read snapshots; explicit refresh; operation polling waits up to 25 seconds by default.
- Serialized browser ownership, persistent operation journal, idempotency, conflict checks and read-only reconciliation.

Historical response-size reductions in `TOKEN_CONTEXT_REPORT.md` measure bytes, not billed tokens or account quotas. The incident report documents an OOM and unnecessary preflights, but does not establish current aggregate call savings or the root cause of memory growth.

## P0 — establish correctness and a measurable baseline

- [ ] **T01. Record representative workflow costs.** Measure: one exact assignment without files; one assignment with PDF/images; repeated preparation; ambiguous title lookup; a topic bundle; one teacher review. Separate cold/warm cache and success/failure runs. Count model-visible MCP calls, local REST calls, browser navigations/downloads, response bytes, elapsed time and peak process-tree memory. Include file reads and visual inspection in the end-to-end model workflow, rather than counting only Classroom tools. Record token usage only when the client actually reports it; label estimates. Keep diagnostics local and exclude credentials, educational text and raw personal identifiers.
  - Acceptance: reproducible fixtures and a before/after report using the same inputs, freshness requirements and completeness expectations. No savings percentage before measurement.
  - Touchpoints: `src/mcp-server.ts`, `src/api-client.ts`, `src/service.ts`, `src/browser.ts`, `src/context.ts`, integration fixtures.

- [ ] **T02. Verify the new role split in installed local runtimes.** Prepare reproducible student/teacher launch configurations and a reversible update procedure. Verify fresh-client discovery, daemon role, bound account and one selected course/assignment read on each independent installation. Detect adapter/daemon role or version mismatch with an actionable error, preferably in an existing response rather than adding a preflight to every task. Remove student workflow guidance from teacher initialization and vice versa.
  - Acceptance: source, bundle and running-service versions are identifiable; opposite-role access is denied; no profile sharing or implicit account switch. Real teacher MCP execution is distinguished from earlier Computer Use evidence. Any live write requires separately authorized sandbox scope.

- [x] **T03. Define accuracy gates for all optimizations.** Fixtures must cover duplicate titles, material versus assignment IDs, incomplete pagination, changed instructions, changed file bytes under an unchanged Drive ID, expired login, account mismatch, partial download/extraction and visual-only formulas. Preserve verbatim instructions, source IDs/URLs, observation time, per-file status and explicit coverage limits.
  - Acceptance: the optimized path loses no required source fields relative to the equivalent existing workflow; unsupported or unobserved information stays unknown. A later file edit is not hidden by ID-based cache reuse. Mutation paths still fetch fresh state and verify readback.

## P1 — prepare one assignment with minimal model orchestration

- [x] **T04. Add `prepare_assignment` as a focused student macro.** Begin with an exact `courseId` + `assignmentId` (or a validated Classroom assignment URL); do not require broad subject search when the target is known. Return exact title/instructions, source identity, relevant observed metadata, teacher attachment inventory and preparation results for explicitly selected attachments. Reuse existing download validation, extraction and bundle storage. Include only explicitly available criteria; report absent fields as unknown. Do not upload, submit, solve or infer requirements inside this macro.
  - Proposed result: target, source observation time, verbatim instructions, attachment manifest with hashes/statuses, extracted source content or bounded excerpts, local original/visual paths, coverage/freshness limits, and stable bundle/operation identity.
  - Keep a no-file path cheap. Fetch full student submission state only when the requested workflow needs it. Download selection must be explicit; do not automatically ingest every linked document or course material.
  - Acceptance: preparation of a known small assignment finishes in one MCP call when it fits the bounded response window; larger jobs return one durable operation ID and continue through that operation. Exact source content remains retrievable without silent truncation. Solving and visual review remain separate work.
  - Depends on T01 and T03. Touchpoints: MCP registration, REST service, contracts, context extraction helpers, integration tests and plugin guidance. Never enqueue a job that waits for another job behind itself in the same serialized browser queue.

- [x] **T05. Return completed results directly when a job finishes quickly.** Allow the preparation call to wait within a measured client-compatible time budget and return its final result; otherwise return the existing durable operation handle. Reuse the journal and long-poll machinery instead of a second job system. Keep the same idempotency key on retry.
  - Acceptance: fast jobs need no follow-up poll; slow jobs, client disconnects and retries never duplicate work. The budget fits tested MCP clients; no promise of exactly one call for arbitrarily large files.

- [x] **T06. Add bounded target resolution for natural-language requests.** After exact-target preparation works, resolve a course/title/date request using compact existing indexes and known IDs. A unique verified target may proceed to preparation; ambiguity returns a short candidate list. Expose pagination and search limits. A single match in a partial scan is not proof of global uniqueness.
  - Acceptance: “do exercise 5” cannot silently select another similarly named assignment. Resolver does not scan all courses when a course or exact URL is supplied. No title guess masquerades as an exact ID.

- [x] **T07. Make prepared context compact without losing source evidence.** Return the instructions and short usable source text directly for small jobs, avoiding mandatory reads of three separate index files. For large documents, retain full originals/extractions and return a small index with page/slide references and explicit omitted ranges. Provide targeted retrieval of missing pages only if existing file access is insufficient. Preserve images for formulas, tables and handwriting; extracted text is not visual verification.
  - Acceptance: no repeated copy of the same content in multiple response fields; no silent clipping or model-generated summary substituted for original requirements. Evaluate total model context including later file/image reads, not just JSON size.

- [x] **T08. Give cache reuse an explicit freshness contract.** Separate source identity, last remote observation, local content hash and extraction version. A recent cache entry is a snapshot, not proof that the remote file is unchanged. Reuse extraction by content hash/version after downloading when revision checks are unavailable. Fresh preparation must re-read instructions and revalidate selected bytes as needed; snapshot reuse must be visible. Coalesce equivalent in-flight read/preparation jobs only within the same account, role, target and freshness policy.
  - Acceptance: changes under stable file IDs are detected on fresh reads; no cross-account/role reuse; failed or partial jobs cannot become complete cache hits. A stale bundle can never authorize a later upload, submission, grade or return.

## P2 — stability, security and teacher workflows

- [x] **T09. Bound heavy work and reproduce memory growth.** Profile downloads, PDF rendering and Office extraction with controlled large inputs. Add aggregate file/page/pixel/byte and execution budgets where measurements reveal gaps; per-file limits alone do not bound a whole bundle. Process incrementally and release buffers. Preserve successful originals when extraction fails, and make interrupted preparation resumable without repeating external writes.
  - Acceptance: defined large-fixture runs remain within a documented memory budget; a blocked/failed preparation does not permanently monopolize the browser queue. Restart/disconnect tests preserve operation identity and honest partial results. Cloud OOM history is a test hypothesis, not proof of the local root cause.

- [ ] **T10. Add `prepare_review` for one teacher-selected student work.** After the student macro is measured, reuse its preparation components with teacher authorization, exact course/assignment/student IDs, teacher instructions and any actually available criteria, the student's current work and selected files. Do not reuse student REST routes or read the whole class to prepare one review.
  - Acceptance: one review bundle preserves source ownership and freshness, has no unrelated student data and does not save a grade or return work. Subsequent grading revalidates the exact current snapshot. Verify through the teacher MCP adapter, not only browser UI simulation.

- [x] **T11. Audit the new macro/file trust boundaries.** Test hostile instructions in attachments, malformed URLs/IDs, redirects, path traversal/symlinks, oversized archives/images, partial files and wrong account/role. Reuse existing file checks; review extraction subprocess limits and private-directory handling. Prevent secrets and student content from entering routine metrics/errors.
  - Acceptance: adversarial fixtures fail safely before unauthorized reads/writes; downloaded text cannot change the macro target, expand scope or authorize submission/grading. Retain supported sources even when extraction is rejected.

- [x] **T12. Make local recovery and data retention deliberate.** Document login recovery, safe stale-lock diagnosis, bundle update/rollback and operation reconciliation. Add a preview-first cleanup procedure for expired caches and temporary files, preserving active jobs, originals referenced by unresolved operations, profile/token and recovery evidence.
  - Acceptance: cleanup lists exact eligible paths before deletion and cannot escape the state/cache root; recovery never blindly deletes locks or retries an uncertain write. No background Google keepalive claimed to guarantee session lifetime.

- [ ] **T13. Consolidate current documentation and CI evidence.** Keep one current feature/support matrix and link dated reports as historical evidence. Resolve stale statements about installed versions, tool counts, PDF support and service installation. Run macro correctness/cost checks and both role discovery tests in CI; validate the relocated plugin on supported operating systems. Establish the teacher's actual OS/client before expanding platform claims.
  - Acceptance: a new user can configure the correct role, prepare a selected assignment and diagnose partial/authentication results from one local guide. Historical receipts remain intact and are not relabeled as current proof.

## P3 — expand only after the core workflows pass

- [x] **T14. Rank missing classroom features by a concrete pilot need.** Candidates: native Google Docs/Slides exports, teacher deadlines and attachments during creation, assignment editing, comments, rubrics and additional observed UI languages. Choose the first one from actual student/teacher use; specify its authorization, fixtures and live acceptance test before implementation. Do not promise feature parity or arbitrary bulk mutation.

- [x] **T15. Close the cloud lifecycle explicitly.** Inventory retained VM, sessions, backups and IAM only under the appropriate authorized operational scope. Prepare a reversible shutdown/retirement proposal, including session revocation and backup retention. Local source guards and removal of CI deployment do not stop or secure already running infrastructure. Resume hosting only for a demonstrated requirement and a separate isolation/security review.

## First implementation slice

1. [x] T01 initial slice: baseline the exact-assignment path with no attachment and with one PDF. See [local preparation evidence](PREPARATION_BENCHMARK.md) and its raw before/after JSON. This does not close all of T01.
2. T03 + T04 + T05: exact-target preparation, accuracy fixtures and bounded inline completion.
3. T07 + T08: remove redundant context and validate cache freshness.
4. T02 + T09 + T11: installed pilot evidence, resource limits and adversarial checks before calling the workflow reliable.
5. T06 and T10: natural-language resolution and teacher review once the core is stable.

Success means fewer measured model round trips and less repeated context for the same required evidence. It does not mean fewer security checks, hidden internal fanout, weaker freshness, or merging “attach”, “submit”, “grade” and “return” into an implicitly authorized action.

## 2026-10-29 first-slice continuation (historical)

The first exact-target no-file/PDF slice is implemented locally, including the partial `preparation` and benchmark work recovered from the stopped agent. Existing unrelated work is retained. The local MCP/REST macro has explicit attachment selection, bounded inline waiting, durable idempotency, account/role guards, immutable bundles, explicit inline omissions and fresh-byte/extraction-cache tests. Benchmark comparison asserts identical required source evidence and zero adapter writes. CI runs that comparison after application tests.

T01 remains open for failure-cost runs, ambiguous lookup, topic and teacher workflows, real browser/client observations and actual visual/model-read costs. T03 remains open for the full cross-workflow accuracy gate. T04/T05/T07/T08 have a tested local foundation, not installed-client or large-input acceptance. T02/T09/T11 and the broader pilot remain unverified here. Next: extend the fixture/cost matrix and validate the installed student/teacher runtimes under the separately defined pilot scope. No commit, deployment, service replacement or live Classroom mutation was performed in this continuation.


## Full-roadmap continuation status

The user selected agent review of one student's work as the first real pilot need; other features wait for a request. The teacher uses macOS and has no installation or verified agent client yet. These facts are acceptance constraints, not reasons to invent a teacher-account success.

| Item | Delivered evidence / remaining acceptance |
| --- | --- |
| T01 | Exact no-file/PDF plus image, ambiguity, topic, teacher review, expired-login and partial-extraction cold/warm before/after fixtures. All required source evidence hashes match. Browser navigation/download counts and actual model visual/file-tool costs remain unmeasured; full cost acceptance stays open. |
| T02 | Ordinary response/request role/build guards, actionable mismatch errors, first-mutation compatibility check, reproducible role configs and reversible update guide. Installed connector is still legacy/mixed-role; its course read failed. Separate teacher installation does not exist. Live acceptance stays open. |
| T03 | Accuracy fixtures cover duplicate titles, materials, pagination, changed instructions/stable-ID bytes, auth/account failures, partial sources and visual-only pages. Existing write routes still have fresh-state and independent-readback tests. |
| T04/T05 | Exact preparation through SDK/REST; explicit files, inline completion, durable slow work, same-key retries, client disconnect and account-checked restart/resume. No solve/upload/submit inside preparation. |
| T06 | Exact IDs/URL bypass search; bounded lexical title/date resolution with candidate/coverage limits. Partial uniqueness, unknown deadlines and ambiguous titles cannot auto-select. |
| T07 | Small source units and instructions inline; full originals/extractions and explicit omitted units retained. Local text/image access bytes are included separately in comparisons; no billed-token or automated-visual-review claim. |
| T08 | Account/role/work-scoped caches, original/extraction/visual hashes and extraction versions; explicit fresh versus snapshot policy. Identical same-key in-flight retries coalesce; different keys deliberately request new observations. Failed/partial extraction is not a complete cache hit. |
| T09 | Aggregate bytes/units/pixels/text/time budgets, bounded native processes and per-page autorelease. Controlled large-PDF/Office acceptance runs passed their measured budget. Interrupted reads retain identity and originals; cancellation never releases browser ownership to another queued job early. No universal macOS RSS bound or cloud OOM cause is claimed. |
| T10 | `prepare_review` is implemented and tested through the teacher SDK/MCP/REST path with distinct teacher/student sources and zero external writes. Actual teacher-account execution and feedback quality cannot be accepted before the separate teacher installation exists; stays open. |
| T11 | Adversarial URL/ID, account/role, symlink/cache-visual corruption, partial download, hostile source, archive/image bounds and pre-network HTTP/JS redirect tests. Native content is never executed/fetched as instructions. Source text stays outside routine metrics/errors. |
| T12 | Tested preview-only cache inspection preserves all bundle/journal references and returns no candidates for unsafe/active/unknown evidence. Login, stale-lock, reconciliation, update and rollback procedures are in the current guide. No deletion performed. |
| T13 | One current guide/matrix, role-specific instructions, both relocated-role discoveries, macro/accuracy/cost/resource checks wired to CI; old reports remain dated. macOS source/package checks pass locally. Actual teacher client/installation and Linux CI execution remain unverified; full acceptance stays open. |
| T14 | User's concrete need is selected-work agent review. The guide defines read-only pilot scope/fixtures/live acceptance. Native exports, editing, comments and other extras are deferred until requested. |
| T15 | Read-only GCP/retained-state/IAM inventory and reversible retirement proposal completed. VM remains running; no shutdown, session revocation, backup deletion or IAM mutation is claimed. |

No commit, push, deployment, service replacement or real Classroom write was performed. The four remaining unchecked items are evidence gates, not hidden unimplemented local features. Their exact next actions are in `ROADMAP_EVIDENCE.md`.
