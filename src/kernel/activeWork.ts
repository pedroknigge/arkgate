/** Longest delay `setTimeout` accepts; a larger value would fire after 1 ms. */
export const MAX_TIMER_MS = 2_147_483_647;

/** Read at load time: a test that installs fake timers can also replace `nextTick`. */
const { nextTick } = process;

/** The promises that are still running, so that a shutdown can wait for them. */
export class ActiveWork {
  private readonly running = new Set<Promise<void>>();

  /** Returns a separate promise: an error that no caller handles is still unhandled. */
  async track<T>(work: Promise<T>): Promise<T> {
    const entry: Promise<void> = work.then(
      () => void this.running.delete(entry),
      () => void this.running.delete(entry)
    );
    this.running.add(entry);
    return work;
  }

  /** Wait until nothing runs, including work that starts meanwhile, or until `limitMs`. */
  async drain(limitMs: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let expired = false;
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        expired = true;
        resolve();
      }, Math.min(limitMs, MAX_TIMER_MS));
    });
    const idle = async () => {
      do {
        await Promise.all(this.running);
        // A caller that awaited this work can start the next part in the same turn.
        await new Promise<void>((resolve) => nextTick(resolve));
      } while (this.running.size > 0 && !expired);
    };
    try {
      await Promise.race([idle(), limit]);
    } finally {
      clearTimeout(timer);
    }
  }
}
