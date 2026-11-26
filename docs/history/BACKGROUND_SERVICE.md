# Background daemon, 2026-10-19

> Historical document. For current setup and supported behavior, see the [documentation index](../README.md).

Installed the existing macOS LaunchAgent `local.classroom.daemon` at the user's request. No new daemon, dependency, auto-login flow, or application code was needed.

- Plist: `~/Library/LaunchAgents/local.classroom.daemon.plist`, owner-only permissions, validated with `plutil`.
- Runtime: a copied Node/application/native-helper build under `~/Library/Application Support/ClassroomLocal/service-app-*`, independent of Desktop and the external terminal.
- `RunAtLoad:true` and `KeepAlive:true`; the service is loaded in the current user's GUI domain and configured to launch at user login.
- Preserved the existing account binding, Chrome profile, operation journal, upload root, download directory, and loopback port 47231. The previous foreground daemon was drained and stopped with SIGTERM before starting the service.
- Logs: `~/Library/Application Support/ClassroomLocal/logs/stdout.log` and `stderr.log`, owner-only permissions.

## Verification

- The existing service-staging and safe-uninstall tests passed (2/2).
- `launchctl print` reported `state = running`. The daemon's parent was PID 1 and its terminal was `??`, proving that it was owned by launchd and detached from a terminal.
- The copied runtime's `browser.js` and `contracts.js` hashes matched the current source build, including the empty-panel repair.
- A fresh full assignment read through the installed MCP completed at 2026-10-19 20:16:14 UTC: authenticated access, `not_submitted`, `upload.supported:true`, `submissionDiagnostics.settled:true`.
- A subsequent real `service stop` released both daemon and profile locks; `service start` loaded it again successfully.
- After that restart, the installed MCP returned `state:authenticated`, `accountBound:true`, and health `status:ok` with an empty queue.

## Management

No manual launch is needed during normal use. From the source directory, the existing commands are:

```sh
./node_modules/node/bin/node dist/cli.js service start
./node_modules/node/bin/node dist/cli.js service stop
./node_modules/node/bin/node dist/cli.js status
```

The installed plugin's `run.sh` accepts the same commands, without a build step. To update the copied service after a code change, stop and uninstall its plist, build, then install and start again. Old copied application directories remain for deliberate cleanup.

Actual logout/reboot was not tested. As documented in the README, an unclean crash can leave fail-closed profile/daemon locks; KeepAlive does not bypass those safety locks. Google may also require a new manual sign-in later. No upload or submission was performed.
