# Classroom Local

> Historical document. For current setup and supported behavior, see the [documentation index](../README.md).

Current local setup, support matrix, new preparation/review tools and recovery: [LOCAL_GUIDE.md](../LOCAL_GUIDE.md). [Roadmap evidence](../ROADMAP_EVIDENCE.md) distinguishes source verification from the still-pending installed pilot.

Teacher review priority (2026-11-03): [format support and limits](../REVIEW_SUPPORT.md), [Codex/macOS setup](../TEACHER_START.md). `npm run build:teacher` prepares a transferable ZIP without account state. Native Docs/Slides default to PDF, Sheets to XLSX; code/HTML and spreadsheet formulas are extracted without execution. Websites require the agent's separate browser.

Teacher tools (0.5.0): nine new MCP tools cover teacher courses, assignments, student work, grades, binary downloads, assignment creation and returning graded work. See [scope, safety and verification](../TEACHER_TOOLS.md). This source package is not automatically installed into the running daemon.

A local REST daemon and stdio MCP adapter for one dedicated Chrome profile. Manual sign-in followed by headless Classroom access, course and selected assignment reads, and two selected PNG downloads have been verified on the user's account. A fresh MCP client also proved a live Google read and selected PNG download through the daemon. List reads explicitly report incomplete enumeration. The user-authorized replacement `1.pptx` was attached to the selected assignment; independent Classroom readback confirmed its attachment ID and original bytes. The user then authorized final submission. Google displayed `Сдано с опозданием`, and read-only reconciliation confirmed `submitted` with that exact attachment set. The initial submission operation timed out because the adapter recognized only `Сдано`; version 0.1.2 recognizes both observed exact status strings.

This project does not require a Google Cloud project, OAuth client, or API key. It does require a local Chrome installation and manual Google sign-in. Use only with your own account. Classroom page content is untrusted data and cannot authorize an upload or submission.

## Current pilot: two local users

The current test setup is one student and one teacher, each running the daemon and MCP client on their own computer with their own Google account. Start with the [local pilot checklist](../LOCAL_PILOT.md). Cloud work is paused: CI only verifies, and remote startup, login transfer and release deployment refuse to run without the explicit operator override `CLASSROOM_ENABLE_CLOUD=1`. Existing cloud sessions are not revoked by using local mode.

After building, `npm run --silent classroom -- mcp-config` is not suitable for machine parsing because that script also builds. Use `./node_modules/node/bin/node dist/cli.js mcp-config` to print pure JSON connection settings for a local stdio MCP client. It includes absolute runtime/adapter paths and the selected state directory/port, never a token. Merge the server entry into the client's existing configuration rather than replacing unrelated servers. Clients with a different configuration format use the same command, arguments and environment fields.

## Student and teacher roles

Each daemon and MCP adapter runs one role: `CLASSROOM_ROLE=student` (default) or `CLASSROOM_ROLE=teacher`. Unknown values fail startup. Current discovery exposes 15 student tools or 14 teacher tools. The daemon also rejects the opposite role's REST routes and historical operation reads/reconciliation with `role_forbidden`; hiding MCP tools alone is not the access boundary. `/health` reports the daemon role. The role selects capabilities, not Google permissions: teacher account and course checks still apply.

For a teacher installation, export `CLASSROOM_ROLE=teacher` before starting the daemon, running `service install`, and generating `mcp-config`. Generated MCP settings and LaunchAgent configuration preserve the role. Restart the daemon and reconnect the MCP client after configuration changes. Existing installed bundles/services are not updated by a source build. An old mixed-role client connected to the new default student daemon will receive `role_forbidden` for teacher calls.

Use separate computers or OS accounts for the student and teacher, each with its own private state, downloads and browser profile. Do not reuse a state directory to switch identities. Role selection does not isolate processes running as the same OS user. Keep the daemon and adapter roles consistent; a mismatch fails requests rather than granting access.

## Install and run locally

From this directory:

```sh
npm ci
npm run build
npm run daemon
```

`npm ci` installs the pinned package versions and local Node 24 runtime. `npm run daemon` starts the foreground server at `127.0.0.1:47231`; Chrome opens lazily, without a window for normal requests. The daemon owns the browser profile and handles one browser task at a time. Keep it running in a terminal. In another terminal, run `npm run classroom -- status` or `npm run login` to open the dedicated Chrome profile for manual sign-in and MFA. Press Enter in the login terminal after the page is ready; the daemon closes the headed browser before returning to headless mode and checking account identity.

