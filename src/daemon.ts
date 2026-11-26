import { BrowserAdapter } from './browser.js';
import { JournalCorrupt } from './journal.js';
import { configFromEnv } from './private.js';
import { startService } from './service.js';

process.umask(0o077);
try {
  const config = configFromEnv();
  const service = await startService(new BrowserAdapter(config), config);
  process.stderr.write(`classroom daemon listening on 127.0.0.1:${config.port}\n`);
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    try { await service.close(); process.exitCode = 0; }
    catch { process.stderr.write('daemon_shutdown_failed; inspect owner before lock recovery\n'); process.exitCode = 1; }
  };
  process.on('SIGTERM', () => { void stop(); });
  process.on('SIGINT', () => { void stop(); });
} catch (error) {
  const code = error instanceof JournalCorrupt ? 'journal_corrupt' : error instanceof Error && error.message === 'EEXIST' ? 'service_already_running' : 'daemon_start_failed';
  process.stderr.write(`${code}\n`);
  process.exitCode = 1;
}
