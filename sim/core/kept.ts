/**
 * What the browser keeps between visits, as text by name. What its storage will not take (switched off, or full) is kept
 * here for the visit instead, with what the storage held then, so whoever asks for it, the flight or the page, gets the same answer either way.
 */
const unsaved = new Map<string, { text: string; over: string | null }>();
const listeners = new Set<() => void>();
let changes = 0;

function stored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** How good the run is that a text tells of (a best, or one waiting to be sent), less for better: how long it took, or its points below 0. NaN if it tells of none. */
function costOf(text: string | null): number {
  try {
    const { timeMs, score } = (JSON.parse(text ?? "null") ?? {}) as { timeMs?: unknown; score?: unknown };
    return score === undefined ? Number(timeMs ?? NaN) : -Number(score);
  } catch {
    return NaN;
  }
}

/** What is kept under a name, or null. If another tab has saved there since this one could not, that is newer and holds, but of two runs the better. */
export function kept(key: string): string | null {
  const disk = stored(key);
  const ours = unsaved.get(key);
  if (!ours) return disk;
  if (disk === null || disk === ours.over || costOf(ours.text) < costOf(disk)) return ours.text;
  unsaved.delete(key);
  return disk;
}

/** Keeps something. False if the storage would not take it: then it lasts for the visit. */
export function keep(key: string, text: string): boolean {
  let saved = true;
  try {
    window.localStorage.setItem(key, text);
    unsaved.delete(key);
  } catch {
    unsaved.set(key, { text, over: stored(key) });
    saved = false;
  }
  changes++;
  // Told a moment later: something can be kept while the page is being drawn.
  queueMicrotask(() => listeners.forEach((listener) => listener()));
  return saved;
}

/** For React's useSyncExternalStore: told of everything kept from now on, and how many times something has been. */
export function onKept(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export const keptCount = () => changes;
