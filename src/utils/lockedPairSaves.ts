// Shared across Matchup and Live so navigating cannot overtake an automatic save.
const pendingBySession = new Map<number, Promise<void>>();

export function trackLockedPairSave(sessionId: number, pending: Promise<void>) {
  pendingBySession.set(sessionId, pending);
  void pending.then(() => {
    if (pendingBySession.get(sessionId) === pending) pendingBySession.delete(sessionId);
  }, () => {
    // Keep failures until the editor retries or explicitly discards its changes.
  });
}

export async function waitForLockedPairSave(sessionId: number) {
  let pending = pendingBySession.get(sessionId);
  while (pending) {
    try {
      await pending;
    } catch {
      throw new Error('Locked pair changes were not saved. Retry or discard them on the screen where you edited them before submitting results.');
    }
    pending = pendingBySession.get(sessionId);
  }
}
