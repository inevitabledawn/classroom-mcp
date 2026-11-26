# Task: Local Google Classroom API Using a Browser Session

> Historical document. For current setup and supported behavior, see the [documentation index](../README.md).

## Objective

Build a local API server for the user's own Google Classroom account that can:

1. Read courses, assignments, deadlines, and submission status.
2. Download accessible assignment attachments.
3. Attach local files to the user's submission.
4. Submit the user's work and verify the resulting status.

Do not require the user to create a Google Cloud project, configure an OAuth client, or provide a Google API key. The user signs in manually through Google's normal browser flow, including MFA if required.

## Scope and authority

- Operate only on the user's account and resources that account can access.
- Local implementation, read-only inspection, and downloading explicitly selected attachments are authorized by this task.
- Implement upload and submission capabilities, but do not test them against real assignments without explicit user authorization naming the assignment and files. A request to implement this server is not permission to submit schoolwork.
- Do not create courses, edit teacher content, change grades, reclaim submissions, delete files, or modify unrelated account settings.
- Do not bypass login, MFA, school policies, access controls, or anti-abuse challenges. Report any blocker precisely.
- Do not commit, push, publish, deploy, or expose the server remotely unless separately authorized.

## Recommended approach

Use a local browser session as the authentication and execution boundary. Start with browser automation, then selectively use observed internal requests where doing so demonstrably improves reliability or simplifies the implementation.

1. Inspect the target repository, applicable instructions, manifests, and available browser tooling before choosing a stack.
2. Reuse an existing suitable stack. For an empty repository, a small Node.js/TypeScript service with Playwright is a reasonable default; use supported pinned versions and a lockfile.
3. Use a dedicated persistent browser profile. The user completes login manually. Do not collect passwords or copy credentials from unrelated browser profiles.
4. Inspect Classroom and Drive behavior in that session. Discover requests from actual traffic; do not invent endpoints, payloads, token formats, or response schemas.
5. Prefer request execution inside the authenticated browser context when using internal endpoints. Keep browser-managed authentication intact.
6. Use UI actions for operations where an internal request is not yet understood or verified.
7. Serialize browser operations initially. Avoid parallel navigation and mutations in shared browser state.

The result may be a hybrid of browser automation and internal requests. Document the actual mechanism used for each operation. Do not claim that internal request replay is implemented if the operation only uses UI automation.

## Important API limitation

Do not assume the official Classroom API can submit arbitrary assignments created by teachers. Its `turnIn` and `modifyAttachments` methods impose developer-project association restrictions in addition to user permissions. Recheck current documentation if considering an official-API fallback:

- https://developers.google.com/workspace/classroom/reference/rest/v1/courses.courseWork.studentSubmissions/turnIn
- https://developers.google.com/workspace/classroom/reference/rest/v1/courses.courseWork.studentSubmissions/modifyAttachments

The primary requirement remains operation without a user-configured Google Cloud project or OAuth client.

## Minimal API contract

Finalize exact routes after inspecting existing conventions. Provide these capabilities without adding a frontend, scheduler, database, AI homework generation, or multi-account support:

| Suggested route | Behavior |
| --- | --- |
| `GET /health` | Reports server and browser availability; does not imply account access is verified. |
| `GET /session` | Reports authenticated, login required, challenge required, or unknown. |
| `GET /courses` | Lists courses accessible to the account, including stable source IDs and links. |
| `GET /courses/:courseId/assignments` | Lists assignments with deadlines and the user's submission state. |
| `GET /courses/:courseId/assignments/:assignmentId` | Returns full assignment details and attachment metadata. |
| `POST /courses/:courseId/assignments/:assignmentId/attachments/:attachmentId/download` | Downloads a selected attachment into the configured local download directory. |
| `POST /courses/:courseId/assignments/:assignmentId/submission/attachments` | Uploads and attaches an explicitly supplied local file. |
| `POST /courses/:courseId/assignments/:assignmentId/submission/turn-in` | Submits the work after validating the target and current attached files. |

Downloads use `POST` because they create local files. Upload and turn-in are separate operations; attaching a file must never implicitly submit it.

## Data correctness

- Preserve source IDs and source links. Do not derive identity from display titles.
- Preserve assignment text, filenames, and Unicode faithfully.
- Include the raw deadline representation where available. Return a normalized instant only when the source timezone semantics are established; otherwise preserve the date/time and mark timezone uncertainty.
- Distinguish no deadline, unavailable deadline, and parsing failure.
- Preserve the source submission state alongside any normalized state. Do not infer submitted status solely from a click or successful HTTP response.
- Handle pagination or lazy loading. Identify whether results are complete; never silently return a partial list as complete.
- Distinguish assignment attachments from the student's submission attachments.
- Treat external links, binary Drive files, Google-native documents, folders, and inaccessible attachments distinctly.
- For Google Docs/Sheets/Slides, support a small documented export-format set where accessible. If export or download is unavailable, return a specific unsupported/access error rather than an empty file or HTML login page.
- Avoid overwriting existing downloads. Sanitize filenames and prevent path traversal.

