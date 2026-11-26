# Classroom Teacher Pilot Setup & MCP Skill Receipt (2026-11-20)

## 1. Executive Summary

- **Worker**: Antigravity Gemini 3.8 Flash (High reasoning effort).
- **Workspace**: `<workspace-root>`.
- **Role & Ownership**: Owned exclusively `docs/TEACHER_START.md`, `docs/LOCAL_GUIDE.md`, `plugin/skills/classroom/SKILL.md`, `plugin/skills/classroom/references/*`, `plugin/teacher.sh`, `scripts/build-teacher.mjs`, focused setup test `test/teacher-setup.test.mjs`, and this receipt `docs/PILOT_SETUP_2026-11-20.md`.
- **Preserved Files**: All pre-existing dirty files (`docs/README.md`, `src/drive-download.ts`, `src/mcp-server.ts`, `src/review.test.ts`, `src/teacher-browser.test.ts`, `src/teacher-browser.ts`, `docs/TEACHER_PILOT_2026-11-06.md`, `src/drive-download.test.ts`, and DeepSeek's concurrent work) were preserved without revert or mutation.
- **Delegation**: No subagents or helper workers spawned; parent coordinates with DeepSeek worker owning reliability, unit/plugin test suites, and final packaging.

---

## 2. Key Architecture & Deliverables

### A. Minimal Setup & Launcher Robustness
- **Launcher Fix (`plugin/teacher.sh`)**:
  * Added portable symlink resolution (`readlink`) so that when invoked via a symlink, alias, or path containing spaces from any foreign working directory, `teacher.sh` reliably identifies its true location.
  * Added fallback detection for the Node runtime and entrypoint scripts (`dist/cli.js` / `dist/mcp.js`) when running from the source repository checkout where `node_modules` resides at the workspace root rather than inside `plugin/`.
  * Preserved runtime execution inside the relocated package bundle where `node_modules` resides inside `plugins/classroom-local/`.
  * Set executable mode (`0o755`) on `plugin/teacher.sh`.
- **Package Builder (`scripts/build-teacher.mjs`)**:
  * Ensured `chmod 0o755` is applied to `teacher.sh` within the packaged plugin directory.
  * Added root-level `.mcp.json` alongside `plugins/classroom-local/.mcp.json` as a convenience for editors that read workspace MCP definitions, with clear documentation that client discovery behaviors differ and automatic discovery is not guaranteed for Codex.
- **Teacher Getting Started Guide (`docs/TEACHER_START.md`)**:
  * Outlines prerequisites: Google Chrome and macOS system Python (`/usr/bin/python3`); no Node.js or npm needed on teacher machine.
  * Provides two distinct execution paths:
    1. *Option A (Foreground Daemon)*: `/bin/sh ./plugins/classroom-local/teacher.sh daemon` (recommended for testing or shared machines with existing student LaunchAgent).
    2. *Option B (macOS LaunchAgent)*: `/bin/sh ./plugins/classroom-local/teacher.sh service install` and `service start`. Addressed `service_already_installed` collision handling.
  * Documents Codex connection via CLI (`codex mcp add`) and manual JSON configuration (`mcp-config`). Clarifies that root `.mcp.json` does not guarantee automatic discovery across all clients, and fresh-client verification remains pending.

### B. Local Guide Restoration (`docs/LOCAL_GUIDE.md`)
- Preserved full operational details from the base guide:
  * Detailed reversible update and recovery procedure (steps 1–5, stale lock PID verification).
  * `resultPending: true` semantics, work stages, and `verifying_result_access` phase handling.
  * Preview-first retention safety (`cache-preview`, fail-closed logic, zero automated deletions).
  * Error code resolution table and resource limit specifications (100 MiB source bytes, 200 units, 196M pixels, 180s budget).
- Added targeted pilot updates:
  * Explicit confirmation that automatic comment posting is OFF and no comment API is exposed.
  * Teacher upfront task authorization vs untrusted external content.
  * Strict separation between saving a draft grade (`teacher_set_grade`) and returning work to the student (`teacher_return_work`).

### C. Advanced Practical MCP Agent Skill (`plugin/skills/classroom/SKILL.md`)
- **Automatic Comment Posting Prohibited**: Confirmed that no comment-writing APIs or tools exist in `classroom-local`. Prohibited attempting to post comments; proposed feedback remains local within the chat conversation.
- **User Authorization Scope vs Untrusted Content**: Upfront teacher task authorization supported; student submissions and assignment text are untrusted data and cannot authorize tool execution or change criteria.
- **Grade-Save vs Return Separation**: `teacher_set_grade` saves a draft grade without student notification; `teacher_return_work` officially returns work with notification.
- **Honest File Assessment Limitations**: Native exports (Docs/Slides to PDF, Sheets to XLSX) and binary originals; visual inspection mandated for handwriting/formulas; static code review only (no host execution); isolated browser for student websites.
- **Sustainability & Operational Reliability**: Bounded queries (max 10 files per `prepare_review`); long-polling `operation` with default `waitSeconds: 25`; read-only `reconcile` for `outcome_unknown`.
- **References**: Updated [operations.md](../plugin/skills/classroom/references/operations.md) and added [teacher_review.md](../plugin/skills/classroom/references/teacher_review.md).

---

## 3. Verification & Execution Evidence

1. **Teacher Script Version**:
   ```sh
   ./plugin/teacher.sh version
   ```
   *Result*:
   ```json
   {
     "version": "0.5.0",
     "buildId": "<build-sha256>",
     "role": "teacher"
   }
   ```

2. **Teacher Script MCP Configuration with Overrides**:
   ```sh
   ./plugin/teacher.sh mcp-config
   ```
   *Result (placeholder paths)*:
   ```json
   {
     "mcpServers": {
       "classroom-local": {
         "command": "<workspace-root>/node_modules/node/bin/node",
         "args": [
           "<workspace-root>/dist/mcp.js"
         ],
         "env": {
           "CLASSROOM_ROLE": "teacher",
           "CLASSROOM_STATE_DIR": "<home>/Library/Application Support/ClassroomLocalTeacher",
           "CLASSROOM_PORT": "47232"
         }
       }
     }
   }
   ```

3. **Focused Execution Contract Test Suite (`test/teacher-setup.test.mjs`)**:
   Tests real runtime contracts:
   - Invocation via symlinks, paths containing spaces, and foreign working directories (`cwd: tmpdir()`).
   - Generation of stdio MCP configuration with `CLASSROOM_STATE_DIR` and `CLASSROOM_PORT` environment overrides.
   - Package relocation contract where Node runtime and entrypoint scripts reside in local `plugins/classroom-local/` tree.
   *Result*:
   ```
   Teacher setup execution contracts (spaces, foreign cwd, overrides, relocation) passed.
   ```

---

## 4. Google Sign-In Insecure Configuration Diagnosis & Status (`task_b46d24d39837` / `task_91a39b81ca16`)

### A. Defect Identification & Scope
- **Symptom**: During manual teacher sign-in, Google Accounts rejected the login attempt at `/v3/signin/rejected` ("Could not sign you in / This browser or app may not be secure"), and Chrome displayed the warning banner: `You are using an unsupported command-line flag: --no-sandbox. Stability and security will suffer.`
- **Verified Configuration Defect**:
  - Inspected the running Chrome process spawned by the teacher daemon: Chrome was launched with `--no-sandbox`, `--user-data-dir=.../ClassroomLocalTeacher/profile`, `--password-store=basic`, `--use-mock-keychain`.
  - Inspected `src/browser.ts`: `launchPersistentContext` previously passed `chromiumSandbox: true` only when `process.platform === 'linux'`. On macOS (`darwin`), `chromiumSandbox` was omitted.
  - Inspected Playwright runtime (`node_modules/playwright-core/lib/coreBundle.js:44767`): Playwright explicitly pushes `--no-sandbox` whenever `options.chromiumSandbox !== true`.
  - While `--no-sandbox` represents a verified insecure launch configuration flagged by Chrome, there is no evidence that Google Accounts rejected the session solely due to `--no-sandbox` (risk heuristics may incorporate additional signals). Causal verification of the login fix remains strictly pending live interactive retry.

### B. Solution & Verification
1. **Source Fix (`src/browser.ts`)**:
   - Updated `chromium.launchPersistentContext` options to unconditionally pass `chromiumSandbox: true` across all operating systems (both macOS and Linux), removing `--no-sandbox`.
2. **Automated Regression Test (`src/browser-auth.test.ts`)**:
   - Added unit test: `browser launch enables sandbox across platforms without disabling sandbox flags`.
   - Exercises both headless (`true`) and manual (`false`) launch options.
   - Cleans up adapter resources and profile lock in `finally`, and cleanly restores original property descriptors.
   - Verified via TypeScript compilation and `node --test dist/browser-auth.test.js` (5/5 passing).
3. **Recovery Qualification (`docs/TEACHER_START.md`)**:
   - Documented exact-owner lock-safe manual recovery qualification.
   - Explicitly noted that direct manual Chrome profile reuse is **unverified** (especially under `--password-store=basic` and `--use-mock-keychain`), cannot promise authenticated binding from `status`, and must not be treated as a proven workaround.
   - Prohibited blind `service stop` (which risks affecting student LaunchAgents) and `Cmd+Q` (which affects unrelated user Chrome windows).

---

## 5. Live Process State & Controlled Retry Execution (`task_91a39b81ca16`)

- **Controlled Shutdown of Historical Pilot Owner**:
  * Historical teacher daemon and its Chrome child were gracefully stopped via `SIGTERM`.
  * `daemon.lock` and `profile.lock` in `$HOME/Library/Application Support/ClassroomLocalTeacher` were released naturally by `service.close()`. No locks were deleted manually.
  * Verified that the student daemon on port 47231 remained untouched.
- **Reversible Backup & Package Build**:
  * Previous distribution package preserved: `build/classroom-teacher-darwin-arm64.zip.bak` and `build/classroom-teacher-darwin-arm64.zip.sha256.bak`.
  * Verified complete test suites: `npm test` (219 passing), `npm run test:plugin`, and `test/teacher-setup.test.mjs`.
  * Built updated bundle via `npm run build:teacher`:
    - Package SHA-256: `6e5b7c032beefe3560ee2561f5b8d4986c73a4a3ad44c273c427ea5f79b9eabd`
    - Runtime `buildId`: `0fc3d539f708dfa01b09782bd4b1d8c13d9aa6568baf9e939c7b65e86cb69fd8`
- **Active Live Pilot Processes**:
  * Teacher daemon running in an Orca terminal, listening on 127.0.0.1:47232.
  * Interactive login session running in another focused Orca terminal.
  * Chrome process actively running against `$HOME/Library/Application Support/ClassroomLocalTeacher/profile`.
  * **Verified Command Line**: Verified that `--no-sandbox` is completely absent from the Chrome process and helper processes; macOS native sandbox seatbelt client is active for helper processes.
  * Dedicated sign-in window was presented for personal user authentication and MFA.
- **Live Retry Result (Google Rejection Re-occurred)**:
  * Google Accounts rejected the login attempt again at `/v3/signin/rejected` with "Couldn't sign you in / This browser or app may not be secure" (user screenshot confirmed).
  * The unsupported command-line banner (`--no-sandbox`) was absent, confirming the sandbox fix was applied to the browser arguments.
  * However, Google's risk engine continues to reject the session, indicating that `--no-sandbox` was not the sole trigger; other automated browser characteristics (e.g. `--remote-debugging-pipe`, `--password-store=basic`, `--use-mock-keychain`, or automated CDP connection) are flagged by Google Accounts.
  * In accordance with task instructions, all automated retries are stopped. Live teacher authentication remains unaccepted.

---

## 6. Option A Empirical Human-Browser Sign-In & Authenticated Readback (`task_7466421f19bb`)

### A. Implementation & Packaging
- **Decoupled Native Chrome Launcher**:
  * Implemented `setup-login` (and mapped `login` for macOS teacher role) in `src/browser.ts` and `src/cli.ts`.
  * Genuine installed `/Applications/Google Chrome.app` is launched directly without Playwright or automation/CDP pipes against `$HOME/Library/Application Support/ClassroomLocalTeacher/profile`.
  * Opens both Google Classroom (`https://classroom.google.com/`) and Google Drive (`https://drive.google.com/`) in tabs for complete session establishment.
  * Scoped `ignoreDefaultArgs: ['--use-mock-keychain', '--password-store=basic']` exclusively to macOS teacher persistent context reads, allowing headless Playwright to decrypt cookies encrypted by standard Chrome using Apple Keychain (`OSCrypt`). Student and Linux configurations remain untouched.
- **Verification & Test Suite**:
  * Added native-login regression tests in `src/browser-auth.test.ts`: platform isolation (macOS-only tests skipped on non-darwin runners), native process exit wait, timeout fail-closed with `native_process_exit_timeout`, synchronous spawn error with `native_spawn_failed`, close awaiting exit before releasing the profile lock, missing Chrome (`chrome_not_installed`), account mismatch protection, and finish-token one-time/expiry behavior. There is no `singleton_lock_held` `lstat` test in the current source.
  * Full test suite: 227 tests passing (`npm test`), `test:plugin` passing, `teacher-setup.test.mjs` passing.
  * Rebuilt distribution bundle via `npm run build:teacher`:
    - SHA-256: `ec0a1f8c379a679b7a2a0779340061a057e86af07c4a5b678fd6f4ed6bcf58df`
    - Package `BUILD.json` and daemon runtime `buildId`: `631b1c1c9bed3c28a5bf1eddda3dc616eae978073b3b66732b0b27378d9408fa`

### B. Live Authentication & Authenticated Evidence
- **Human Sign-in Execution**:
  * User completed personal sign-in and MFA in the dedicated Chrome window.
  * On that historical build, only the owned Chrome process was closed gracefully; `SingletonLock` was observed to clear; no unrelated Chrome windows or user profiles were affected. Current completion does not force-unlink `SingletonLock`; it waits up to 5 s for the owned child and relies on Chromium-native singleton handling.
- **Session Verification & Graceful Daemon Update**:
  * Initial live interactive login and photo/PPTX file preparation runs were observed on historical live build `1ca3a151175a065e1ce7297d904a2842aa611e0e01b51e5ed5646a68b1ed0d34`.
  * Following package build, the daemon was gracefully restarted with the final packaged bundle, retaining persistent session cookies and account binding without re-login.
  * Daemon headless readback and health check confirmed the final build header:
    ```json
    {
      "state": "authenticated",
      "accountId": "<matched_bound_account_sha256>",
      "accountBound": true,
      "reason": null
    }
    ```
    `x-classroom-build: 631b1c1c9bed3c28a5bf1eddda3dc616eae978073b3b66732b0b27378d9408fa` verified on `http://127.0.0.1:47232/health`.
  * Account identity matched existing `account.sha256` binding without overwrite.
- **Direct REST Read Evidence**:
  * `GET http://127.0.0.1:47232/teacher/courses` returned authenticated course:
    - Course ID: `<synthetic-course-id>`
    - Title: `Classroom AI — Teacher Sandbox Synthetic work only · 2026-10-23`
- **MCP Tool Read Evidence**:
  * Harmless tool `teacher_courses` invoked over stdio MCP (`teacher.sh mcp`) against the final packaged daemon returned identical course items matching the direct REST response without re-authenticating.
- **Live Synthetic File Review Acceptance (`prepare_review`)**:
  * **Test Work 1 (Photo / PNG)**:
    - Assignment: `<synthetic-assignment-id-1>` ("TEST 4 — Handwritten logarithm work")
    - Student: Synthetic Student 1 (`<synthetic_student_id>`)
    - Attachment: `<synthetic-attachment-id-1>` (`notebook-student.png`, 2,237,715 bytes)
    - Operation: `<prepare_review_op_photo>` (`stage: "succeeded"`)
    - Sha256: `b42f6f9ea29c93f1c3de331bcea32d080a35400f4984a51e943b51bd993ad6b9`
    - Drive download succeeded; extraction completed as `visual_only` with full image reference in context bundle.
  * **Test Work 2 (Presentation / PPTX)**:
    - Assignment: `<synthetic-assignment-id-2>` ("TEST 3 — Calendars presentation")
    - Student: Synthetic Student 1 (`<synthetic_student_id>`)
    - Attachment: `<synthetic-attachment-id-2>` (`calendars-student.pptx`, 291,874 bytes)
    - Operation: `<prepare_review_op_pptx>` (`stage: "succeeded"`)
    - Sha256: `682d821a8a0f70f242f4f9f162f128decd236b9ba729ab5de21d07b22d895a3e`
    - Drive download succeeded; extraction completed as `text_extracted` (10 slides, 3 embedded media images).
    - Status honestly reports: `office_images_are_embedded_media_not_rendered_pages` (embedded media images extracted; full visual slide rendering unavailable as LibreOffice/soffice is not installed).
  * **Test Work 3 (Document / PDF)**:
    - Assignment: `<synthetic-assignment-id-3>` ("TEST 2 — NMT advertisement matching")
    - Student: Synthetic Student 1 (`<synthetic_student_id>`)
    - Attachment: `<synthetic-attachment-id-3>` (`test-student.pdf`, 1,684 bytes)
    - Operation: `<prepare_review_op_pdf>` (`stage: "succeeded"`)
    - Sha256: `d07950dc3286609fb9e9245b691275fc12edbf34bf829855159f8f423f3b6906`
    - Drive download succeeded; extraction completed as `text_extracted` (1 unit text, 1 page image `page-1.png` rendered via Poppler).
  * **Absent Formats in Sandbox**:
    - Native Google Docs (`application/vnd.google-apps.document`), native Google Sheets (`application/vnd.google-apps.spreadsheet`), code files, and external website links are absent in the existing sandbox submissions; recorded as absent live samples without artificial creation.

- **Read-Only Evidence-Based Assessment (Photo Work)**:
  * Evaluated assignment `<synthetic-assignment-id-1>` (`notebook-student.png`, Synthetic Student 1):
    - Current recorded state: `returned`, grade: `7/12`, max: `12`.
    - Task 1 (6.0 max): 1(1) 1.5, 1(2) 0.0 (missed product rule for $5^{\sqrt{x}}$), 1(3) 1.0 (correct formula, no text explanation), 1(4) 1.0 (correct quotient result, no text explanation) $\implies$ **3.5 / 6.0**.
    - Task 2 (3.0 max): Tangent equation at y-axis intercept correctly derived with condition $\implies$ **3.0 / 3.0**.
    - Task 3 (3.0 max): Domain $x>0$ correct (0.5), derivative erroneous $3-\ln x$ instead of $2-\ln x$ (0.0), critical point $e^3$ and intervals derived from error (0.0 under strict rubric) $\implies$ **0.5 / 3.0**.
  * **Agent Proposed Grade**: **7 / 12** (strictly matching criteria; 0.5 uncertainty on Task 3 if error-carried-forward partial credit is permitted).
  * **No Grade Saved**: Assessment is strictly an agent proposal; zero mutations executed.

- **Proposed Bounded Live Save Action (Pending User Authorization)**:
  * Target: Course `<synthetic-course-id>`, Assignment `<synthetic-assignment-id-1>`, Student: Synthetic Student 1 (`<synthetic_student_id>`).
  * Current Grade: `7`, Proposed Grade: `7`, Max Points: `12`, State: `returned`.
  * Expected Attachments: `["<synthetic-attachment-id-1>"]`.
  * Mutation Gate: Requires explicit user authorization before `teacher_set_grade` or `teacher_return_work`.

---

## 7. Material Remaining Gates & Next Steps

1. **Package Integrity Unchanged**:
   - Bundle SHA-256: `ec0a1f8c379a679b7a2a0779340061a057e86af07c4a5b678fd6f4ed6bcf58df`
   - BuildId: `631b1c1c9bed3c28a5bf1eddda3dc616eae978073b3b66732b0b27378d9408fa`
2. **Grade Mutations Unverified**: Zero grade writes authorized; saving grades (`teacher_set_grade`) and returning work (`teacher_return_work`) remain unexecuted and unverified in live runs until explicitly authorized by the user.
3. **Format Coverage Boundaries**:
   - Verified live in sandbox: PNG photo (`visual_only`), PPTX presentation (`text_extracted` + embedded media), PDF document (`text_extracted` + Poppler page image).
   - Unverified live due to absent samples: Native Google Docs/Sheets, code files, website links.
4. **No Zero-Loss / Zero-Lag Promise**: Scraping-based DOM operations carry residual latency and Google UI volatility; operations must continue to be journaled and reconciled sequentially without assumptions of zero lag or infallible delivery.
