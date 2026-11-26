# Teacher pilot acceptance — 2026-11-24

Scope: the local Classroom teacher pilot in this checkout. This receipt separates current local/synthetic evidence from earlier live observations and from gates that remain externally blocked. It does not claim full course coverage, universal file support, visual grading quality, production-write acceptance, zero latency or zero loss.

Verification environment observed at runtime: OpenCode 2.4.1, provider `opencode-go`, model `deepseek-v4.1-flash`, variant `high`. Runtime session metadata does not expose a `1017` build label, so that label is unconfirmed. No model or provider switch was made during this work.

## 1. Current result

| Area | Status |
| --- | --- |
| Local tests, plugin packaging and relocated artifact | **Pass** |
| Current teacher account identity | **Worker-reported live pass** — `/session` returns `authenticated` and `accountBound: true` |
| Teacher course/assignment reads on the final build | **Coordinator-confirmed live pass (bounded)** — independently re-read one synthetic sandbox course and six assignments, both `complete: false` |
| Selected-file review on the final build | **Worker-reported live pass (bounded)** — one selected PNG, one PPTX and one PDF prepared with zero writes; independent testing covered extraction contracts, not these live selections |
| Real grade, return or assignment-creation mutation | **Grade probe attempted; outcome unknown** — one authorized reversible grade attempt ended `outcome_unknown`; fresh readback remained 7/12 returned; no MCP restore, return or create was run. A later teacher-GUI create is excluded by section 10 |
| Native Docs/Sheets, code and external-site samples | **Unavailable** in the bounded synthetic scope |
| Real-class coverage, visual grading quality, zero-loss guarantee | **Not claimed** |

The local/artifact/testing/review gates passed independently. The coordinator independently confirmed the two bounded content reads (`teacher_courses` and `teacher_assignments`). The PNG/PPTX/PDF live preparations and `/session` observation remain implementing-worker evidence, and the no-mutation gate is still closed.

**Current live-session caveat:** during a later authorized exclusive-profile inspection the runtime was restarted and the teacher profile returned `login_required`; no sign-in or cookie transfer was attempted. The live rows above are dated evidence from before that restart, not proof of the current session. Fresh teacher content acceptance needs a human personal sign-in again; the blocked TEST4 operation is preserved.

The dedicated teacher daemon used state `$HOME/Library/Application Support/ClassroomLocalTeacher` and port `47232`. It was restarted only after `queue.pending` was `0` and no login/native operation was active. The separate student installation was not replaced.

## 2. Evidence classes

- **Local test**: automated fixture or in-process service test; proves code contracts, not Google access.
- **Current synthetic**: executed now against an isolated temporary state directory or synthetic adapter.
- **Current live read-only**: executed now against the dedicated teacher installation without a Classroom write.
- **Old observation**: a dated result from a different build; provenance only.
- **Unperformed**: no attempt was made, usually because explicit user authorization is required.

## 3. Acceptance matrix

