# Teacher Authentication Routes: Comparative Analysis & Architecture (2026-11-20)

## 1. Executive Summary & Current Blocker

- **Context**: The Classroom Local Teacher pilot was updated to eliminate the insecure `--no-sandbox` flag on macOS ([src/browser.ts](../src/browser.ts)). Verification confirmed that Chrome launched without `--no-sandbox` under build `0fc3d539...`.
- **Live Rejection Evidence**: During controlled live interactive sign-in (`2026-11-20 11:26`), Google Accounts rejected the login attempt at `/v3/signin/rejected` with *"This browser or app may not be secure"*. While the `--no-sandbox` warning banner was confirmed absent, Google's server-side risk engine continues to flag the Playwright-spawned browser session.
- **Historic Authentication Record**:
  - The installed stdio connector has discovered tools and performed **synthetic** reviews in test harnesses.
  - **Installed stdio connector authenticated teacher success has not been observed or recorded in live runs**.
  - On `2026-11-06`, live file preparation operations failed terminal with `drive_login_required` (`docs/TEACHER_PILOT_2026-11-06.md`). Subsequent reads required sign-in.
  - On `2026-11-20`, interactive teacher sign-in was blocked by Google Accounts before session binding could occur. Live teacher authentication remains unaccepted.
- **Objective**: Provide a rigorous, read-only architectural comparison between:
  1. **Option A**: Decoupled human sign-in in official installed Chrome directly against the dedicated service profile (closed prior to Playwright readback).
  2. **Option B**: Official Google OAuth 2.0 (Authorization Code with PKCE) + Google Classroom & Google Drive REST APIs.

---

## 2. Source Mapping: Current Authentication & Profile Lifecycle

### A. Current Implementation Symbols & Flow
- **Browser Lifecycle Entrypoint** ([src/browser.ts](../src/browser.ts)):
  - `BrowserAdapter.open(headless: boolean)`:
    Acquires profile lock via `profileLock(this.config.stateDir)` ([src/private.ts](../src/private.ts)).
    Launches persistent context:
    ```ts
    chromium.launchPersistentContext(join(this.config.stateDir, 'profile'), {
      ...(process.platform === 'linux' ? { executablePath: '/usr/bin/chromium' } : { channel: 'chrome' }),
      chromiumSandbox: true,
      headless, acceptDownloads: true,
    })
    ```
- **Login Routes & Orchestration** ([src/service.ts](../src/service.ts), [src/cli.ts](../src/cli.ts)):
  - `/session/login`: Enqueues `BrowserAdapter.login()`, opening headed Chrome to `https://classroom.google.com/`. If redirected to Google Accounts, reports `state: "login_required"`.
  - User completes MFA in the browser window and presses Enter in CLI.
  - `/session/login/complete`: Enqueues `BrowserAdapter.completeLogin()`, which switches the browser from headed to headless mode (`inspect(true, true)`).
  - Mode Switching Side-Effect ([src/browser.ts](../src/browser.ts)):
    Chromium does not retain session cookies when switching headedness; `open` extracts in-memory cookies via `context.cookies()`, closes the context, and re-injects them via `context.addCookies(cookies)`.
- **Identity & Binding** ([src/browser.ts](../src/browser.ts)):
  - `identity(page)`: Scrapes `a[href^="https://accounts.google.com/"][aria-label]` to extract the signed-in Google email.
  - `accountFingerprint(labels)`: Computes `sha256(email.toLowerCase())`.
  - `boundIdentity(fingerprint, bind)`: Writes fingerprint to `$STATE_DIR/account.sha256` with permissions `0o600`. Subsequent calls verify that the active session matches this hash.
- **Lock Management** ([src/private.ts](../src/private.ts)):
  - `profileLock`: Creates `$STATE_DIR/profile.lock` containing `{ pid, nonce, startedAt }`.
  - Chromium simultaneously creates its native `profile/SingletonLock` symlink.

### B. Critical Finding: Keychain & Cryptographic Storage Disconnect
- **Playwright Default Arguments** (`node_modules/playwright-core/lib/coreBundle.js`):
  Playwright unconditionally injects the following Chromium flags by default:
  - `--password-store=basic`
  - `--use-mock-keychain`
- **macOS Chrome Cryptography Architecture**:
  - Official Google Chrome on macOS uses `OSCrypt` backed by Apple Keychain Services (`Security.framework`). The encryption key for cookie values (`v10` ciphertext stored in `Default/Network/Cookies` SQLite database) is stored under the Keychain entry `"Chrome Safe Storage"`.
  - When Chrome runs with `--use-mock-keychain`, it bypasses the OS Keychain entirely and encrypts/decrypts using a hardcoded mock key in memory (`mock_keychain`).
