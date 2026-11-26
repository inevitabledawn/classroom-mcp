# Private cloud pilot

Cloud work is paused in favor of the local pilot. These are retained operator scripts and regression fixtures. CI does not deploy; remote startup, login transfer and release deployment are disabled unless `CLASSROOM_ENABLE_CLOUD=1` is explicitly set. This does not stop existing infrastructure or revoke stored sessions.

For the shared subject-routed endpoint, user binding and GitHub Actions deployment, see [Cloud deployment](../../docs/CLOUD_DEPLOYMENT.md). The historical verification notes below do not establish current session or capacity status.

Status (2026-10-25, Europe/Kyiv): the shared subject-routed MCP endpoint is deployed through GitHub Actions. The pilot Google session and a real course read were verified after deployment. Additional users remain operator-managed; fresh client OAuth, mobile Work and capacity under load remain unverified. See the linked deployment report for exact evidence. Do not grant end users SSH, OS Login, IAP TCP forwarding, or access to worker ports.

## Resources

The identifiers below are synthetic placeholders. The retained deployment is private and is not identified in this public candidate; substitute your own project, zone, VM, network, address and hostname before use. Set `CLASSROOM_CLOUD_PROJECT`, `CLASSROOM_CLOUD_ZONE` and `CLASSROOM_CLOUD_VM` for the operator login command.

- Project: `example-classroom-project`; zone: `example-zone`.
- VM: `example-classroom-vm`, `e2-standard-2`, Debian 12, 30 GiB boot disk.
- Persistent state disk: `classroom-state`, 20 GiB, not auto-deleted.
- Network/subnet: `example-classroom-network` / `example-classroom-subnet`.
- Static regional address: `example-classroom-ip`, `192.0.2.10` (reserved TEST-NET-1 example).
- DNS: `classroom.example.com` A record, TTL 300. This is a reserved example hostname; the repository does not register or control it. Replace it before enabling cloud.
- Shielded boot, vTPM, integrity monitoring, OS Login, deletion protection; no VM service account.
- IAP-source TCP 22 and public TCP 80/443 are allowed. Caddy redirects HTTP to HTTPS. VNC, worker APIs, PostgreSQL and Keycloak administration remain private.

The retained deployment incurred continuing GCP charges. A prior operator record noted domain expiration **2026-11-01**; renewal was not performed. Verify DNS, TLS and billing before enabling cloud.

## Application changes

Linux uses distribution Chromium with its sandbox enabled, and Poppler for bounded PDF extraction. macOS keeps Chrome and the existing Swift extractor. The production runtime is Node 24.22.0, verified against the official download checksum; dependencies use the existing lockfile with install scripts disabled.

Each worker has a separate Unix UID, private browser profile, daemon token, operation journal, uploads and downloads. Disk quotas cap each UID at 4 GiB / 400,000 files. systemd limits CPU, memory, tasks and temporary files. nftables blocks workers from metadata/private networks and other workers' loopback ports. This is a private pilot sharing one kernel, not a strong hostile-tenant isolation claim.

## Provisioning order

1. Provision the named VM and explicitly attached state disk; apply `bootstrap.sh` as the initial startup script. Remove startup metadata after success. Do not re-run disk bootstrap on unrelated hosts.
2. Copy built `dist/`, `native/`, `package.json`, `package-lock.json`, and `ops/` to root-owned `/opt/classroom/app`.
3. Run `install-runtime.sh` once. It refuses to overwrite the Node installation.
4. Run `provision-tenant.sh TENANT SLOT` as root; slots 1–3 are a bounded pilot, not an autoscaler. Current workers: `pilot` slot 1 and `isolation` slot 2 (test fixture, disabled after verification to reserve memory for authentication). Only one active end-user worker is provisioned for this VM; capacity must be measured before enabling additional workers.
5. Run `harden-host.sh` after provisioning. Preserve executable modes when updating scripts.

Do not replace application files while workers are processing mutations. Stop the affected worker gracefully, deploy, then start and verify it. Do not delete stale lock files until confirming that their owning process and Chromium profile are no longer running.

## Operator access

```sh
gcloud compute ssh "$CLASSROOM_CLOUD_VM" \
  --project="$CLASSROOM_CLOUD_PROJECT" --zone="$CLASSROOM_CLOUD_ZONE" --tunnel-through-iap
```

Operator-only noVNC forwarding, when manual cloud login is needed:

