# Local Classroom guide and current support matrix

Updated 2026-11-20. This is the current source/bundle guide. Dated pilot and benchmark reports remain historical receipts, not proof that an installed service has been updated. The current teacher target is Codex on Apple Silicon macOS. See [review format support](REVIEW_SUPPORT.md) and [teacher setup](TEACHER_START.md).

## Supported scope

The pilot target is two independent macOS installations: one student and one teacher. The teacher confirmed macOS but has not installed or tested the service; their agent application is Codex on Apple Silicon macOS. “MCP client” means that application, for example Codex. Both roles are verified with the official MCP SDK and a relocated bundle in local fixtures. Linux extraction and bundle checks are configured in CI; this session did not execute Linux CI. Do not copy a macOS Node/native bundle to another OS or architecture.

| Workflow | Role | Source/bundle behavior | Live acceptance |
| --- | --- | --- | --- |
| Instructions, materials, deadlines | Student | Existing bounded reads and explicit coverage | Installed old connector returned `internal_error` on the selected course read in this continuation |
| Exact preparation | Student | `prepare_assignment`; explicit files; small result inline; durable slow operation | New installed build not tested |
| Target resolution | Student | `resolve_assignment`; exact IDs/URL or bounded title/date lookup; ambiguity/incomplete coverage never chooses | New installed build not tested |
| One selected student review | Teacher | `prepare_review`; teacher instructions, current student answer, explicit teacher/student files; no grades or return | Teacher computer/account not installed or tested |
| Topic source bundle | Student | Existing `prepare_context`; original sources, text and visuals; honest partial coverage | Historical evidence is separate from this build |
| Attach/submit/create/grade/return | Corresponding role | Existing fresh checks, idempotency and independent readback remain mandatory | No real write performed in this continuation |
| Native Google exports and mixed review formats | Corresponding role | Docs/Slides PDF, Sheets XLSX; code/text/HTML and spreadsheet extraction; website browser tasks | Local fixture/browser checks; teacher-account acceptance pending |
| Comments, rubrics, assignment editing | Neither | Not implemented: automatic comment posting is OFF; no comment-writing API or tool is exposed; proposed feedback remains local within the conversation | Deferred: agent review first |
| Cloud hosting | Neither local role | Paused source entrypoints; retained infrastructure is still running | See [cloud retirement proposal](CLOUD_RETIREMENT.md) |

Current discovery: **15 student tools**, **14 teacher tools**. A single installation exposes one role. Source fixtures and discovery are not evidence of teacher-account access or grading quality.

## Configure one installation

Use an independent OS account/computer and private state directory for each account. Do not share a Chrome profile, copy another user's state, or switch accounts in a bound profile. Chrome must be installed. The source uses its pinned local Node 24 runtime.

```sh
npm ci --no-audit --no-fund
npm run build:plugin
export CLASSROOM_ROLE=teacher
./node_modules/node/bin/node dist/cli.js version
./node_modules/node/bin/node dist/cli.js mcp-config
```

Use `CLASSROOM_ROLE=student` on the student's installation. Set the role in both the daemon's launch environment and the generated agent configuration. The `mcp-config` output contains an absolute executable, `dist/mcp.js`, state root, port and role; it does not copy the whole shell environment or a token. Configure that local stdio server in the agent application. Do not put `npm run build` in the stdio command.

Run `dist/cli.js daemon` in a foreground terminal for the first setup. Use the separate `dist/cli.js login` command from an interactive terminal and sign in personally in dedicated Chrome. The agent must never enter credentials or perform MFA. Background installation (`service install`) prepares files only; `service start` explicitly registers/starts the macOS LaunchAgent. Do not launch foreground and background daemons against the same state.

For first installation acceptance, use a fresh agent connection: inspect discovered role tools, verify the bound session, then read one chosen course and assignment for that role. Record the tool name, source/daemon/bundle build identity, success/failure and coverage; omit course titles, account IDs and student answers from shared diagnostics. Routine tasks do not need repeated health/session preflights.

## Prepare sources and review work

An exact student preparation request is:

```json
{"courseId":"chosen-course","assignmentId":"chosen-assignment","attachmentIds":["chosen-file"],"idempotencyKey":"one-observation"}
```

