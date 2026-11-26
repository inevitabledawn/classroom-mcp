# Token and topic-context update — 0.2.0

> Historical document. For current setup and supported behavior, see the [documentation index](../README.md).

Implemented on 2026-10-18. No dependencies were added or changed. The source directory has no Git repository; original files are preserved in `.work-backups/token-context-20261018`.

- Removed duplicate JSON `structuredContent`; MCP returns one text payload. Course and assignment lists are compact; full details remain available separately.
- Added `materials(subject, topic, kind, courseId, offset, limit)`: lexical subject/topic search, paged classwork references, topic headings, teacher attachments, and explicit coverage/format limits. Details open only for matching rows. The teacher-only view avoids waiting for submission controls. Material `/m/` identities are distinct from ordinary assignment `/a/` identities.
- Updated the Classroom skill to interpret broad topic requests, follow pages, download selected matching teacher files without exact user-supplied IDs, and use existing document skills for relevant text/visual context and the requested artifact. Upload and final submission retain independent authorization and readback requirements.
- Moved detailed operation rules into an on-demand reference. Main skill: 2,643 → 2,034 characters (23.0% smaller).

## Evidence

- Live 18-course response, comparing the previous serialized MCP shape against the new one on the same REST payload: **7,210 → 1,785 UTF-8 bytes (75.2% smaller)**. This measures serialized response size, not billed tokens, total prompt size, or account quota. Receipt: [response-size.json](../../outputs/plugin-verification/response-size.json).
- Fresh source MCP client: subject `алгебра`, topic `логарифм`, presentation candidates, first four classwork rows → four matching lessons, three teacher PDFs, and continuation offset 4 in 22.936 seconds. Receipt: [materials-live.json](../../outputs/plugin-verification/materials-live.json).
- Live page after the previous twelve-row cutoff: offset 12, four rows scanned, no topic matches on that page, continuation offset 16. Receipt: [materials-older-page.json](../../outputs/plugin-verification/materials-older-page.json).
- 36 local tests passed, including real Chrome against a controlled classwork fixture, REST authentication/input checks, topic filtering, pagination, material downloads, and official SDK → MCP → REST integration. The final native-URL classification adjustment passed its targeted test. `npm run test:plugin` passed on a relocated package.
- Installed version 0.2.0 through the existing local marketplace with a private Codex configuration backup. Restarted the previously running idle daemon gracefully onto the installed build, preserving account state, profile, and journal.
- Fresh client against the installed package from `/`: server version 0.2.0, 11 tools, healthy daemon, one matching algebra lesson and one downloadable teacher attachment, no duplicate structured payload. Installed runtime/skill bytes match the source build. Receipt: [installed-live.json](../../outputs/plugin-verification/installed-live.json).

## Limits

Google list completeness remains unproven, including after the last loaded page. Matching searches titles/headings/expanded previews, not attachment contents. PDFs are presentation candidates and must be inspected before treating them as slide decks. Native Google document exports remain unsupported and visible with a reason. This turn did not generate a complete study guide or re-test live PDF downloads; document extraction is supplied by existing artifact skills. Visible attachment insertion in the chat UI is not implemented. The current chat retains its old tool/skill catalog; a new Codex chat is required for normal discovery of 0.2.0.
