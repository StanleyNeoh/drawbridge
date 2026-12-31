import "../../src/renderer/configure-zod";
import { Orientation, type SerializedDockview } from "dockview";
import { summarizeChat } from "../../src/shared/chat-summary";
import { parseDocumentRevision, parseForestRelativePath, parseUuid, type ChatAttemptV1, type ChatDraft, type ChatRecordV1, type DocumentRevision, type ResourceRecord } from "../../src/shared/forest-contracts";
import { mountForestWorkbench, type ForestPanelFactories } from "../../src/renderer/workbench/forest-workbench";
import type { ForestSession, ForestWorkbenchApi } from "../../src/shared/host-contracts";
import type { ModelFilesAccount, ModelFilesPage } from "../../src/shared/model-files";
import { initializeToasts } from "../../src/renderer/components/fluent/toasts";

initializeToasts({ focusedWindow: () => "", onWindowFocus() {} });

const id = (number: number) => parseUuid(`30000000-0000-4000-8000-${String(number).padStart(12, "0")}`);
const time = "2026-01-01T00:00:00.000Z";
const revision = parseDocumentRevision("sha256:" + "0".repeat(64));

function conversation(topic: "A" | "B", status: "queued" | "completed", answer: string): ChatRecordV1 {
  const base = topic === "A" ? 10 : 20;
  const attempt: ChatAttemptV1 = status === "queued" ? { id: id(base + 3), startedAt: time, status }
    : { id: id(base + 3), startedAt: time, status, finishedAt: time, answer: { id: id(base + 4), revision, createdAt: time, text: answer } };
  return { version: 1, id: id(base), treeId: id(base + 1), label: "Topic " + topic,
    turns: [{ question: { id: id(base + 2), revision, createdAt: time, text: "Question " + topic }, attempt }] };
}

function manualRead<T>(value: T) {
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  return { value, promise, resolve, reject };
}

