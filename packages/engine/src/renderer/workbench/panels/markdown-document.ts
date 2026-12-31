import { chatTitle } from "../../../shared/chat-summary";
import type { ForestReference, MarkdownAnchorV1, ResourceRecord } from "../../../shared/forest-contracts";
import { markdownChatLinks } from "../../../research/discovery/conversation-links";
import type { ForestSession, ForestWorkbenchApi } from "../../../shared/host-contracts";
import { mountMarkdown } from "../../markdown";
import type { AnchorJumpOptions } from "../anchor-navigation";
import { pulseRange } from "../evidence-pulse";
import { branchesOfMarkdown, type RecoveryBranch } from "../anchor-recovery";
import { button, element } from "../elements";
import type { ForestPanel } from "../forest-panels";
import type { createMarkdownWrites } from "./markdown-writes";
import type { SourcePanelActions } from "./source-actions";

type MarkdownHost = Pick<ForestWorkbenchApi, "complete" | "cancelProposal" | "readResource" | "writeMarkdown" | "recoverMarkdown" |
  "resolveNodePath" | "resolveMarkdownRedirect">;

interface MarkdownPanelOptions {
  session(): ForestSession;
  openModelCalls(id: string, label: string, source: HTMLElement): void;
  refresh(): Promise<void>;
  isAvailable(id: string): boolean;
  open(id: string): void;
  openParent(owner: HTMLElement, id: string, reference: Partial<ForestReference>): void;
  openRecoveryBranch(owner: HTMLElement, branch: RecoveryBranch): void;
  reanchor(owner: HTMLElement, branch: RecoveryBranch): void;
  report(message: string): void;
  fileActionError(reason: unknown): string;
}

