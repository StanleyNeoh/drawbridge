import { expect, test } from "bun:test";
import { JobGroup } from "./job-group";

test("running jobs reserve their ID until execution and cancellation cleanup finish", async () => {
  const group = new JobGroup();
  const execution = Promise.withResolvers<void>();
  const cleanup = Promise.withResolvers<void>();
  let cancellations = 0;
  let signal: AbortSignal | undefined;
  const job = {
    id: "attempt",
    execute(active: AbortSignal) {
      signal = active;
      return execution.promise;
    },
    onCancel() {
      cancellations++;
      return cleanup.promise;
    },
  };
  const done = group.start(job);
  await Promise.resolve();
  const canceled = group.cancel(job.id);
  const drained = group.cancelAll();
  execution.resolve();
  await Promise.resolve();
  expect(signal?.aborted).toBe(true);
  expect(group.activeCount).toBe(1);
  expect(() => group.start(job)).toThrow("already running");
  expect(cancellations).toBe(1);
  cleanup.resolve();
  await Promise.all([done, canceled, drained]);
  expect(group.activeCount).toBe(0);
  await group.start(job);
});

test("execution and cancellation failures release the job ID after the group drains", async () => {
  const group = new JobGroup();
  const resume = Promise.withResolvers<void>();
  const executionError = new Error("Execution failed");
  const cleanupError = new Error("Cancellation cleanup failed");
  const result = group.start({
    id: "attempt",
    async execute() { await resume.promise; throw executionError; },
    async onCancel() { throw cleanupError; },
  });
  const drained = Promise.allSettled([result, group.cancelAll()]);
  expect(group.has("attempt")).toBe(true);
  resume.resolve();
  expect(await drained).toEqual([
    { status: "rejected", reason: executionError },
    { status: "rejected", reason: cleanupError },
  ]);
  expect(group.has("attempt")).toBe(false);
  await expect(group.start({ id: "attempt", async execute() { return "reused"; } })).resolves.toBe("reused");
});
