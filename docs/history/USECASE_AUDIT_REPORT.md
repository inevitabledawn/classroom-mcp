# Classroom use-case audit — 0.4.1

> Historical document. For current setup and supported behavior, see the [documentation index](../README.md).

Verified on 2026-10-18. No dependencies were added. Source backup: `.work-backups/usecases-20261018/` (the workspace has no Git repository).

## Findings and changes

Repeated topic browsing re-read the same course catalog, index page, and teacher metadata. Three matching lessons took 19.444 seconds initially and 16.005 seconds on repeat in installed 0.4.0. Teacher downloads also invoked the full submission-panel reader before the existing teacher-only download reader. Ordinary instruction reads had no MCP option to avoid submission waits.

Version 0.4.1 adds a 60-second, account-bound read cache for courses, paged indexes, and teacher views. It preserves original observation timestamps, validates session/account on every hit, isolates offsets/page sizes/detail types, caps memory at 128 entries, and supports explicit refresh. Errors are not stored. Full submission details and every upload/turn-in check remain fresh.

MCP `assignment(view:materials)` returns teacher instructions and files without student state/capabilities. Its existing default remains full detail. `download` uses fresh teacher-only metadata, preserving attachment/format validation and the adapter's independent check. `materials(refresh:true)` forwards refresh to every component read. Teacher text is excluded from search summaries.

The skill directs all-page/file requests to the existing durable context operation and browsing to sequential paged reads; source failures must not trigger retry loops or a second browser sharing the profile.

## Verified scenarios

| Scenario | Evidence |
| --- | --- |
| Current and next calendar week | Live installed MCP: 2 and 5 items; observed date intervals and all dated group counts checked |
| One course, first and subsequent index pages | Live MCP: distinct rows/cursors; repeated pages identical; no full details in list responses |
| Subject/topic presentation search | Live MCP: 3 matching lessons, same attachments before/after and on repeat |
| Refresh material selection | Live MCP plus targeted test: all source reads bypass snapshots |
| One lesson's instructions versus full state | Live MCP: same teacher text; teacher view contains no student state/capabilities; default full state reloaded |
| Missing subject | Live MCP: `course_not_found`, no course scan fallback |
| Ambiguous subject | Local test: `choose_course`, no index scan |
| Selected teacher PDF download | Live durable operation succeeded; saved SHA-256 verified; 10,568,168 bytes; 8 pages rendered by the native extractor |
| Cache expiry, account switch/mismatch, invalid refresh | Local targeted tests; account/session checked before cache reuse |
| Context collection, pagination loops, bad files, duplicate sources, idempotency, unknown outcomes | Full local regression/integration suite; full multi-file live context collection was not rerun in this audit |

The downloaded PDF is image-only: zero extracted text characters. Rendering success does not establish formula recognition or content correctness.

## Individual latency samples

| Operation | 0.4.0 | 0.4.1 |
| --- | ---: | ---: |
| Repeated search, 3 matching lessons | 16,005 ms | 2,597 ms |
| Repeated course index, 3 rows | 6,972 ms | 610 ms |
| Read one lesson's instructions | 10,345 ms (full reader) | 2,295 ms (teacher view) |
| Repeat teacher view | Not available | 512 ms |
| Subsequent index page, first/repeat | Not measured | 6,885 / 552 ms |

The cold topic search still took 16,394 ms; this cache primarily improves repeated reads. A full fresh submission read took 10,321 ms. The teacher view response was 1,616 bytes versus 2,130 bytes for full details. These are individual observations, not statistical benchmarks or billed-token measurements.

56 tests passed, including official SDK→MCP→REST tests. The relocated package passed runtime/CLI/native-extractor/discovery/health checks. Installed 0.4.1 is enabled; fresh SDK discovery from `/` reported 13 tools and the new optional view/refresh parameters. The daemon runs the installed package; final queue pending was zero.

An initial diagnostic client ran before the new daemon began listening. Its connection errors are retained in `outputs/plugin-verification/usecases-startup-race.json`. The diagnostic was changed to fail immediately on tool error, service readiness was checked, and the subsequent complete run passed. These failed startup samples are excluded from the comparison.

Receipts: `outputs/plugin-verification/usecases-baseline-live.json`, `usecases-optimized-live.json`, and `usecases-comparison.json`.

## Remaining limits

Read caches are snapshots for up to 60 seconds; use refresh for explicit updates. Classroom UI coverage and lexical matching remain bounded and reported. Native Google exports remain unsupported. Upload/turn-in were covered by local tests, not real submissions in this audit. No Classroom upload, turn-in, or login was performed. Existing Codex chats may retain the earlier tool schema; fresh SDK discovery was verified, existing-chat reload was not.