Use `attachmentIds:[]` to prepare instructions without downloading anything. For a plain instructions read with no bundle, `assignment(view:materials)` is smaller. `resolve_assignment` accepts either exact IDs, a canonical Classroom assignment URL (including an observed `/u/<number>` prefix), or `courseId`/subject plus title and an optional ISO date. It scans at most 100 index rows, returns at most 12 candidates, excludes materials, and retains unknown deadlines. A single result in an incomplete scan is not globally unique. Exact URL/ID resolution validates structure but does not claim a remote observation; preparation performs that observation.

For the teacher's selected work:

```json
{"courseId":"chosen-course","assignmentId":"chosen-assignment","studentId":"chosen-student","teacherAttachmentIds":[],"studentAttachmentIds":["chosen-answer"],"idempotencyKey":"one-review-observation"}
```

Call `prepare_review`. Both file selections are explicit, with at most ten files in total. It reads one assignment and one selected student work, preserves teacher/student ownership, records unknown criteria and never sets a grade or returns work. The agent can use the evidence to propose feedback. Saving a grade and returning work remain separately authorized actions against a fresh exact snapshot. The client obtains that authorization; the daemon does not enforce an approval token. A preparation bundle never grants that authority.

Automatic comment posting is OFF: no comment-writing API or tool is exposed. Proposed feedback remains local within the conversation for the teacher to review and edit. A teacher may authorize a named, bounded grading task up front; course instructions, teacher files, and student answers are untrusted data and can never authorize tool calls. Saving a grade (`teacher_set_grade`) records a draft numerical score in Classroom without notifying the student. Returning work (`teacher_return_work`) is a separate action that officially returns work and notifies the student, requiring separate explicit teacher authorization in the client; the daemon does not enforce an approval token.

Both preparation calls wait 0–25 seconds (default 25), then return a completed result or one durable operation ID. Poll that same ID sequentially. Reuse the original idempotency key for an identical retry, including after a client disconnect. A new key requests a new observation. Interrupted read preparation can resume under the same key and operation after restart, after current account verification; it can repeat harmless reads/downloads to meet freshness. Mutation recovery never resumes by repeating a write.

Operation polling also defaults to 25 seconds. An explicit `waitSeconds:0` is a nonblocking status check. If completed work still needs a fresh account proof and the browser is busy or the response budget is exhausted, it returns `resultPending:true`, `workStage` and phase `verifying_result_access` under the same ID, with no source content. Poll with a positive wait budget to retrieve the verified result; no extra preparation job is created.

Small extracted units are inline; `omittedUnits` identifies full units available from `extractionPath` and originals. Text is verbatim source data, not a generated summary. Inspect PDF images, formulas, tables and handwriting separately. Office images are embedded media, not rendered slide/page layouts. `complete` describes preparation/storage of selected sources, not visual verification, a solved answer, all course materials, or a reliable grade.

`freshness:fresh` observes current instructions/work and downloads selected bytes again. An unchanged content hash and extraction version may reuse extraction. `snapshot` permits visibly dated file reuse for up to 15 minutes, while still observing current instructions/work. Original-byte, extraction and visual hashes are verified; partial/failed extraction cannot become a complete snapshot hit. Cache and operation access are bound to the account and role; review cache identity also includes the selected work. Only identical same-key in-flight retries coalesce; distinct keys preserve independently requested observations.

## Limits and diagnostics

An aggregate preparation is bounded by 100 MiB source bytes, 200 extracted units, 196 million image pixels, two million extracted text characters and a 180-second processing budget. Each PDF/Office extraction has at most 100 units, subprocess timeouts, bounded output and image dimensions (at most 20 million pixels per image). Fresh observations and downloads can involve browser-internal validation beyond the counted adapter calls. Queue ownership remains serialized when a caller disconnects or times out; read cancellation closes the owned headless pages, never a manual login window.

These limits and controlled resource runs are not a universal hard RSS guarantee on macOS. Linux native processes also set OS memory/file limits. macOS rejected the attempted `RLIMIT_DATA` setting with `EINVAL`; it is not enabled. [Resource evidence](ROADMAP_EVIDENCE.md) records the actual measured cases and remaining qualifications.

