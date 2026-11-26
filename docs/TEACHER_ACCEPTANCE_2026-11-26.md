# Teacher MCP acceptance — selected synthetic PDF — 2026-11-26

## Outcome

The selected synthetic PDF acceptance **passed** for read, preparation, grade save and return through the actual packaged teacher MCP server. No other teacher capability is claimed.

- Course: `Classroom AI — Teacher Sandbox`
- Assignment: `RETURN-ACCEPT-2026-11-24 · synthetic return gate`
- Final independent state: `returned`, grade `8/10`, one attachment, `synthetic-answer.pdf`
- Blocker: none

This is a synthetic workflow grade, not a rubric-derived academic assessment. The assignment has no instructions or rubric.

## Environment and proof

| Item | Verified value |
| --- | --- |
| Date | 2026-11-26 |
| Worker model | `opencode-go/deepseek-v4.1-flash`, variant `high` |
| Model proof | Read-only OpenCode assistant row, provider/model/variant as above |
| Package | Extracted `classroom-teacher-darwin-arm64`, version `0.5.0` |
| Build ID | `571e0be75dd8309b8ead7b869075481f6b5552940ffa37e1a3a52046a747f932` |
| ZIP SHA-256 | `d464dc60f5991f6bdc1be94cabb17eac5ef20df52ae89a4755100edff68afaf4` |
| ZIP size | `101860831` bytes |
| Channel | Packaged stdio MCP, teacher role, dedicated state directory and port `47232` |
| Excluded substitutes | No raw REST, CLI data reads or direct adapter calls were used as acceptance proof |

## MCP discovery and authenticated reads

The packaged stdio MCP server discovered 14 teacher tools. Authenticated bounded reads used `teacher_courses`, `teacher_assignments`, `teacher_submissions` and `teacher_submission`:

- `teacher_courses`: one sandbox course visible, `complete:false`.
- `teacher_assignments`: exact target assignment found on the bounded page, `complete:false`.
- `teacher_submissions`: exactly one selected submission on the bounded page, `complete:false`.
- `teacher_submission`: fresh selected work with `detailLoaded:true`, state `submitted`, grade `null`, maximum `10`, and one attachment.

List results are UI snapshots and were not treated as exhaustive.

## Student-GUI submission boundary

The existing student Chrome profile `ClassroomLocalStudentPilot.<suffix>` was used only for the explicitly authorized student upload and turn-in. The synthetic PDF was 1,165 bytes with SHA-256:

`6aa9ef9b4b6e410efc7a65365a0ac5f48e9771e576e6e5c2ece01672d9ce7ccb`

The student view changed to `Handed in` with exactly one PDF attachment. No duplicate upload or duplicate turn-in occurred. The teacher browser GUI was not used for data reads or writes; teacher data work stayed on the packaged MCP tools.

## Selected PDF preparation and visual review

`prepare_review` operation `example-prepare-operation-id` reached `succeeded` with `complete:true`. It prepared only the selected PDF, and the downloaded SHA-256 matched the submitted file. Three page images were rendered and inspected, then re-rendered independently with `pdftoppm`:

| Page | Visible content |
| --- | --- |
| 1 | `Synthetic return-acceptance answer.` |
| 2 | `2 + 2 = 4.` |
| 3 | `No personal data.` |

The extraction text and both visual renders agreed. No additional visible content or personal data was observed; hidden PDF metadata/content was not assessed. Page 2 is arithmetically correct; there was no rubric against which to assess the work.

## Grade and return

A fresh snapshot immediately before grading confirmed the required title, maximum `10`, state `submitted`, grade `null`, one full attachment ID set and the sole selected PDF. Grade `8` was saved with one stable private idempotency key.

| Action | Operation ID | Result | Independent fresh readback |
| --- | --- | --- | --- |
| `teacher_set_grade` 8 | `example-grade-operation-id` | `succeeded` | `submitted`, grade `8`, max `10`, one PDF |
| `teacher_return_work` | `example-return-operation-id` | `succeeded` | `returned`, grade `8`, max `10`, one PDF |

A final read-only `teacher_submission` at 2026-11-26T10:20:01Z again showed `returned`, grade `8`, max `10`, one attachment named `synthetic-answer.pdf`. No reconcile was needed. No comment, new assignment or other teacher mutation was performed.

## Boundaries and preserved state

- Historical teacher-GUI creation of the fixture assignment is **excluded** from MCP acceptance; no MCP assignment-create acceptance is claimed.
- The old TEST4 `outcome_unknown` operation remains blocked and preserved; it was not retried, re-keyed, cleared or overridden.
- Coverage is bounded and `complete:false`; the run did not enumerate all courses, students or submissions.
- Drive access was limited to the exact selected synthetic PDF.
- No universal format support, authentication durability or zero-loss guarantee is claimed.
- The separate student daemon on port `47231` was unchanged.
- Local 244-test and independent 69-check results are prior 2026-11-24 evidence and were not rerun today.

## Private evidence

The private evidence files listed below were verified mode `0600`. The grade and return transcripts include operation idempotency keys and target identifiers; they must remain private. This durable summary excludes those keys and identifiers:

- `/tmp/classroom-return-acceptance/teacher-mutations-20261126.json` — grade transcript
- `/tmp/classroom-return-acceptance/teacher-return-20261126.json` — return transcript
- `/tmp/classroom-return-acceptance/final-state-20261126.json` — final readback
- `/tmp/classroom-return-acceptance/student-submitted.png` — student state screenshot
- `/tmp/classroom-return-acceptance/report-20261126.json` — student submission and PDF visual review

`/tmp` is temporary; this document is the durable summary.

## Scope statement

The selected synthetic PDF **read, preparation, grade and return** acceptance passed through the actual packaged MCP channel. That statement is limited to this one synthetic submission and does not extend to assignment creation, comments, other formats, other accounts or production teaching work.
