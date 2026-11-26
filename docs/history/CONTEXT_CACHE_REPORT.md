# Context bundles and local cache — 0.3.0

> Historical document. For current setup and supported behavior, see the [documentation index](../README.md).

Implemented on 2026-10-18. Scope: subject/topic context collection and local reuse. Original source files are backed up under `.work-backups/context-cache-20261018`; this directory has no Git repository.

## Behavior

- `prepare_context` starts a durable operation. It scans every loaded page for a subject/topic, preserves coverage uncertainty, deduplicates teacher files across lessons, and returns local bundle paths and counts. `operation(waitSeconds:25)` avoids frequent polling.
- Each bundle contains `index.md`, `context.md`, and `manifest.json`. Originals, extracted text, page/slide units, notes, images, checksums, sizes, source links, timestamps, and unreadable/unsupported reasons are retained locally. It never uploads or submits assignments.
- Catalogs/files are account-scoped, with a 15-minute reuse window. Cached originals and extraction integrity are checked. Explicit refresh re-downloads bytes and reuses unchanged extraction; changed bytes create new objects. Cached snapshots are not current remote-revision proof.
- macOS PDFKit extracts PDF text and renders page PNGs. Python standard-library code extracts PPTX/DOCX text, ordered slides, notes, and embedded PNG/JPEG images. Office media are not rendered slides; math/image-only content requires visual inspection. Native Google exports remain unsupported.
- Bounds: 1,000 rows, 100 files, 500 MiB processed originals, 100 pages/slides per document, two million extracted characters per document. Partial results and unreadable files remain explicit; extraction failure preserves valid downloaded originals. HTML login responses are rejected.

## Local verification

44 tests passed, including actual PDF extraction/rendering, OOXML ordering/notes/images, account isolation, repeated cache hits, refresh with unchanged/changed bytes, corruption recovery, expiry, incomplete pagination, unsafe XML/relationship rejection, failed-extraction custody, and official SDK → MCP → REST → context operation/idempotency. Package verification passed on a moved copy with 12-tool discovery and executable PDF/Python helpers. Native helpers are also copied by service staging. No npm or pip dependency was added; build requires Xcode command-line tools and Office extraction uses `/usr/bin/python3`.

Version 0.3.0 was installed through the existing marketplace after a private configuration backup. The idle existing daemon was restarted gracefully onto the installed package. Installed runtime/helper/skill bytes match the tested build. Fresh Codex chat discovery remains a separate session check.

## Live verification

A fresh SDK client against installed 0.3.0 found 12 tools and prepared algebra/logarithm materials through the live authenticated Classroom profile. The first operation processed 9 unique files from 10 matching lessons in 129.627 seconds. It saved 92 page images and 4612 extracted text characters. Six files had extractable text; three had no text layer and remain visual-only. No file processing failures were reported. The same query with a new operation key completed in 0.772 seconds: 9 file cache hits, zero downloads, and a cached catalog. These are observed timings for one topic and immediate repeat, not general performance or billed-token benchmarks.

Coverage remains explicitly incomplete because course/UI enumeration is unproven. All formulas and image-only material still require visual reading; the two inspected rendered pages demonstrate preservation, not a complete review of all 92 pages. No study guide or cheat sheet was generated in this implementation check.

Receipts: [first operation](../../outputs/plugin-verification/context-first-live.json), [cached operation](../../outputs/plugin-verification/context-cached-live.json), [comparison](../../outputs/plugin-verification/context-cache-comparison.json).
