/**
 * What the browser keeps between visits, as text by name. What its storage will not take (switched off, or full) is kept
 * here for the visit instead, so whoever asks for it, the flight or the page, gets the same answer either way.
 */
const unsaved = new Map<string, string>();
const listeners = new Set<() => void>();
let changes = 0;

/** What is kept under a name, or null. */
export function kept(key: string): string | null {
  const ours = unsaved.get(key);
  if (ours !== undefined) return ours;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Keeps something. False if the storage would not take it: then it lasts for the visit. */
export function keep(key: string, text: string): boolean {
  let saved = true;
  try {
    window.localStorage.setItem(key, text);
    unsaved.delete(key);
  } catch {
    unsaved.set(key, text);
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
