#!/usr/bin/env node
import readline from 'node:readline/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stdin, stdout } from 'node:process';
import { LocalClient, ClientFailure } from './api-client.js';
import { waitForNativeClose } from './login-flow.js';
import { configFromEnv } from './private.js';
import { stageService, launchAction } from './service-install.js';
import { retentionPreview } from './retention.js';
import { runtimeIdentity } from './runtime.js';

const help = `Usage: classroom <command>\n  daemon                     Run foreground REST daemon\n  status                     Show health, session and Classroom/Drive readiness\n  version                    Show this bundle version, build and role\n  cache-preview              List safe expired cache candidates; never deletes\n  login | setup-login [--force|--finish]\n                             Open or finish dedicated Chrome sign-in\n  operation <id>              Show operation status\n  reconcile <id> <key>        Read-only reconcile unknown operation\n  service install|start|stop|uninstall\n  mcp-config                 Print local stdio MCP connection JSON\n  help\n`;
const client = new LocalClient();
const args = process.argv.slice(2);
const show = (value: unknown) => stdout.write(`${JSON.stringify(value, null, 2)}\n`);
const loginWaitMs = 10 * 60 * 1000;
const readiness = (session: { state?: string; accountBound?: boolean }) => ({
  classroom: session.state === 'authenticated' && session.accountBound === true ? 'session_authenticated' : session.state ?? 'unknown',
  drive: 'unverified',
});
const teacherReadiness = async (session: { state?: string; accountBound?: boolean }) => {
  if (session.state !== 'authenticated' || session.accountBound !== true) return readiness(session);
  try {
    const courses = await client.request('GET', '/teacher/courses?refresh=true') as { items?: unknown[] };
    const count = courses.items?.length ?? 0;
    return count > 0
      ? { classroom: 'verified', drive: 'unverified', classroomRead: { count } }
      : { classroom: 'unverified', drive: 'unverified', classroomRead: { count }, classroomReason: 'no_visible_teaching_courses' };
  } catch (error) {
    return { ...readiness(session), classroom: 'unverified', classroomError: error instanceof ClientFailure ? error.code : 'content_check_failed' };
  }
};
const loginHint: Record<string, string> = {
  login_wait_timeout: 'Click Finish sign-in in the dedicated tab. If that tab is gone, rerun login to attach, then use login --finish; never delete locks.',
  native_process_exit_timeout: 'The dedicated Chrome process did not exit. Close only that dedicated window and rerun login; never delete locks.',
  native_login_not_active: 'No live dedicated sign-in window is owned by the daemon; run login --force.',
  invalid_login_finish: 'The Finish link is invalid or already used; rerun login to refresh it.',
  drive_login_required: 'Drive access expired; run login --force and complete Drive sign-in in the dedicated window.',
  login_required: 'Run login --force to open a fresh dedicated Chrome sign-in window.',
  browser_unavailable: 'The dedicated profile is still owned by another Chrome process or could not start. Close only the dedicated sign-in window, then rerun login; never delete profile locks.',
  account_mismatch: 'The signed-in account does not match the bound teacher profile; sign in with the original account only.',
  operation_timeout: 'The operation is still pending. Read the same operation ID; do not start a new mutation.',
};
async function waitOperation(id: string) {
  for (let n = 0; n < 120; n++) {
    const op = await client.request('GET', `/operations/${encodeURIComponent(id)}`) as { stage: string };
    if (['succeeded', 'failed', 'outcome_unknown'].includes(op.stage)) return op;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new ClientFailure('operation_timeout');
}
try {
  if (args[0] === 'mcp-config' && args.length === 1) {
    const config = configFromEnv();
    show({ mcpServers: { 'classroom-local': {
      command: process.execPath,
      args: [join(dirname(fileURLToPath(import.meta.url)), 'mcp.js')],
      env: { CLASSROOM_ROLE: config.role ?? 'student', CLASSROOM_STATE_DIR: config.stateDir, CLASSROOM_PORT: String(config.port) },
    } } });
  }
  else if (args[0] === 'cache-preview' && args.length === 1) show(await retentionPreview(configFromEnv()));
  else if (args[0] === 'version' && args.length === 1) show({ ...await runtimeIdentity(), role: configFromEnv().role });
  else if (args[0] === 'daemon' && args.length === 1) await import('./daemon.js');
  else if (args[0] === 'status' && args.length === 1) {
    const health = await client.request('GET', '/health');
    if (configFromEnv().role === 'teacher') {
      const login = await client.request('GET', '/session/login/wait?waitSeconds=0') as { pending?: boolean; nativeAlive?: boolean; finished?: boolean };
      if (login.pending === true || login.nativeAlive === true || login.finished === true) {
        show({ health, login, readiness: { classroom: 'login_pending', drive: 'unverified' } });
      } else {
        const session = await client.request('GET', '/session') as { state?: string; accountBound?: boolean };
        show({ health, session, readiness: await teacherReadiness(session) });
      }
    } else {
      const session = await client.request('GET', '/session') as { state?: string; accountBound?: boolean };
      show({ health, session, readiness: readiness(session) });
    }
  } else if ((args[0] === 'login' || args[0] === 'setup-login') && (args.length === 1 || (args.length === 2 && ['--force', '--finish'].includes(args[1])))) {
    const config = configFromEnv();
    const teacher = config.role === 'teacher';
    const nativeTeacher = teacher && process.platform === 'darwin';
    const force = args[1] === '--force';
    const finish = args[1] === '--finish';
    if (finish && !nativeTeacher) throw new ClientFailure('unsupported_operation');
    if (!nativeTeacher && !stdin.isTTY) throw new ClientFailure('interactive_terminal_required');
    const reportFailure = (operation: unknown) => {
      const code = (operation as { error?: { code?: string } }).error?.code;
      if (code && loginHint[code]) process.stderr.write(`${loginHint[code]}\n`);
      process.exitCode = 1;
    };
    const completeAndReport = async () => {
      const complete = await client.request('POST', '/session/login/complete', {}, `manual-login-complete-${Date.now()}`) as { operationId: string };
      const completed = await waitOperation(complete.operationId);
      show(completed);
      if (completed.stage !== 'succeeded') { reportFailure(completed); return; }
      const session = (completed as { result?: { state?: string; accountBound?: boolean } }).result ?? {};
      if (nativeTeacher) {
        const current = await teacherReadiness(session);
        const count = (current as { classroomRead?: { count?: number } }).classroomRead?.count;
        stdout.write(`Classroom: ${current.classroom}${session.accountBound ? ' (bound)' : ''}${typeof count === 'number' ? `, visible courses: ${count}` : ''}${'classroomReason' in current ? ` (${current.classroomReason})` : ''}${'classroomError' in current ? ` (${current.classroomError})` : ''}\n`);
        stdout.write('Drive: not verified by this login; if a Drive read reports drive_login_required, run login --force and reconnect.\n');
        if (current.classroom !== 'verified' && !('classroomReason' in current && current.classroomReason === 'no_visible_teaching_courses')) process.exitCode = 1;
      } else {
        stdout.write(`Classroom: ${readiness(session).classroom}${session.accountBound ? ' (bound)' : ''}\n`);
        stdout.write('Drive: not verified by this login; if a Drive read reports drive_login_required, reconnect.\n');
        if (session.state !== 'authenticated' || session.accountBound !== true) process.exitCode = 1;
      }
    };
    let reused = false;
    if (finish) {
      stdout.write('Requesting completion of the existing dedicated teacher sign-in window.\n');
      await client.request('POST', '/session/login/signal-finish', {}, `manual-login-signal-${Date.now()}`);
      await completeAndReport();
    } else {
      if (nativeTeacher && !force) {
        const login = await client.request('GET', '/session/login/wait?waitSeconds=0') as { pending?: boolean; nativeAlive?: boolean; finished?: boolean };
        if (login.nativeAlive !== true && login.pending !== true && login.finished !== true) {
          const session = await client.request('GET', '/session') as { state?: string; accountBound?: boolean };
          if (session.state === 'authenticated' && session.accountBound === true) {
            const current = await teacherReadiness(session);
            if (current.classroom === 'verified') {
              show({ readiness: current });
              stdout.write('Classroom content already verified; Drive is still unverified. Use login --force to open a fresh dedicated Chrome sign-in.\n');
              reused = true;
            }
          }
        }
      }
      if (!reused) {
        const start = await client.request('POST', '/session/login', {}, `manual-login-${Date.now()}`) as { operationId: string };
        const opened = await waitOperation(start.operationId);
        if (opened.stage !== 'succeeded') { show(opened); reportFailure(opened); }
        else {
          stdout.write('Dedicated Chrome opened for human sign-in (Classroom and Drive).\n');
          if (nativeTeacher) {
            stdout.write('A "Finish teacher sign-in" tab is open. After completing sign-in and MFA, click Finish sign-in there; no terminal Enter is needed.\n');
            stdout.write('Waiting up to 10 minutes. Ctrl+C stops waiting; the dedicated window stays open and rerunning login resumes. If the Finish tab is gone, run login --finish.\n');
            if (!await waitForNativeClose(path => client.request('GET', path), loginWaitMs)) throw new ClientFailure('login_wait_timeout');
          } else {
            stdout.write('Complete sign-in and MFA in the dedicated Chrome window, then press Enter.\n');
            const prompt = readline.createInterface({ input: stdin, output: stdout });
            try { await prompt.question('Press Enter to close dedicated Chrome and verify session: '); } finally { prompt.close(); }
          }
          await completeAndReport();
        }
      }
    }
  } else if (args[0] === 'operation' && args.length === 2) show(await client.request('GET', `/operations/${encodeURIComponent(args[1])}`));
  else if (args[0] === 'reconcile' && args.length === 3) show(await client.request('POST', `/operations/${encodeURIComponent(args[1])}/reconcile`, {}, args[2]));
  else if (args[0] === 'service' && args.length === 2 && ['install', 'start', 'stop', 'uninstall'].includes(args[1])) {
    if (process.platform !== 'darwin') throw new ClientFailure('macos_required');
    const config = configFromEnv();
    if (args[1] === 'install') { await stageService(config, dirname(dirname(fileURLToPath(import.meta.url)))); stdout.write('Service files and LaunchAgent plist prepared; run service start to load it.\n'); }
    else { await launchAction(args[1] as 'start' | 'stop' | 'uninstall', config); stdout.write(`Service ${args[1]} complete.\n`); }
  } else if (args[0] === 'help' || args.length === 0) stdout.write(help);
  else { process.stderr.write(help); process.exitCode = 2; }
} catch (error) {
  const code = error instanceof ClientFailure ? error.code : 'command_failed';
  process.stderr.write(`${code}\n`);
  if (loginHint[code]) process.stderr.write(`${loginHint[code]}\n`);
  process.exitCode = 1;
}