| Gate | Required for pilot? | Current evidence | Status |
| --- | --- | --- | --- |
| Role isolation and tool discovery | Yes | Student/teacher role tests; packaged student discovery = 15 tools; packaged teacher discovery = 14 tools with no student-only tools; final artifact health reports `role: teacher` | **Pass (local/artifact)** |
| Teacher identity and account binding | Yes | Final daemon `/session` returns `authenticated` / `accountBound: true`; no email or student identifier was printed | **Worker-reported live pass** |
| Teacher course discovery | Yes | Fixture tests cover bounded discovery, loading and deduplication; coordinator independently re-read `teacher_courses` with `refresh=true`: one synthetic sandbox course, `complete: false` | **Coordinator-confirmed live pass (bounded)** |
| Assignment and submission discovery | Yes | Fixture tests cover paging, material rows, selected-student detail, duplicate/missing states and unknown grades; coordinator independently re-read the exact sandbox assignments with `offset=0&limit=10&refresh=true`: six items, `complete: false` | **Coordinator-confirmed live pass (bounded)** |
| Selected submission review (`prepare_review`, max 10 files) | Yes | One synthetic PNG, one PPTX and one PDF selected explicitly; each prepared from one student attachment with `complete: true` and no grade/return action. Independent testing covered extraction contracts, not these live selections | **Worker-reported live pass (bounded)** |
| PDF/image/Office extraction contracts | Yes | Worker observed PNG `visual_only`, PDF `text_extracted`, and PPTX `text_extracted` with `office_images_are_embedded_media_not_rendered_pages`; independent tests cover the extraction contracts plus XLSX formulas and DOCX/Office extraction | **Worker-observed live; independently tested contracts** |
| Native Google Docs/Slides/Sheets exports | Optional sample | Export selection and redirect rejection are fixture-tested; no live native-export sample exists | **Unavailable live sample** |
| Code and external website review | Optional sample | Source-preserving extraction and explicit isolated-browser task are fixture-tested; no live sample and no website fetch through the teacher profile | **Unavailable live sample** |
| Grade/return/create safeguards | Yes | Tests cover fresh-state comparisons, stale inputs, idempotent replay, unknown-outcome blocking, journal-before-action and readback through fixtures | **Pass (fixtures); real mutations unperformed** |
| Auth lifecycle | Yes | Sandbox/keychain scoping, native login process handling, profile-lock release ordering, account mismatch and login-required read blocking are tested; live login and readback succeeded | **Local pass; worker-reported live pass** |
| Login completion failure recovery | Yes | A failed `/session/login/complete` previously left `loginPending` true and every content route returned fast 409 `login_required`. The route now clears the flag on error; a service regression test proves the operation still fails while the read gate recovers | **Pass (local regression)** |
| Profile-lock behavior | Yes | Current `d464`/`571e0be7` source and ZIP wait at most 5 s for the owned native child, perform no `SingletonLock` polling or forced unlink, and rely on Chromium-native singleton handling; a lingering lock fails closed. Earlier-build lock-wait observations (including a 15.1 s genuinely-held-lock failure) and their claimed tests are historical, not this artifact | **Current behavior verified in source/ZIP; earlier lock-wait tests absent** |
| Queue cancellation and timeouts | Yes | Tests cover active-read cancellation, ownership retention, queued timeout, write protection and timer release | **Pass (local)** |
| Journal, restart, idempotency and reconciliation | Yes | Fail-closed damaged-record tests, restart stage recovery, reconcile readback and idempotent replay pass; daemon startup reports `journal_corrupt` instead of a generic failure | **Pass (local)** |
| Packaging, relocation and privacy | Yes | Final ZIP extracted to a path with spaces, version/MCP config/help work, packaged MCP discovers 14 teacher tools, and the archive contains no profile, token, account binding, user path or token-like secret | **Pass (artifact)** |
| Operator recovery | Yes | The idle dedicated daemon was restarted with `queue.pending: 0`; no active operation, profile lock or journal record was deleted | **Pass (idle restart)** |
| Independent tester/reviewer final check | Yes | Independent High tester and Max source review for the final d464/571e identity: 244/244 suite, typecheck, plugin/setup, artifact identity/privacy, exact Origin and invalid-link checks pass; genuine persisted service grade 8 succeeds; optimistic DOM-only label with later backend 7 remains `outcome_unknown`. Max review accepted the bounded local fixes and scoped profile-release limitation | **Pass (local bounded)** |

## 4. Commands and results

Run from the repository root unless stated otherwise.

```sh
./node_modules/node/bin/node ./node_modules/typescript/bin/tsc --noEmit
# exit 0

npm test
# post-delta worker run: tests 242, pass 242, fail 0, duration about 56 s
# independent pre-delta run: tests 231, pass 231

./node_modules/node/bin/node --test dist/daemon-start.test.js dist/preparation.test.js
# tests 16, pass 16, fail 0

./node_modules/node/bin/node --test dist/foundation.test.js dist/browser-auth.test.js
# tests 37, pass 37, fail 0

npm run test:plugin
# relocated runtime, CLI, student/teacher discovery and matching REST identity passed

./node_modules/node/bin/node --test test/teacher-setup.test.mjs
# spaces, foreign cwd, overrides, relocation and daemon dependency passed

npm run build:teacher
# build/classroom-teacher-darwin-arm64.zip
# SHA-256 d464dc60f5991f6bdc1be94cabb17eac5ef20df52ae89a4755100edff68afaf4
```

