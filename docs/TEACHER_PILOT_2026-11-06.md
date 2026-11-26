# Teacher pilot — 2026-11-06

Target: Codex on Apple Silicon macOS, a separate teacher state directory and port 47232. Live reads were limited to the existing synthetic teacher sandbox and one selected student. No assignments, grades, comments or returns were written. The existing student installation was not replaced.

## Live observations

| Check | Observed result |
| --- | --- |
| Account binding | Requested teacher account matched before binding and after browser restarts. |
| Teacher course discovery | One sandbox course, deduplicated across responsive navigation. Coverage remains `complete:false`. |
| Assignment discovery | Six sandbox assignments. Visible UI coverage remains explicitly incomplete. |
| Selected workflow work | Returned work, 10/10, no attachments. |
| Selected handwritten work | Returned work, 7/12; PNG attachment resolved through the current Classroom file viewer to its Drive source. |
| Selected presentation work | Returned work, 12/12; PPTX attachment resolved to its Drive source. |
| Photo and presentation preparation | Both operations terminated with `drive_login_required`; neither produced a successful evidence bundle. |

These are observed existing grades, not agent assessments. The remaining three assignments were not inspected: the next read after authentication diagnostics returned `login_required`.

## Repairs driven by the live UI

- Wait for visible course-navigation loading to finish, then deduplicate course IDs.
- Expand accessible assignment controls with Enter when a decorative layer intercepts pointer input.
- Select the labelled instructions control rather than Classroom links embedded in assignment text.
- Wait for initially empty grade labels without treating missing content as zero.
- Resolve the current scoped flat file viewer, preserving the legacy viewer path and rejecting another student's viewer.

Changes are in `src/teacher-browser.ts` and its regression fixtures. Account, course, assignment and selected-student checks remain enforced. These repairs do not bypass Google sign-in or file permissions.

## Authentication blocker

Historical note: an earlier experimental session-transfer attempt briefly enabled Classroom reads, but it is not supported or permitted under the current personal-login policy and must not be repeated. Drive still redirected to Google sign-in, and the next daemon restart also required Classroom sign-in. No cookie values or credentials were exported as plaintext or added to the package. Raw diagnostic outputs remain private and ignored by Git. The account binding was preserved. A successful Classroom read is not proof of a working Drive session or durable authentication.

Required next step at that time was a fresh personal sign-in under the requested account, followed by revalidation of the dedicated teacher session. Current policy allows only the supported dedicated native Chrome login/Finish flow; do not copy profiles or transfer cookies, session material or Keychain data. After authentication is restored, resume one fresh selected-file preparation and poll its existing operation until terminal. The two earlier failed operations remain failed; use a distinct key only for the new observation.

## Local and packaged verification

- `npm test`: 211 passed, zero failed/skipped, including eight new browser regression cases.
- `npm run test:plugin`: relocated runtime, CLI, student/teacher discovery, wrapper and matching REST identity passed.
- The rebuilt teacher ZIP was checksum-verified and unpacked to a different path containing spaces. Its official MCP SDK connection discovered 14 teacher tools and completed a **synthetic** selected-student review with distinct source owners, idempotent replay and zero external writes. Assessment remained `not_performed`.
- Archive paths were checked for profiles, cookie databases, account bindings, tokens, locks, uploads and downloads. None were included.

Artifact receipt:

| Field | Value |
| --- | --- |
| Path | `build/classroom-teacher-darwin-arm64.zip` |
| Bytes | `101828730` |
| SHA-256 | `931ed8ae1cfa1ef5e9c99ac3844f3f67f8fe7ce7b7351278bdc6762dd9bddf77` |
| Runtime build ID | `dc5128dfeffcd9849de0c4c8d5e2f814c68e867dd8094eb2b889d076286cf653` |
| Archive entries | `4674` |

The receipt describes this exact local artifact. These pilot repairs have not been committed or pushed. The earlier [verification receipt](TEACHER_REVIEW_VERIFICATION.md) describes a different build.

## Still unverified

Real photo/PPTX download and extraction, native Google exports, PDF/code/site workflows, visual assessment quality, the teacher's own installation and durable authentication remain acceptance gates. Full Office rendering is a separate requirement from extracting embedded images. Live grade/return/create workflows were not authorized or exercised. See [format support](REVIEW_SUPPORT.md).
