# Contributing

Classroom MCP is a local pilot, not a hosted service. Contributions should preserve the boundaries that make it usable with classroom data: role and account isolation, private browser state, serialized browser work, durable operation identity and source provenance. Keep tests beside their owning module in `src/`.

## Environment

- Node.js 24 and npm for source installation; scripts use the pinned local Node runtime.
- Google Chrome for browser fixtures.
- macOS: Xcode command-line tools for Swift helpers, `/usr/bin/python3` for Office extraction.
- Linux: Python 3, Poppler (`pdfinfo`, `pdftotext`, `pdftoppm`) and the Chromium executable expected by the adapter. CI records its own browser and sandbox setup.

```sh
npm ci --no-audit --no-fund
npm run typecheck
npm run test:content
npm test
npm run test:plugin
```

Run focused tests first, then the relevant full checks. After building, one module can be tested with `./node_modules/node/bin/node --test dist/<module>.test.js`. Plugin or runtime changes need relocated package verification; extraction changes need actual file and image evidence, not imports alone.

## Additional checks

```sh
npm run test:cloud-session
npm run benchmark:preparation
npm run benchmark:workflows
npm run benchmark:resources
python3 ops/cloud/test-bind-user.py
python3 ops/cloud/test-extract-release.py
python3 ops/cloud/test-memory-report.py
```

Benchmark assertions use controlled synthetic sources. Keep call counts, response bytes, elapsed time and sampled memory distinct from billed tokens, visual understanding and real-account performance. Do not overwrite dated receipts with a different run.

## Packaging and private data

`npm run build:teacher` creates a transferable macOS package for the build machine's architecture. Generated packages and binaries stay under ignored build directories. Never add profiles, tokens, cookies, student answers, downloaded work or raw browser traces to a commit, issue or pull request.

Ordinary tests must use synthetic accounts and temporary state. A live Classroom read, installed-service update or real mutation is a separate acceptance action with its own authorization and readback. Tests and package discovery do not establish teacher access or grading quality.

## Pull requests

Explain the triggering problem, resulting behavior, tests and remaining limitations. Update callers, schemas, fixtures, plugin guidance and current docs together when a public contract changes. Mark unknown source content or unsupported evidence explicitly; never replace an unknown grade with zero.

Keep the [README](README.md) and [documentation index](docs/README.md) current when setup, capabilities or acceptance change. A dated receipt is evidence for its recorded build, not a current claim.

CI verifies pull requests and `main`; it does not deploy. Retained cloud tooling is outside routine local cleanup. The source repository is licensed under `AGPL-3.0-only`; the published `classroom-mcp@0.5.2` npm tarball remains `UNLICENSED`, while `0.5.3` and later releases carry AGPL-3.0-only.
