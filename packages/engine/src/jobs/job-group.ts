export interface Job<T> {
  readonly id: string;
  execute(signal: AbortSignal): Promise<T>;
  canCancel?(): boolean;
  onCancel?(signal: AbortSignal): Promise<void>;
}

export interface JobLifecycle {
  readonly activeCount: number;
  cancelAll(): Promise<void>;
}

class RunningJob<T> {
  readonly result: Promise<T>;
  private readonly controller = new AbortController();
  private cancellation?: Promise<void>;

  constructor(private readonly job: Job<T>, settled: () => void) {
    this.result = Promise.resolve().then(() => job.execute(this.controller.signal)).finally(async () => {
      // A failed cancellation can be retried while execution is settling.
      let cancellation: Promise<void> | undefined;
      do {
        cancellation = this.cancellation;
        if (cancellation) await cancellation.catch(() => {});
      } while (cancellation !== this.cancellation);
      settled();
    });
  }

  async cancel(reason?: unknown): Promise<void> {
    if (this.cancellation) return this.cancellation;
    if (this.job.canCancel?.() === false) return;
    this.cancellation = Promise.resolve().then(() => this.job.onCancel?.(this.controller.signal)).catch(error => {
      this.cancellation = undefined;
      throw error;
    });
    this.controller.abort(reason);
    return this.cancellation;
  }
}

/** Tracks work until it settles, including any cleanup performed by the job. */
export class JobGroup implements JobLifecycle {
  private readonly active = new Map<string, RunningJob<unknown>>();

  get activeCount() { return this.active.size; }
  has(id: string) { return this.active.has(id); }

  start<T>(job: Job<T>): Promise<T> {
    const id = job.id;
    if (this.active.has(id)) throw new Error("A job with this ID is already running.");
    const running = new RunningJob(job, () => this.active.delete(id));
    this.active.set(id, running);
    return running.result;
  }

  async cancel(id: string, reason?: unknown): Promise<void> {
    await this.active.get(id)?.cancel(reason);
  }

  async settled() {
    await Promise.allSettled([...this.active.values()].map(job => job.result));
  }

  async cancelAll(reason?: unknown): Promise<void> {
    const jobs = [...this.active.values()];
    const cancellations = await Promise.allSettled(jobs.map(job => job.cancel(reason)));
    await Promise.allSettled(jobs.map(job => job.result));
    for (const cancellation of cancellations) {
      if (cancellation.status === "rejected") throw cancellation.reason;
    }
  }
}
