// Serialize roster edits and prevent scoring/generation from overtaking a save.
const pending = new Map<number, Promise<void>>();
const baselines = new Map<number, number[]>();
const failedDrafts = new Map<number, number[]>();
const uncertainChanges = new Map<number, Set<number>>();

export function prepareSessionPlayerSave(sessionId: number, desired: number[], baseline = baselines.get(sessionId)) {
  if (!baseline) return undefined;
  const changed = uncertainChanges.get(sessionId) ?? new Set<number>();
  const before = new Set(baseline);
  const after = new Set(desired);
  for (const id of new Set([...before, ...after])) {
    if (before.has(id) !== after.has(id)) changed.add(id);
  }
  uncertainChanges.set(sessionId, changed);
  // A failed response does not prove the server rolled back. Reassert the latest
  // intent for every uncertain player, including an edit subsequently undone.
  for (const id of changed) {
    if (after.has(id)) before.delete(id);
    else before.add(id);
  }
  return [...before];
}

export function setFailedSessionPlayerDraft(sessionId: number, playerIds: number[] | null) {
  if (playerIds) failedDrafts.set(sessionId, [...playerIds]);
  else { failedDrafts.delete(sessionId); uncertainChanges.delete(sessionId); }
}

export function failedSessionPlayerDraft(sessionId: number) {
  return failedDrafts.get(sessionId);
}

export function rememberSessionPlayers(sessionId: number, playerIds: number[]) {
  baselines.set(sessionId, [...playerIds]);
}

export function saveSessionPlayersInOrder(sessionId: number, save: () => Promise<void>) {
  const next = (pending.get(sessionId) ?? Promise.resolve()).catch(() => {}).then(save);
  pending.set(sessionId, next);
  void next.then(() => {
    if (pending.get(sessionId) === next) pending.delete(sessionId);
  }, () => {}); // Retain failures until the user retries.
  return next;
}

export async function waitForSessionPlayerSaves(sessionId: number) {
  while (pending.has(sessionId)) {
    try {
      await pending.get(sessionId);
    } catch {
      throw new Error('Player changes were not saved. Return to Session players (Games or Live › Manage players) and retry saving before continuing.');
    }
  }
}
