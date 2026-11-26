# Service foundation verification

> Historical document. For current setup and supported behavior, see the [documentation index](../README.md).

The local REST boundary is implemented in `src/service.ts` and accepts an injected `ClassroomAdapter` from `src/contracts.ts`. No Google adapter is wired. The API therefore has local contract proof only; it cannot yet report live Classroom access or execute a real download, upload, or turn-in.

## Implemented locally

- Fastify 5.12.7 and Zod 4.6.7 are pinned in `package-lock.json`. Request bodies reject unknown fields. Every route requires a Bearer token, exact loopback Host with configured port, and no Origin. The service binds `127.0.0.1` only. The token and journal live in a private state directory; the daemon lock fails closed if one exists.
- Browser work is serialized with a bounded queue. Queued callers and active synchronous reads have bounded response waits without releasing an active browser job. Login admission blocks later browser requests until completion proves a bound account. Shutdown stops admission, drains the queue, then closes the adapter before releasing the daemon lock.
- All POST routes require a global idempotency key. Reservations and stage transitions are atomically persisted and fsynced. A pending upload preparation reserves its target against a later turn-in. Restart marks queued/running jobs failed before action and action_started/verifying jobs outcome_unknown. An unknown outcome blocks new operations for the same target; reconciliation invokes only `adapter.reconcile`, which must independently read state and return unknown when evidence is insufficient.
- Uploads stage a private SHA-256 snapshot before the browser queue. Paths must be relative and regular files within the configured root, with symlinks rejected and size limited. Known outcomes remove the staged copy; unknown outcomes retain it for reconciliation.
- Downloads accept only an adapter result for an ID found in assignment metadata, validate status, size and PDF/OOXML signatures, reject login/error HTML, and publish a unique filename with SHA-256. The adapter must cap its in-memory response before returning bytes; the service rejects an oversized returned buffer.
- Turn-in rereads verified account and exact assignment, checks ordinary assignment type, supported capability, current state and the expected attachment ID set. An already submitted assignment returns an `already_submitted` result without calling `turnIn`. Upload and turn-in call `adapter.reconcile` after action; only a positive independent verdict succeeds.

## Local verification

`npm test` runs build and fifteen `node:test` cases. They cover HTTP boundary failures, queue ordering/capacity/read and wait timeouts, idempotency and restart recovery, target reservation during upload preparation, lock ownership and shutdown drain, upload path/snapshot limits, turn-in attachment set/empty/already-submitted/unknown outcomes, login pause, reconciliation replay, and download validation/no clobber. `npm run typecheck` also passes. These are fake-adapter tests and do not prove a Google interaction.

## Integration contract and pending proof

The adapter must own a dedicated browser profile and verified account identity. It must preserve observed source IDs, exact teacher/student attachment sets, deadline uncertainty, pagination completeness, and operation capabilities. `download` returns only selected content for the requested attachment and format; it must enforce response size before allocating large buffers. `upload` and `turnIn` each perform one action only after the service has durably marked `action_started`. `reconcile` is read-only and cannot infer attachment success from a matching filename alone. The adapter must never report `succeeded` from a click response alone.

Live session, Classroom reads, selected download, and separately authorized mutation tests remain pending. MCP, CLI and LaunchAgent are outside this foundation stage.

An existing daemon lock fails closed after a crash. An operator must verify the old process is gone before removing the stale lock. Automatic service restart and stale-lock recovery remain part of the later installation stage.
