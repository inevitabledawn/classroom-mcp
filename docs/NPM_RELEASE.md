# npm release

Updated 2026-11-26. Prepared package: `classroom-mcp@0.5.3`, target `https://registry.npmjs.org`. Registry latest remains the historical `0.5.2` tarball until a separately authorized 0.5.3 publication; 0.5.2 is not republished or relicensed. The 0.5.2 tarball is verification-only for this source-publication candidate; source publication does not republish npm.

npm publication is on npmjs.com, not GitHub Packages; the GitHub repository's Packages sidebar does not list npmjs packages. The public package is <https://www.npmjs.com/package/classroom-mcp>.

`classroom-local@0.5.1` was unpublished on 2026-11-26. `classroom-mcp` is the new distribution name; it keeps the `classroom-local` CLI alias and the existing MCP server id and state paths.

## 0.5.3 release note

Classroom MCP 0.5.3 is the first public-source npm patch under AGPL-3.0-only.

- License: the source repository and 0.5.3 npm release use `AGPL-3.0-only`; published `classroom-mcp@0.5.2` remains `UNLICENSED` and is not relicensed retroactively.
- Repository metadata: `repository`, `homepage` and `bugs` point at public `inevitabledawn/classroom-mcp` instead of the old repository URL inherited by npm 0.5.2.
- Privacy: the source already carries the public-content privacy scan, sanitized public README links, and clearer disclosure that approval is client-managed and the daemon does not enforce an approval token; the optional cloud path remains paused and disabled by default.
- Dependencies: direct dependency versions are unchanged from 0.5.2; the public lockfile already contains transitive `fast-uri` security updates (`4.2.2` → `4.2.3` and nested `3.1.8` → `3.1.9`) relative to the original 0.5.2 release source, so the transitive tree is not unchanged.
- Compatibility: Intel macOS native extraction now reports `unsupported_architecture` instead of a generic extraction failure.

## What ships

`npm pack` includes only `package.json`, `README.md`, `LICENSE`, `dist/*.js` (tests and fixtures excluded), and `native/` sources plus the macOS `native/bin/extract-*` helpers built for the host macOS architecture (`arm64` or `x86_64`) with a macOS 13.5 deployment target. The published tarball is built on the ARM64 `macos-15` runner and the package smoke test asserts arm64 helpers; Intel source and teacher builds remain supported. `src/`, tests, docs, plugin, ops, state, credentials and browser profiles are excluded. The npm README uses absolute repository links and states that the CLI package does not include the docs, plugin or Classroom skill; the teacher ZIP includes the plugin and skill. `scripts/test-package.mjs` asserts the allowlist and each helper's architecture and minimum macOS, checks those README claims, scans packed text for secret-like content, installs the tarball, and smoke-checks `version`, `mcp-config`, `service install`, MCP `tools/list` and daemon `/health`.

The source repository is licensed under `AGPL-3.0-only`; the full text is in `LICENSE`. The published `classroom-mcp@0.5.2` tarball remains `UNLICENSED`: it was built and published on 2026-11-26 before this source license change, while the GitHub repository was private, and is not relicensed retroactively. `0.5.3` is prepared as the first npm release under `AGPL-3.0-only`; publishing it remains separately authorized.

## Bootstrap (completed for 0.5.1)

`classroom-mcp@0.5.1` was published manually on 2026-11-26 from source tag `classroom-mcp-v0.5.1` using the reviewed Apple Silicon tarball. The name is claimed and owned by the publishing account. `classroom-local@0.5.1` was unpublished on 2026-11-26.

The classroom-mcp **Trusted Publisher** is configured for:

| Field | Value |
| --- | --- |
| Provider | GitHub Actions |
| Organization or user | `inevitabledawn` |
| Repository | `classroom-mcp` |
| Workflow filename | `publish.yml` |
| Environment name | leave blank |
| Allowed actions | `npm publish` |

The `v0.5.2` release is the first OIDC publication and validates the configuration. An unvalidated configuration expires after 2 days; if it expires, delete and recreate it. After the first OIDC publish succeeds, set **Settings → Publishing access → Require two-factor authentication and disallow tokens**, then revoke unused automation tokens.

The Trusted Publisher was later rebound manually to the public repository. That new binding has not been validated by an OIDC publication; 0.5.3 is the first candidate to validate it.

## Subsequent releases

GitHub release publication is the release gate:

```sh
# The prepared tree is already at 0.5.3. For a later patch run npm version <patch> --no-git-tag-version
# and update src/runtime.ts, src/runtime.test.ts, src/mcp-server.ts, plugin/.codex-plugin/plugin.json and plugin/skills/classroom/SKILL.md
npm ci --no-audit --no-fund
npm test
npm run test:package
git commit -am "Release 0.5.3"
git tag v0.5.3
git push origin main v0.5.3
gh release create v0.5.3 --title v0.5.3 --notes "Release notes"
```

`publish.yml` runs on `release: published`, which requires the workflow on the default branch (`main`). A draft release does not trigger it. The workflow checks `v<package.json version>` equals the release tag, runs the full test suite and package smoke test on `macos-15` (GitHub-hosted ARM64) with `CLASSROOM_NATIVE_ARCH=arm64`, then publishes with OIDC and no `NODE_AUTH_TOKEN`. Linux CI also runs the package smoke test after `npm test`; the Linux result is CI evidence, not a local macOS result.

## Service and Node runtime

`service install` records the absolute `process.execPath` used to run the CLI when the install has no embedded Node runtime. Homebrew, nvm and fnm Node paths are versioned, so a Node upgrade invalidates the LaunchAgent. Do not copy a Homebrew Node executable into the service app; it depends on Homebrew dylibs.

Refresh the service around a Node change:

```sh
# before replacing Node
classroom-mcp service stop
classroom-mcp service uninstall

# after the new Node/npm is active
npm install -g classroom-mcp
classroom-mcp service install
classroom-mcp service start
```

If the old Node is already gone, use the new npm to reinstall the CLI, then run `classroom-mcp service uninstall` (it tolerates an already-unloaded job), `service install` and `service start`.

Real `launchctl` start/stop/uninstall has **not** been verified in release evidence. `npm run test:package` uses a temporary HOME and starts the staged daemon directly, so it never loads or changes an existing user LaunchAgent. A clean-Mac `service install` → `start` → health → `stop` → `uninstall` check remains required before claiming launchd coverage.

## Provenance

Provenance requires a public source repository and a public package. `inevitabledawn/classroom-mcp` is public, so the workflow enables provenance automatically because it reads `github.event.repository.private`. The historical 0.5.2 publish used `--provenance=false` while the repository was private; the first 0.5.3 OIDC publication must confirm the new attestation.

## Verification

```sh
npm view classroom-mcp version dist.integrity
npm audit signatures
npx classroom-mcp@0.5.3 version
```

Do not reuse a version after a failed publish. Fix forward with the next patch version; use `npm deprecate` for a bad release. A trusted publisher configuration can be revoked on the same npm access page.