- **Impact on Direct Profile Reuse**:
  - If a user signs into official Chrome launched directly, Chrome encrypts cookies using the real macOS Keychain.
  - If Playwright subsequently opens that same profile with its default arguments (`--use-mock-keychain`), Chromium **cannot decrypt the cookies** stored in the database. Decryption fails, and session cookies are treated as missing or invalid.
  - **Verification via Installed Playwright Code**:
    Playwright supports `ignoreDefaultArgs: ['--use-mock-keychain', '--password-store=basic']`. If and only if those flags are suppressed, Chromium can access the macOS Keychain. Scoping this suppression strictly to macOS teacher manual-auth flows ensures that existing student profiles remain readable.

---

## 3. Detailed Option Comparison

### Option A: Decoupled Human Sign-in in Dedicated Service Profile (No Automation on Login)
*Workflow: The user launches installed Google Chrome directly without Playwright or automation flags against `$STATE_DIR/profile`. After human login and MFA are completed, Chrome is fully closed. The teacher daemon then opens the profile headlessly with Playwright.*

- **Supported Workflow vs Evasion**:
  - This flow does **not** employ stealth evasions (e.g. `--disable-blink-features=AutomationControlled`, navigator webdriver spoofing, or user-agent overriding).
  - Human sign-in occurs in genuine, unmodified Google Chrome with full sandboxing and OS Keychain integration.
- **Technical Pre-conditions & Obstacles**:
  1. *Keychain Decryption Parity*: Playwright must be configured with `ignoreDefaultArgs: ['--use-mock-keychain', '--password-store=basic']` scoped to teacher on macOS so that headless Chrome can decrypt the cookies written by standard Chrome.
  2. *Strict Lock Exclusivity*: Standard Chrome creates `SingletonLock`. Chrome must be cleanly closed before the daemon attempts to open the profile; otherwise, Playwright throws `browser_unavailable`.
  3. *CDP Connection Risk*: When Playwright launches headlessly, it connects via `--remote-debugging-pipe`. While initial login has passed, Google's session validation routines on `classroom.google.com` or `drive.google.com` may still challenge requests originating from an active DevTools pipe.
  4. *Multi-Domain Drive Session Fragility*: Navigating only to Classroom during manual login does not guarantee that Google Drive domain cookies (`drive.google.com`) are established. The manual login procedure must explicitly open both Classroom and Drive in tabs before closing Chrome.
- **Affected Source Symbols & Callers**:
  - `src/browser.ts`: `open()`, `login()`, `completeLogin()`, `inspect()`.
  - `src/cli.ts`: `login` and `setup-login` command flow.
  - `src/private.ts`: `profileLock()`.
- **Implementation Effort (Estimate)**:
  - Estimated **2 to 4 hours**.
  - Small code delta, but high residual operational fragility.

---

### Option B: Official Google OAuth 2.0 (PKCE) + Classroom & Drive REST APIs
*Workflow: Desktop daemon runs an RFC 8252 compliant loopback redirect server. The teacher's default browser is opened to `accounts.google.com/o/oauth2/v2/auth`. The user authenticates natively and grants permissions. The daemon exchanges the authorization code with PKCE for durable tokens and accesses Classroom/Drive strictly via official HTTPS REST APIs.*

