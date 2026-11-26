# Agent review support and evidence

Updated 2026-11-24. Target: Codex on macOS, one teacher account per private local installation. The MCP prepares evidence; the connected agent performs the assessment. No embedded grading model or subject-specific scoring rules are added.

| Student source | Preparation | Required agent work / limit |
| --- | --- | --- |
| PNG/JPEG photographs, handwriting, diagrams | Original bytes and image path | Inspect the actual image; do not guess unreadable symbols. OCR is not handwriting verification. |
| HEIC/HEIF, WebP, GIF, TIFF, BMP on macOS | Original and ImageIO-converted PNG frames/pages, with orientation applied | Inspect the PNGs; image/pixel/frame limits are explicit. Frames are not animation playback. Decoder support depends on the installed macOS. |
| PDF | Original, extracted text, rendered page PNGs | Inspect relevant pages for formulas, diagrams, tables and image-only work. |
| Google Docs/Slides | Default PDF export, rendered page PNGs; optional DOCX/PPTX download | Inspect pages. Google can deny exporting; no permission bypass. Slide animations are not preserved by PDF. |
| Google Sheets | Default XLSX export; optional PDF download | Inspect cells/formulas and original charts/layout. Formula results are cached values, not recalculated proof. |
| PPTX/DOCX | Original, paragraph/slide text, notes and embedded PNG/JPEG | Embedded images are not rendered slides/pages. Use an available Office renderer or request PDF before assessing layout or missing equations. |
| XLSX | All loaded worksheets, cell addresses/types, text, formulas, cached values, style IDs | No formula evaluation or chart rendering. Hidden sheets are labelled. Shared-formula attributes remain explicit, not expanded or recalculated. |
| Code, TXT/Markdown, CSV/TSV, JSON/XML, HTML/CSS/JS, SVG, notebooks | Original plus verbatim UTF-8/BOM UTF-16 source | Source is never executed. HTML/SVG need separate isolated browser inspection; notebooks remain source JSON. Unknown encodings stay incomplete. |
| Website / Google Sites / repository / video link | Original URL plus an explicit browser review task | The agent must use its browser/media tools. No automatic external navigation inside the authenticated Classroom profile. A link alone is unreviewed evidence. |
| Other Drive binary, including archives and older Office formats | Downloaded original retained, extraction reported incomplete | Use an appropriate agent tool with limits; do not run code/macros/installers or blindly unpack archives. Never grade unavailable content as empty work. |

`prepare_review` returns `assessment.status:not_performed`, per-source `gradeReadiness`, unverified actions and all unselected preparation IDs. Its `complete` field concerns storage/extraction of the explicitly selected sources. It never means that all work was selected or visually inspected, that a website works, or that a grade is reliable. A selected unsupported website keeps preparation incomplete while retaining the exact URL for browser review.

## Grade-readiness gate

Before proposing or saving a grade, establish all of the following:

1. **Teacher requirements** — instructions, maximum score and any actual criteria. Structured rubrics remain unknown unless the teacher supplied them.
2. **Exact selected work** — a fresh selected-submission read with `detailLoaded:true`; a summary row or missing attachment is not empty work.
3. **Original provenance** — the selected original exists under the private download/cache with an observed hash and timestamp. A filename or extraction record alone is not evidence.
4. **Actual inspection in the required mode** — visual page/image inspection for handwriting, formulas and diagrams; cell/formula inspection for spreadsheets; verbatim static source for code; isolated browser observation for websites; full rendered pages or PDF for layout-sensitive Office work.
5. **Explicit uncertainty** — cite the page, slide, cell or source line; list unreadable, missing, unsupported or unverified criteria and do not turn them into zero.

`gradeReadiness` is a routing hint, not an assessment. `agent_inspection_required` means the agent still has to inspect; `layout_render_required` means text plus embedded media is insufficient for layout; `manual_or_unsupported` means no automatic grade; `evidence_incomplete` means report the gap. A downloaded, extracted, OCR'd or embedded-media source is never by itself proof that the work is correct.

## Renderer capability observed 2026-11-24

- PDF page images use macOS PDFKit; Linux uses distribution Poppler. Images use ImageIO/native decoding where installed.
- No LibreOffice or Microsoft Office application was present, so full PPTX/DOCX layout rendering is unavailable by default. macOS Quick Look can emit one Office thumbnail (observed for a synthetic PPTX) but it is a single preview, not all slides/pages and not grading evidence by itself.
- `ffmpeg/ffprobe` exist on this host but the Classroom MCP has no audio/video extraction or transcription route. Archives and legacy `.doc/.xls/.ppt` files are retained only as unsupported/manual evidence; do not auto-unpack, execute macros or install converters.
- Native Google Docs/Slides/Sheets require a permitted PDF/XLSX export. Export denial is a review gap, not a permission bypass.


Codex can use a browser connector or the package's existing pinned Playwright with installed Chrome in a fresh nonpersistent context. This provides a website inspection route without sharing the Classroom login profile or adding a browser dependency. Site-specific behavior and access still require actual observation.

The agent should first establish the teacher's instructions, maximum score and actually available criteria. Structured rubrics remain unknown. For mathematics, check reasoning, domains, transformations and readable notation; for astronomy, calculations, units, scales and source-dependent claims; for informatics, source structure and the requested behavior using appropriate isolated tools. These are review instructions, not a claim of validated subject accuracy. Distinguish teacher requirements from the agent's suggestions and cite the original page, slide, cell, line or observed website state.

Evidence validation includes expected PDF/image/Office signatures, private originals, SHA-256, source ownership, observation time, account/role-bound cache and fresh exact work reads. Native Google download URLs are constructed from validated document identities and permitted formats; top-level redirects outside the allowed Google hosts and sign-in redirects are rejected. Office ZIP reads are streamed with byte limits, XML declarations are rejected, and external relationships are not fetched.

Budgets remain ten explicitly selected files per review, 100 MiB aggregate source bytes, 200 extraction units, 196 million image pixels, two million text characters and 180 seconds per preparation. Each PDF/Office document has at most 100 units; exceeding limits leaves explicit partial results. Larger projects require deliberate additional preparation.

Local tests exercise synthetic Google download responses in real Chrome, PDF rendering, OOXML, ownership, format forwarding, blocked redirects, source retention and role/account boundaries. Native Google export on the teacher's real account, actual website inspection and assessment quality require teacher acceptance. The package does not claim universal automatic support for every format.

Google documents the distinct Docs/Sheets query format and Slides `/export/pdf` link in its [sharing guide](https://support.google.com/a/users/answer/13004062?hl=en). Its [Workspace export format reference](https://developers.google.com/workspace/drive/api/guides/ref-export-formats) lists PDF and Office formats; format documentation alone does not prove account permissions.
