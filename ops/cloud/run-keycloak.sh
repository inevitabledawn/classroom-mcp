#!/bin/bash
set -euo pipefail
image=$(cat /etc/classroom/keycloak-image)
[[ "$image" =~ ^sha256:[a-f0-9]{64}$ ]] || exit 2
exec podman run --rm --name classroom-keycloak --pull=never \
  --network=host --user "$(id -u classroom-auth):$(id -g classroom-auth)" \
  --cap-drop=ALL --security-opt=no-new-privileges --read-only \
  --memory=2g --memory-swap=2g --cpus=1.5 --pids-limit=256 \
  --tmpfs /tmp:rw,nosuid,nodev,size=128m \
  --env-file /etc/classroom/keycloak.env \
  -v /var/lib/classroom/keycloak:/opt/keycloak/data:rw \
  -v /opt/classroom/app/ops/cloud/keycloak-realm.json:/opt/keycloak/data/import/classroom-realm.json:ro \
  "$image" start --optimized --import-realm