export function createMarkdownDocumentPanel(file: ResourceRecord, host: MarkdownHost, writes: ReturnType<typeof createMarkdownWrites>,
  actions: SourcePanelActions, options: MarkdownPanelOptions) {
  const id = file.resourceId;
  const panel = element("section", "wb-panel wb-markdown-panel");
  panel.textContent = "Loading…";
  let closed = false;
  const lifetime = new AbortController();
  let mounted: ReturnType<typeof mountMarkdown> | undefined;
  const release = Promise.withResolvers<undefined>();

  async function load() {
    await writes.waitFor(id);
    if (closed) return;
    const draft = writes.draft(id);
    const { content, resource, readOnly } = draft ? { content: draft.text, resource: draft.file, readOnly: undefined } : await host.readResource(id);
    if (closed) return;
    if (typeof content !== "string") throw new Error("Markdown unavailable");
    if (readOnly) {
      const notice = element("div", "md-read-only");
      const reason = readOnly === "permissions" ? "This file is read-only."
        : readOnly === "binary" ? "This file may contain binary data. Open it in a text editor that supports its encoding."
        : "Read-only preview using " + readOnly.toUpperCase() + ". Check the text before saving a UTF-8 copy.";
      const message = element("p", "", reason + " The original file will stay unchanged.");
      message.setAttribute("role", "status");
      notice.append(element("h2", "wb-bar-title", resource.relativePath), message);
      if (readOnly !== "binary") {
        const copy = button(readOnly === "permissions" ? "Save editable copy" : "Save UTF-8 copy", async () => {
          copy.disabled = true;
          try {
            const created = await host.recoverMarkdown(id, content);
            await options.refresh();
            if (!closed) options.open(created.resourceId);
          } catch (error) { message.textContent = options.fileActionError(error); }
          finally { copy.disabled = false; }
        });
        const preview = element("pre", "", content);
        preview.tabIndex = 0;
        notice.append(copy, preview);
        panel.replaceChildren(notice);
        // Search can navigate into this preview without mounting an editable document.
        return {
          editor: {
            async jump(anchor: MarkdownAnchorV1, { pulse }: AnchorJumpOptions = {}) {
              const { from, to, quote } = anchor.text;
              const text = preview.firstChild;
              if (closed || !pulse || !text || !quote || anchor.revision !== resource.revision ||
                from < 0 || to > content.length || content.slice(from, to) !== quote) return false;
              const range = preview.ownerDocument.createRange();
              range.setStart(text, from);
              range.setEnd(text, to);
              preview.focus({ preventScroll: true });
              notice.scrollTop += range.getBoundingClientRect().top - notice.getBoundingClientRect().top - notice.clientHeight / 2;
              pulseRange(range);
              return true;
            },
            selectRecovery() { options.report("This Markdown Parent is read-only."); },
          },
          update() {
            const latest = options.session().forest.resources.find(file => file.resourceId === id);
            if (latest && latest.revision !== resource.revision) message.textContent = "This preview has changed on disk. Reopen the document to see the latest version.";
          },
        };
      }
      panel.replaceChildren(notice);
      return;
    }
    let writing = draft && resource.resourceId === id ? { ...resource, relativePath: file.relativePath } : resource;
    let revision = resource.revision;
    let savedText = content;
    let branchSnapshot: ForestSession | undefined;
    let branches: RecoveryBranch[] = [];
    let saving = Promise.resolve();
    let recoveryRefresh = Promise.resolve();
    function activeConversation(id: string) { return options.session().chats.find(chat => chat.id === id); }

    async function markdownAnchor(position: number): Promise<MarkdownAnchorV1> {
      await saving;
      if (writes.draft(id)) throw new Error("Save or reopen the document before annotating it.");
      return { version: 1, kind: "markdown-text", source: { kind: "markdown", resourceId: writing.resourceId,
        relativePath: writing.relativePath }, revision, text: { from: position, to: position, quote: "", prefix: "", suffix: "" } };
    }

    function saveText(text: string) {
      saving = writes.save(id, { file: { ...writing, revision }, text }, async () => {
        try {
          revision = await host.writeMarkdown(writing.resourceId, revision, text);
          savedText = text;
        } catch (writeError) {
          try {
            writing = await host.recoverMarkdown(id, text);
            revision = writing.revision;
            savedText = text;
          } catch (error) {
            options.report("Unsaved Markdown. " + String(error));
            return { file: { ...writing, revision }, text, error: options.fileActionError(writeError) + " Recovery copy: " + options.fileActionError(error) };
          }
          recoveryRefresh = options.refresh().catch(error => options.report(String(error)));
          if (!closed) {
            editor.relocate(writing.relativePath);
            const controls = panel.querySelector(".md-file-actions");
            if (controls && !controls.querySelector(".wb-recovery-link"))
              controls.prepend(button("Open recovered copy", async () => {
                await recoveryRefresh;
                if (!closed) options.open(writing.resourceId);
              }, "wb-recovery-link"));
          }
          options.report(options.fileActionError(writeError) + " Your draft was saved in " + writing.relativePath);
        }
        if (!closed) editor.refreshRecovery();
      });
    }
    const editor = mountMarkdown(panel, {
      signal: lifetime.signal,
      isCurrentRevision: (anchor, text) => revision === anchor.revision && text === savedText && !writes.draft(id),
      recoveryBranches() {
        const session = options.session();
        if (branchSnapshot !== session) {
          branchSnapshot = session;
          branches = branchesOfMarkdown(session, id);
        }
        return branches;
      },
      openRecoveryBranch: branch => options.openRecoveryBranch(panel, branch),
      reanchor: options.reanchor,
      canUseParentAnchor: () => actions.canUseParentAnchor(writing.resourceId),
      async useParentAnchor(position) {
        try {
          const anchor = await markdownAnchor(position);
          if (!closed) await actions.useParentAnchor(anchor);
        } catch (reason) { if (!closed) options.report(options.fileActionError(reason)); }
      },
      async addMarkdown(position) { const anchor = await markdownAnchor(position); if (!closed) await actions.addMarkdown(panel, anchor); },
      async explain(position, question) {
        const anchor = await markdownAnchor(position);
        return actions.explain(panel, anchor, question);
      },
      async externalText() {
        const write = saving;
        await write;
        if (closed) return;
        if (writes.draft(id)) throw new Error("Unsaved changes. Copy your draft and reopen the current file.");
        const current = revision;
        const disk = await host.readResource(writing.resourceId);
        if (closed || disk.resource.revision === current || typeof disk.content !== "string") return;
        if (disk.readOnly) {
          options.report("The document on disk is now read-only. Reopen it to review the current file.");
          return;
        }
        const text = disk.content;
        return { text, accept() {
          if (closed || saving !== write || revision !== current) return false;
          revision = disk.resource.revision;
          savedText = text;
          return true;
        } };
      },
      async followAnchor(path) {
        const node = await host.resolveMarkdownRedirect(path).catch(() => undefined);
        if (closed) return;
        if (node && !options.isAvailable(node.id)) await options.refresh();
        if (closed) return;
        if (node && options.isAvailable(node.id)) options.open(node.id);
        else options.report("Linked conversation unavailable.");
      },
      async openLink(href) {
        if (href.startsWith("drawbridge:chat/")) {
          const id = href.slice("drawbridge:chat/".length);
          if (activeConversation(id)) options.open(id);
          else options.report("Linked conversation unavailable.");
          return;
        }
        const parts = writing.relativePath.split("/").slice(0, -1);
        if (/[:\\?#]/.test(href) || href.startsWith("/")) { options.report("Choose a forest-relative file link."); return; }
        let target;
        try { target = decodeURIComponent(href); } catch { options.report("Invalid file link."); return; }
        if (/[:\\?]/.test(target) || target.startsWith("/")) { options.report("Choose a forest-relative file link."); return; }
        for (const part of target.split("/")) {
          if (part === "..") {
            if (!parts.length) { options.report("File link leaves the forest."); return; }
            parts.pop();
          } else if (part && part !== ".") parts.push(part);
        }
        const relativePath = parts.join("/");
        const metadata = relativePath.toLowerCase().startsWith(".meta/");
        try {
          const node = await host.resolveNodePath(metadata ? relativePath.toLowerCase() : relativePath);
          if (closed) return;
          if (node && !options.isAvailable(node.id)) await options.refresh();
          if (closed) return;
          if (node && options.isAvailable(node.id)) { options.open(node.id); return; }
        } catch { /* The Forest or linked record may no longer be available. */ }
        if (!closed) options.report(metadata ? "Linked Forest Node unavailable." : "Linked file unavailable.");
      },
      async complete(prefix, suffix, signal) {
        const requestId = crypto.randomUUID();
        const cancel = () => { void host.cancelProposal(requestId).catch(() => {}); };
        const active = AbortSignal.any([signal, lifetime.signal]);
        active.addEventListener("abort", cancel, { once: true });
        try { return await host.complete(prefix, suffix, writing.resourceId, requestId); }
        finally { active.removeEventListener("abort", cancel); }
      },
      openModelCalls: () => options.openModelCalls(writing.resourceId, writing.relativePath, panel),
      name: writing.relativePath, content,
      change: saveText,
      async ask(position) {
        await saving;
        if (writes.draft(id)) throw new Error("Save or reopen the document before asking.");
        await recoveryRefresh;
        if (position !== undefined) {
          const anchor = await markdownAnchor(position);
          if (!closed) actions.ask(writing.resourceId, anchor);
        } else if (!closed) actions.ask(writing.resourceId);
      },
    });
    mounted = editor;
    const saveFeedback = element("div", "wb-save-feedback");
    const saveError = element("span");
    saveError.setAttribute("role", "alert");
    const retrySave = button("Retry Save", () => { void writes.retry([id]); });
    saveFeedback.append(saveError, retrySave);
    panel.prepend(saveFeedback);
    const refreshSave = () => {
      const state = writes.state(id);
      saveFeedback.hidden = state?.status !== "failed";
      saveError.textContent = state?.status === "failed" ? "Changes are unsaved. " + state.error : "";
    };
    const unsubscribe = writes.subscribe(refreshSave);
    lifetime.signal.addEventListener("abort", unsubscribe, { once: true });
    refreshSave();
    const parentOfDocument = () => options.session().notes?.find(note => note.id === id && note.relativePath)
      ?? options.session().forest.resources.find(entry => entry.resourceId === id);
    const parentButton = button("", () => {
      const latest = parentOfDocument();
      if (latest) options.openParent(panel, id, latest);
    }, "wb-source-link");
    function refreshParent() {
      const latest = parentOfDocument();
      parentButton.hidden = !latest?.parent && !latest?.anchor;
      parentButton.textContent = latest?.anchor ? "Jump to anchor" : "Open parent";
    }
    const toolbar = panel.querySelector(".md-filebar");
    toolbar?.append(parentButton);
    refreshParent();
    for (const id of markdownChatLinks(content)) {
      const source = activeConversation(id);
      if (source) toolbar?.append(button("Open conversation · " + chatTitle(source), () => options.open(id), "wb-source-link"));
    }
    if (draft) options.report("Unsaved Markdown. Your draft is still in the editor.");
    return { editor, async update() {
      if (closed) return;
      refreshParent();
      const latest = options.session().forest.resources.find(file => file.resourceId === writing.resourceId);
      if (latest && latest.relativePath !== writing.relativePath) {
        writing = { ...writing, relativePath: latest.relativePath };
        editor.relocate(latest.relativePath);
      }
      if (latest && latest.revision !== revision && !writes.draft(id)) await editor.syncExternalText();
      if (!closed) editor.refreshRecovery();
    } };
  }

  const loading = Promise.race([load(), release.promise]);
  void loading.catch(error => { if (!closed) panel.textContent = "Could not open file. " + String(error); });
  return {
    kind: "markdown" as const, element: panel, loading,
    update() { void loading.then(document => document?.update()).catch(() => {}); },
    refreshDocument() { mounted?.refreshDocument(); },
    dispose() { closed = true; lifetime.abort(); release.resolve(undefined); mounted?.dispose(); },
  } satisfies ForestPanel & { kind: "markdown"; loading: typeof loading; update(): void };
}