```sh
gcloud compute ssh "$CLASSROOM_CLOUD_VM" \
  --project="$CLASSROOM_CLOUD_PROJECT" --zone="$CLASSROOM_CLOUD_ZONE" --tunnel-through-iap \
  -- -N -L 127.0.0.1:16081:127.0.0.1:6081
```

Open `http://127.0.0.1:16081/vnc.html`. VNC passwords are private files under the relevant tenant home; never put them into URLs, logs, reports, or chat. Google sign-in must be performed by the account owner in that dedicated browser.

### Local sign-in and session transfer (operator pilot)

After installing the reviewed `ops/cloud/{cloud-login.mjs,session-state.mjs,receive-session.mjs,receive-session.sh}` files alongside the existing build, set `CLASSROOM_CLOUD_PROJECT`, `CLASSROOM_CLOUD_ZONE` and `CLASSROOM_CLOUD_VM`, then run on the Mac:

```sh
npm run cloud:login
```

The command checks receiver availability before opening a dedicated Chrome profile at `CLASSROOM_STATE_DIR/cloud-login/profile`. Sign in personally, complete MFA, and press Enter in the terminal. It does not use the ordinary Chrome profile or the local daemon's profile. It sends only secure Google-domain cookies and an account fingerprint through IAP SSH stdin, with no intermediate cookie export file, token in arguments, public import API, or new dependency. These Google cookies grant broader Google-account access, not a Classroom-only OAuth scope; the dedicated cloud worker remains a trusted account-access boundary.

The root-owned receiver requires existing operator SSH and noninteractive sudo access. It serializes transfers, gracefully stops the worker, and runs Chromium as the tenant UID with Chromium sandboxing enabled. The temporary importer does not run inside the worker's systemd sandbox; tenant filesystem permissions and UID firewall rules still apply. It rejects mismatched account bindings, validates a bounded fresh payload, and tests a separate profile through a browser restart, matching identity, and a real course read. It then activates that profile and verifies session and courses again through the restarted worker. Failure restores the previous profile; rollback failure leaves the worker stopped for operator recovery. Existing operation journals and account bindings are preserved. Do not delete locks after an interrupted operation without checking their owners.

Successful transfers retain the previous profile in `state/session-transfer-backup-UUID`; failures retain private candidates in `state/session-transfer-rejected-UUID`. These contain sensitive browser data and count against the tenant quota; cleanup is an explicit operator action. The local dedicated login profile also retains its session. No cookies, account emails, or course titles are printed.

This is an operator-only pilot, not public user onboarding. Google may reject transferred cookies or require another challenge, and the current course adapter cannot verify an account with no visible courses. In those cases the command reports failure and restores the previous profile; direct cloud login remains the fallback. A successful synthetic test does not prove Google session portability or lifetime. Deployment and a real Google transfer require separate verification.

Local checks: `npm run test:cloud-session` and `bash -n ops/cloud/receive-session.sh`.

## Verification and audit

- Live worker regression check (2026-10-24): `/courses` returned `login_required` in 3.1 seconds, `/health` then reported `headless` and zero pending requests, and `/session` confirmed `google_sign_in_page`. This verifies browser startup through the running systemd service, not access to Google courses. `ProcSubset=all` is required because Debian's Chromium launcher reads `/proc/cpuinfo`; `ProcSubset=pid` hid it and caused a false unsupported-CPU dialog and queue timeout. `ProtectProc=invisible` remains enabled.
- Full local suite: 113 passing tests after extracting the shared MCP factory and adding JWT-bound HTTP transport tests. Linux targeted context and MCP integration suite subsequently completed successfully after using `process.execPath` in test harnesses.
- Production dependency audit: zero known advisories at the time of the run; not a guarantee of vulnerability absence.
- `check-isolation.mjs` verifies own health, rejected cross-worker tokens, filesystem access, cross-worker API/VNC/noVNC connections, untrusted Origin and metadata access. Run it as root on the pilot VM.
- `check-browser.mjs prepare|verify` uses the production browser adapter with synthetic data and a separate profile. It checks persistent cookie/localStorage and Chromium PID/network namespaces and seccomp. It does not prove Google session lifetime.
- Lynis 3.0.8 completed. Its security-repository and iptables warnings were reconciled against Debian `.sources` security entries and the live nftables ruleset. Remaining generic suggestions are not a compliance certification.
- Source scan identified missing tenant isolation and unbounded per-worker storage. The deployment adds UID isolation and quotas; journal retention, backup/restore, public authentication, and hostile-tenant isolation remain production work.
- Host audit files: `/var/log/classroom-audit/`. Audit rules monitor changes to app code, SSH, worker configuration and firewall configuration without recording browser secrets.

