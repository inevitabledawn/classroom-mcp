# Local Pilot Reliability Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans task by task; preserve existing local changes. No delegation is needed for this bounded pass.

**Goal:** Improve the two-Mac pilot without relaxing account checks or pretending to provide all Classroom features.

**Architecture:** Keep one persistent browser and serialized queue per local account. Reuse home-page navigation only within one read job; retain identity checks and fresh mutation checks. Expose standard stdio MCP configuration without client-specific runtime dependencies.

**Tech Stack:** Existing Node 24, TypeScript, Playwright, MCP SDK.

**Spec:** `docs/LOCAL_PILOT.md` and the user's requirements for speed, session continuity, needed functionality and agent compatibility.

## Global Constraints

No cookie lifetime manipulation, shared profiles, public listeners, new dependencies, or new cloud sessions. Existing journals and state remain intact. Needed additional features and target agent applications await user selection.

## Review Focus

Account switches during a read must fail closed; navigation away from home must invalidate reuse; a new job must refresh; writes must not reuse the read proof; configuration must not leak environment secrets. Regression tests cover all five.

## Tasks

- [x] Inspect browser/session, queue, MCP, service, teacher tools and existing tests.
- [x] Add request-scoped navigation reuse in `browser-read-scope.ts`, `queue.ts`, `browser.ts`; test current-account mismatch, new job, changed URL and unscoped/write behavior in `browser-read-scope.test.ts`.
- [x] Add `mcp-config` to `cli.ts`; test JSON, paths, custom instance and secret exclusion in `cli.test.ts`.
- [x] Verify persistent profile restart with synthetic cookies; document that this does not prove a Google session lifetime.
- [x] Run full application tests and plugin packaging test; record limits and capability gaps.
- [ ] Confirm requested extra functions and target agent clients, then implement their concrete requirements. Existing teacher adapter still requires live teacher-account validation.

Local installation completed on 2026-10-25 with the prior application and LaunchAgent plist retained for rollback. The source changes are not published. A fresh MCP SDK client discovered 22 tools and read 18 real courses (complete=false) after daemon restart without another login. All 119 application tests and the relocated plugin package check passed. Two live reads took 2067 ms and 687 ms; the pre-update observations were 2649 ms and 541 ms. These samples are not a statistically meaningful speedup benchmark.