function forest(name: string, pending: boolean, withReaders: boolean, factories?: Partial<ForestPanelFactories>, withAnchorDraft = false) {
  const session: ForestSession = {
    location: { kind: "local" }, images: [], notes: [], anchors: [], links: {},
    sessionId: crypto.randomUUID(), name, directory: name, warnings: [], availableResourceIds: [], folders: [], otherFiles: [],
    forest: { version: 2, id: id(1), settings: { webSearch: "ask", otherResources: "ask", exclusions: { resourceIds: [], directories: [] },
      model: { provider: "mock", modelId: "mock" } }, resources: [], trees: [] },
    chats: [summarizeChat(conversation("A", pending ? "queued" : "completed", "Initial answer A")),
      summarizeChat(conversation("B", "completed", "Initial answer B"))],
  };
  const snapshots: Array<ReturnType<typeof manualRead<ForestSession>>> = [];
  const progressReads: Array<ReturnType<typeof manualRead<Pick<ForestSession, "sessionId" | "chats">>>> = [];
  const transcripts: Array<ReturnType<typeof manualRead<string>>> = [];
  const pdfReads: Array<ReturnType<typeof manualRead<Uint8Array>>> = [];
  const imageReads: Array<ReturnType<typeof manualRead<Uint8Array>>> = [];
  const markdownReads: Array<ReturnType<typeof manualRead<string>>> = [];
  const markdownWrites: Array<ReturnType<typeof manualRead<DocumentRevision>> & { text: string }> = [];
  const submissions: Array<ReturnType<typeof manualRead<ChatRecordV1>>> = [];
  const anchorPreviews: Array<ReturnType<typeof manualRead<void>>> = [];
  const anchoredSubmissions: string[] = [];
  const submitted = new Map<string, ChatRecordV1>();
  let markdownText = "Initial Markdown";
  let flush: "pending" | "saved" | "failed" | undefined;
  const pdf = { kind: "pdf", resourceId: id(30), relativePath: parseForestRelativePath("Reader.pdf"), revision } as const;
  const markdown: ResourceRecord = { kind: "markdown", resourceId: id(50), relativePath: parseForestRelativePath("Reader.md"), revision };
  const image = { version: 1, kind: "image", id: id(40), storage: "user",
    relativePath: parseForestRelativePath("Preview.png"), revision, mediaType: "image/png" } as const;
  const draftId = "draft/" + id(51);
  const anchorDraft: ChatDraft = { kind: "source", anchor: {
    version: 1, kind: "markdown-text", source: { ...markdown, kind: "markdown" }, revision,
    text: { from: 16, to: 16, quote: "", prefix: "", suffix: "" },
  } };
  if (withAnchorDraft) {
    session.forest.resources.push(markdown);
    session.availableResourceIds.push(markdown.resourceId);
  }
  if (withReaders) {
    session.forest.resources.push(pdf, markdown);
    session.availableResourceIds.push(pdf.resourceId, markdown.resourceId);
    session.images = [image];
    const region = { x: .1, y: .1, width: .4, height: .4 };
    session.anchors = [
      { id: id(31), anchor: { version: 1, kind: "pdf-region", source: pdf, revision, pageIndex: 1, region, screenshotId: id(32) } },
      { id: id(41), anchor: { version: 1, kind: "image-region", source: { ...image, resourceId: image.id }, revision, region, screenshotId: id(42) } },
    ];
  }
  async function submitQuestion(question: string) {
    const saved = conversation("A", "completed", "Answer to " + question);
    saved.id = id(100 + submissions.length);
    saved.label = question;
    saved.turns[0].question.text = question;
    const request = manualRead(saved);
    submissions.push(request);
    const chat = await request.promise;
    submitted.set(chat.id, chat);
    session.chats.push(summarizeChat(chat));
    return { chatId: chat.id, questionId: chat.turns[0].question.id, attemptId: chat.turns[0].attempt.id };
  }
  const methods = {
    async loadLayout() {
      if (!withAnchorDraft) return null;
      const group = "draft-group";
      const dock: SerializedDockview = {
        grid: { width: 1260, height: 800, orientation: Orientation.HORIZONTAL, root: {
          type: "branch", size: 800, data: [{ type: "leaf", size: 1260, data: { id: group, views: [draftId], activeView: draftId } }],
        } },
        panels: { [draftId]: { id: draftId, contentComponent: "forest-entry", title: "Anchored conversation" } },
        activeGroup: group,
      };
      return { version: 2, drafts: { [draftId]: anchorDraft }, dock };
    },
    async saveLayout() {},
    async createEntry(folder, name, kind) {
      if (folder || kind !== "folder") throw new Error("Expected a root folder mutation");
      session.folders.push(name);
    },
    refresh() {
      const read = manualRead(structuredClone(session));
      snapshots.push(read);
      return read.promise;
    },
    readConversationProgress() {
      const read = manualRead({ sessionId: session.sessionId, chats: structuredClone(session.chats) });
      progressReads.push(read);
      return read.promise;
    },
    readChat(id) {
      const saved = submitted.get(id);
      if (saved) return Promise.resolve(saved);
      const topic = id === session.chats[0].id ? "A" : "B";
      const read = manualRead(topic);
      transcripts.push(read);
      return read.promise.then(answer => conversation(topic, "completed", answer));
    },
    previewMarkdownAnchor() {
      const request = manualRead<void>(undefined);
      anchorPreviews.push(request);
      return request.promise;
    },
    sendQuestion({ target, question }) {
      if (target.kind === "source" && target.anchor.kind === "markdown-text") anchoredSubmissions.push(question);
      else if (target.kind !== "standalone") throw new Error("Unexpected Conversation target");
      return submitQuestion(question);
    },
    async readResource(id) {
      if (id === markdown.resourceId) {
        const resource = structuredClone(markdown);
        const read = manualRead(markdownText);
        markdownReads.push(read);
        return { resource, content: await read.promise };
      }
      const read = manualRead<Uint8Array>(new Uint8Array());
      pdfReads.push(read);
      return { resource: pdf, content: await read.promise };
    },
    async readImage() {
      const read = manualRead<Uint8Array>(new Uint8Array());
      imageReads.push(read);
      return { bytes: await read.promise, mediaType: image.mediaType };
    },
    async writeMarkdown(id, expectedRevision, text) {
      if (id !== markdown.resourceId) throw new Error("Unexpected Markdown document");
      const read = manualRead(expectedRevision);
      markdownWrites.push({ ...read, text });
      markdown.revision = await read.promise;
      markdownText = text;
      return markdown.revision;
    },
    async recoverMarkdown() { throw new Error("The fixture recovery write failed."); },
  } satisfies Partial<ForestWorkbenchApi>;
  const host = methods as unknown as ForestWorkbenchApi;
  const element = document.querySelector<HTMLElement>("#fixture")!;
  const mounted = mountForestWorkbench(element, structuredClone(session), host, factories);
  const view = element.firstElementChild!;
  return {
    mounted,
    get detachedText() { return view.textContent; },
    get snapshotCount() { return snapshots.length; },
    get progressCount() { return progressReads.length; },
    get transcriptTopics() { return transcripts.map(read => read.value); },
    get folders() { return session.folders; },
    get pdfReads() { return pdfReads.length; },
    get imageReads() { return imageReads.length; },
    get markdownReads() { return markdownReads.length; },
    get markdownWrites() { return markdownWrites.map(write => ({ text: write.text, expectedRevision: write.value })); },
    get flushStatus() { return flush; },
    get submissions() { return submissions.length; },
    get anchorPreviews() { return anchorPreviews.length; },
    get anchoredSubmissions() { return anchoredSubmissions; },
    releaseAnchorPreview(index: number, stale = false) {
      const request = anchorPreviews[index];
      if (stale) request.reject(new Error("The Markdown document changed."));
      else request.resolve();
    },
    snapshot(index: number, option?: "fail" | "wrong-session") {
      const read = snapshots[index];
      if (option === "fail") { read.reject(new Error("Temporary snapshot failure")); return; }
      if (option === "wrong-session") {
        read.value.sessionId = crypto.randomUUID();
        read.value.folders.push("Other Forest folder");
      }
      read.resolve(read.value);
    },
    progress(index: number, option?: "running" | "title" | "complete" | "fail" | "wrong-session" | "remove-nodes") {
      const read = progressReads[index];
      if (option === "fail") { read.reject(new Error("Temporary progress failure")); return; }
      if (option === "complete") {
        session.chats[0] = summarizeChat(conversation("A", "completed", "Completed answer A"));
        session.folders.push("Published during Attempt");
      }
      if (option === "running") session.chats[0].latestAttempt!.status = "running";
      if (option === "title") session.chats[0].title = session.chats[0].label = "Updated title";
      if (option === "remove-nodes") {
        session.chats = [];
        session.images = [];
        for (const file of session.forest.resources) file.deleted = true;
        session.availableResourceIds = [];
      }
      read.resolve({ sessionId: option === "wrong-session" ? crypto.randomUUID() : session.sessionId,
        chats: structuredClone(session.chats) });
    },
    transcript(index: number, answer: string) { transcripts[index].resolve(answer); },
    failTranscript(index: number) { transcripts[index].reject(new Error("Temporary transcript failure")); },
    submit(index: number) { const request = submissions[index]; request.resolve(request.value); },
    rejectSubmission(index: number) { submissions[index].reject(new Error("Question was not admitted")); },
    pdf(index: number, bytes: string) { pdfReads[index].resolve(Uint8Array.from(atob(bytes), char => char.charCodeAt(0))); },
    image(index: number, width: number) {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = 20;
      canvas.toBlob(async blob => imageReads[index].resolve(new Uint8Array(await blob!.arrayBuffer())), "image/png");
    },
    readMarkdown(index: number, text?: string) { const read = markdownReads[index]; read.resolve(text ?? read.value); },
    writeMarkdown(index: number, revisionDigit?: string) {
      if (revisionDigit) markdownWrites[index].resolve(parseDocumentRevision("sha256:" + revisionDigit.repeat(64)));
      else markdownWrites[index].reject(new Error("The fixture write failed."));
    },
    changeMarkdownOnDisk(text: string, revisionDigit: string) {
      markdownText = text;
      markdown.revision = parseDocumentRevision("sha256:" + revisionDigit.repeat(64));
    },
    flush() {
      flush = "pending";
      void mounted.flush().then(() => { flush = "saved"; }, () => { flush = "failed"; });
    },
  };
}

