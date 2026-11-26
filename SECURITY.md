# Security policy

## Scope and threat boundary

Classroom MCP is a local, single-user pilot, not a hosted multi-tenant service. It assumes one trusted OS account per installation and a dedicated Chrome profile. The service binds to loopback, requires a per-install bearer token, rejects unexpected Host and Origin values, and keeps state private.

It does not defend against a compromised local account, a malicious browser extension, a compromised model provider, Google account compromise, or anyone who can read the private state directory. The optional cloud tooling is paused and disabled by default. Enabling it moves browser session data to a retained VM, changes this boundary, and requires separate security and Google-policy review.

## Reporting

The public repository is [inevitabledawn/classroom-mcp](https://github.com/inevitabledawn/classroom-mcp). GitHub private vulnerability reporting is enabled for this repository; use the [private advisory form](https://github.com/inevitabledawn/classroom-mcp/security/advisories/new). Do not include credentials, cookies, student work, or other sensitive details in a public issue or pull request.

## License and warranty

The source repository is licensed under `AGPL-3.0-only` (GNU Affero General Public License version 3 only), copyright 2026 inevitabledawn; the full text is in [LICENSE](LICENSE). The license provides no security warranty or fitness claim. The published `classroom-mcp@0.5.2` npm tarball remains `UNLICENSED` because it predates the license change, so no reuse license is granted for that tarball; `0.5.3` and later releases carry AGPL-3.0-only. See the README for the functional limits and acceptance status.
