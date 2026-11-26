# Teacher tools — 0.5.0

Current source adds `prepare_review` for one explicitly selected work. See [LOCAL_GUIDE.md](LOCAL_GUIDE.md) for the current support matrix and live acceptance limits. The dated observations below remain historical.

The 2026-11-03 review update adds native Google exports, spreadsheet/code/text extraction, additional macOS image decoding and explicit agent inspection tasks. See [REVIEW_SUPPORT.md](REVIEW_SUPPORT.md) and [TEACHER_START.md](TEACHER_START.md) for the transferable Codex/Mac pilot.


Run both daemon and MCP adapter with `CLASSROOM_ROLE=teacher`; the default student installation does not expose teacher tools and rejects teacher REST requests. Generate MCP configuration and install the local service with the same role environment. Use an independent private profile and OS account or computer. The role does not grant Google Classroom teacher permissions.

## Local pilot update — 2026-10-25

The current focus is Codex on two separate Macs: reading selected student work, reading existing grades, creating basic assignments and returning checked work. The Codex skill now routes teacher requests directly to teacher tools and explains grade-only reads and paging through material-only pages.

Assignment lists skip only an unambiguous material link belonging to the requested course; unknown and ambiguous rows still fail. Pagination offsets continue to count visible rows, so an empty page may still have `nextPage`. Selected work reads validate student identities and duplicates across the table but parse the grade only for the selected student; an unrelated unsupported grade no longer blocks that work. Grade-list reads still reject an unsupported grade instead of inventing a value.

A new independent SDK-over-stdio test exercises teacher course/assignment/work/grade reads, assignment creation, polling, stale-return rejection, successful return, independent state readback and idempotent retries. Browser fixtures separately exercise actual selectors, downloads and journal-before-action behavior. These tests use synthetic data, not a live teacher account. A read of the currently bound local account returned zero visible teacher courses (`complete:false`); live creation/return verification therefore remains pending on a teacher-authorized test course.

Validation: all 122 application tests and the relocated plugin package check passed. The local daemon was updated with the prior application and LaunchAgent plist retained for rollback. The local Codex marketplace and plugin were installed through the Codex CLI. A fresh process launched from the installed plugin discovered all 22 tools, including nine teacher tools, and retained the authenticated Google session. Restart the Codex session to load the newly installed plugin and skill; the existing conversation's tool catalog is not proof of reloading. These source changes have not been published to GitHub.

The local service now exposes nine teacher tools alongside the thirteen student tools. Student contracts remain unchanged. No Google API credentials or additional dependencies were introduced.

| Tool | Behavior |
| --- | --- |
| teacher_courses | Visible courses under Teaching, account-bound 60-second cache |
| teacher_assignments | Bounded page of published assignment references; details/points/files require the detail tool |
| teacher_assignment | Fresh title, instructions, maximum points and teacher attachments |
| teacher_submissions | Fresh bounded page of student states and current grades |
| teacher_submission | Fresh selected student's state, grade and attachment links; resolves Classroom grading-viewer file IDs |
| teacher_download | Download selected student PDF, PNG, JPEG or Office binary original with existing content checks and private file publishing |
| teacher_create_assignment | Publish title, instructions and integer maximum points to all current students |
| teacher_set_grade | Save one numerical grade using exact expected grade/state/attachment IDs |
| teacher_return_work | Return one graded, submitted work after exact snapshot verification |

REST routes use `/teacher/courses`, `/teacher/courses/:courseId/assignments`, the assignment detail path and `.../submissions/:studentId`. POST suffixes are `/grade`, `/return` and `/attachments/:attachmentId/download`. Assignment creation POSTs to the course assignment collection. All POSTs require an idempotency key and return an operation ID; use the existing operation/reconciliation routes.

## Safety and scope

Teacher access is established from the course's Marks navigation before reading work or changing it. Every page and mutation checks the owning adapter's account fingerprint. Account-specific URL prefixes are preserved. IDs, finite nonnegative grades, maximum points and exact attachment sets are validated. A student account or unrecognized UI fails closed.