Artifact provenance:

| Field | Value |
| --- | --- |
| Path | `build/classroom-teacher-darwin-arm64.zip` |
| Bytes | `101860831` |
| SHA-256 | `d464dc60f5991f6bdc1be94cabb17eac5ef20df52ae89a4755100edff68afaf4` |
| Version | `0.5.0` |
| Runtime build ID | `571e0be75dd8309b8ead7b869075481f6b5552940ffa37e1a3a52046a747f932` |
| Architecture | `darwin-arm64` |

Independent High tester and Max source review reported local bounded acceptance for this exact `d464dc60...` / `571e0be7...` code identity: 244-test suite and typecheck, exact Origin/invalid-link/security/artifact/privacy checks pass; a genuine persisted service grade 8 succeeded, while an optimistic DOM-only label with a later backend 7 remained `outcome_unknown`. Live human-auth and mutation gates remain blocked. The coordinator should rehash the final ZIP (`d464dc60...`); the acceptance receipt itself is not bundled.

Final-artifact checks after extraction to `/tmp/classroom final pkg 2026-11-24` (a path containing spaces):

- `teacher.sh version` from `cwd=/` reported `0.5.0`, the build ID above and `role: teacher`.
- `teacher.sh mcp-config` used absolute packaged Node and entrypoint paths, `CLASSROOM_ROLE=teacher`, the dedicated teacher state directory and port `47232`.
- `run.sh help` printed the Classroom usage.
- A packaged stdio MCP connection discovered 14 teacher tools: `health`, `operation`, `prepare_review`, `reconcile`, `session`, `teacher_assignment`, `teacher_assignments`, `teacher_courses`, `teacher_create_assignment`, `teacher_download`, `teacher_return_work`, `teacher_set_grade`, `teacher_submission`, `teacher_submissions`.
- Harmless `health` through that packaged connection returned `status: ok`, `role: teacher`, `version: 0.5.0`.
- Archive search found no `profile`, `token`, `.env`, cookie database, account fingerprint, PEM/key file, builder home-directory path or token-like secret outside ordinary dependency documentation.

### Live bounded reads

The packaged final artifact was used against the dedicated teacher daemon. The coordinator independently confirmed the two content-read rows below with `refresh=true`; `/session` and the PNG/PPTX/PDF preparations are implementing-worker observations on the same final artifact. Independent testing covered the extraction contracts, not those live selections. No account, student or file identifier is reproduced here.

| Check | Observed | Provenance |
| --- | --- | --- |
| `/session` | `authenticated`, `accountBound: true`, no mismatch | Worker-reported |
| `teacher_courses` | 1 synthetic sandbox course; `complete: false` | Coordinator-confirmed |
| `teacher_assignments` | 6 assignments on the first page with `offset=0&limit=10&refresh=true`; `complete: false` | Coordinator-confirmed |
| Selected PNG work | 1 submission, 1 matching PNG attachment, state `returned`; `prepare_review` succeeded, `visual_only`, warnings `image_only_visual_review_required` | Worker-reported |
| Selected PPTX work | 1 submission, 1 matching PPTX attachment, state `returned`; `prepare_review` succeeded, `text_extracted`, warning `office_images_are_embedded_media_not_rendered_pages` | Worker-reported |
| Selected PDF work | 1 submission, 1 matching PDF attachment, state `returned`; `prepare_review` succeeded, `text_extracted`, warning `visual_review_required` | Worker-reported |
| Writes | 0 grade, return, creation, upload, comment or new external mutation | Coordinator and worker observed none |

The no-mutation gate remains closed: no real Classroom write was attempted or observed, and this receipt does not authorize one. Independent checking may confirm these read-only observations but cannot treat them as mutation acceptance.