- **Critical Parity Limitation on CourseWork Grading**:
  - Claims of "full parity" for OAuth are **unsupported by official Google API documentation**.
  - Per the official [Google Classroom API studentSubmissions.patch documentation](https://developers.google.com/workspace/classroom/reference/rest/v1/courses.courseWork.studentSubmissions/patch):
    > *"This may only be called by the user who created the courseWork or by the Google Cloud Project developer console project that created the courseWork."*
  - The [Manage CourseWork guide](https://developers.google.com/workspace/classroom/guides/manage-coursework) explicitly confirms that a third-party developer project cannot modify grades on coursework created directly by the teacher in the Google Classroom web UI.
  - Consequently, **existing teacher UI-created coursework cannot be graded via a newly provisioned OAuth project**. Option B does not provide grading parity for typical teacher workflows without migrating assignment creation to the developer project or implementing an Add-on attachment.
- **Required OAuth Scopes**:
  - `https://www.googleapis.com/auth/classroom.courses.readonly` (Course listing)
  - `https://www.googleapis.com/auth/classroom.coursework.students` (Assignment listing; grading restricted to project-created coursework)
  - `https://www.googleapis.com/auth/drive.readonly` (Downloading student attachments and exporting native Docs/Slides to PDF)
- **Gaps & Institutional Policies**:
  - *Google Workspace Admin Restriction*: In Google Workspace for Education domains, school administrators frequently enforce API access policies ("Block third-party API access to Classroom"). An unverified desktop OAuth client ID may be blocked by domain policy unless the school administrator allowlists the Client ID.
  - *Client ID Provisioning*: Requires creating an OAuth 2.0 Client ID (type: "Desktop App") in Google Cloud Console.
  - *Rubrics*: Classroom API provides structured rubric metadata, but lacks proprietary Classroom web grading markup.
- **Affected Source Symbols & Callers**:
  - Would replace `BrowserAdapter` for teacher operations with a new `OAuthClassroomClient`.
  - Entrypoints affected: `src/api-client.ts`, `src/service.ts`, `src/teacher-browser.ts`, and CLI login commands.
- **Implementation Effort (Estimate)**:
  - Estimated **1 to 2 engineer days** (implementing loopback receiver, PKCE generator, token refresh cycle, and mapping REST responses to existing domain models).

---

## 4. Comparative Evaluation Matrix

| Architectural Criterion | Option A: Decoupled Human Chrome Profile | Option B: Official Google OAuth 2.0 + REST |
| :--- | :--- | :--- |
| **Grading Parity on Existing Coursework** | **Unverified DOM Route** — UI grading route unverified live in production | **Blocked** — `studentSubmissions.patch` restricts grading to creator project |
| **Google Identity Compliance** | Legitimate browser login, subsequent headless scraping | Fully compliant with RFC 8252 for Native Apps |
| **Risk-Engine Resilience** | Unproven on subsequent headless CDP attachment | Strong on auth, but blocked on grading permissions |
| **Keychain Decryption** | Requires `ignoreDefaultArgs` for `--use-mock-keychain` | Native (tokens stored in local 0o600 file or OS Keychain) |
| **Lock & Profile Fragility** | High (Chromium `SingletonLock` + daemon locks) | None (stateless HTTP client with refresh token) |
| **Multi-Domain Session (Drive)** | Fragile (requires manual navigation to Drive) | Scoped via API (`drive.readonly`; domain policy permitting) |
| **Prerequisites / Gates** | Google Chrome installed locally | Google Cloud Console Project + Workspace Admin allowlist |
| **Code Modification Scope** | Small (isolated to `src/browser.ts` launch options) | Large (new REST adapter replacing browser scraper) |
| **Estimated Effort** | **2–4 hours** | **1–2 engineer days** |

---

## 5. Recommended Next Implementation Slice & Acceptance Gates

### Decision: Option A Empirical Supported Slice

1. **Implementation Slice**:
   - Update `BrowserAdapter.open()` to scope `ignoreDefaultArgs: ['--use-mock-keychain', '--password-store=basic']` strictly to teacher on macOS (`role === 'teacher' && platform === 'darwin'`), preserving student and Linux behavior.
   - Implement `teacher.sh login` (via `/session/login`) to launch genuine installed `/Applications/Google Chrome.app` directly solely for human login against the dedicated profile without automation/CDP flags.
   - Prompt the teacher to sign into both Google Classroom and Google Drive.
   - Wait for the exact native Chrome process to exit and `SingletonLock` to clear before headless Playwright readback.
   - Do NOT advise `Cmd+Q` all Chrome or touch unrelated Chrome processes.
2. **Acceptance Gates**:
   - *Gate 1 (Unit & Regression)*: Tests pass verifying Keychain args scoped only to teacher macOS, `account_mismatch` preserved, native process cancel/lock release verified.
   - *Gate 2 (Live Interactive Sign-in)*: Teacher completes login in native Chrome; daemon headlessly verifies account fingerprint and binds `account.sha256` without `/v3/signin/rejected`.
   - *Gate 3 (Live Drive Access)*: `prepare_review` successfully downloads student attachments without `drive_login_required`.

---

## 6. Primary References

- [Google Classroom API studentSubmissions.patch Reference](https://developers.google.com/workspace/classroom/reference/rest/v1/courses.courseWork.studentSubmissions/patch)
- [Google Classroom Manage CourseWork Guide](https://developers.google.com/workspace/classroom/guides/manage-coursework)
- [RFC 8252: OAuth 2.0 for Native Apps](https://datatracker.ietf.org/doc/html/rfc8252)
- [Google Identity: OAuth 2.0 for Mobile & Desktop Apps](https://developers.google.com/identity/protocols/oauth2/native-app)
- [Chromium Source: OSCrypt Async Design](https://source.chromium.org/chromium/chromium/src/+/main:components/os_crypt/async/browser/os_crypt_async.h)
- [Playwright API: BrowserType.launchPersistentContext](https://playwright.dev/docs/api/class-browsertype#browser-type-launch-persistent-context)
