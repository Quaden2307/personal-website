export interface FrameSummary {
  /** Frames per second over the window. */
  fps: number;
  averageMs: number;
  /** 95 in 100 frames were at least this fast. */
  p95Ms: number;
  worstMs: number;
  frames: number;
}

/** Remembers the last few hundred frame times. */
export class FrameStats {
  private readonly times: number[] = [];
  private readonly capacity: number;

  constructor(capacity = 300) {
    this.capacity = capacity;
  }

  record(frameSeconds: number): void {
    if (frameSeconds <= 0) return;
    this.times.push(frameSeconds * 1000);
    if (this.times.length > this.capacity) this.times.shift();
  }

  reset(): void {
    this.times.length = 0;
  }

  summary(): FrameSummary {
    const n = this.times.length;
    if (n === 0) return { fps: 0, averageMs: 0, p95Ms: 0, worstMs: 0, frames: 0 };
    const sorted = [...this.times].sort((a, b) => a - b);
    const total = sorted.reduce((sum, ms) => sum + ms, 0);
    const average = total / n;
    return {
      fps: 1000 / average,
      averageMs: average,
      p95Ms: sorted[Math.min(n - 1, Math.floor(n * 0.95))],
      worstMs: sorted[n - 1],
      frames: n,
    };
  }
}
