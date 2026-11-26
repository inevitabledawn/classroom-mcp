# Cloud Onboarding and Deployment Implementation Plan

> Execution: native, within the user's authorization for implementation, repository publication and deployment.

**Goal:** One authenticated MCP URL for isolated users, with reproducible GitHub deployment.
**Architecture:** Retain per-UID workers and subject-bound gateways. A separate unprivileged router validates JWTs and forwards only to operator-configured gateways; gateways validate again. Registration remains operator-managed while browser login and capacity constraints exist.
**Tech Stack:** Existing Fastify, jose, Keycloak, systemd, GitHub Actions and GCP IAP/OIDC.
**Spec:** User request in this session: improve multi-user authorization/connections and establish repository/Actions deployment.

## Constraints and scope
- Preserve browser state, bindings, journals, current OAuth issuer/resource and local MCP behavior.
- No shared browser profile, new dependencies, public signup, extra VM or unlimited capacity claims.
- Keep all credentials and local evidence out of Git.

## Tasks
- [x] Extend remote server and entrypoint with validated subject routing; test two subjects, wrong tokens, invalid destinations and upstream failure.
- [x] Add operator binding and router service; reuse existing worker provisioning and Keycloak accounts.
- [x] Make cloud login target explicit with per-tenant local profile isolation.
- [x] Add CI and serialized release deployment with health verification and rollback.
- [x] Create private repository, configure OIDC limited to its main deployment workflow, run Actions and verify live service layers.

## Review focus
Unknown subjects fail closed; request data cannot select destinations; tokens never reach arbitrary hosts; failed deployment preserves profiles and previous code; CI has no production authority for pull requests.

## Verification

GitHub Actions run 40134617935 passed verification and deployment for application revision `b43b3d9e9d42517a4afae59318a665a865344e08`: 116 application tests, 7 session-transfer tests, 4 Python checks, TypeScript and shell checks. The VM revision matches. Router, gateway, worker and Keycloak are active; router and gateway are enabled. Public OAuth metadata resolves, missing/forged tokens are rejected, and a real issuer token for an unbound subject is rejected. Post-deployment Google session is authenticated and bound; a course read returned 18 records with `complete: false`.

An earlier router startup failure exercised automatic application/ingress rollback. The fix has a red/green regression test and was separately checked under a real dynamic systemd UID. CI uses a pinned Cloud SDK with a socket-mode IAP tunnel after stdio-mode uploads stalled.

Public signup, automatic Work client registration, additional live end users, fresh owner OAuth/mobile invocation and load capacity remain outside the verified pilot result.
