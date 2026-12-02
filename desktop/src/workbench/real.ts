import { createDockview, type AddPanelPositionOptions, type DockviewApi, type SerializedDockview } from "dockview";
import "dockview/dist/styles/dockview.css";
import "./workbench.css";
import { chatTitle, createConversation, pending, type ForestSession, type ForestWorkbenchApi } from "./conversation";
import { button, element, iconButton } from "./elements";
import type { PanelContent } from "./panels";
import { createReader, type ReaderState, type ReaderMark } from "./reader";
import { anchorKey, chatDetails, showAnnotations } from "./annotations";
import { mountMarkdown } from "../markdown";
import { mountDiscovery } from "../discovery/panel";
import { markdownChatLinks } from "../discovery/service";
import type { ChatParentV1, ChatRecordV1, ChatTextAnchorV1, WholeAnswerAnchorV1, NoteRecordV1, PassageAnchorV1, ResourceRecord } from "../shared/forest-contracts";

export type { ForestSession, ForestWorkbenchApi } from "./conversation";

type Snapshot = { version: 1; explorerOpen: boolean; dock: SerializedDockview; readers?: Record<string, ReaderState>; drafts?: Record<string, ChatParentV1>; unread?:string[] };
const component = "forest-entry";
const newChat = "draft";
const sourceDraft = (id: string) => newChat + "/" + id;

