# Two-user local pilot

Current setup/support and remaining acceptance: [LOCAL_GUIDE.md](LOCAL_GUIDE.md). The dated verification below describes the earlier installed build.


## Scope

One student and one teacher run independent local installations. Each signs into their own dedicated Chrome profile. There is no shared account, central session store, public onboarding, or requirement for Keycloak, GCP, a domain, or a tunnel. The MCP client must support local stdio servers. The computer must be awake while using Classroom tools.

The existing macOS setup is the first test target. The teacher's operating system and MCP client must be established before claiming compatibility; the macOS plugin bundle must not be copied to another architecture or operating system.

## Start on each computer

1. Choose `CLASSROOM_ROLE=student` (default) or export `CLASSROOM_ROLE=teacher` in the installation shell before daemon startup, service installation and MCP configuration generation. Obtain the source without copying anyone else's application state. Install dependencies and build using the README instructions. Chrome must be installed.
2. If a local daemon already runs, reuse it. Otherwise run `npm run daemon` in a terminal. Never start a second owner of the same profile.
3. Run `npm run classroom -- status`. If login is required, run `npm run login` in another interactive terminal, sign in yourself, complete MFA, and press Enter when Classroom is ready. Do not send cookies, passwords, or token files to the other person.
4. Connect the local stdio MCP adapter using the README configuration, or build and install the local Codex plugin on that computer. Keep the daemon and plugin builds in sync. A cloud MCP URL is not the local adapter.
5. In a fresh MCP client, check `session` and read `courses` (student) or `teacher_courses` (teacher). Verify that the account is the intended one without publishing course names or student data. An authenticated status alone does not prove a course read succeeded.
6. For the teacher, read the teacher course list and one assignment before testing any write. Use an explicitly selected test assignment for grading, publishing, or returning work; installation itself authorizes none of those actions. See [teacher tool boundaries](TEACHER_TOOLS.md).

## Session boundary

The local daemon listens on loopback and the adapter reads its private token internally. Keep the state directory outside Git and shared/cloud-synced folders. Do not expose the port through a tunnel or LAN listener. A local Google browser session remains sensitive: software running as the same OS user or an administrator can potentially access it. Local mode reduces centralized exposure; it does not make a compromised computer safe.

Do not switch between the student's and teacher's accounts inside one bound profile. Use separate computers or separate OS accounts with separate state directories. Logs, downloads, and journals can contain educational data and remain local too.

## Cloud transition

CI still checks cloud regressions, but has no deployment job or cloud credentials. Remote startup, session transfer and release deployment are paused unless an operator explicitly sets `CLASSROOM_ENABLE_CLOUD=1`; this is an accidental-use guard, not an authorization boundary. No new cloud Google session is needed for this pilot. Existing VM sessions, transfer backups, and deployment permissions remain until a separate, deliberate retirement operation. Stopping a VM alone does not revoke a Google session.

Revisit autonomy only after both local installations pass their read checks. Record the actual need: access while computers are off, phone access, or scheduled work. Choose hosting from that requirement rather than adding remote session storage to the local pilot.

## Performance and session continuity

Read jobs reuse a successfully authenticated home-page navigation only while the same serialized job remains on the exact home URL. Every inspection still checks the current DOM identity against the private account binding. The next job navigates again. Writes and direct calls outside the read queue keep their fresh navigation behavior. Existing 60-second data snapshots and explicit refresh remain unchanged.

The browser already uses a persistent dedicated profile. A regression test verifies synthetic persistent cookies and local storage survive a clean adapter restart. This is not a measurement of Google session lifetime. Do not clear the profile on application updates, copy it between users, alter cookie expiry, or add background keepalive traffic as a claimed guarantee. Google can still require sign-in or a challenge. See [Google's sign-in guidance](https://support.google.com/accounts/answer/54490?hl=en-GB) and [persistent browser contexts](https://playwright.dev/docs/api/class-browsertype#browser-type-launch-persistent-context).

Browser mode changes now carry cookies in memory across the close/reopen boundary. A regression reproduces loss of a session-only cookie without this handoff and verifies preservation with its original expiry and security attributes. This does not preserve session-only cookies across daemon/process exits or prove why Google invalidated a particular cloud session. Drive sign-in redirects report `drive_login_required`; unverified Classroom inspection reports `session_unverified`, not `unsupported_operation`. Existing PDF/Office binaries use `format:original`.

## Agent compatibility and remaining features

The standard stdio endpoint exposes 13 tools for the configured role and is exercised by an independent SDK client, including errors and idempotency. Generate its connection settings with `./node_modules/node/bin/node dist/cli.js mcp-config` after building. The settings carry no credential. The built Codex package is tested after relocation; this does not establish compatibility with every agent application's UI or configuration format.

Current student coverage includes course/assignment reads, materials and context extraction, deadlines, binary downloads, uploads and final submission. Current teacher coverage includes course/assignment/student-work reads, binary downloads, basic assignment creation, grade saving and returning work. Creation lacks deadlines and attachments. Assignment editing/deletion, native Google file exports, comments and rubrics are not implemented. See `TEACHER_TOOLS.md` for exact verification and localization limits. Additional functionality needs a concrete requested workflow and teacher-account read/write verification; do not infer full feature parity from tool discovery.

## Local recovery verification — 2026-10-25

The user's Codex configuration now enables `classroom-local@classroom-local` and disables `mcp_servers.classroom_cloud`. The installed LaunchAgent and plugin were updated, with the preceding configuration, application and plist retained for rollback. The cloud VM and its session backups were not deleted. Temporary cloud recovery listeners were stopped. A new Codex conversation is required to discover the changed plugin configuration; the current conversation's previously discovered cloud tools are not proof of a reload.

Two regressions were reproduced before fixing them: session-only cookies disappeared across browser mode changes, and a lesson heading could render before the requested teacher attachment. Download validation and download execution now wait for that particular attachment, then recheck account identity. Missing cards report `attachment_unavailable`; session verification and Drive sign-in no longer masquerade as unsupported downloads or file permission denial. These tests establish adapter defects, not the sole cause of every Google cloud-session invalidation.

Verification: 130 application tests passed; the relocated plugin package test passed. The final attachment-name fallback and service forwarding checks passed 9 focused tests. Installed daemon/plugin runtime hashes match the build. An independent client of the installed plugin discovered 22 tools, verified the bound local session, read 18 courses (`complete:false`), read the selected assignment and the current weekly overview, and received an empty teacher-course list for this account. Local authentication survived daemon restarts without another sign-in.

The requested algebra PDF was downloaded successfully through the installed local MCP after the attachment wait fix: operation `example-download-operation-id`, 18,077,479 bytes, SHA-256 `3ec8406713d9c4d56e7fe5c55f69b3a99879d50e10de729edf277e66434fa222`. Its PDF header and on-disk checksum were independently checked. Originals remain in the user's local Classroom download directory. No real upload, final submission, assignment creation, grading or return was performed for this verification; those paths have fixture/integration evidence only. Teacher authorization and the documented unimplemented features are not expanded by this migration.