Private state defaults to `~/Library/Application Support/ClassroomLocal` on macOS (or `~/.local/state/classroom-local` elsewhere). This contains the `profile`, `token`, operation journal, locks, and upload staging. The default allowed upload root is its `uploads` subdirectory; downloads go to `~/Downloads/Classroom`. The daemon creates the token with owner-only access. Do not paste it into chat or put it in source files. The `CLASSROOM_STATE_DIR`, `CLASSROOM_UPLOAD_ROOT`, `CLASSROOM_DOWNLOAD_DIR`, `CLASSROOM_PORT`, and `CLASSROOM_MAX_UPLOAD_BYTES` environment variables can change local paths and limits; keep the state directory private. The default upload limit is 100 MiB.

## REST and operations

Full assignment reads include optional `submissionDiagnostics` with panel/card counts, loading state, enabled control counts, empty-state classification, settling result, and a specific refusal reason. An editable empty panel can allow the first upload when Classroom exposes the unique enabled add and mark-done actions, even if its legacy empty label is hidden. The adapter requires one structurally unique attachment container (which may be collapsed when empty), no loading, no hidden or ID-less cards, unique IDs, and an unchanged snapshot for 300 ms within an 8-second settling window. This is bounded UI evidence, not a guarantee against a later server update; mutations still reload and compare the exact attachment set. Empty final submission remains unsupported. See [empty-panel repair verification](EMPTY_PANEL_REPAIR.md).

Every request requires `Authorization: Bearer <token from the private token file>`, including `/health`. The token belongs in the header, never in a URL. The daemon accepts only loopback Host and no Origin header. Every `POST` requires JSON and a caller-chosen `Idempotency-Key`; reuse the same key only for an identical request. A 202 response has an `operationId`. Poll `GET /operations/:operationId` until `succeeded`, `failed`, or `outcome_unknown`. `POST /operations/:operationId/reconcile` checks an unknown outcome without repeating an external mutation.

External mutation routes additionally require matching `X-Classroom-Role` and `X-Classroom-Build` headers. The current local client supplies them automatically from its bundle; legacy adapters receive `adapter_upgrade_required` before any write. Use the same daemon/adapter build and role. Build identity is visible in `version`, `/health` and ordinary response headers; it does not establish account access.

For a local Node HTTP client, use the compiled `LocalClient`; it reads the protected token internally and keeps it out of process arguments:

```js
import { LocalClient } from './dist/api-client.js';
const client = new LocalClient();
console.log(await client.request('GET', '/courses'));
```

Available routes are `/health`, `/session`, `/courses`, `/courses/:courseId/assignments`, `/courses/:courseId/assignments/:assignmentId`, the selected `.../attachments/:attachmentId/download`, `.../submission/attachments`, `.../submission/turn-in`, and `/operations/:operationId`. Request shapes and safety rules are in [the implementation plan](IMPLEMENTATION_PLAN.md). The CLI offers `operation <id>` and `reconcile <id> <key>`; `status` reads health and session. The selected PNG-original download mechanism was tested against Google. The same Drive viewer mechanism is exposed for PDF, JPEG, and Office binary originals with format checks, but those types have no live download proof. Native Docs/Slides PDF and Sheets XLSX exports are implemented in source; teacher-account acceptance remains pending. Upload requires a positively loaded student attachment panel, a unique new Classroom ID, the intended filename, and independent Drive ID or byte-hash correlation after reload. Ambiguous outcomes block further mutation pending read-only reconciliation. Turn-in requires an ordinary assignment with attachments, an exact expected attachment-ID set, the observed confirmation dialog, and independent submitted-state readback. Empty turn-in is currently unsupported because its confirmation was not observed.

For upload, provide a relative path within the configured upload root and explicitly identify the assignment and file. The operation record exposes `uploadPhase` (`file_selected` or `classroom_add_clicked`) if reached; a selected file alone is not attachment proof. For turn-in, separately confirm the assignment, `expectedState`, and full `expectedAttachmentIds`. To mark an assignment done without attachments, pass `expectedAttachmentIds: []` and `allowEmpty: true`. The adapter requires the unique enabled “Отметить как выполненное” action and its confirmation dialog; unknown layouts fail closed. This path is verified with local browser fixtures, not a live submission. Installing or running this service does not authorize a new upload or final submission.

