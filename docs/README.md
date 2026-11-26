# Documentation

Documentation for Classroom MCP. Start with the guide that matches your task. Dated reports are evidence for the build they tested, not a guarantee about a currently installed service.

**Current acceptance (2026-11-26):** the packaged teacher MCP server passed bounded reads, preparation, a saved grade and return on one selected synthetic PDF in a sandbox course. The [2026-11-24 matrix](TEACHER_ACCEPTANCE_2026-11-24.md) covers the same `571e0be7` build: 244 local tests, typecheck, plugin/setup checks, package privacy checks and one persisted service-backed grade. Grading quality, other formats or accounts, comment writes, MCP assignment creation and production teaching remain unaccepted. See the [latest acceptance record](TEACHER_ACCEPTANCE_2026-11-26.md).

## Choose a path

| If you want to… | Start with |
| --- | --- |
| Install the teacher pilot in Codex on macOS | [Teacher setup](TEACHER_START.md) |
| Run or update an existing student or teacher install | [Local guide](LOCAL_GUIDE.md) |
| Check what a file format can and cannot provide | [Review format support](REVIEW_SUPPORT.md) |
| Understand teacher reads, grades and return boundaries | [Teacher tools](TEACHER_TOOLS.md) |
| Inspect the browser selectors behind the adapter | [Observed UI contract](OBSERVED_UI_CONTRACT.md) |

## Verification and next work

| Document | Scope |
| --- | --- |
| [Teacher acceptance 2026-11-26](TEACHER_ACCEPTANCE_2026-11-26.md) | Packaged teacher MCP read/prepare/grade/return on one synthetic PDF; no broader capability claim. |
| [Teacher acceptance 2026-11-24](TEACHER_ACCEPTANCE_2026-11-24.md) | Detailed local/artifact matrix for build `571e0be7`: tests, packaging, privacy, auth and mutation boundaries. |
| [Teacher account pilot 2026-11-06](TEACHER_PILOT_2026-11-06.md) | Historical sandbox reads, browser repairs and package receipt; earlier session-transfer notes are redacted and are not a supported recovery path. |
| [Teacher review verification](TEACHER_REVIEW_VERIFICATION.md) | 2026-11-03 local tests and the Apple Silicon transfer-package receipt; not current acceptance. |
| [Roadmap evidence](ROADMAP_EVIDENCE.md) | 2026-10-29 implementation, synthetic comparisons, resource measurements and remaining gates. |
| [Roadmap](TODO.md) | Work items with explicit acceptance requirements. |
| [Preparation benchmark](PREPARATION_BENCHMARK.md) | Earlier comparison methodology and its qualifications. |
| [Raw benchmark receipts](benchmarks/) | Timestamped synthetic measurements and redacted retained-infrastructure inventory. |

## Operations and history

- [npm release](NPM_RELEASE.md): package contents, first publish, Trusted Publishing fields and release workflow.
- [Security policy](../SECURITY.md): local threat boundary and private-reporting limitation.
- [Local pilot record](LOCAL_PILOT.md): dated two-user setup and recovery observations; use the local guide for current instructions.
- [Cloud runbook](CLOUD_DEPLOYMENT.md) and [retirement proposal](CLOUD_RETIREMENT.md): retained infrastructure; cloud development and deployment are paused.
- [Incident report](INCIDENT_2026-10-25.md): historical outage, observations and limits.
- [Historical reports and original requirements](history/README.md): earlier implementation, test and performance records.
- [Implementation plans](superpowers/plans/): dated plans retained for provenance.

For source changes and validation commands, see [CONTRIBUTING.md](../CONTRIBUTING.md). For the project overview, see the [root README](../README.md).
