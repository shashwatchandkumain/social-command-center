const KEEP = 1000;
const ENOUGH = 20;

/** How long the latest answers took. Kept in memory, so it starts over with the server. */
export class Speed {
  private readonly times: number[] = [];
  private next = 0;

  add(ms: number): void {
    this.times[this.next] = ms;
    this.next = (this.next + 1) % KEEP;
  }

  /** 95 of 100 answers were at least this fast. An average would hide the slow ones. */
  p95(): { p95Ms: number; answers: number } | null {
    const sorted = this.times.toSorted((a, b) => a - b);
    if (sorted.length < ENOUGH) return null;
    return { p95Ms: Math.round(sorted[Math.ceil(sorted.length * 0.95) - 1]!), answers: sorted.length };
  }
}
