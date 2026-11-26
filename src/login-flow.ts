export async function waitForNativeClose(
  request: (path: string) => Promise<unknown>,
  timeoutMs: number,
  sleep: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms)),
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const waitSeconds = Math.max(1, Math.min(25, Math.ceil((deadline - Date.now()) / 1000)));
    const state = await request(`/session/login/wait?waitSeconds=${waitSeconds}`) as { nativeAlive?: boolean; finished?: boolean };
    if (state.nativeAlive !== true || state.finished === true) return true;
  }
  return false;
}