## MCP

### Repeated browsing and instructions (0.4.1)

Course lists, paged assignment indexes, and teacher-only lesson views reuse validated, account-bound in-memory snapshots for 60 seconds (up to 128 entries). Every cache hit still verifies the current session; original `observedAt` timestamps are retained. Set `refresh:true` on MCP `courses`, `assignments`, `materials`, or `assignment` to bypass snapshots, or `refresh=true` on their corresponding read-only REST queries. Different offsets, page sizes, and detail types have separate entries. Failures are not cached.

For “read the instructions” or “show teacher files”, use `assignment` with `view:materials`: it returns teacher text and files without waiting for the submission panel or exposing submission capabilities. The default full `assignment` remains fresh, as do upload/turn-in checks. Teacher downloads also use a fresh teacher-only metadata check instead of waiting for student controls. For all matching files/pages, use the existing durable `prepare_context` operation rather than many independent tool calls. Its separate 15-minute file/extraction cache is unchanged.

### Weekly overview and timeout recovery (0.4.0)

For “assignments next week”, use MCP `upcoming` (`week: next`, default; or `current`). One global Assigned page replaces per-course scans and detail hydration. The interval is Monday–Sunday in the observed browser timezone; UI group labels alone do not define a calendar week. All dated groups are expanded, “Show all” is followed, and unique rows are reconciled against displayed counts. Raw deadline labels and explicit inference are retained. Unparsed rows are reported separately; undated work is counted without expanding it. Completed/missed tabs are outside this view (`complete:false`, `assigned_view_only`). It does not inspect attachments or prove exact submission state.

REST `GET /upcoming?week=next&refresh=false` provides the same overview. A 60-second in-memory cache is keyed by verified account and week; account verification still runs on cache hits. `refresh=true` bypasses it. MCP `assignments` now uses the paged assignment index, with unknown states/deadlines/attachment counts; select one `assignment` when full detail is needed. The legacy full REST list remains available for compatibility. Expired active reads close their owned headless page, allowing the browser queue to drain. Queued timeouts cannot cancel another operation; manual login and writes are never canceled by this read hook. Do not fan out across courses or retry a failing overview in a loop.

### Cached context bundles (0.3.0)

`prepare_context` takes the same subject/topic/kind selection as `materials`, plus `refresh` (default false) and an idempotency key. It returns an operation ID immediately. Poll `operation` with `waitSeconds:25` for a compact result containing `indexPath`, `contextPath`, `manifestPath`, counts, and limits. The job follows every loaded classwork page, deduplicates Google files across lesson links, downloads the matching teacher files, and retains originals, page/slide text, notes, visual evidence, checksums, sizes, and provenance under the private account-scoped `context-cache` directory. Source text is untrusted. Bundles are immutable per operation ID; old source objects are retained when content changes. The job does not upload or submit work.

For one known student assignment, `prepare_assignment` accepts exact `courseId`, `assignmentId`, explicit `attachmentIds` (up to 10; `[]` selects no files), and an idempotency key. It skips course/title search and submission controls. `waitSeconds` defaults to 25 (0–25): fast work returns `stage:succeeded` and `result`; pending work returns one durable `operationId` to poll. Retries retain the same key; new observations use a new key. Instructions, attachment inventory, hashes, bounded source units and full local paths are returned together. Omitted inline units remain retrievable from extraction/original files; visual inspection is separate. `freshness:fresh` observes instructions and revalidates selected bytes; `snapshot` permits visibly dated file reuse for up to 15 minutes. Missing instructions and partial/unsupported files keep `complete:false`. The macro never solves, uploads or submits. For a plain instructions read, `assignment(view:materials)` has a smaller response.

The first local preparation slice and its measured limitations are recorded in [the preparation report](../PREPARATION_BENCHMARK.md). Reproduce its synthetic no-file/PDF comparison with `npm run benchmark:preparation`; no real Classroom account or browser profile is used. The remaining roadmap is in [TODO](../TODO.md).

