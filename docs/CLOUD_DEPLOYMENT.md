# Cloud connections and deployments

Read-only retained inventory and the prepared retirement sequence: [CLOUD_RETIREMENT.md](CLOUD_RETIREMENT.md). No retirement action is implied by this deployment guide.

The active development target is the [two-user local pilot](LOCAL_PILOT.md). Existing cloud infrastructure is retained; switching to local use does not stop the VM, revoke Google sessions, delete backups, or remove deployment IAM access.

## Paused status

This runbook describes retained infrastructure, not the current development path. CI has no deploy job. Remote startup, cloud login transfer and release deployment require the explicit operator override `CLASSROOM_ENABLE_CLOUD=1`. Do not use cloud as a local failure fallback. Restoring hosting requires a separate security and operational review; the override alone does not establish readiness. Existing running services are unaffected until updated or stopped.

## Connection boundary

All configured users connect to the deployment's MCP endpoint, shown here as the reserved example hostname `https://classroom.example.com/mcp`; replace it with the operator's own host. The router validates the issuer, RS256 signature, audience, expiry and `classroom` scope, then looks up the exact immutable subject in a root-owned mapping. Only ports 47331–47333 on loopback are valid destinations. Each destination gateway validates the token again against its own subject and runs under its worker's UID. Unknown users cannot select a worker through an MCP argument, header, path or token claim other than the signed subject.

The router has a dynamic UID and no browser profile, daemon token or access to `/etc/classroom`. systemd copies the non-secret routing map into its runtime directory before startup. Requests have per-subject concurrency/rate limits and upstream time/response-size bounds. Redirects are rejected. One unavailable worker does not reroute its users to another worker.

This remains a capacity-limited, operator-managed pilot: three reserved slots, including any isolation fixture. No extra workers or infrastructure are provisioned by CI. Dedicated Google sign-in, session renewal, mobile behavior and load capacity require independent verification. Shared-kernel UID isolation is not a hostile-tenant isolation guarantee.

## Add a connection

1. Create an enabled user in the private Keycloak administration interface using the existing operator procedure. Do not expose administration publicly. Keep account credentials out of shell arguments and logs.
2. Provision an unused worker slot with `sudo /opt/classroom/app/ops/cloud/provision-tenant.sh TENANT SLOT` after checking capacity and existing slot reservations.
3. Bind the existing Keycloak user to the worker:

   ```sh
   sudo python3 /opt/classroom/app/ops/cloud/bind-user.py TENANT EXISTING_KEYCLOAK_USERNAME
   ```

   Binding refuses to move an existing subject to another worker or assign one worker to another subject. A retry with the same binding is safe. The command restarts the selected gateway and router; existing users should reconnect if a request was interrupted.
4. Complete Google sign-in separately in that worker. Operator transfer from a Mac is `npm run cloud:login -- TENANT`; each tenant has its own dedicated local login profile. This is not end-user SSH access or public onboarding. Existing pre-change `cloud-login/profile` data is retained but no longer selected automatically.
5. Add the common MCP URL to the client and authenticate with that user's Keycloak account. The Keycloak/OpenAI CIMD compatibility workaround remains: previously unknown native metadata URLs need `register-work-client.py EXACT_URL` by an operator. Registration and smoke checks now import only the admin client, without rerunning realm configuration.
6. Verify service health, Google session and a harmless real course read separately. A successful MCP OAuth exchange does not establish Google access.

## GitHub Actions

The repository runs type checks, application tests, cloud-session regressions, binding tests and shell syntax checks. Pushes, pull requests and manual runs only verify. No deployment credentials are requested by CI. Actions remain pinned to commit digests.

GCP Workload Identity Federation accepts only this repository's numeric ID and owner ID, main ref, exact workflow path and `production` environment. The dedicated service account has instance discovery permissions, OS Admin Login on the designated VM and IAP tunnel access on that VM. It has no JSON private key. OS Admin Login intentionally gives deployment root authority on this host; repository main/write access is therefore a production trust boundary.

Each deployment builds and transfers an application-only tarball through IAP. The receiver checks the digest and archive paths/types/size, installs locked production dependencies with scripts disabled, stops active workers gracefully, switches the application symlink, starts services, and checks authenticated worker health plus forged-token and real wrong-subject rejection. Profiles, operation journals, cookies and Keycloak/database state stay on the existing persistent disk. Previous application releases are retained. Failed checks restore the previous application target and ingress configuration; logs still require operator review if rollback itself encounters an OS failure.

The first release converts the existing application directory into a retained release. Deployment does not run disk bootstrap, reprovision tenants or rewrite realm settings. The legacy pilot deployment script refuses execution; use Actions.

## Recovery and limits

Inspect the failed Actions job and `systemctl status classroom-router classroom-mcp@TENANT classroom@TENANT`. Confirm the `/opt/classroom/app` symlink and prior release path reported by the deployment before manual recovery. Never delete Chromium locks or retry an uncertain Classroom write to repair deployment.

Release retention is manual and consumes the boot disk. Browser/session retention, database backup/restore, public onboarding, automatic client registration and measured horizontal scaling are separate work. Deployments briefly interrupt connections; clients reconnect to the same URL.

## Verified deployment — 2026-10-25 (Europe/Kyiv)

A recorded Actions deployment run on 2026-10-25 passed and deployed application revision `b43b3d9e9d42517a4afae59318a665a865344e08`. The VM revision was read back. Router, gateway, worker and Keycloak were active; router/gateway startup was enabled. Public resource discovery returned the common MCP URL; missing and forged tokens returned 401, and a real Keycloak token for an unbound subject returned 403. After the restart, the pilot Google session remained authenticated and bound. A real course read returned 18 records with `complete: false`; this is not a complete course inventory.

CI passed 116 application tests, 7 session-transfer tests and 4 Python tests, plus type and shell checks. An earlier failed router startup exercised application/ingress rollback; its dynamic-UID configuration issue is covered by a regression and a real systemd probe. The runner allows user namespaces only for its installed Chromium through an AppArmor profile. Uploads use a socket-mode IAP tunnel and Cloud SDK 589.0.0; stdio-mode uploads stalled in this runner. Neither server networking nor Chromium sandboxing was disabled.

Fresh owner OAuth login through a client, mobile Work invocation, additional real end users, and capacity under load were not verified. Google access above was checked through the authenticated worker API, separately from the OAuth gateway checks.
