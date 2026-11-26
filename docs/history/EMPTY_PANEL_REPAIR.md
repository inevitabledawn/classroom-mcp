# Empty submission-panel repair, 2026-10-19

> Historical document. For current setup and supported behavior, see the [documentation index](../README.md).

The 0.4.1 adapter rejected a loaded empty assignment panel because its legacy empty label had `display:none`. A fresh full assignment read reproduced `submission_attachment_ids_incomplete` with zero attachments before the repair. The original regression fixture failed on `upload.supported === true`, then passed after the change.

## Repair

- Capture attachment cards, controls, loading state, and empty evidence in one browser snapshot. Both settling and capability extraction consume that snapshot.
- Accept an empty editable panel with one structurally unique attachment container, no cards or loading, unique enabled add and mark-done actions, and no submit/undo action. A fresh read through the daemon additionally established that the empty attachment container itself can be collapsed (`containerVisible:false`). That is valid with the same positive empty-work controls; hidden cards remain blocked. A hidden legacy marker or collapsed container alone is never evidence of emptiness. A visible legacy marker remains supported.
- Require an unchanged valid snapshot for 300 ms within an 8-second window. Disabled or conflicting final actions do not satisfy readiness. Loading, hidden/misplaced cards, missing/duplicate IDs, and ambiguous containers fail closed with specific reasons.
- Return optional `submissionDiagnostics` containing counts, loading, empty-signal classification, enabled control counts, settling status, and refusal reason. It contains no account labels, filenames, document text, or raw DOM. A settling timeout is retained as a reason rather than silently ignored.
- Keep empty final submission unsupported, including an empty panel exposing a submit button. Account binding, exact attachment-set checks, serial browser ownership, journaling, and unknown-outcome reconciliation remain intact.

## Verification

The browser fixtures use isolated Chrome contexts and routed HTML, not the user's profile. They cover hidden/visible empty labels, real IDs with hidden templates, delayed cards, delayed enabled controls, permanent loading, busy panels, missing/duplicate IDs, hidden stale cards, misplaced cards, hidden/multiple containers, multiple panels, conflicting actions, submitted attachments, empty final submission, and continuously changing snapshots.

- `npm test`: **80 passed, 0 failed, 0 skipped**. The original hidden-label fixture and the subsequently observed collapsed-container fixture both failed before their respective fixes, then passed. Additional regression cases caught premature readiness before enabled controls and contradictory submit/undo actions; those now pass too.
- `npm run test:plugin`: passed. The relocated package proved its runtime, CLI, native extractors, MCP discovery (13 tools), and REST health using an isolated fake service.
- Rebuilt source `dist`, packaged plugin, and installed 0.4.1 plugin contain identical `browser.js` and `contracts.js`. SHA-256: `browser.js` = `b965413e8f2ef59d778c90b0e32581659a600a66f326affa54dd07d429464d74`; `contracts.js` = `b4453ce2b4c528f3b657c396efa8defb66c34eebba586062ae6d3da0cfa29a67`.
- The running source daemon was restarted to load the rebuilt modules, preserving its private account/profile/journal and local port. The installed MCP bridge successfully read the new diagnostics from it; this is runtime proof rather than an on-disk comparison alone.
- Fresh live full read, **2026-10-19 20:02:10 UTC**, original lesson 12: `not_submitted`, zero attachments, `upload.supported:true`, `turnIn.supported:false`, `turnIn.reason:empty_submission_confirmation_unverified`. Diagnostics: one panel, one collapsed container, no cards/loading/missing/duplicate IDs, `emptySignal:editable_mark_done`, unique add/mark-done controls, `settled:true`, `reason:null`.
- Fresh live full read, **2026-10-19 20:02:43 UTC**, already submitted lesson 9: `submitted`, raw status `Сдано с опозданием`, two attachments with IDs, stable visible container. Upload and turn-in correctly remain false with `submission_not_editable`.
- A separate fresh MCP process launched from the installed plugin discovered 13 tools and completed an authenticated `view:materials` read of the diagnostic target. Teacher-only output still excludes submission state, capabilities, and submission diagnostics.

No live assignment mutation was performed. The source directory has no Git metadata, so original touched files and the original installed `dist` were preserved in `.work-backups/2026-10-19-empty-panel/`. During one intermediate terminal interrupt, repair-owned stale locks were recovered only after confirming the recorded owner had exited and no browser owned that profile; the later shutdown used SIGTERM and released both locks normally.

## Limits

Stable UI evidence is bounded; 300 ms of stability does not prove no future server update. Each mutation still reloads and verifies the current target and complete attachment set. Capabilities retain `verification:local_only`: a successful capability read is not proof of an end-to-end upload or final submission. No live upload, replacement, unsubmit, or turn-in is authorized by this repair.
