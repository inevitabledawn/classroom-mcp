# Roadmap implementation and acceptance evidence

Updated 2026-10-29. The local source implementation is complete for the selected student-preparation and teacher-review scope. **The entire roadmap is not accepted as a live pilot:** T01, T02, T10 and T13 retain the explicit evidence gaps below. Checkboxes in [TODO](TODO.md) preserve those original acceptance requirements.

## What changed

- Exact preparation keeps selected source text, IDs, URLs, observations, inventory, originals, hashes and visuals without course/title/submission fanout. Small jobs return inline; larger jobs retain one durable operation and explicit omitted units.
- `resolve_assignment` validates exact URLs/IDs or resolves bounded course/title/date candidates. Incomplete coverage, materials, ambiguity and unknown deadlines cannot silently choose a target.
- Teacher `prepare_review` reads one selected assignment/work and explicit teacher/student files. Source ownership is retained in a scoped bundle, including the student's verbatim answer. It does not grade, return work or infer missing criteria.
- Fresh preparation revalidates selected bytes; snapshots are visibly dated. Original, extraction and visual hashes/version are checked. Source objects have immutable unique paths, so repairs or later fuller extraction cannot overwrite an earlier bundle's evidence.
- Original-byte, extracted-text, unit, image/pixel and processing limits apply across the whole preparation. Native work is incremental with bounded subprocesses; Office rejects oversized XML/archives/images before decoding/executing content. PDF page images remain available when text extraction is insufficient.
- Durable read preparation can resume after restart under the same operation/account. A client disconnect or identical in-flight retry does not duplicate preparation. Distinct keys deliberately request new observations.
- Role/build identity is carried on ordinary requests/responses. Both old-adapter→new-daemon and new-adapter→old-daemon mutation attempts fail before execution; mutation classification includes query/fragment variants. Routine reads do not gain a mandatory preflight.
- `cache-preview` is tested inspection only. It preserves bundle/journal sources and excludes unsafe/active/unknown evidence. [The current guide](LOCAL_GUIDE.md) consolidates setup, support, recovery, update/rollback and retention.
- [Cloud inventory/proposal](CLOUD_RETIREMENT.md) records retained infrastructure and a reversible retirement sequence, without changing infrastructure or sessions.

## Fresh local checks

| Check | Result |
| --- | --- |
| `npm run typecheck` | Passed |
| `npm test` | **166 passed, 0 failed**; includes intercepted real-browser fixtures, both role boundaries, accuracy, restart/disconnect, resource, retention and identity checks |
| `npm run test:plugin` | Passed after relocation: local CLI, both fresh role discoveries, matching REST build identity; 15 student / 14 teacher tools |
| Exact before/after comparison | Passed source/count assertions; [raw JSON](benchmarks/preparation-roadmap-2026-10-29.json) |
| Expanded workflow comparison | Passed 12 paired cold/warm rows; [raw JSON](benchmarks/workflows-2026-10-29.json) |
| Controlled resource acceptance | Passed all three scenarios; [raw JSON](benchmarks/resources-2026-10-29.json) |
| Independent read-only review | Two actionable findings reproduced and fixed; no further independent actionable finding reported |
| Existing working-tree preservation | All 48 pre-existing dirty files retained; 25 outside the continuation's edits unchanged byte-for-byte; original first-slice receipt retained |

No dependency/lockfile change was needed. The source, bundle, native extractors, tests, fixtures, REST/MCP registration, CLI, plugin guidance and CI checks were updated together. CI now runs correctness, exact/expanded cost/resource checks and relocated role discovery. Linux CI was configured, **not executed** in this macOS session.

The earlier [first-slice report](PREPARATION_BENCHMARK.md) and its JSON remain historical. Later observations were stored separately rather than overwriting it. Reproduce the current checks with `npm run benchmark:preparation`, `npm run benchmark:workflows` and `npm run benchmark:resources`.

## Cost observations

Every before/after row uses the same required source evidence, explicit freshness and completeness policy. Evidence hashes include original/extracted/visual data relevant to that workflow; comparisons assert zero external-write adapter calls. “Before” is the existing workflow on this checkout, not an old installed-build performance run.

| Workflow | MCP calls before → after | REST calls before → after | Qualification |
| --- | --- | --- | --- |
| Exact instructions, no files | 1 → 1 | 1 → 1 | Macro response is larger; use the plain materials view for a simple read |
| Exact PDF / image | 3 → 1 | 3 → 1 | Image reads remain separate; fresh bytes still downloaded on repeat |
| Ambiguous title | 1 → 1 | 4 → 1 | Both candidates and incomplete coverage retained; nothing auto-selected |
| Topic bundle | 2 → 2 | 2 → 2 | Existing context operation reused; no new savings claimed |
| One selected student review | 4 → 1 | 4 → 1 | Teacher instructions and selected answer evidence retained; no grade/return |
| Expired login | 1 → 1 | 1 → 1 | Failure preserved; no source content/downloading |
| Partial PDF extraction | 3 → 1 | 3 → 1 | Original retained, incomplete extraction explicit |

