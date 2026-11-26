import type { CDPSession, Download, Page } from 'playwright';
import { readFile, stat } from 'node:fs/promises';
import type { DownloadData } from './contracts.js';
import { FileFailure } from './files.js';
import { downloadSource, type DownloadFormat } from './attachment-source.js';

export async function driveDownload(viewer: Page, sourceUrl: string, beforeDownload: () => Promise<void>, format: DownloadFormat = 'original'): Promise<DownloadData> {
  let guard: CDPSession | undefined;
  let pending: Download | undefined;
  try {
    const source = downloadSource(sourceUrl, format);
    // Playwright routes skip HTTP redirect hops; CDP pauses each hop before it reaches the network.
    guard = await viewer.context().newCDPSession(viewer);
    const { frameTree } = await guard.send('Page.getFrameTree');
    let rejectNavigation!: (reason: Error) => void;
    const blocked = new Promise<never>((_, reject) => { rejectNavigation = reject; });
    const session = guard;
    guard.on('Fetch.requestPaused', event => {
      void (async () => {
        let rejected: string | undefined;
        if (event.frameId === frameTree.frame.id) {
          const url = new URL(event.request.url);
          if (url.hostname === 'accounts.google.com') rejected = 'drive_login_required';
          else if (url.protocol !== 'https:' || url.username || url.password || url.port || !['drive.google.com', 'drive.usercontent.google.com', ...(source.direct ? ['docs.google.com'] : [])].includes(url.hostname) && !url.hostname.endsWith('.googleusercontent.com')) rejected = 'access_denied';
        }
        if (rejected) {
          await session.send('Fetch.failRequest', { requestId: event.requestId, errorReason: 'BlockedByClient' });
          rejectNavigation(new FileFailure(rejected));
        } else await session.send('Fetch.continueRequest', { requestId: event.requestId });
      })().catch(() => {});
    });
    await guard.send('Fetch.enable', { patterns: [{ resourceType: 'Document', requestStage: 'Request' }] });
    const download = async (): Promise<DownloadData> => {
      let action: () => Promise<unknown>;
      if (source.direct) {
        action = () => viewer.goto(source.url, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(error => {
          // Chrome aborts document navigation when the response becomes a download.
          if (!/net::ERR_ABORTED|Download is starting/.test(String(error))) throw error;
        });
      } else {
        await viewer.goto(source.url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        const button = viewer.getByRole('button', { name: /^(Download|Скачать|Завантажити)$/ });
        await button.waitFor({ timeout: 15_000 });
        action = () => button.click({ timeout: 10_000 });
      }
      await beforeDownload();
      const [download] = await Promise.all([viewer.waitForEvent('download', { timeout: 30_000 }), action()]);
      pending = download;
      let timer: NodeJS.Timeout | undefined;
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          void download.cancel().catch(() => {});
          reject(new FileFailure('download_timeout'));
        }, 120_000);
        timer.unref?.();
      });
      try {
        const failure = await Promise.race([download.failure(), deadline]);
        if (failure) throw new FileFailure('download_failed');
        const path = await download.path(); if (!path) throw new FileFailure('download_failed');
        const size = (await stat(path)).size;
        if (size < 1 || size > 100 * 1024 * 1024) throw new FileFailure('invalid_download_size');
        return { bytes: await readFile(path), contentType: null, status: null, browserDownloadCompleted: true, filename: download.suggestedFilename() };
      } finally {
        pending = undefined;
        clearTimeout(timer);
        void download.delete().catch(() => {});
      }
    };
    const work = download();
    // blocked can win the race; a later download failure must not become an unhandled rejection.
    void work.catch(() => {});
    return await Promise.race([work, blocked]);
  } finally {
    if (pending) void pending.cancel().catch(() => {});
    await guard?.detach().catch(() => {}); await viewer.close();
  }
}