After each reboot, verify boot ID changed, both workers are active, the state mount and user quotas remain active, nftables and audit rules are loaded, then rerun the isolation and synthetic browser checks. Physical firmware is Google-managed; guest OS updates and Shielded VM settings do not constitute manually flashing hardware firmware.

## Remaining integration boundary

The pilot resource server validates RS256 signature, issuer, audience, expiry, scope and the fixed subject assigned to its worker. Its service runs under that worker UID. A shared router now selects the separately subject-bound gateway for each configured worker. Operator binding is implemented; public signup and automatic worker provisioning are not. Never accept client-selected worker IDs or forward an upstream OAuth token to a browser daemon. Add authenticated file transfer, interactive reauthentication, retention, backup/restore and capacity controls. A quota prevents unlimited growth but does not provide recovery or retention.

Google may revoke sessions or require MFA; persistence cannot guarantee indefinite login. Official Classroom API project-association restrictions remain relevant to attachments and submissions on pre-existing assignments.

The OpenAI help page checked on 2026-10-23 says custom MCP apps are web only. The user specifically uses Work plugins on mobile; this general help article is not proof of the capabilities of that Work rollout. Verify the exact mobile client with a real read before claiming either support or incompatibility:
https://help.openai.com/en/articles/12584461-developer-mode-and-full-mcp-connectors-in-chatgpt

MCP authorization requirements:
https://ts.sdk.modelcontextprotocol.io/v2/serving/authorization


## OAuth pilot operation and known compatibility blocker

- Endpoint: `https://classroom.example.com/mcp`; resource metadata: `/.well-known/oauth-protected-resource/mcp`.
- Issuer: `https://classroom.example.com/auth/realms/classroom`. Caddy publishes a restricted discovery document advertising only `openid classroom`, to avoid clients requesting every built-in realm scope. It does not expose administrative or dynamic-registration routes.
- Keycloak uses the official 26.8.1 image pinned to the reviewed digest in `install-keycloak.sh`; its optimized local image ID is stored in `/etc/classroom/keycloak-image`. Experimental `cimd` and `resource-indicators` features are enabled.
- PostgreSQL lives on the persistent disk with a 6 GiB UID quota. The auth UID has a 256 MiB quota; its network rules deny worker ports and metadata while permitting its database connection. The auth container has a 2 GiB memory limit and no capabilities.
- Access tokens: 5 minutes. SSO idle: 7 days. SSO maximum: 30 days. Refresh rotation enabled; actual refresh/logout flows still need end-to-end validation.
- Public registration is disabled. A non-admin `owner` account is created with a temporary password and must change it on first login. Its immutable subject is bound to the pilot gateway. Bootstrap credentials remain root-only in `/etc/classroom`; replace the temporary administrative bootstrap account with a maintained operator account before production.
- **Confirmed upstream compatibility issue:** Keycloak 26.8.1 rejects OpenAI's extra `token_endpoint_auth_methods_supported` CIMD property. Its CIMD fetching policy is disabled. The exact OpenAI native metadata identifier is pre-registered with PKCE S256 and exact loopback callback paths from its official document.
- The client may generate a new metadata identifier for a new connection. For this private pilot, run `register-work-client.py EXACT_OPENAI_CLIENT_METADATA_URL` as root after observing the actual pending authorization request. It validates the official host/path and exact native callback shape. No wildcard redirects or anonymous DCR are enabled. This manual registration is **not a finished scalable onboarding flow**; resolve the upstream CIMD incompatibility or use another compatible provider before a public launch.
- `check-oauth.py` creates a disposable service client, obtains a real issuer token, checks rejection of that other subject by the live HTTPS gateway, and removes the client. It never prints tokens. This does not prove an owner login or a Classroom read.
- Host firmware is managed by Google. No claim is made that physical firmware was flashed.

Remaining: actual owner login, refresh/logout verification, dedicated Google login, safe real Classroom read, mobile Work invocation, authenticated mobile file handling, backup/restore, account recovery, retention, production capacity and user onboarding. Do not represent this pilot as production-ready or a completed security certification.

Final reboot verification: on 2026-10-23 the boot ID changed, the pilot worker, MCP gateway, Keycloak, PostgreSQL cluster, Caddy, nftables and auditd started automatically. After Keycloak warm-up, the real wrong-subject token check and synthetic browser persistence/sandbox check passed again. Temporary issuer/JWKS outages return 503 rather than invalidating the client token; that branch has a targeted regression check.