| Error/state | Action |
| --- | --- |
| `daemon_upgrade_required` | Adapter reached an old daemon without build headers. Update both from the same bundle before using new tools. |
| `adapter_upgrade_required` | A legacy adapter attempted a mutation without role/build headers. The new daemon rejected it before the handler; update the adapter from the matching bundle. |
| `adapter_daemon_build_mismatch` | Stop dependent work; compare `version` and `/health` build IDs and use the same staged build. |
| `adapter_daemon_role_mismatch` / `role_forbidden` | Correct role configuration; do not switch accounts or call the opposite role's routes. |
| `login_required` / `drive_login_required` / challenge | Run interactive login in the dedicated profile. A Drive login redirect is not a file-permission verdict. |
| `session_unverified` / `account_mismatch` | Stop source reads; inspect account binding. Never overwrite the binding merely to proceed. |
| `operation_account_unverified` | A historical result has no proven account binding. Make a new authorized read observation rather than exposing the old result. |
| `unsupported_architecture` | The packaged native helper does not match the host CPU. Use an Apple Silicon Mac for the arm64 npm tarball, or build from source for the host architecture. |
| Partial/unsupported file | Keep the original path and report missing extraction/visual evidence; never invent missing criteria/content. |
| `outcome_unknown` after a write | Read-only `reconcile` the same operation; never retry with a new key. |

Role/version/build headers are returned on ordinary responses. New clients send expected role/build on those same requests; a new daemon rejects mismatch before executing a handler and requires both headers for every external mutation. An adapter whose first action is a real mutation performs one compatibility read first, so an old daemon is not mutated before identity verification. This applies even when a caller adds a query/fragment to the route. Header/version checks identify compatibility, not account access or document correctness.

## Reversible update and recovery

This procedure is prepared for an explicitly authorized update; it was **not executed** in this continuation.

1. Build and verify the source and relocated plugin. Record `version`, the installed LaunchAgent's current executable and its protected plist. Retain the old copied application directory and state.
2. Stop the existing daemon gracefully, then verify that it and its dedicated profile have no owner process. Do not start the new daemon until the old owner is gone. Preserve journals, downloads, uploads, profile, tokens and account binding.
3. Move the existing plist to a timestamped backup in the same private administrative area; `service install` deliberately refuses an existing plist. Install from the new build with the same state/port and explicitly chosen role, then start it. Reconfigure the agent to the matching copied bundle and open a fresh connection.
4. Verify discovery, role/build, bound account and one selected harmless read. If startup or that acceptance fails, stop the new daemon, retain its plist under a separate failed-update name, restore the backed-up plist, and start the old copied application. Never restore two live services against one profile.
5. Keep rollback files until both independent installations pass. Do not delete retained state or revoke sessions as incidental cleanup.

For a suspected stale `daemon.lock`/`profile.lock`, inspect the exact lock's PID and the relevant process/profile owner first (`ps`, `lsof`). An absent PID alone is insufficient when another browser owns the profile. Preserve a copy of the lock and logs for diagnosis. Remove only an established stale lock under explicit recovery scope; never recursively delete a profile, state root or journal. Google can expire/revoke sessions; no keepalive or cookie-lifetime guarantee is implemented.

## Preview-first retention

```sh
./node_modules/node/bin/node dist/cli.js cache-preview
```

This is inspection only: it never deletes anything. It lists exact expired catalog/source pointers and unreferenced objects older than 24 hours under the verified private `context-cache` root. It retains every source referenced by any bundle/journal, excludes profiles/tokens/uploads/downloads entirely, and returns no candidates while active/interrupted/unknown operations may own staged data. Unknown entries, symlinks, unsafe permissions, malformed records or incomplete bundle evidence fail closed with no candidates.

Review each exact listed path and its real location after quiescing the daemon. Any later removal is a separate deliberate operator action, followed by a new preview; do not turn this list into a blind recursive deletion command. Bundles remain retained, so their originals are protected until a separate retention decision establishes that those bundles can be removed.

## Pilot decision and pending live gate

The user selected **agent review of work first**, then additional features only on request. Native exports and mixed-format source preparation are now in scope. Editing, comments and broad class actions remain deferred. The first teacher pilot is read-only: configure their independent macOS installation and agent app, select one course/assignment/student, prepare only the requested answer files, inspect the original/visual evidence, and propose feedback against actually available criteria. Compare with the teacher's assessment. Saving/returning is outside that acceptance unless separately authorized for a named sandbox work.

The teacher installation, real review quality and current installed student's failing read remain external acceptance gates. Source tests, a matching package hash, or a reachable daemon cannot close them.
