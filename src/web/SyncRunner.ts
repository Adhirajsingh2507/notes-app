/**
 * Runs the sync function one at a time. If it is asked again while running, it runs once more afterwards
 * (a change made mid-sync is picked up) instead of starting a second overlapping sync.
 */
export class SyncRunner<T> {
  private running: Promise<T> | null = null;
  private again = false;
  constructor(private fn: () => Promise<T>, private onDone: (r: T) => void = () => {}) {}

  trigger(): Promise<T> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    const p = (async () => {
      try {
        let r: T;
        do {
          this.again = false;
          r = await this.fn();
          this.onDone(r);
        } while (this.again);
        return r;
      } finally {
        this.running = null;
      }
    })();
    this.running = p;
    return p;
  }
}
