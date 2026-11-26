# Retained cloud inventory and reversible retirement proposal

Observed 2026-10-29 using read-only GCP commands and an existing SSH identity with an already trusted host key. No key provisioning, metadata change, deployment, session revocation, shutdown or deletion was performed. No cookies, token values, account identifiers or educational text were read into this report.

[Redacted structured receipt](benchmarks/cloud-inventory-2026-10-29.json) retains asset counts, roles and status without IAM member identities or account names.

## Observed inventory

The identifiers in this table are synthetic placeholders; the retained deployment is private and is not named in this public candidate. Counts, status, dates and role classes are preserved from the read-only observation.

| Asset | Current observation |
| --- | --- |
| VM | `example-classroom-vm`, project `example-classroom-project`, zone `example-zone`, `RUNNING`, machine type `e2-standard-2` |
| Disks | VM disk 30 GiB and retained state disk 20 GiB, both `READY` |
| Compute snapshots | None listed in the project; this does not establish absence of other backup systems |
| Tenant state | Two tenant directories; one browser profile directory; one session-transfer backup directory; zero rejected-transfer directories in the inspected state roots |
| Journal | Eleven operation-record files observed; contents and mutation outcomes were not enumerated for this inventory |
| Application recovery | Three directories under `/opt/classroom/releases` |
| Authentication state | Keycloak state and authentication database directories are present |
| Service accounts | Two enabled accounts; policies readable; one retains a workload-identity-user binding with one member |
| Workload identity | One pool listed |
| Project IAM | Existing custom deployment-read role binding, Compute service-agent bindings and the project owner binding remain |

The presence of a profile, backup or auth database proves retained sensitive state, not valid Google sessions, a tested backup, current account access or a working teacher service. Local source cloud guards and removal of CI deployment have not stopped or secured this running VM. This inventory is a timestamped observation; refresh it before any retirement action.

Reproduce GCP inventory with `gcloud compute instances describe`, `compute disks list`, `compute snapshots list`, `projects get-iam-policy`, `iam service-accounts list/get-iam-policy` and `iam workload-identity-pools list`, all explicitly scoped to the project/zone above. Avoid printing IAM member identities or secret metadata values. The VM inspection counted only the known tenant state directories, operation filenames, release directories and auth-directory presence; it did not export profiles, cookies or journal contents. SSH used only an existing key and trusted host entry; there was no automatic metadata/key provisioning.

## Proposed reversible sequence

This is a reviewable proposal, **not authorization to execute it**. Current restrictions prohibit cloud mutations.

1. Before touching cloud access, pass the independent local student and teacher read-only pilot. Record their current build/role/account acceptance without sharing source content. The teacher installation does not yet exist; the installed student's last course read failed. Cloud retirement must not be mislabeled a successful local migration.
2. Establish the named owner of both tenant states and resolve any unknown journal outcomes read-only. Choose a retention period and recovery owner; proposed default is 30 days after successful local acceptance, pending the user's decision. Do not infer that an old operation failed or repeat it.
3. Under separately authorized operational scope, create and verify an encrypted recovery set for application releases, required tenant originals/journals and auth database/configuration. Keep account/session secrets out of ordinary source archives and logs. The zero-snapshot observation means a verified recovery copy is still needed; a backup directory alone is insufficient.
4. Record rollback commands and the exact retained disk IDs, ingress/service settings and IAM bindings. Stop new cloud onboarding/traffic and stop the VM while retaining its disks/recovery set. These are cloud state changes and require explicit authority. Do not claim that disabling source entrypoints or CI deploy already does this.
5. Revoke cloud Google sessions/OAuth grants and the service's login/refresh access deliberately, with the owning users involved. Revocation can remove a recovery path and is not automatically reversible. Do not revoke local independent sessions, the project owner, or unrelated service-agent access.
6. Remove only the specifically inventoried CI workload-identity deployment binding/provider and obsolete cloud service permissions after proving they are no longer needed. Recheck policy membership immediately before the change; never remove whole-project ownership or shared infrastructure bindings as cleanup.
7. During the approved retention period, keep the stopped VM's recovery artifacts protected. Reopening requires explicit scope, restoring the intended service settings and a fresh harmless account/course read; profile presence is not authentication proof.
8. At retention expiry, present an exact deletion list for VM/disks, tenant profile/transfer backups, auth state, retained releases, snapshots/recovery copies and unused IAM resources. Delete only after explicit target approval. Record verified deletion/revocation separately from a prepared proposal.

## Status

Read-only inventory and the retirement proposal are complete. The infrastructure remains retained and running; no shutdown or security-state change is claimed. Retention duration, backup/restore validation, tenant-owner decisions, revocation and final disposal remain intentionally unexecuted operational actions under the user's no-deployment/no-mutation restriction.
