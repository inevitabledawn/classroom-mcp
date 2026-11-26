# Weekly overview and timeout repair (0.4.0)

> Historical document. For current setup and supported behavior, see the [documentation index](../README.md).

## Observed failure

The referenced Codex task `example-codex-task-id` requested next week's assignments. Its tool trace contains twelve assignment-list failures at approximately 120,021 ms each. The agent enumerated courses and launched parallel `assignments` calls, while the daemon deliberately owns one serialized browser queue. The old list hydrated up to twelve full assignment pages per course, including submission-panel waits. A response timeout did not stop its active browser read. Version 0.3.0 optimized material collection, leaving this deadline workflow unchanged.

## Repair

- MCP `upcoming` reads one global Assigned view, with no course enumeration or assignment-detail hydration.
- It expands all dated groups and “Show all”, reconciles unique rows against displayed counts, then selects the requested Monday–Sunday interval in the browser timezone. On 2026-10-18 Google displayed tomorrow's Monday assignments under “This week”, so selecting only the “Next week” group would incorrectly return zero.
- Raw deadlines, date inference, unknown rows, undated count, and coverage limits are retained. This is the Assigned tab only, not an exhaustive inventory of completed/missed work or proof of exact submission states.
- A 60-second account/week cache skips overview extraction on repeats; every call still verifies account binding. `refresh:true` bypasses it.
- MCP `assignments` now uses the existing paged index and returns unknown detail fields. The legacy full REST list is retained for compatibility.
- Expired active reads request closure of their owned headless page. Queue ownership remains until work settles. Expired queued reads cannot cancel another operation; writes and manual login are preserved.
- The installed skill explicitly routes weekly questions to one `upcoming` call and prohibits per-course fanout/retry loops for this workflow.

## Verification on 2026-10-18

All 52 tests passed, including the official MCP SDK, account/cache boundaries, date/year transitions, asynchronous browser loading, “Show all”, all dated groups, unknown dates, fast-index guards, and read cancellation. The relocated package passed CLI, native extractor, MCP discovery, and REST health checks. No dependency was added.

Live direct browser read: 4,565 ms, five assignments for 2026-10-19 through 2026-10-25. Dated group counts reconciled as 7/7, 0/0, 1/1; undated count was 21. An explicitly dated October 2027 item was excluded.

A fresh official SDK process launched the installed 0.4.0 package from `/`, discovering thirteen tools and server version 0.4.0:

| Call | Time | JSON bytes | Result |
| --- | ---: | ---: | --- |
| `upcoming` | 5,733 ms | 3,165 | 5 items; uncached |
| repeated `upcoming` | 813 ms | 3,164 | Same 5 items; cached |
| `assignments`, one course, limit 3 | 7,049 ms | 1,186 | 3 references; next cursor 3 |
| `health` | 2 ms | 58 | Queue pending 0 |

These are individual measured runs, not a statistical latency benchmark or token billing measurement. The installed plugin is enabled; the running daemon uses its 0.4.0 package. No Classroom submission, upload, or login was performed.

Evidence: `outputs/plugin-verification/upcoming-direct-live.json` and `outputs/plugin-verification/upcoming-installed-live.json`. Pre-change source backup: `.work-backups/upcoming-20261018/`.

## Limits

The adapter is validated against the observed Russian Classroom interface; other locales and future markup changes are unverified. Groups above 400 rows, missing controls, mismatched counts, and unknown date labels produce explicit limits or source errors. Cache values are short-lived snapshots. Opening a new Codex chat may be needed to discover the new tool; fresh SDK discovery was verified, but reloading an already-open Codex chat was not.