Cold and warm rows remain separate in the JSON. The report includes MCP JSON payload bytes, local text/image read counts/bytes, actual internal and external extraction counts, adapter calls, elapsed time and sampled process-tree RSS. Macro JSON responses often grow; lower tool counts do not establish lower context bytes, billed tokens or quotas. Browser navigation/download counts, actual model file-tool costs and model/human visual inspection remain explicitly unmeasured. PNG byte access is evidence access, not visual understanding. Token usage is unknown because the tested client did not report it.

## Controlled resource observations

| Fixture | Outcome | Extracted units | Elapsed ms | Sampled process-tree RSS KiB |
| --- | --- | --- | --- | --- |
| Three PDFs, 180 pages each | Partial under shared units/pixel budget; all originals retained | 131 | 1592 | 509712 |
| DOCX with 500,000 source text characters | Complete stored extraction, explicitly omitted inline unit | 1 | 59 | 112800 |
| DOCX with 9 MiB XML member | Rejected extraction; original retained | 0 | 57 | 111248 |

All controlled cases stayed below the acceptance observation of 1 GiB sampled tree RSS and 180 seconds. These are individual measurements, not a universal peak bound. Sampling includes the process and extractor descendants plus `ps`, and can miss short-lived peaks. macOS rejected the attempted `RLIMIT_DATA` setting (`EINVAL`), so no hard macOS RSS cap is claimed. Linux native processes additionally set OS memory/file limits. These local fixtures do not prove the cause of the historical cloud OOM or general PDF reconstruction/visual quality.

## Review and regression evidence

1. **Durable job false failure:** an active preparation inherited the ordinary read response deadline, journaled `failed`, then could finish later as `succeeded`. The persisted-journal regression failed before the fix and passed after durable queue execution was separated from caller response timeouts. Its processing budget now belongs to the job; queue ownership remains until actual work settles.
2. **Legacy mutation compatibility:** a new daemon accepted an old adapter with no identity headers. The valid-token mutation regression returned an operation handle before the fix; it now receives `adapter_upgrade_required` before session/source/write calls. The inverse direction also refuses mutation before probing old-daemon compatibility, including routes with query/fragment suffixes.
3. **Result-access budget:** a completed result's fresh account check could wait behind another long browser job and exceed a nonblocking/inline response budget. A regression reproduced that wait. The fixed endpoint returns the same operation with `resultPending`, `workStage` and a source-free verification phase until account access can be checked within the remaining budget.
4. **Redirect boundary:** a normal Playwright route did not intercept every HTTP redirect hop. Browser regressions demonstrated this; the shared download guard now pauses each main-frame document hop with CDP before network access. Both HTTP and JavaScript off-origin redirects are blocked, and Drive sign-in remains a distinct error.

Accuracy/adversarial coverage also includes duplicate titles, material URLs, non-advancing/limited pagination, unknown dates/timezones, changed instructions/bytes under stable Drive IDs, login/account/role failures, hostile source text, partial or login downloads, cache symlinks, corrupt visuals, oversized images/XML, unavailable criteria and image-only PDF evidence. A fixture inspection is not a claim that a real student's work was reviewed or graded correctly.

## Installed and external evidence

The current installed connector discovered the legacy mixed-role set of 22 tools; no fresh-session reload of the new bundle is claimed. Its harmless health read reported `ok` with a not-started browser, but the attempted course read returned `internal_error`. The current LaunchAgent has no explicit role environment, and installed service/source-build hashes differ. This is a failed installed acceptance, not proof that the new source works against Google. The service, profile and login were not replaced or reset.

The teacher confirmed macOS and explicitly said nothing has been installed/tested on their computer. No teacher-account read or real review-quality acceptance exists. The user selected agent review first; other feature expansion waits for a request.

The existing cloud VM remains `RUNNING`. Read-only GCP/SSH inspection found retained tenant/profile/transfer-backup/auth state, three releases, two enabled service accounts and a CI workload-identity binding. Presence of those assets does not prove a valid session or tested backup. Details and the separately authorized retirement sequence are in `CLOUD_RETIREMENT.md`.

## Four remaining acceptance gates

| TODO | Exact next required evidence |
| --- | --- |
| T01 | Instrument/measure browser navigations/downloads and an actual agent workflow including its file/image tools and visual inspection on the same inputs. Keep unavailable token usage unknown. Current synthetic transport/file evidence cannot be relabeled as that full measurement. |
| T02 | Under separately authorized installation/update scope, use the prepared reversible procedure on the student's Mac and the independent teacher's Mac. Verify fresh discovery, matching build/role, correct bound account and one selected course/assignment read on each. Diagnose the installed student's `internal_error` from that actual runtime; don't repeat blind calls or alter account binding. |
| T10 | Once the teacher installation/account is available, call `prepare_review` through their actual agent, inspect one named student's authorized original/visual evidence and compare the proposed feedback with the teacher's assessment. No grade/return is part of that read-only acceptance. |
| T13 | Identify/configure the teacher's actual agent application, pass that live setup guide, and execute the configured Linux CI pipeline when publishing is authorized. Local macOS package tests do not substitute for either gate. |

All independent authorized local work is implemented and verified. No commit, push, deployment, installed-service replacement, real Classroom write, cloud shutdown, IAM mutation, session revocation or data deletion was performed. Completing these external gates requires the actual installation/account/client and, where applicable, authority beyond the current no-deployment restriction.