Grades and return operations are not cached. Saving a grade does not return it. A new assignment publishes to all current students without a deadline or attachments; it is not a general assignment editor. Creation can autosave a draft, so the durable journal is written before typing. Unknown creation blocks course mutations; if no created ID was captured, title similarity cannot resolve it and manual inspection is required. Unknown grades/returns block the assignment and are reconciled by fresh reads without repeating the action.

List results are bounded visible UI snapshots, always `complete:false`. Submission summaries explicitly have `detailLoaded:false`; their empty attachment arrays do not mean the student attached nothing. Read the selected submission before writes/downloads. Selected-panel reads reject missing/duplicate attachment IDs and wait for visible loading to settle; this is a UI heuristic, not a server-side completeness guarantee. Ambiguous assignment rows fail instead of silently disappearing. A null nextPage means no continuation is currently visible, not that the course is exhausted. IDs detect additions/removals, not edits to the contents of an existing Drive file. Native Google exports, private-comment posting, rubrics, deadline scheduling, attachments on creation, assignment editing/deletion and whole-course analytics are outside this increment.

The runtime handles the observed English teacher UI and selected Russian control labels. Return confirmation currently requires the observed English points wording; other wording fails before confirmation. Other localizations or changed DOM structure may fail closed and need new observed fixtures.

## Evidence

On 2026-10-25, an authorized live UI simulation used the existing teacher account and `Classroom AI — Teacher Sandbox` course `example-course-id`. The existing synthetic notebook image opened in the grading viewer; its current 7/12 grade was read without modification. A new assignment, `TEST 5 — Teacher workflow · 2026-10-25` (`example-assignment-id-1`), was published with a maximum of 10 and explicit technical-test instructions. The existing synthetic student marked it done without attachments. The teacher saved the prescribed technical score 10/10, reloaded to confirm persistence, and returned that single submission. The teacher UI confirmed `1 submission returned`; an independent student-page reload showed `Marked` and 10/10. Evidence: `outputs/teacher-live-2026-10-25/student-returned.jpg`. The new test assignment remains in the sandbox. No previous grade was changed. This is live Computer Use evidence, not live execution of the MCP adapter: the installed local daemon remains bound to the separate school account.

On 2026-10-23 the sandbox teacher account created course `example-course-id` and assignment `example-assignment-id-2`. The user-authorized second account joined, uploaded `synthetic-student-work.pdf` and handed it in. The teacher entered 10/10 and returned it. Reloading the student's page showed `Marked` and 10/10. PDF text was visible in the teacher's grading viewer. This was live browser UI testing through Computer Use, **not a live run of the new daemon adapter**.

The teacher adapter has local browser fixtures for account prefix preservation, role/account rejection, duplicate students, unknown grade formats, stale snapshots, missing attachment IDs, selected-panel scoping, autosave ordering, previous multi-student selections, changed confirmation grades, ambiguous assignment rows, assignment creation and binary download. REST tests cover validation, idempotency, unknown-outcome blocking, read-only reconciliation and rejected download content. Verification completed: 112/112 tests passed, TypeScript check passed, and plugin packaging/runtime/CLI/REST checks passed. Package checks discover all 22 tools (including the nine new teacher tools) in a fresh MCP process.

## Running with a teacher account

Keep the existing school/student profile intact. Use a separate `CLASSROOM_STATE_DIR`, upload/download directories and `CLASSROOM_PORT` for a teacher instance, or sign in as the teacher when initially provisioning a new installation. Start its daemon, run the existing interactive `login` command with the same environment and complete Google sign-in personally. Do not delete `account.sha256` or reuse an existing bound state directory for a different account. Point the MCP client at that instance using the same environment variables.

The source/build package update does not install itself into Codex or replace the running LaunchAgent. Installation, fresh-session discovery, teacher-profile login and live adapter verification are separate steps.