The earlier independent check (not this artifact) reported: `npm test` 231/231; typecheck, plugin, setup, artifact relocation and privacy passed; the external failed-completion scenario returns a teacher read 200; a delayed 5 s lock release succeeds; a genuinely held lock fails closed after 15.1 s; GLM high re-review found no blocking findings. Those lock-wait observations and their test claims belong to that earlier build. The current `d464`/`571e0be7` source and ZIP do not contain a `waitForLockRelease` helper, `SingletonLock` polling, or delayed-release, genuinely-held-lock or EACCES tests. Current completion waits up to 5 s for the owned native child and otherwise relies on Chromium-native singleton handling without forced unlink; a still-locked profile fails closed. The earlier independent pass covers local/testing/review gates and the confirmed content reads; live PNG/PPTX/PDF preparation provenance remains with the implementing worker.

Existing `teacher:prepare-review` journal records were also polled read-only: three 2026-11-20 records remain `succeeded` with stored bundle results, and two 2026-11-06 records remain `failed` with `drive_login_required`. These are historical stored results retained for provenance.

### Root cause repaired during this acceptance

A failed `/session/login/complete` previously left `loginPending = true`, so content routes returned HTTP 409 `login_required` in 2–19 ms while `/session` still returned `authenticated`. The same failure showed `singleton_lock_held` after a measured ~4.06 s wait on that earlier build. Current completion sends `SIGTERM` and waits up to 5 s for the owned native child via `waitForNativeExit`; if `nativeProcess` is already absent, that wait is skipped. There is no `SingletonLock` polling or forced unlink: completion relies on Chromium-native singleton handling, and a remaining lock fails closed. Therefore the exact Chrome shutdown sequence and the owner/reason for the lingering lock are not proven, and this receipt does not claim that a child exit was observed in the failing run. The measured evidence supports only the timing-budget defect. The repairs are:

- clear `loginPending` in the completion route's error path while preserving the failed operation and journal record;
- wait up to 5 s for the owned native child and never unlink a live or foreign `SingletonLock`; rely on Chromium-native singleton handling and fail closed if the profile is still owned;
- add regression checks for failed-completion gate recovery, native child exit/timeout, spawn failure, close-before-lock-release, missing Chrome and finish-token lifecycle; no delayed-lock, genuinely-held-lock or EACCES tests exist.

## 5. Bounded reliability observation

An isolated synthetic run used a temporary state directory, a loopback HTTP service and the fixture teacher adapter. It made 200 sequential authenticated `session` reads, one synthetic `prepare-review` operation and three service restarts with idempotent replay.

| Metric | Observed |
| --- | --- |
| Sequential requests | `200` |
| Total operations exercised | `207` |
| Errors | `0` |
| Total request duration | `57 ms` |
| Latency | p50 `0 ms`, p95 `1 ms`, max `3 ms` |
| Preparation | `succeeded`; downloads `0`; writes `0` |
| Restarts | `3`; each read back `succeeded`, replay kept the same operation ID, downloads stayed `0` |
| Process RSS at end | about `136 MiB` |

This is a short synthetic serialization/restart check on localhost, not a browser soak, not an authenticated Google workload and not evidence of long-term stability or zero loss. Read timeouts deliberately retain browser queue ownership in the current design.

## 6. Repairs in this increment

1. **Daemon startup collapsed journal corruption.** `src/daemon.ts` mapped every startup failure except `EEXIST` to `daemon_start_failed`, hiding the fail-closed `journal_corrupt` signal. It now reports `journal_corrupt`, and `src/daemon-start.test.ts` starts the real daemon entrypoint against a damaged record and asserts the exit code and message.
2. **Failed manual-login completion wedged the content gate.** `src/service.ts` now clears `loginPending` on a completion error while preserving the failed operation. The `src/foundation.test.ts` fixture proves the operation still fails with `singleton_lock_held` and a later course read succeeds; this is gate recovery, not proof of real lock behavior.
3. **Profile-lock behavior.** `src/browser.ts` uses a 5 s `waitForNativeExit` for the owned native child during completion and close; it does not poll `SingletonLock` or force-unlink a live or foreign lock. Chromium-native singleton handling is relied upon, and a remaining lock fails closed. `src/browser-auth.test.ts` covers native child exit/timeout, spawn failure, close ordering, missing Chrome, account mismatch and finish-token lifecycle; delayed release, a genuinely held lock and EACCES are not tested.
4. **Flaky preparation readback check.** The test used a fixed 300 ms sleep before expecting a completed preparation readback. Under load the serialized job could still own the queue. The test now polls the bounded operation endpoint with a short interval and a finite limit; the product's pending-result semantics are unchanged.
5. **Current acceptance receipt.** This document and the documentation index distinguish current artifact/local/live results from historical receipts.