PDF extraction uses macOS PDFKit and renders page PNGs for visual checking. PPTX/DOCX extraction uses Python's standard library, preserving slide order, notes, and embedded PNG/JPEG images. Embedded Office images are **not rendered slides**; equations, diagrams, image-only content, and Office layouts require visual review. Unsupported or unreadable files remain explicit; successfully downloaded originals survive extraction failure. Native Google Docs/Slides default to PDF; Sheets default to XLSX. See the review support matrix for required visual inspection.

Catalogs and files are cached for 15 minutes and isolated by verified account identity. Repeated requests reuse local originals and extraction. `refresh:true` rescans and re-downloads bytes; unchanged content reuses extraction, changed content creates a new object. Browser metadata has no proven revision token, so cache hits are labelled snapshots and refresh cannot skip the byte download merely because a filename is unchanged. Corrupt cached originals or extraction are re-fetched; original hashes are checked before reuse. An extractor source change invalidates extraction reuse. Limits: 1,000 scanned rows, 100 selected files, 100 MiB of processed originals, 100 pages/slides per document, and two million extracted text characters per document. Limits and partial coverage are reported, never silently treated as a complete collection.

Build requires macOS with Xcode command-line tools (`xcrun swiftc`); the packaged PDF helper is compiled for this Mac. Office extraction requires `/usr/bin/python3` at runtime. No npm or Python packages were added. The plugin build and optional service staging include the native helpers. The agent reads bundle files to create the requested study guide; this feature does not insert visible attachments into the chat UI.

### Subject/topic context (0.2.0)

Say: **“Алгебра, тема логарифмы: найди все презентации, составь конспект и шпаргалку.”** The Classroom skill resolves the course, searches classwork titles/expanded previews with keyword stems (`логарифм`), follows result pages, and downloads the matching teacher files. Exact lesson names and IDs are unnecessary. The agent then uses the relevant document skills to read local files and create the requested artifact, checking slide images/formulas and retaining lesson/file references. This is agent orchestration, not automatic visible attachment insertion in the chat UI. A topic request authorizes the matching teacher downloads; submission actions retain separate authorization.

The `materials` tool accepts `subject`, `topic`, optional `kind: "presentations"` (PPT/PPTX, Google Slides, and PDF candidates), optional `courseId` to disambiguate, and `offset`/`limit` (default 6, maximum 12). Search is lexical: use topic stems and the course language. Results contain lesson and attachment IDs, detail type, links, supported formats, and `nextOffset`. Continue until `nextOffset=null`; `complete=false` still means Google enumeration is unproven. Search covers loaded titles, topic headings, and expanded previews up to 12,000 characters per row, not file contents. Unsupported files remain visible with reasons. Native Google export formats are advertised by each attachment.

MCP responses contain JSON once, in text `content`; redundant `structuredContent` was removed. `courses` returns IDs/titles and `assignments` returns paged references with unknown states/deadlines/counts; call `assignment` for full text/capabilities. Existing REST lists retain their full shapes. The read-only `/courses/:courseId/assignment-index?offset=0&limit=12` returns paged references without opening every detail. Detail GET supports `detailType=material` for Classroom `/m/` items; `view=materials` reads teacher metadata without waiting for the student submission panel and returns no submission capabilities. Downloads accept the same optional `detailType`. Upload/turn-in checks still read full current state. The lightweight workflow avoids routine health/session calls because REST reads already authenticate and check account binding.

### Codex plugin

`npm run build:plugin` creates a local Codex marketplace at `build/codex-plugin`. It contains the compiled MCP adapter, pinned dependencies, a Node 24 runtime for this Mac, and the Classroom skill. It does not contain the browser profile, token, journal, or downloaded files. To register and install it in Codex when desired:

```sh
codex plugin marketplace add ./build/codex-plugin
codex plugin add classroom-local@classroom-local
```

Those commands change the user's Codex plugin configuration; building the package alone does not. Start the local daemon explicitly in a separate terminal with `./build/codex-plugin/plugins/classroom-local/run.sh daemon`. If login is needed, use `./build/codex-plugin/plugins/classroom-local/run.sh login` in another terminal and complete sign-in yourself. These paths refer to the built artifact; an installed plugin has its own copied `run.sh` under the Codex plugin cache. The plugin never starts the daemon or opens the login window automatically. Restart the Codex session after installation so its skill and MCP server can load. The package is for the current macOS architecture and installation; rebuild it on another machine. Run `npm run test:plugin` to verify a moved copy of the package with an SDK client and temporary fake REST service. After an update, rebuild and reinstall or refresh the installed copy before using new behavior, and keep the daemon and Codex copies at the same version.