const forests: Array<ReturnType<typeof forest>> = [];
const fileLists: Array<ReturnType<typeof manualRead<ModelFilesPage>>> = [];
const registrations: Array<{ id: string; documentRefreshes: number; disposals: number }> = [];
async function mount(name: string, pending: boolean, withReaders = false, factories?: Partial<ForestPanelFactories>, withAnchorDraft = false) {
  forests.at(-1)?.mounted.dispose();
  const next = forest(name, pending, withReaders, factories, withAnchorDraft);
  forests.push(next);
  await next.mounted.initialized;
}
const fixture = {
  forests,
  registrations,
  get fileLists() { return fileLists.length; },
  listFile(index: number) {
    fileLists[index].resolve({ files: [{ id: "file-api-fixture", filename: "Fixture attachment.pdf", bytes: 500, createdAt: 0 }] });
  },
  mount,
  mountAnchorDraft() { return mount("Markdown Anchor approval", false, false, undefined, true); },
  mountRegisteredConversation() {
    return mount("Panel registry", false, false, {
      conversation(id) {
        const registration = { id, documentRefreshes: 0, disposals: 0 };
        registrations.push(registration);
        const element = document.createElement("section");
        element.textContent = "Registered Conversation panel";
        return {
          kind: "conversation", element, questionDraft: () => ({ text: "", dirty: false }),
          update() {},
          async jump() { return false; },
          refreshDocument() { registration.documentRefreshes++; },
          dispose() { registration.disposals++; },
        };
      },
    });
  },
};
Object.assign(window, { refreshFixture: fixture, drawbridgePanels: window.drawbridgePanels ?? {
  async confirmDiscard() { return true; },
}, drawbridge: {
  async getModelFilesAccount(): Promise<ModelFilesAccount> {
    return { available: true, provider: "mock", capabilities: ["attachments"], revision: 1 };
  },
  onModelFilesAccountChanged() { return () => {}; },
  onConversationFilesAccountChanged() { return () => {}; },
  listConversationModelFiles() {
    const request = manualRead<ModelFilesPage>({ files: [] });
    fileLists.push(request);
    return request.promise;
  },
} });
