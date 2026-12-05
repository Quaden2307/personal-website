/** FNV-1a: turns a string into a 32-bit number. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * A stream of random numbers in [0, 1) that depends only on the seed and the
 * label (mulberry32). Each label gets its own stream, so adding a new use of
 * randomness somewhere does not change the numbers anywhere else.
 */
export function createRng(seed: number, label: string): () => number {
  let state = hash(`${seed}:${label}`);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
