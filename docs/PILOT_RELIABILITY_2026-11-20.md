# Pilot reliability receipt — 2026-11-20

Scope: local reliability fixes only. No real Google/Classroom writes, no profile/cookie/credential access, no service changes, no commit or push. Existing dirty `src/teacher-browser.ts` and `src/teacher-browser.test.ts` were left untouched.

## Changes

| File | Change |
| --- | --- |
| `src/queue.ts` | Cleared the per-request wait timer when the queued task settles. Previously every completed request retained a live timer (up to `waitMs`, default 120 s), holding closures and the event loop. |
| `src/journal.ts` | Startup now **fails closed** on any unreadable or invalid operation record with `JournalCorrupt` (`code: journal_corrupt`); it never skips a record. Skipping would forget its idempotency key and could repeat an applied mutation. Validation is bounded: UUID id bound to `<id>.json` (blocks path escape), known stage, string route, and a non-empty `courseId`/`assignmentId` target for every mutation route. Targetless read/login/reconcile records remain valid. Restart stage transitions go through `update()` so `updatedAt` is refreshed; a failed save deletes its temporary file. |
| `src/api-client.ts` | A fetch aborted by the 125 s deadline is reported as `daemon_timeout`, not `daemon_unavailable`; a timed-out request may still be executing in the daemon. |
| `src/worker-memory.ts` | Snapshot files larger than 4096 bytes are rejected by `stat` before being read into memory. |
| `src/drive-download.ts` | Kept the parent's 120 s completion timeout, cancellation and browser-temp deletion. Added: track the in-flight download and cancel it when blocked navigation wins the race; unref the deadline timer; attach a rejection handler to the losing work promise so a late failure is not an unhandled rejection. |
| `src/mcp-server.ts` | Kept the parent's no-comment instruction and no-comment tool surface; added `daemon_timeout` to the documented stop-and-report codes. |
| `src/review.test.ts` | Kept the parent's assertion that no comment-writing tool is discovered. |
| `src/roles.test.ts` | Fixture now supplies the required mutation target instead of writing a targetless `teacher:grade` record. |

Tests added: queue timer release (`queue-cancel.test.ts`), fail-closed damaged journal, id/filename escape rejection, and mutation target validation plus targetless read compatibility (`foundation.test.ts`), oversized memory snapshot (`worker-memory.test.ts`), blocked-navigation download teardown and no unhandled rejection (`drive-download.test.ts`).

`test/teacher-setup.test.mjs` now runs every CLI probe with a temporary `CLASSROOM_STATE_DIR` and controlled port, and seeds a synthetic token via `privateToken` so `status` deterministically reports `daemon_unavailable` without touching a real install.

## Checks run

- `./node_modules/node/bin/node ./node_modules/typescript/bin/tsc --noEmit` — clean.
- `npm test` — **218 passed, 0 failed** (final run after journal target validation; baseline was 211).
- Focused `node --test dist/foundation.test.js dist/drive-download.test.js dist/queue-cancel.test.js dist/worker-memory.test.js dist/review.test.js` — 30 passed, 0 failed.
- `node --test test/teacher-setup.test.mjs` — passed with isolated state/port: spaces, foreign cwd, overrides, relocation, daemon dependency.
- `npm run test:plugin` — passed: moved runtime, CLI, student/teacher discovery and matching REST identity.
- `npm run build:teacher` — final ZIP `build/classroom-teacher-darwin-arm64.zip`, SHA-256 `3a1e3f9b54f748b8a86bacb729981850e49836c69351b987e67583a4b2d7ec28` (matches `shasum -a 256`), bundle `0.5.0`, build `07df6440a742ca4b402ee235d6dfdbc75bf2830cac353acde5e161c3aced9fb8`.
- Fresh package extracted to `/tmp/classroom final pkg` (path with a space), then from `cwd=/`: packaged `teacher.sh version` reported `role: teacher`, `mcp-config` reported `CLASSROOM_ROLE=teacher`, the requested port, and existing command/args paths; `run.sh help` succeeded. `LOCAL_GUIDE.md` is present.
- Package privacy: no builder home-directory paths, no `profile`, `token`, `.env`, cookie, PEM or key files, and no `ya29.`/`SAPISID`/`__Secure-*PSID`/OAuth-client token patterns outside bundled library code.

## Remaining risks and acceptance gates

- **Not live-verified.** No Google account, Drive session, Classroom read/write or real download/upload/turn-in was exercised. Prior synthetic benchmark receipts in `/tmp` were not re-run and are not live measurements; no new resource numbers or zero-loss/zero-lag claims are made.
- `Journal.open` raises `journal_corrupt` in-process, but the daemon startup catch still collapses startup failures to `daemon_start_failed` on stderr. The operator must inspect the state directory; propagating the specific code is a follow-up outside this file set.
- A `daemon_timeout` or dropped POST may still complete in the daemon. The caller must reconcile the existing operation and reuse its idempotency key; this code does not auto-retry writes.
- A failed journal record is preserved but blocks startup until an operator repairs or removes it; that is intentional fail-closed behavior.
- Download cancellation and temp deletion are best-effort; if Chrome ignores cancellation, the viewer is still closed but the browser may retain its temp file until process cleanup.
- Read response timeouts still reject the caller while the serialized browser job keeps ownership until it settles; this is intentional ownership preservation, not zero-lag behavior.
- Live gates still open: account/login and Drive-session acceptance, real format handling, authorized upload/turn-in dry run, host MCP client discovery, and final docs/setup review by Gemini/parent.
