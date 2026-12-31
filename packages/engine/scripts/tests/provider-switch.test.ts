import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { setImmediate } from "node:timers/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { modelSettings } from "../../src/host/services/provider";
import { MockModel } from "../../src/providers/mock/protocol/model";

const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (input: string) => Buffer.from(input),
  decryptString: (input: Buffer) => input.toString(),
};

test("switching Providers aborts and drains an old request before admitting new work", async () => {
  const profile = await mkdtemp(join(tmpdir(), "drawbridge-provider-switch-"));
  try {
    let started!: () => void;
    const start = new Promise<void>(resolve => { started = resolve; });
    let release!: () => void;
    const drain = new Promise<void>(resolve => { release = resolve; });
    let signal: AbortSignal | null | undefined;
    const host = modelSettings(profile, new MockModel(0), storage, async (_url, init) => {
      signal = init.signal;
      started();
      await drain;
      return Response.json({ results: [] });
    });
    await host.configure("deepseek-flash", "fixture");
    expect(host.filesAccount().capabilities).toContain("attachments");
    const { revision } = host.filesAccount();
    const pending = host.webResearch().search(revision, { query: "fixture" }, new AbortController().signal);
    const canceled = pending.then(() => undefined, (error: unknown) => error);
    await start;
    const changing = host.configure("mock", "");
    expect(signal?.aborted).toBe(true);
    await expect(host.accountDetails()).rejects.toThrow("Provider is switching");
    expect(host.status().model).toBe("deepseek-flash");
    release();
    await changing;
    expect(await canceled).toEqual(expect.objectContaining({ message: "Provider changed." }));
    expect(host.filesAccount()).toMatchObject({ provider: "mock", available: true });
    expect(host.filesAccount().capabilities).toContain("attachments");
    await expect(host.files.list(revision)).rejects.toThrow("credential changed");
    await host.configure("deepseek-flash", "");
    expect(host.status()).toEqual({ model: "deepseek-flash", configuredProviders: ["deepseek"] });
    await host.configure("deepseek-v4-pro", "");
    expect(host.filesAccount().capabilities).not.toContain("attachments");
    await expect(host.resolveAttachments([{ id: "unused", provider: "deepseek" }])).rejects.toThrow("does not support attachments");
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
});

test("the mock account persists simulated files and provides offline capabilities", async () => {
  const profile = await mkdtemp(join(tmpdir(), "drawbridge-provider-mock-"));
  try {
    const create = () => modelSettings(profile, new MockModel(0), storage, async () => { throw new Error("Unexpected network request"); });
    const host = create();
    const signal = new AbortController().signal;
    const source = join(profile, "sample.md");
    await writeFile(source, "mock source");
    const file = (await host.files.upload(0, { purpose: "user_data" }, async () => source))!;
    const [reference] = await host.resolveAttachments([{ id: file.id, provider: "mock" }]);
    expect(reference).toEqual({ provider: "mock", id: file.id, filename: "sample.md" });
    await host.configure("deepseek-flash", "fixture");
    await expect(host.provider.answer({ messages: [{ role: "user", text: "Read this.", modelFiles: [reference] }], evidence: [] }, signal))
      .rejects.toThrow("different Provider");
    await host.configure("mock", "");
    const reopened = create();
    expect((await reopened.files.list(0)).files).toEqual([file]);
    expect((await reopened.accountDetails()).models[0].id).toBe("mock");
    await reopened.files.read(0, file.id, profile);
    expect(await reopened.media(0, { kind: "ocr" }, signal, { path: source }, profile))
      .toMatchObject({ text: "Simulated text recognized in sample.md." });
    expect(await reopened.media(0, { kind: "transcribe" }, signal, { path: source }))
      .toMatchObject({ text: "Simulated transcript of sample.md." });
    const speech = await reopened.media(0, { kind: "speak", mode: "stream", voice: "stella", text: "Test" }, signal);
    expect(speech.kind === "speak" && new TextDecoder().decode(speech.bytes.slice(0, 4))).toBe("RIFF");
    const [hit] = await reopened.webResearch(profile).search(0, { query: "fixture" }, signal);
    expect(hit.title).toBe("Mock result for fixture");
    expect((await reopened.webResearch().fetch(0, { url: hit.url }, signal)).title).toBe("Mock page");
    await reopened.files.remove(0, file.id);
    await expect(create().resolveAttachments([reference])).rejects.toThrow("unavailable");
    expect((await reopened.history.list(profile)).map(record => record.feature).sort())
      .toEqual(["Provider Store", "Provider media", "Web Research"]);
    expect((await reopened.history.list(profile)).every(record => record.provider === "mock" && record.scope === "forest")).toBe(true);
    expect((await reopened.history.list()).some(record => record.feature === "Provider account" && record.scope === "app")).toBe(true);
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
});

test("changing a credential gates pre-dispatch Conversations until Forest cancellation settles", async () => {
  const profile = await mkdtemp(join(tmpdir(), "drawbridge-credential-drain-"));
  const releaseAdmission = Promise.withResolvers<void>();
  const releaseCancellation = Promise.withResolvers<void>();
  try {
    let requests = 0;
    const host = modelSettings(profile, undefined, storage, async () => {
      requests++;
      throw new Error("The obsolete request reached the Provider.");
    });
    await host.configure("deepseek-flash", "fixture-first");
    const pending = host.startConversation(async () => {
      await releaseAdmission.promise;
      return host.provider.answer({ messages: [{ role: "user", text: "Prepare Context" }], evidence: [] }, new AbortController().signal);
    });
    const rotating = host.configure("deepseek-flash", "fixture-second", () => releaseCancellation.promise);
    expect(host.filesAccount().available).toBe(false);
    releaseAdmission.resolve();
    expect(await pending).toEqual({ status: "canceled" });
    await expect(host.accountDetails()).rejects.toThrow("Provider is switching");
    releaseCancellation.resolve();
    await rotating;
    expect(requests).toBe(0);
    expect(host.filesAccount().available).toBe(true);
  } finally {
    releaseAdmission.resolve();
    releaseCancellation.resolve();
    await rm(profile, { recursive: true, force: true });
  }
});

test("the active Provider routes a registered capability adapter through the normal host", async () => {
  const profile = await mkdtemp(join(tmpdir(), "drawbridge-registered-provider-"));
  try {
    let observedRoot: string | undefined;
    const host = modelSettings(profile, undefined, storage, undefined, undefined, undefined, { mock: {
      id: "mock",
      capabilities: { account: {
        async details(root) {
          observedRoot = root;
          return { available: true, balances: [], models: [{ id: "mock", label: "Registered model", inputs: ["text"] }] };
        },
      } },
    } });
    expect(host.filesAccount().capabilities).toEqual(["account"]);
    expect((await host.accountDetails(profile)).models[0].label).toBe("Registered model");
    expect(observedRoot).toBe(profile);
    await expect(host.files.list(0)).rejects.toThrow("does not support files");
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
});

test("failed Provider teardown keeps admission closed until the old request drains", async () => {
  const profile = await mkdtemp(join(tmpdir(), "drawbridge-failed-teardown-"));
  const release = Promise.withResolvers<void>();
  const teardown = Promise.withResolvers<void>();
  let setups = 0;
  let stops = 0;
  try {
    const host = modelSettings(profile, undefined, storage, undefined, undefined, undefined, { mock: {
      id: "mock",
      setup() { setups++; },
      teardown() {
        if (++stops === 1) { teardown.resolve(); throw new Error("Could not stop Provider"); }
      },
      capabilities: { account: { async details() {
        await release.promise;
        return { available: true, balances: [], models: [] };
      } } },
    } });
    const oldRequest = host.accountDetails();
    const change = host.configure("deepseek-flash", "fixture").catch((error: Error) => error);
    await teardown.promise;
    await setImmediate();
    expect(host.filesAccount().available).toBe(false);
    expect(setups).toBe(1);
    await expect(host.accountDetails()).rejects.toThrow("Provider is switching");
    release.resolve();
    await oldRequest;
    expect(await change).toEqual(new Error("Could not stop Provider"));
    expect(setups).toBe(2);
    expect(stops).toBe(2);
    expect((await host.accountDetails()).available).toBe(true);
  } finally {
    release.resolve();
    await rm(profile, { recursive: true, force: true });
  }
});

test("a failed settings commit tears down the candidate before restoring the previous Provider", async () => {
  const profile = await mkdtemp(join(tmpdir(), "drawbridge-switch-commit-"));
  const events: string[] = [];
  const release = Promise.withResolvers<void>();
  const stopping = Promise.withResolvers<void>();
  try {
    // The profile's parent exists, but settings cannot persist until the profile itself exists.
    const directory = join(profile, "profile");
    const host = modelSettings(directory, undefined, storage, undefined, undefined, undefined, {
      mock: { id: "mock", capabilities: {}, setup() { events.push("start mock"); }, teardown() { events.push("stop mock"); } },
      deepseek: { id: "deepseek", capabilities: {}, setup() { events.push("start deepseek"); },
        async teardown() { events.push("stop deepseek"); stopping.resolve(); await release.promise; } },
    });
    const change = host.configure("deepseek-flash", "fixture").catch((error: Error) => error);
    await Promise.race([stopping.promise, change]);
    expect(events).toEqual(["start mock", "stop mock", "start deepseek", "stop deepseek"]);
    expect(host.filesAccount().available).toBe(false);
    release.resolve();
    expect(await change).toMatchObject({ code: "ENOENT" });
    expect(events.at(-1)).toBe("start mock");
    expect(host.filesAccount()).toMatchObject({ provider: "mock", available: true, revision: 0 });
    await mkdir(directory);
    await host.configure("deepseek-flash", "fixture");
    expect(host.filesAccount()).toMatchObject({ provider: "deepseek", available: true, revision: 1 });
  } finally {
    release.resolve();
    await rm(profile, { recursive: true, force: true });
  }
});

test("a Conversation-only adapter answers through the admitted destination without a writing capability", async () => {
  const profile = await mkdtemp(join(tmpdir(), "drawbridge-conversation-capability-"));
  try {
    const host = modelSettings(profile, undefined, storage, undefined, undefined, undefined, { mock: {
      id: "mock", capabilities: { conversation: {
        async answer() { return { status: "completed", answer: { text: "Conversation reply", citations: [] } }; },
      } },
    } });
    const reply = await host.startConversation(({ provider }) =>
      provider.answer({ messages: [{ role: "user", text: "Question" }], evidence: [] }, new AbortController().signal));
    expect(reply).toMatchObject({ status: "completed", answer: { text: "Conversation reply" } });
    await expect(host.complete({ mode: "window", prefix: "Continue", suffix: "" })).rejects.toThrow("does not support writing");
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
});

test("a partial setup and failed restoration keep admission closed until the next configuration recovers", async () => {
  const profile = await mkdtemp(join(tmpdir(), "drawbridge-restore-provider-"));
  const events: string[] = [];
  let starts = 0;
  let mockResources = 0;
  let candidateResources = 0;
  try {
    const host = modelSettings(profile, undefined, storage, undefined, undefined, undefined, {
      mock: {
        id: "mock", capabilities: { account: { async details() { return { available: true, balances: [], models: [] }; } } },
        setup() {
          events.push("start mock");
          mockResources++;
          if (++starts === 2) throw new Error("Mock restoration failed");
        },
        teardown() { events.push("stop mock"); mockResources--; },
      },
      deepseek: {
        id: "deepseek", capabilities: {},
        setup() { events.push("start deepseek"); candidateResources++; throw new Error("Partial setup"); },
        teardown() { events.push("stop deepseek"); candidateResources--; },
      },
    });
    await expect(host.configure("deepseek-flash", "fixture")).rejects.toThrow("Could not restore the Provider");
    expect(events).toEqual(["start mock", "stop mock", "start deepseek", "stop deepseek", "start mock"]);
    expect(candidateResources).toBe(0);
    expect(host.filesAccount()).toMatchObject({ provider: "mock", available: false, revision: 0 });
    await expect(host.accountDetails()).rejects.toThrow("Provider is unavailable");
    await expect(host.startConversation(async () => {})).rejects.toThrow("Provider is unavailable");
    await host.configure("mock", "");
    expect(events.slice(-2)).toEqual(["stop mock", "start mock"]);
    expect(mockResources).toBe(1);
    expect(host.filesAccount().available).toBe(true);
    expect((await host.accountDetails()).available).toBe(true);
  } finally { await rm(profile, { recursive: true, force: true }); }
});