export function mountForestWorkbench(root: HTMLElement, initial: ForestSession, host: ForestWorkbenchApi) {
  let session = initial;
  let dock: DockviewApi;
  let disposed = false;
  let ready = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let saveQueue = Promise.resolve();
  const pendingWrites = new Set<Promise<void>>();
  const unsaved = new Set<string>();
  let refreshQueue = Promise.resolve();
  const conversations = new Map<string, ReturnType<typeof createConversation>>();
  const panelElements = new Map<string,HTMLElement>();
  const sidebarItems = new Map<string, HTMLButtonElement>();
  const readers = new Map<string, ReturnType<typeof createReader>>();
  const documents = new Map<string, Promise<{ editor: ReturnType<typeof mountMarkdown>; revision(): string }>>();
  const readerState = new Map<string, ReaderState>();
  const drafts = new Map<string, ChatParentV1>();
  const unread = new Set<string>();
  const workspace = element("section", "db-workbench");
  workspace.setAttribute("aria-label", "Forest workbench");
  const toolbar = element("header", "wb-toolbar");
  const explorer = element("aside", "wb-explorer");
  explorer.setAttribute("aria-label", "Explorer");
  const tree = element("nav", "wb-tree");
  tree.setAttribute("aria-label", "Research forest");
  explorer.append(tree);
  const viewport = element("div", "wb-dock");
  const body = element("div", "wb-body");
  const status = element("div", "wb-layout-status");
  status.setAttribute("role", "status");
  function report(message: string) {
    status.textContent = [...session.warnings, message].filter(Boolean).join(" ");
    status.hidden = !status.textContent;
  }
  const toggle = iconButton("Explorer", "explorer", () => {
    explorer.hidden = !explorer.hidden;
    toggle.setAttribute("aria-expanded", String(!explorer.hidden));
    persist();
  });
  toggle.setAttribute("aria-expanded", "true");
  const actions = element("div", "wb-actions");
  const right = iconButton("Dock right", "right", () => move("right"));
  const below = iconButton("Dock below", "below", () => move("bottom"));
  const resize = iconButton("Resize active group", "resize", () => report(resize.title));
  resize.title = "Resize active group with arrow keys";
  resize.setAttribute("aria-description", resize.title);
  resize.addEventListener("keydown", event => {
    const group = dock.activeGroup;
    if (!group) return;
    const step = event.shiftKey ? 8 : 32;
    switch (event.key) {
      case "ArrowLeft": group.api.setSize({ width: group.api.width - step }); break;
      case "ArrowRight": group.api.setSize({ width: group.api.width + step }); break;
      case "ArrowUp": group.api.setSize({ height: group.api.height - step }); break;
      case "ArrowDown": group.api.setSize({ height: group.api.height + step }); break;
      default: return;
    }
    event.preventDefault();
    persist();
  });
  actions.append(iconButton("New chat", "new-chat", () => open(newChat)), right, below, resize);
  const annotations = () => showAnnotations(workspace,session,host,jump,note => noteDialog(note.anchor,note),update,open);
  actions.append(iconButton("Notes and highlights","annotations",annotations));
  toolbar.append(toggle, actions);
  mountDiscovery({ toolbar: actions, workspace, host, session: () => session, current: () => dock?.activePanel?.id, open, jump, refresh: update });
  body.append(explorer, viewport);
  workspace.append(toolbar, status, body);
  root.replaceChildren(workspace);
  report("");

  function resource(id: string) { return session.forest.resources.find(entry => entry.resourceId === id); }
  function chat(id: string) { return session.chats.find(entry => entry.id === id); }
  function sourceId(id: string) {
    const draft = drafts.get(id);
    if (draft) return draft.kind === "source" ? draft.anchor.source.resourceId : draft.anchor.chatId;
    if (id.startsWith(newChat + "/")) return id.slice(newChat.length + 1);
    const record = chat(id);
    if (!record) return;
    const parent = record.parent;
    if (parent?.kind === "source") return parent.anchor.source.resourceId;
    if (parent) return;
    const root = session.forest.trees.find(tree => tree.id === record.treeId)?.root;
    return root && root.kind !== "chat" ? root.resourceId : undefined;
  }
  function isConversation(id: string) { return id === newChat || id.startsWith(newChat + "/") || !!chat(id); }
  function valid(id: string) {
    return !!resource(id) || !!chat(id) || drafts.has(id) || id === newChat || (id.startsWith(newChat + "/") && !!resource(sourceId(id)!));
  }
  function openDraft(parent: ChatParentV1) {
    const id = newChat + "/" + crypto.randomUUID();
    drafts.set(id, parent); open(id);
  }
  async function explain(parent:ChatParentV1) {
    if (!host.askTarget) throw new Error("Passage questions are unavailable.");
    const active = dock.activePanel?.id;
    const result = await host.askTarget(parent,"Explain this",{maximumSourceContext:"passage",requestWebSearch:false,resourceIds:[]});
    await update();
    if (dock.activePanel?.id===active) open(result.chatId);
  }
  function jump(anchor: PassageAnchorV1) {
    if (anchor.kind === "chat-text" || anchor.kind === "whole-answer") {
      open(anchor.chatId);
      conversations.get(anchor.chatId)?.jump(anchor);
    } else {
      open(anchor.source.resourceId);
      if (anchor.kind !== "markdown-text") readers.get(anchor.source.resourceId)?.jump(anchor);
      else {
        void documents.get(anchor.source.resourceId)?.then(({ editor, revision }) => editor.jump(anchor.text, revision() === anchor.revision)).catch(error => report(String(error)));
      }
    }
  }
  function noteDialog(anchor: PassageAnchorV1, existing?:NoteRecordV1) {
    const dialog = element("dialog", "wb-note-dialog");
    dialog.setAttribute("aria-label", existing ? "Edit note" : "Add note");
    const form = element("form");
    const title = element("input"); title.placeholder = "Title (optional)"; title.setAttribute("aria-label", "Note title");
    const body = element("textarea"); body.rows = 5; body.required = true; body.placeholder = "Note"; body.setAttribute("aria-label","Note body");
    if (existing) { title.value=existing.title || ""; body.value=existing.body; }
    const save = element("button", "wb-button", "Save note"); save.type = "submit";
    const message = element("p"); message.setAttribute("role","alert");
    form.append(title, body, save, button("Cancel", () => dialog.close()), message);
    dialog.append(form); workspace.append(dialog);
    dialog.addEventListener("close", () => dialog.remove(), {once:true});
    form.addEventListener("submit", async event => {
      event.preventDefault(); if (!body.value.trim() || save.disabled) return;
      save.disabled = true;
      try {
        if (!host.saveNote) throw new Error("Note storage is unavailable.");
        if (existing) {
          if (!host.updateNote) throw new Error("Updating notes is unavailable.");
          await host.updateNote(existing.id,title.value.trim(),body.value);
        } else await host.saveNote(anchor, title.value.trim(), body.value);
        await update(); dialog.close();
      } catch (reason) { message.textContent = String(reason); save.disabled = false; }
    });
    dialog.showModal(); body.focus();
  }
  function title(id: string) {
    const file = resource(id);
    if (file) return file.relativePath.split("/").pop()!;
    const conversation = chat(id);
    return conversation ? chatTitle(conversation) : drafts.get(id)?.kind === "branch" ? "Branch chat" : sourceId(id) ? "Source chat" : "New chat";
  }
  function add(id: string, position?: AddPanelPositionOptions) {
    return dock.addPanel({ id, component, title: title(id), position, minimumWidth: 110, minimumHeight: 80 });
  }
  function open(id: string) {
    if (!ready || disposed || !valid(id)) return;
    let panel = dock.getPanel(id);
    if (!panel) {
      const parent = sourceId(id);
      let source = parent ? dock.getPanel(parent) : undefined;
      if (parent && !source && resource(parent)) source = add(parent);
      const peer = source && chat(source.id) ? source :
        dock.panels.find(other => isConversation(other.id) === isConversation(id) && (!source || source.group !== other.group));
      const position: AddPanelPositionOptions | undefined = peer ? { referencePanel: peer.id }
        : source ? { referencePanel: source.id, direction: viewport.clientWidth < 630 ? "below" : "right" } : undefined;
      panel = add(id, position);
    }
    panel.api.setActive();
    panelElements.get(id)?.focus({preventScroll:true});
  }
  function move(position: "right" | "bottom") {
    const active = dock.activePanel;
    if (!active) return;
    const group = active.group.panels.length > 1 ? active.group : dock.groups.find(group => group !== active.group);
    if (group) active.api.moveTo({ group, position });
  }
  function updateControls() {
    if (!dock) return;
    right.disabled = below.disabled = dock.totalPanels < 2;
    resize.disabled = dock.groups.length < 2;
    for (const [id, item] of sidebarItems) {
      if (dock.activePanel?.id === id) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
      item.toggleAttribute("data-unread",unread.has(id));
      if (unread.has(id)) item.setAttribute("aria-description","Unread answer");
      else item.removeAttribute("aria-description");
    }
  }
  let treeSignature = "";
  function renderTree() {
    const available = new Set(session.availableResourceIds);
    const signature = JSON.stringify([session.forest.resources.map(file => [file.resourceId, file.relativePath]), session.availableResourceIds,
      session.chats.map(entry => [entry.id, chatTitle(entry), entry.bookmarked])]);
    if (signature === treeSignature) return;
    treeSignature = signature;
    const collapsed = new Set(Array.from(tree.querySelectorAll<HTMLDetailsElement>("details:not([open])"), folder => folder.dataset.path));
    const focused = Array.from(sidebarItems).find(([, item]) => item === document.activeElement)?.[0];
    tree.replaceChildren(element("h2", "wb-tree-title", session.name));
    sidebarItems.clear();
    const folders = new Map<string, HTMLElement>([["", tree]]);
    function folder(parent: HTMLElement, key: string, name: string) {
      const node = element("details", "wb-folder");
      node.open = !collapsed.has(key);
      node.dataset.path = key;
      node.append(element("summary", undefined, name));
      parent.append(node);
      return node;
    }
    function item(parent: HTMLElement, id: string, kind: string, badge: string, disabled = false) {
      const label = title(id);
      const control = button(label, () => open(id), "wb-tree-item wb-" + kind);
      control.prepend(element("span", "wb-kind", badge));
      control.setAttribute("aria-label", label);
      control.disabled = disabled;
      control.title = disabled ? label + " (missing)" : resource(id)?.relativePath || label;
      sidebarItems.set(id, control);
      parent.append(control);
    }
    for (const file of session.forest.resources.toSorted((a,b) => a.relativePath.localeCompare(b.relativePath))) {
      let parent = tree as HTMLElement;
      let path = "";
      for (const part of file.relativePath.split("/").slice(0,-1)) {
        path += "/" + part;
        if (!folders.has(path)) folders.set(path, folder(parent, path, part));
        parent = folders.get(path)!;
      }
      item(parent, file.resourceId, file.kind, file.kind === "pdf" ? "PDF" : "MD", !available.has(file.resourceId));
    }
    if (session.chats.length) {
      const chats = folder(tree, ":chats", "Conversations");
      const seen = new Set<string>();
      const children = new Map<string,ChatRecordV1[]>();
      for (const c of session.chats) {
        if (c.parent?.kind === "branch") {
          const id = c.parent.anchor.chatId;
          const entries = children.get(id) ?? []; entries.push(c); children.set(id,entries);
        }
      }
      function append(parent:HTMLElement,entry:ChatRecordV1) {
        if (seen.has(entry.id)) return;
        seen.add(entry.id);
        item(parent,entry.id,"chat",entry.bookmarked ? "★" : "Chat");
        const nested = children.get(entry.id);
        if (!nested?.length) return;
        const branch = folder(parent,":branches/"+entry.id,"Branches ("+nested.length+")");
        for (const child of nested) append(branch,child);
      }
      for (const c of session.chats) if (c.parent?.kind !== "branch") append(chats,c);
      for (const c of session.chats) append(chats,c);
    }
    if (focused) sidebarItems.get(focused)?.focus();
    updateControls();
  }

  function persist() {
    if (!ready || disposed || !viewport.clientWidth || !viewport.clientHeight) return;
    const snapshot: Snapshot = { version: 1, explorerOpen: !explorer.hidden, dock: dock.toJSON(), readers: Object.fromEntries(readerState),
      drafts: Object.fromEntries([...drafts].filter(([id]) => dock.getPanel(id))), unread:[...unread] };
    saveQueue = saveQueue.then(() => host.saveLayout(snapshot)).catch(() => {
      if (!disposed) report("The workbench layout could not be saved.");
    });
  }
  function update() {
    refreshQueue = refreshQueue.catch(() => {}).then(async () => {
      if (disposed) return;
      const next = await host.refresh();
      if (disposed) return;
      const removed = session.chats.filter(c => !next.chats.some(n => n.id===c.id));
      let newUnread = false;
      for (const c of next.chats) {
        const latest = c.turns.at(-1)?.attempt;
        const prior = chat(c.id)?.turns.find(turn=>turn.attempt.id === latest?.id)?.attempt;
        if (latest?.status === "completed" && prior?.status !== "completed" && dock.activePanel?.id !== c.id) {
          unread.add(c.id); newUnread=true; report("Answer ready in " + chatTitle(c) + ".");
        }
      }
      session = next;
      for (const c of removed) { unread.delete(c.id); dock.getPanel(c.id)?.api.close(); }
      renderTree();
      for (const [id, view] of conversations) view.update(chat(id));
      for (const view of readers.values()) view.draw();
      updateChatBadges();
      if (newUnread) persist();
      schedule();
    });
    return refreshQueue;
  }
  function schedule() {
    clearTimeout(timer);
    if (!disposed && session.chats.some(pending)) timer = setTimeout(() => {
      void update().catch(() => { if (!disposed) { report("Could not refresh conversations."); schedule(); } });
    }, 400);
  }
  function makeFile(file: ResourceRecord): PanelContent {

    if (file.kind === "pdf") {
      async function storeCapture(selected: { anchor: PassageAnchorV1; capture?: Blob }) {
        if (selected.anchor.kind === "pdf-region" && selected.capture) {
          if (!host.saveRegion) throw new Error("Image storage is unavailable.");
          await host.saveRegion(selected.anchor.screenshotId, new Uint8Array(await selected.capture.arrayBuffer()));
        }
      }
      const view = createReader({
        file, load: () => host.readResource(file.resourceId), saved: readerState.get(file.resourceId),
        save(state) { readerState.set(file.resourceId, state); persist(); },
        async ask(selected) {
          if (!selected) { open(sourceDraft(file.resourceId)); return; }
          await storeCapture(selected); openDraft({ kind: "source", anchor: selected.anchor });
        },
        async explain(selected) { await storeCapture(selected); await explain({kind:"source",anchor:selected.anchor}); },
        async note(selected) { await storeCapture(selected); noteDialog(selected.anchor); },
        async highlight(selected) {
          if (!host.saveHighlight) throw new Error("Highlight storage is unavailable.");
          await storeCapture(selected); await host.saveHighlight(selected.anchor); await update();
        },
        marks() {
          const entries: ReaderMark[] = [];
          for (const c of session.chats) {
            const anchor = c.parent?.kind === "source" && c.parent.anchor;
            if (anchor && anchor.kind !== "markdown-text" && anchor.source.resourceId === file.resourceId)
              entries.push({ id:c.id, label:chatTitle(c), unread:unread.has(c.id), anchor, open:() => open(c.id) });
          }
          for (const n of session.notes ?? []) {
            const anchor = n.anchor;
            if ((anchor.kind === "pdf-text" || anchor.kind === "pdf-region") && anchor.source.resourceId === file.resourceId)
              entries.push({ id:n.id, label:n.title || n.body, anchor, open:() => noteDialog(anchor,n) });
          }
          for (const h of session.anchors ?? []) {
            const anchor=h.anchor;
            if ((anchor.kind==="pdf-text" || anchor.kind==="pdf-region") && anchor.source.resourceId===file.resourceId)
              entries.push({id:h.id,label:"Highlight",anchor,open:annotations});
          }
          const groups = new Map<string,ReaderMark>();
          for (const entry of entries) {
            const key = anchorKey(entry.anchor);
            const existing=groups.get(key);
            if (existing) { existing.label+=" · "+entry.label; existing.open=annotations; existing.unread ||= entry.unread; }
            else groups.set(key,entry);
          }
          return [...groups.values()];
        },
      });
      readers.set(file.resourceId, view);
      return { element: view.element, dispose() { readers.delete(file.resourceId); view.dispose(); } };
    }
    const panel = element("section", "wb-panel wb-markdown-panel");
    panel.textContent = "Loading…";
    let closed = false;
    let mounted: ReturnType<typeof mountMarkdown> | undefined;
    const loading = host.readResource(file.resourceId).then(({ content, resource }) => {
      if (closed || typeof content !== "string") throw new Error("Markdown unavailable");
      let revision = resource.revision;
      let writing = resource;
      let saving = Promise.resolve();
      let failed = false;
      const editor = mountMarkdown(panel, {
        async externalText() {
          await saving;
          if (failed) throw new Error("Unsaved changes. Copy your draft and reopen the current file.");
          const disk = await host.readResource(writing.resourceId);
          if (disk.resource.revision === revision || typeof disk.content !== "string") return;
          revision = disk.resource.revision;
          return disk.content;
        },
        openLink(href) {
          if (href.startsWith("drawbridge:chat/")) {
            const id = href.slice("drawbridge:chat/".length);
            if (chat(id)) open(id); else report("Linked conversation unavailable.");
            return;
          }
          const parts = resource.relativePath.split("/").slice(0, -1);
          let target;
          try { target = decodeURIComponent(href); } catch { report("Invalid file link."); return; }
          if (/[:\\?#]/.test(target) || target.startsWith("/")) { report("Choose a forest-relative file link."); return; }
          for (const part of target.split("/")) {
            if (part === "..") {
              if (!parts.length) { report("File link leaves the forest."); return; }
              parts.pop();
            } else if (part && part !== ".") parts.push(part);
          }
          const candidate = session.forest.resources.find(entry =>
            entry.relativePath.toLowerCase() === parts.join("/").toLowerCase() && session.availableResourceIds.includes(entry.resourceId));
          if (candidate) open(candidate.resourceId); else report("Linked file unavailable.");
        },
        complete: prefix => host.complete(prefix),
        name: file.relativePath, content,
        change(text) {
          saving = saving.then(async () => {
            try { revision = await host.writeMarkdown(writing.resourceId, revision, text); }
            catch {
              writing = await host.recoverMarkdown(file.resourceId, text);
              revision = writing.revision;
              await update();
              const heading = panel.querySelector("h1");
              if (heading) heading.textContent = writing.relativePath;
              const actions = panel.querySelector(".md-file-actions");
              if (actions && !actions.querySelector(".wb-recovery-link")) actions.prepend(button("Open recovered copy", () => open(writing.resourceId), "wb-recovery-link"));
              report("The file changed on disk. Your draft was saved in " + writing.relativePath);
            }
            unsaved.delete(file.resourceId);
            failed = false;
          }).catch(error => { failed = true; unsaved.add(file.resourceId); report("Unsaved Markdown. " + String(error)); });
          const write = saving;
          pendingWrites.add(write);
          void write.finally(() => pendingWrites.delete(write));
        },
        async ask(text) {
          await saving;
          if (failed) throw new Error("Save or reopen the document before asking.");
          if (text) openDraft({ kind: "source", anchor: { version: 1, kind: "markdown-text",
            source: { kind: "markdown", resourceId: writing.resourceId, relativePath: writing.relativePath }, revision, text } });
          else open(sourceDraft(writing.resourceId));
        },
        async propose(quote, instruction, signal) {
          await saving;
          signal.throwIfAborted();
          if (failed) throw new Error("The file has unsaved changes.");
          const requestId = crypto.randomUUID();
          const cancel = () => { void host.cancelProposal(requestId).catch(error => report(String(error))); };
          signal.addEventListener("abort", cancel, { once: true });
          const answer = await host.proposeMarkdown(writing.resourceId, revision, quote, instruction, requestId)
            .finally(() => signal.removeEventListener("abort", cancel));
          return answer.edits.map((edit, index) => ({ section: "Passage " + (index + 1), from: edit.from, to: edit.to,
            original: edit.before, replacement: edit.replacement, stale: false }));
        },
      });
      mounted = editor;
      for (const id of markdownChatLinks(content)) {
        const source = chat(id);
        if (source) panel.querySelector(".md-filebar")?.append(button("Source chat · " + chatTitle(source), () => open(id), "wb-source-link"));
      }
      return { editor, revision: () => revision };
    });
    void loading.catch(error => { if (!closed) panel.textContent = "Could not open file. " + String(error); });
    documents.set(file.resourceId, loading);
    return { element: panel, dispose() { closed = true; mounted?.dispose(); documents.delete(file.resourceId); } };
  }
  dock = createDockview(viewport, {
    theme: { name: "drawbridge", className: "wb-dock-theme" },
    proportionalLayout: true, disableFloatingGroups: true,
    createWatermarkComponent: () => ({ element: element("p", "wb-empty", "Open a file in Explorer or start a chat."), init() {} }),
    createComponent({ id }) {
      const file = resource(id);
      let content: PanelContent;
      if (file) content = makeFile(file);
      else {
        const parent = sourceId(id);
        const conversation = chat(id);
        const target = drafts.get(id) ?? conversation?.parent;
        const ancestors:ChatRecordV1[] = [];
        let parentChat = target?.kind==="branch" ? chat(target.anchor.chatId) : undefined;
        while (parentChat && !ancestors.includes(parentChat)) {
          ancestors.unshift(parentChat);
          parentChat=parentChat.parent?.kind==="branch" ? chat(parentChat.parent.anchor.chatId) : undefined;
        }
        const view = createConversation({
          chat: conversation, source: parent ? resource(parent) : undefined, open,
          sourceUnavailable: !!parent && !!resource(parent) && !session.availableResourceIds.includes(parent),
          openSource: target ? () => jump(target.anchor) : undefined,
          branch: host.askTarget ? anchor => openDraft({kind:"branch", anchor}) : undefined,
          explain: host.askTarget ? anchor => explain({kind:"branch",anchor}) : undefined,
          note: host.saveNote ? noteDialog : undefined,
          highlight: host.saveHighlight ? async anchor => { await host.saveHighlight!(anchor); await update(); } : undefined,
          ancestors,
          branches: () => session.chats.filter(c=>c.parent?.kind==="branch" && c.parent.anchor.chatId===id).map(chat=>({chat,unread:unread.has(chat.id)})),
          marks: () => [
            ...session.chats.flatMap(c=>c.parent?.kind==="branch" ? [c.parent.anchor] : []),
            ...(session.notes ?? []).map(n=>n.anchor),
            ...(session.anchors ?? []).map(h=>h.anchor),
          ].filter((a): a is ChatTextAnchorV1|WholeAnswerAnchorV1 => (a.kind==="chat-text" || a.kind==="whole-answer") && a.chatId===id),
          details: host.updateChat ? c => chatDetails(workspace,chat(id) ?? c, async(label,bookmarked) => {
            await host.updateChat!(id,label,bookmarked); await update();
          }) : undefined,
          retry: conversation && host.retry ? async (questionId,attemptId) => { await host.retry!(conversation.id,questionId,attemptId); await update(); } : undefined,
          research: {
            api: host, session: () => session, refresh: update,
            tree: () => session.forest.trees.find(t => t.id === conversation?.treeId ||
              (target?.kind === "branch" && t.id === chat(target.anchor.chatId)?.treeId) ||
              (t.root.kind !== "chat" && t.root.resourceId === parent)),
            async openSource(source, chatId, attemptId) {
              if (source.kind === "web") return host.openWebEvidence(chatId, attemptId, source.id);
              const file = resource(source.anchor.source.resourceId);
              if (!file || !session.availableResourceIds.includes(file.resourceId)) throw new Error("Cited source is unavailable.");
              const current = await host.readResource(file.resourceId);
              if (current.resource.revision !== source.anchor.revision) throw new Error("Cited revision is unavailable.");
              jump(source.anchor);
            },
          },
          async ask(question, scope) {
            if (/^\/rasterise(?:\s|$)/i.test(question)) {
              if (!conversation) throw new Error("Start the conversation before creating a cheatsheet.");
              const file = await host.rasterise(conversation.id, question);
              await update(); open(file.resourceId); return;
            }
            const draft = drafts.get(id);
            if (draft && !host.askTarget) throw new Error("Passage questions are unavailable.");
            const result = draft ? await host.askTarget!(draft,question,scope) : await host.ask(parent ?? null, question, conversation?.id,scope);
            await update();
            if (!disposed && !conversation) {
              const previouslyActive = dock.activePanel;
              const previouslyFocused = document.activeElement;
              const show = previouslyActive?.id === id;
              if (show) open(result.chatId);
              dock.getPanel(id)?.api.close();
              if (show) open(result.chatId);
              else if (previouslyActive && dock.getPanel(previouslyActive.id)) {
                previouslyActive.api.setActive();
                if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected)
                  previouslyFocused.focus({preventScroll:true});
              }
              drafts.delete(id);
            }
          },
          async cancel(attemptId) { await host.cancel(attemptId); await update(); },
        });
        conversations.set(id, view);
        content = view;
      }
      content.element.tabIndex = -1;
      panelElements.set(id,content.element);
      return { element: content.element, init() {}, focus() { content.element.focus({ preventScroll: true }); },
        dispose() { panelElements.delete(id); conversations.delete(id); content.dispose?.(); } };
    },
  });
  function resizeDock() {
    if (!disposed && viewport.clientWidth && viewport.clientHeight)
      dock.layout(viewport.clientWidth, viewport.clientHeight);
  }
  const resizeObserver = new ResizeObserver(resizeDock);
  resizeObserver.observe(viewport);
  window.addEventListener("resize", resizeDock);
  renderTree();
  const layoutListener = dock.onDidLayoutChange(() => { updateControls(); persist(); });
  function updateChatBadges() {
    for (const panel of dock.panels) {
      if (chat(panel.id)) {
        const text = (unread.has(panel.id) ? "● " : "") + title(panel.id);
        if (panel.title!==text) panel.api.setTitle(text);
      }
    }
    updateControls();
  }
  const activeListener = dock.onDidActivePanelChange(() => {
    if (dock.activePanel && unread.delete(dock.activePanel.id)) {
      for (const view of readers.values()) view.draw();
      for (const [id,view] of conversations) view.update(chat(id));
      persist();
    }
    updateChatBadges();
  });
  async function restore() {
    let saved: unknown;
    try {
      saved = await host.loadLayout();
      if (disposed) return;
      if (saved != null) {
        const layout = saved as Snapshot;
        if (Array.isArray(layout.unread)) for(const id of layout.unread) if(chat(id)) unread.add(id);
        for (const [id,state] of Object.entries(layout.readers ?? {})) if (resource(id)) readerState.set(id,state);
        for (const [id,parent] of Object.entries(layout.drafts ?? {})) {
          if (id.startsWith(newChat + "/") && parent?.anchor && (parent.kind === "branch" || parent.kind === "source")) drafts.set(id,parent);
        }
        if (layout.version !== 1 || typeof layout.explorerOpen !== "boolean" || !layout.dock?.grid || !layout.dock.panels ||
          layout.dock.floatingGroups?.length || layout.dock.popoutGroups?.length || layout.dock.edgeGroups ||
          Object.entries(layout.dock.panels).some(([id,panel]) => !valid(id) || panel?.id !== id || panel.contentComponent !== component)) {
          throw new Error("Invalid forest layout");
        }
        explorer.hidden = !layout.explorerOpen;
        toggle.setAttribute("aria-expanded", String(layout.explorerOpen));
        dock.fromJSON(layout.dock);
        ready = true;
      }
    } catch {
      if (disposed) return;
      dock.clear();
      explorer.hidden = false;
      toggle.setAttribute("aria-expanded", "true");
      report("Could not restore the saved layout. Opened the default layout.");
    }
    if (!ready) {
      ready = true;
      const first = session.availableResourceIds.find(id => !!resource(id));
      if (first) {
        open(first);
        const linked = session.chats.find(c => sourceId(c.id) === first);
        if (linked) { open(linked.id); dock.getPanel(first)?.api.setActive(); }
      }
    }
    updateControls();
    schedule();
  }
  void restore();
  return { async flush() {
    await Promise.all(pendingWrites);
    if (unsaved.size) throw new Error("Markdown could not be saved. Keep a copy of your draft before closing.");
    await saveQueue;
  }, dispose() {
    if (disposed) return;
    persist();
    disposed = true;
    clearTimeout(timer);
    resizeObserver.disconnect(); window.removeEventListener("resize",resizeDock);
    layoutListener.dispose(); activeListener.dispose(); dock.dispose(); workspace.remove();
  } };
}