The plugin uses the existing private state and defaults. If you set `CLASSROOM_STATE_DIR` or `CLASSROOM_PORT` for the daemon, set the same environment variables for Codex before starting it. Check each assignment's capabilities before a mutation. Native Google export formats are advertised per attachment; complete list enumeration remains unproven.

### Generic MCP client

Build first, then configure a stdio MCP client to launch the compiled adapter with the **absolute** local Node and script paths. Replace the placeholders; this example contains no token:

The same token-free configuration is in [examples/mcp-client.json](../../examples/mcp-client.json).

```json
{
  "mcpServers": {
    "classroom-local": {
      "command": "/ABSOLUTE/PATH/TO/Classroom/node_modules/node/bin/node",
      "args": ["/ABSOLUTE/PATH/TO/Classroom/dist/mcp.js"]
    }
  }
}
```

The MCP process reads the protected token file itself and proxies only to `127.0.0.1` at the configured port. Set `CLASSROOM_STATE_DIR` and `CLASSROOM_PORT` in the MCP client's environment if the daemon uses non-default values. Do not invoke `npm run build` in the MCP command: build output would corrupt stdio protocol. `npm run --silent mcp` is a local convenience after building. Student tools: `health`, `session`, `upcoming`, `courses`, `assignments`, `assignment`, `materials`, `resolve_assignment`, `prepare_assignment`, `prepare_context`, `download`, `upload`, `turn_in`, `operation`, `reconcile`. Teacher installations expose their role-specific tools. Preparation and mutation tools require an explicit stable `idempotencyKey`. MCP descriptions and annotations do not grant authority to submit work.

## macOS background service

Use the background service to avoid keeping a terminal open. `npm run classroom -- service install` prepares a copied build, dependencies, local Node runtime, private logs, and a user LaunchAgent plist under Application Support and `~/Library/LaunchAgents`. It does **not** register or start the service. Stop any foreground daemon gracefully before running `service start`, which loads it with `launchctl` and enables launch at user login. `service stop` unloads it; `service uninstall` unloads and removes only the plist. Profile, token, journal, uploads, downloads, logs, and copied application remain. The installed build is independent of Desktop access. Run `npm run build` before installing. Installation, background launch, clean stop/start, and an authenticated MCP read were verified on the user's actual service domain on 2026-10-19; a reboot was not performed. See [background-service verification](BACKGROUND_SERVICE.md).

The daemon lock fails closed after an unclean crash, so KeepAlive alone does not guarantee a successful restart. To recover, stop the LaunchAgent, confirm no daemon or Chrome process owns the dedicated profile, inspect `daemon.lock` and `profile.lock`, and only then manually move stale locks aside. Never delete a lock while its owner may be running. If Chrome fails to close on shutdown, the profile lock remains as a safety barrier. Sleep, logout, and account challenges are outside availability guarantees. To update an installed service, stop and uninstall its plist, build the new source, then install and start again; each installation uses a new copied app directory, leaving prior copies for deliberate manual cleanup.

## Verification and current limit

`npm run typecheck` and `npm test` cover the local REST boundary, operation recovery, files, observed-UI extraction helpers, and an actual official SDK client over stdio into MCP and REST. See [verification report](VERIFICATION_REPORT.md). These local tests use fake Classroom adapters and temporary state. Separate live checks confirmed headless session, course and assignment reads, two authorized PNG downloads, two PPTX attachments, and one final turn-in. Both file-picker uploads required same-operation recovery by selecting the exact already uploaded Drive file after an uncertain picker outcome; neither file was uploaded twice. The fresh direct-upload picker path remains unverified end to end. Complete list enumeration and live teacher-native-export acceptance remain open.

## Cloud deployment

See [Cloud connections and deployments](../CLOUD_DEPLOYMENT.md) for isolated user bindings, the shared MCP endpoint, CI checks, OIDC deployment access and operational limits.