## 7. Remaining exact gates and runbook

1. **Real mutation status.** A single authorized grade probe was attempted and ended `outcome_unknown`; reconcile of the same operation is `unknown`, fresh readback remains 7/12, and the target stays blocked. No MCP return or create is authorized or demonstrated; a later teacher-GUI create is excluded by section 10. Any later MCP write needs a fresh exact snapshot and explicit decision. No new key or retry is allowed.
2. **Native export and isolated-site samples.** Native Google Docs/Slides/Sheets, code files and external sites still have no live sample. Do not describe historical or synthetic checks as universal format coverage.
3. **Visual quality.** PPTX embedded media are not rendered slides. PNG and PDF evidence require visual inspection; this receipt accepts preparation, not grading quality.
4. **Coverage.** All list reads are bounded and `complete:false`; no whole-course or class-wide completeness claim is accepted.
5. **No zero-loss claim.** Read timeouts retain browser queue ownership; a dropped request does not prove an external write failed. Any unknown mutation still requires reconcile rather than a new key.
6. **Safe restart rule.** A future dedicated teacher restart requires verified idle queue and no native login or active operation. Do not delete a genuinely held profile lock.

## 8. Historical evidence boundary

The 2026-11-06 and 2026-11-20 receipts describe earlier builds and earlier authentication states, including successful synthetic PNG/PPTX/PDF preparation and a later `login_required`/Google rejection. They remain useful provenance but are not current acceptance for build `571e0be7...`. The earlier proposed temporary grade change was never approved or executed.

## 9. Post-checkpoint auth/format delta (pending independent recheck)

This delta is implemented but not yet independently accepted:

