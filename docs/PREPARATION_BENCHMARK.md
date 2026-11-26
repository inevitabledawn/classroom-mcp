# Exact-assignment preparation: first local slice

Historical first-slice receipt. The later full-roadmap source checks and remaining live gates are in [ROADMAP_EVIDENCE.md](ROADMAP_EVIDENCE.md); the raw observations below are not overwritten or relabeled as the latest build.

Measured on 2026-10-29 with Node 24.22.0 on macOS arm64. This closes the first no-file/PDF baseline slice in `TODO.md`, not the full T01 matrix or installed-pilot acceptance. [Raw before/after observations](benchmarks/preparation-2026-10-29.json) are synthetic and contain no account credentials, educational text or raw personal identifiers.

## Reproduce

```sh
npm run benchmark:preparation
```

For JSON without npm build output, build first, then run:

```sh
./node_modules/node/bin/node scripts/benchmark-preparation.mjs --compare
```

The comparison runs the existing `assignment(view:materials, refresh:true)` plus `download`/`operation`/local extraction path and the new `prepare_assignment` path in separate child processes. Each path starts a fixture-only loopback service, connects a fresh official SDK stdio MCP client, and uses private temporary state. The fixture has duplicate assignment titles and an incomplete index; exact-target preparation must not consult either course or title indexes. All external-write adapter methods reject execution.

Each path measures a cold and immediately repeated warm success run, with a new operation key each time. Instructions and selected bytes must be freshly observed in both runs. Warm does not permit stale byte reuse: only unchanged, hash-validated extraction can be reused. The PDF contains one text/formula page and one image-only page. The source identity, verbatim title/instructions, teacher attachment inventory, original-byte hash, extracted units and rendered-image hashes must match before and after. Cross-path evidence hashes are asserted by the comparison command.

## Observed costs

These are individual local observations, not latency distributions or a speedup claim. “Before” uses the existing workflow on the current checkout; it is not a historical installed-build measurement.

| Workflow/cache | MCP / REST calls before → after | MCP JSON bytes before → after | Extraction runs before → after | Local text reads before → after | PNG reads before → after | Elapsed ms before → after | Sampled tree RSS KiB before → after |
| --- | --- | --- | --- | --- | --- | --- | --- |
| No files / cold | 1 / 1 → 1 / 1 | 267 → 2258 | 0 → 0 | 0 → 0 | 0 → 0 | 27 → 87 | 189088 → 191280 |
| No files / warm | 1 / 1 → 1 / 1 | 267 → 2258 | 0 → 0 | 0 → 0 | 0 → 0 | 2 → 63 | 200208 → 204768 |
| One PDF / cold | 3 / 3 → 1 / 1 | 1029 → 4773 | 1 → 1 | 1 → 0 | 2 → 2 | 150 → 183 | 302144 → 250144 |
| One PDF / warm | 3 / 3 → 1 / 1 | 1037 → 4773 | 1 → 0 | 1 → 0 | 2 → 2 | 122 → 113 | 311328 → 216832 |

The PDF legacy path additionally reads 395 bytes of extraction JSON; both paths read the same 66514 PNG bytes. Macro extraction calls include work performed inside the service; they are not mislabeled as zero merely because no external extractor call is needed. JSON payload bytes exclude MCP framing, tool descriptions, request bytes and inferred model tokens. Local text/image bytes are reported separately in the raw data; they do not establish billed context size.

The PDF path performs two assignment-adapter reads before and one after; both paths perform one selected-file download and two session-adapter reads per run. The real browser adapter may navigate or revalidate again inside these methods. Browser navigations/downloads and live authentication latency are unmeasured here. No-file macro preparation performs two session-adapter reads versus one in the simple read. There are zero course/index reads and zero external-write adapter calls in all measured rows.

Use the macro for a selected file bundle when fewer MCP round trips are useful. For reading instructions alone, keep `assignment(view:materials)`: it already needs one call and returns a smaller payload. The observations do not demonstrate reduced context bytes, billed tokens, quotas or overall model-workflow cost.

## Recovery and correctness checks

Review of the stopped agent's partial implementation found and repaired:

- A long-text PDF fixture placed text beyond the page boundary, so its inline-omission test did not exercise the intended condition. The fixture now fits escaped text on the page, and the full extraction remains retrievable when a unit exceeds the inline budget.
- Exact-target preparation incorrectly applied a 200-character search-query limit to observed titles. It now uses the exact ID internally while preserving even empty/long source titles verbatim.
- Missing instructions produced `complete:false` in the response but `complete:true` in the stored manifest. Both now retain the same explicit incomplete state.
- Preparation did not pass selected IDs into the existing delayed-card wait. It now waits for every selected card and rechecks account identity; existing single-ID download callers remain supported.
- Benchmark accounting omitted service-side extraction and local evidence bytes. It now records both and asserts equivalent source evidence before producing a comparison.

The recovered implementation also has regression coverage for stable Drive IDs with changed instructions/bytes, explicit snapshot reuse, account/role cache isolation, malformed and material URLs, login/error downloads, partial extraction with preserved originals, symlink cache rejection, idempotent retries, nonblocking pending polls and interrupted-operation identity. Small inline work returns its result in one MCP call; slow fixture work retains one durable operation. This tests the SDK client and local queue, not every possible MCP client or disconnect pattern.

Local verification: `npm test` passed all 145 tests, including intercepted browser fixtures; `npm run test:plugin` passed the moved-package CLI/MCP/REST check; the comparison command passed its source/count assertions. Both generated PDF page images were inspected: the first displays the source formula, and the second retains the blue image-only square. That one fixture inspection is separate from benchmark PNG byte reads and is not an automated visual-quality gate. CI now includes the fixture comparison; Linux CI execution was not performed in this macOS session.

## Remaining acceptance

T01 still needs separate failure-cost measurements, ambiguous resolution, topic and teacher workflows, actual model file/image tool usage and real browser/client observations. T03 still needs a full shared accuracy matrix. Installed student/teacher role/version/account proof, hard aggregate resource budgets, broader adversarial extraction checks and resumable/disconnected-client behavior remain later gates. Sampled RSS includes the benchmark/service process, its MCP/extraction descendants and the `ps` observer; it can miss short-lived peaks and does not establish a memory bound or explain the historical cloud OOM.

No dependency was added. Existing unrelated working-tree edits were retained. No commit, deployment, installed-service replacement or real Classroom mutation was performed.
