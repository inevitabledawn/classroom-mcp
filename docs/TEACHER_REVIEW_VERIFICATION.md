# Teacher review verification — 2026-11-03

Target: Codex on Apple Silicon macOS. Existing uncommitted work was preserved; this change was not committed, published, deployed or installed over the user's running service. No real Classroom mutation was performed.

## Verified locally

- `npm test`: 203 passed, zero failed/skipped. Includes native export URL/format validation, real Chrome synthetic download/redirect fixtures, exact work ownership, native PDF page rendering, HEIC/TIFF conversion, source text/HTML, XLSX formulas and cached values, ZIP/XML limits and preserved originals.
- `npm run test:plugin`: passed after relocating the plugin. Both roles, teacher wrapper, official SDK discovery, runtime/REST identity and CLI checks passed.
- `scripts/build-teacher.mjs`: built an Apple Silicon transfer ZIP and asserted the relocated wrapper's teacher role, build identity and default port.
- The exact ZIP was checksum-verified, unpacked into a different temporary path containing spaces, and connected over official MCP SDK stdio to a synthetic teacher service. It discovered 14 teacher tools and completed one selected-student `prepare_review` with distinct teacher/student sources. Assessment remained `not_performed`; the fixture recorded zero writes.
- Archive contents were limited to the selected runtime/plugin/skill/document roots; no top-level application profile, state, downloads, uploads, token or account binding was included. PDF output was visually inspected on a synthetic page.
- `git diff --check`, shell syntax and package script syntax checks passed.

The earlier wall-clock-dependent integration test could observe `queued` instead of `running` under load. Its test fixture now waits for the login task to enter before checking nonblocking polling, and holds completion explicitly. The final complete suite above includes this change.

## Artifact receipt

- Path: `build/classroom-teacher-darwin-arm64.zip`
- Bytes: `101827146`
- SHA-256: `49b8739bad8aa5bbd50e58c568f3bba78cfd3043270339070db8d78a3df0dedd`
- Runtime build ID: `2c5da16d19c05117c6c52749f25d6304b87774012c73b7556b19326fdf428700`
- Archive entries: `4674`

The receipt describes this exact artifact. A later rebuild can change the ZIP checksum even when runtime code is identical.

## Pending acceptance

The teacher's installation, account/Drive export permissions, actual Classroom UI locale, website-specific browsing and assessment quality remain unverified. The teacher must compare representative agent feedback against their own assessment. Office embedded media are not full rendered pages/slides; charts, layout and missing equation evidence require an appropriate renderer or PDF copy. Unknown file types retain originals and explicit incomplete extraction. This is a local pilot with a support matrix, not universal automated grading or proof of every format/locale.

See [setup](TEACHER_START.md) and [format support](REVIEW_SUPPORT.md).
