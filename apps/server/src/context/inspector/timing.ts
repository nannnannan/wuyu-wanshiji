export class Timings {
  readonly values: Record<string, number> = {};
  readonly #clock: (() => number) | undefined;

  constructor(clock?: () => number) {
    this.#clock = clock;
  }

  start(name: string): () => void {
    const start = this.#clock?.();
    return () => {
      const end = this.#clock?.();
      const elapsed = end === undefined || start === undefined ? 0 : end - start;
      this.values[name] = (this.values[name] ?? 0) + (Number.isFinite(elapsed) ? Math.max(0, elapsed) : 0);
    };
  }

  run<T>(name: string, fn: () => T): T {
    const end = this.start(name);
    try { return fn(); } finally { end(); }
  }
}