- **Teacher login UX:** the dedicated native Chrome window opens Classroom, Drive and a local **Finish teacher sign-in** page. After personal sign-in/MFA the user clicks Finish there; the waiting CLI then calls completion and sends `SIGTERM` to the owned native child. There is no terminal Enter. Closing the last window is no longer promised as a completion signal; the earlier macOS evidence showed the browser PID can outlive its windows.
- **Finish-link safety:** the page is loopback-only, served without bearer auth only for that exact route, and protected by Host/Origin checks. The one-time 256-bit capability is carried in the URL fragment and never sent to Google or a server; it is bound to the live owned child/profile, expires after 15 minutes, is single-use, and is refreshed when login reattaches to the same live window. If the finish tab is gone, the authenticated local CLI fallback `login --finish` signals the already-owned live window without needing the token. No cookies, account IDs or tokens are transferred. The one-time finish capability is currently visible in the dedicated Chrome process arguments; this is an acknowledged low-risk local completion/DoS capability, not Google credential/data access, and its removal is deferred. Security regressions cover wrong token, one-time replay, expiry/reattach, exact Host/Origin, invalid Host and invalid Origin.
- **Failure semantics:** a failed completion, `login_required`/unknown result, or unverified teacher content now sets a nonzero CLI exit and prints an actionable hint. `browser_unavailable`/profile-owner, `native_process_exit_timeout`, `account_mismatch`, `drive_login_required` and operation timeout have explicit guidance. `status` does not use the `/session` root as content proof: teacher readiness requires a fresh bounded course read, distinguishes an empty/no-teaching account as `unverified (no_visible_teaching_courses)`, and keeps Drive `unverified` until an actual Drive read succeeds.
- **Profile-lock safety:** no manual Singleton lock deletion remains. Completion positively waits for the owned native child to exit, then relies on Chromium's native singleton handling; a live or foreign profile owner remains fail-closed. The isolated real-Chrome test confirmed a stale lock after native exit is handled by Chromium and the headless readback starts.
- **Native process check:** an isolated dedicated teacher state/port (not the live teacher profile, no Google sign-in) spawned real Chrome. Two paths were exercised: a valid Finish-page token (HTTP 200), and the authenticated CLI fallback `login --finish` after the first waiting CLI was stopped. Both completed with `login_required` because no account was signed in; the CLI exited nonzero, the owned native process ended, Chromium handled the stale singleton, and no teacher profile/account/operation was touched. This is a native-process/Finish-path check, not signed-in Google acceptance.
- **Grade-save persistence:** `TeacherBrowser.setGrade` now requires a completed visible Saving cycle observed from before input plus the scoped grade label showing the persisted value; an absent marker, optimistic label, rollback, stuck Saving or missing stable label fail closed as `grade_persistence_timeout` while the operation remains `outcome_unknown`. Tests cover synchronous and delayed acknowledgement, optimistic rollback and no-marker; a marker that never clears is not separately tested, though the implementation times out and fails closed.
- **Format readiness:** `prepare_review` now emits per-source `gradeReadiness` and a strong instruction that download/extraction is not assessment. REVIEW_SUPPORT documents per-format acceptance, the observed absence of LibreOffice/full Office rendering, single-preview Quick Look limits, and manual/unsupported routing for audio, video, archives and legacy Office. No converter framework or unsafe execution was added.
- **Worker checks:** tsc clean; `npm test` 244/244; focused auth/format/security tests pass; plugin and teacher-setup checks pass. Independent High tester and Max source review reported local bounded acceptance for this exact d464/571e identity; live teacher/student personal auth, any live mutation, native GUI sign-in quality and future backend immutability are not accepted.
- **Authorized grade probe (2026-11-24):** a fresh exact `TEST 4` snapshot (max 12, grade 7, returned, one PNG) was written toward 8 with a distinct key through the authenticated service REST surface, not an MCP tool invocation. The operation ended `outcome_unknown` after ~18 s; reconcile of the same operation returned `verdict: unknown`; fresh selected-submission readback remained grade 7, returned. No new key, restore write, return, create or comment was attempted. The target remains blocked by `outcome_unknown` pending legitimate resolution.

No MCP grade, return, creation, upload, comment or real student-course access was performed in this delta. Teacher-GUI actions are excluded by section 10.

## 10. MCP-only teacher acceptance boundary (2026-11-24)

The teacher browser is **only** for personal sign-in and MFA through the packaged
supported native login/Finish flow. After sign-in, teacher reads, downloads,
assignment creation, grading, returning work and comments must use the actual
Classroom **MCP** tools. Raw REST, CLI, or direct service-adapter calls are diagnostics
only, not MCP proof. A student-side browser may prepare and submit a synthetic
fixture; that is separate prerequisite evidence and not teacher MCP proof.

Teacher-GUI actions are excluded from acceptance. GUI actions bypass the MCP
operation journal, so a missing journal record does **not** prove no mutation.
Record each as completed/excluded or unknown; do not infer one from a complaint or
model prose.

Observed teacher-GUI actions in the synthetic `RETURN-ACCEPT-2026-11-24 · synthetic
return gate` scenario, all **excluded**:

- 14:43:59Z form filled (title, instructions) — not a mutation by itself.
- 14:44:16Z clicked **Assign**; the assignment was committed through the teacher GUI.
  The pre-create max-point edit failed, so it was initially 100. It is student-visible;
  possible notification side effects were not undone.
- 14:49:52Z **Update** and 14:58:46Z **Save**; max points became 10 and the student
  view read “10 points” at 14:58:46Z. Last observed state; current backend state
  cannot be read because the teacher service is `login_required`.
- 14:59–15:12Z student-GUI upload attempt on the separate student profile; it was
  interrupted before file selection. No upload or turn-in committed.
- No teacher-GUI grade, return, or comment was observed through the 15:12Z cutoff;
  absence is not proof. The stopped provider session continued GUI activity until
  `session.interrupt` at 15:12:25Z.

No teacher write through MCP has been demonstrated. The 14-tool packaged discovery and
244 local tests are local/artifact evidence only. Full acceptance is not claimed.