## Local security and privacy

- Bind to loopback only by default.
- Authenticate API calls with a generated local token. Keep it out of URLs and logs; do not print its value in reports.
- Reject unauthorized cross-origin browser calls and validate request origin/host as appropriate. Loopback binding alone does not prevent a malicious website from attempting local mutations.
- Keep browser profiles, session data, tokens, and downloads outside tracked source files. Add appropriate ignore rules and restrictive permissions.
- Never log cookies, authorization headers, session tokens, file contents, or full private assignment responses by default.
- Do not persist raw network captures containing credentials. Record only redacted evidence necessary to document the protocol.
- Limit uploads to regular files within an explicit allowed directory. Resolve symlinks before checking containment. Validate file size and target assignment before uploading.
- Do not accept arbitrary download URLs, filesystem destinations, browser scripts, or internal request payloads from API callers.
- Keep target operations fixed to observed Classroom/Drive resources; do not turn the server into a general authenticated request proxy.

## Mutations and recovery

- Before upload or submission, re-read the target assignment and current submission state.
- For turn-in, require the caller to provide the expected attachment IDs and current state; reject if they no longer match. Support legitimate assignments without attachments when explicitly requested.
- Re-read submission attachments after upload and submission state after turn-in.
- If a mutation times out, inspect the current state before retrying. Never blindly retry uploads or submission clicks.
- If the outcome cannot be established, return `outcome_unknown` with enough non-sensitive context for manual reconciliation.
- If already submitted, report that state without reclaiming or resubmitting.
- Login expiry and challenges must produce actionable errors and permit manual reauthentication without deleting the profile.

## Execution stages

### 1. Discovery and read-only proof

Establish manual login in the dedicated profile. Prove access to at least one course and assignment. Inspect attachment types and submission controls without triggering mutations. Record which operations can use observed requests and which require UI actions.

If no authenticated account is available, complete independent implementation and local tests, then report the exact remaining live checks. Do not fabricate account evidence.

### 2. Reading and downloads

Implement the API boundary, session detection, course and assignment reads, and selected attachment downloads. Verify returned fields against the live UI. Inspect downloaded content and validate that it is the expected file/export, rather than a login page or error response.

### 3. Upload and turn-in

Implement separate operations with target/state validation and readback. Prefer a user-authorized test assignment. Before any real mutation, obtain explicit authorization for the exact assignment, files, and whether final turn-in is included. Complete all independent preparation before requesting it.

### 4. Verification and handoff

Review the final diff and repository status. Document setup, startup, manual login, API usage, reauthentication, recovery, and actual limitations. Do not broaden the implementation after relevant checks pass without a concrete reason.

## Required verification

Use proportionate targeted tests, including:

- Deadline parsing, absent deadlines, and timezone uncertainty.
- Incomplete/paginated result handling and unknown source states.
- Unsafe filenames and upload path containment, including symlinks.
- Missing authentication and rejected unauthorized mutation requests.
- Already-submitted work, state/attachment mismatch, and ambiguous mutation outcomes without blind retries.
- Download response validation against login/error HTML.

Provide a harmless live read to establish browser authentication and Classroom access. Verify a selected real attachment download when authorized. Test upload and final submission only on an explicitly authorized target, then independently read back the resulting attachments and status.

Mocks and fixtures prove local behavior only. They do not establish that Google accepts the current requests or that a real work submission succeeded.

## Acceptance criteria

1. No user-created Google Cloud project, OAuth client configuration, or API key is needed.
2. Manual login works with a dedicated persistent browser profile.
3. Accessible courses and assignments are returned with correctly represented deadlines and submission states.
4. Selected supported attachments download correctly, with unsupported or inaccessible items reported explicitly.
5. Upload and turn-in are separate, validated operations with independent readback.
6. Credentials and private account data do not enter source control or ordinary logs.
7. The server is loopback-only by default and protects its mutation endpoints.
8. Targeted checks pass; live checks and any missing permissions are reported accurately.
9. If live submission permission is absent, label mutation support as implemented but unverified against Google. Do not declare the full end-to-end outcome complete.

## Deliverables

- Small runnable implementation in the chosen repository, with dependency lockfile if applicable.
- Focused tests and redacted fixtures where necessary.
- README with exact setup and usage instructions; examples must use placeholders rather than real private data or tokens.
- Verification report listing each operation, its execution mechanism, checks performed, observed result, and remaining uncertainty.
- Concise final handoff explaining how to start the server, authenticate, and complete any pending authorized live check.

## Known risks

Classroom's internal web protocol and UI are undocumented integration surfaces and may change. Browser sessions can expire or require manual challenges. Export and submission behavior varies by attachment and assignment type. Establish support through observation and verification; do not promise universal compatibility.
