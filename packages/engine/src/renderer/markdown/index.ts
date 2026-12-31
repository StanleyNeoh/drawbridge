import type { SentQuestion } from "../chat/sent-question";
import { bindShortcuts, shortcutDescription, observeShortcuts, primaryModifier } from "../workbench/shortcuts";
import { BugRegular, ChatRegular, DismissRegular, EditRegular, EyeRegular, SplitVerticalRegular, WandRegular } from "@fluentui/react-icons";
import { createElement } from "react";
import { createMarkdownEditors } from "./editor";
import "./markdown.css";
import type { MarkdownAnchorV1 } from "../../shared/forest-contracts";
import { inlineWriting } from "./inline";
import { markdownAnchorKey, markdownAnchorLinks } from "../../shared/markdown-anchors";
import { anchorTags } from "./passages";
import { resourceHeading } from "../workbench/resource-path";
import { watchPanelDocument } from "../workbench/panel-document";
import { passageActions, type PassageQuestion } from "../workbench/passage-actions";
import type { ContextAction } from "../workbench/context-menu";
import { mountFluentSurface } from "../components/fluent/theme";
import { ReaderAction } from "../reader/reader-chrome";
import { createMarkdownPreview } from "./document-preview";
import { createMarkdownAnchorNavigation } from "./anchor-navigation";
import { mountAnchorRecovery } from "./anchor-recovery";
import type { RecoveryBranch } from "../workbench/anchor-recovery";

interface OpenDocument {
  signal: AbortSignal;
  isCurrentRevision(anchor: MarkdownAnchorV1, text: string): boolean;
  recoveryBranches(): RecoveryBranch[];
  openRecoveryBranch(branch: RecoveryBranch): void;
  reanchor(origin: HTMLElement, branch: RecoveryBranch): void;
  canUseParentAnchor?(): boolean;
  useParentAnchor?(position: number): Promise<void>;
  externalText(): Promise<{ text: string; accept(): boolean } | undefined>;
  openLink(href: string): void;
  followAnchor(path: string): void;
  complete(prefix: string, suffix: string, signal: AbortSignal): Promise<string>;
  openModelCalls(): void;
  name: string;
  content: string;
  change(text: string): void;
  ask(position?: number): Promise<void>;
  addMarkdown(position: number): Promise<void>;
  explain(position: number, question: PassageQuestion): Promise<SentQuestion | false>;
}

export function mountMarkdown(root: HTMLElement, file: OpenDocument) {
  root.innerHTML = `
    <div class="md-workspace">
      <div class="md-filebar">
        <h1></h1>
        <div class="md-file-actions">
          <div id="md-toolbar-host"></div>
        </div>
      </div>
      <div class="md-body">
        <div class="md-panes">
          <div class="md-pane">
            <div class="md-pane-title">Main editor</div>
            <div class="md-editor" id="md-primary"></div>
          </div>
          <div class="md-pane" id="md-secondary-pane" hidden>
            <div class="md-pane-title">Second view</div>
            <div class="md-editor" id="md-secondary"></div>
          </div>
        </div>
      </div>
      <div class="md-recovery-host" id="md-recovery-host" hidden></div>
      <div class="md-status" role="status">
        <span id="md-edit-status"></span>
        <span id="md-preview-status" hidden>Switch to Edit to insert an Anchor Tag at the cursor.</span>
      </div>
    </div>
  `;

  const nodes = new Map(Array.from(root.querySelectorAll<HTMLElement>("[id]"), node => [node.id, node]));
  const get = <T extends HTMLElement = HTMLElement>(id: string) => nodes.get(id)! as T;
  const secondaryPane = get("md-secondary-pane");
  const status = get("md-edit-status");
  const previewStatus = get("md-preview-status");
  let editHint = "Right-click to insert an Anchor or open a Conversation with " + shortcutDescription("markdownTask") + ".";
  status.textContent = editHint;
  const previewHint = previewStatus.textContent;
  const currentStatus = () => preview.article() ? previewStatus : status;
  const title = root.querySelector("h1")!;
  function setTitle(name: string) {
    title.textContent = resourceHeading(name);
    title.title = name;
  }
  setTitle(file.name);
  function ask(position?: number) {
    void file.ask(position).catch(error => { currentStatus().textContent = String(error); });
  }
  let syncing = false;
  let disposed = false;

  const inline = inlineWriting(file.complete, () => !disposed,
    message => { if (!disposed) status.textContent = message; });
  function suggest() {
    const view = editors.current(); view.focus(); void inline.request(view);
  }
  const editors = createMarkdownEditors({
    primaryHost: get("md-primary"),
    secondaryHost: get("md-secondary"),
    doc: file.content,
    decorations: [inline.extension, anchorTags(file.followAnchor, file.openLink)],
    onChange(_changes, doc) {
      if (!syncing) file.change(doc.toString());
      queueMicrotask(refreshRecovery);
    },
    onContextMenu(view, x, y, position) {
      if (!view.state.selection.main.empty) return false;
      const more: ContextAction[] = [{ label: "Edit with Conversation", run: () => ask(position) }];
      if (file.canUseParentAnchor?.() && file.useParentAnchor) {
        more.push({ label: "Use as destination Anchor", run: () => { void file.useParentAnchor!(position); } });
      }
      void passageActions(root, x, y, { label: "Markdown cursor", signal: file.signal, addMarkdown: () => file.addMarkdown(position),
        explain: question => file.explain(position, question), more, restoreFocus: () => editors.focus(view) });
      return true;
    },
  });
  function followLink() {
    const view = editors.current();
    const position = view.state.selection.main.head;
    const anchor = markdownAnchorLinks(view.state.doc.toString()).find(link => position >= link.from && position < link.to);
    if (anchor) {
      if (anchor.href) file.openLink(anchor.href);
      else file.followAnchor(anchor.path);
      return true;
    }
    const line = view.state.doc.lineAt(position);
    for (const match of line.text.matchAll(/\[(?:\\.|[^\]\\])*\]\(([^)\n]+)\)/g)) {
      if (position >= line.from + match.index && position <= line.from + match.index + match[0].length) {
        file.openLink(match[1]);
        return true;
      }
    }
    return false;
  }
  const panes = root.querySelector<HTMLElement>(".md-panes")!;
  const preview = createMarkdownPreview(panes, {
    text: () => editors.current().state.doc.toString(),
    followAnchor: file.followAnchor,
    openLink: file.openLink,
  });
  function togglePreview() {
    if (preview.article()) {
      preview.hide();
      editors.focus();
    } else { preview.show(); preview.article()?.focus({ preventScroll: true }); }
    const inPreview = !!preview.article();
    status.hidden = inPreview;
    previewStatus.hidden = !inPreview;
    previewStatus.textContent = previewHint;
    renderToolbar();
  }
  const releaseShortcuts = bindShortcuts(root, {
    markdownPreview: togglePreview,
    markdownSplit: () => { if (preview.article()) return false; toggleSplit(); },
    markdownSuggest: () => { if (preview.article()) return false; suggest(); },
    markdownTask: () => {
      if (preview.article()) return false;
      const view = editors.current();
      if (!view.state.selection.main.empty) return false;
      ask(view.state.selection.main.head);
      return true;
    },
  });
  const releaseShortcutHints = observeShortcuts(() => {
    const previous = editHint;
    editHint = "Right-click to insert an Anchor or open a Conversation with " + shortcutDescription("markdownTask") + ".";
    if (status.textContent === previous) status.textContent = editHint;
  });
  root.addEventListener("click", event => { if (!preview.article() && primaryModifier(event) && followLink()) event.preventDefault(); });
  root.addEventListener("keydown", event => {
    if (!preview.article() && event.altKey && event.key === "Enter" && followLink()) event.preventDefault();
  });
  function toggleSplit() {
    const split = secondaryPane.hidden === true;
    secondaryPane.hidden = !split;
    editors.setSplit(split);
    renderToolbar();
  }
  const suffix = "-" + crypto.randomUUID();
  for (const node of root.querySelectorAll<HTMLElement>("[id]")) {
    node.classList.add(node.id);
    node.id += suffix;
  }
  for (const attr of ["aria-controls", "aria-labelledby", "aria-describedby", "for"]) {
    for (const node of root.querySelectorAll("[" + attr + "]")) node.setAttribute(attr, node.getAttribute(attr)! + suffix);
  }
  const recovery = mountAnchorRecovery(get("md-recovery-host"), { open: file.openRecoveryBranch, reanchor: file.reanchor });
  function refreshRecovery() {
    if (disposed) return;
    const text = editors.current().state.doc.toString();
    const keys = new Set(markdownAnchorLinks(text).map(link => link.path));
    recovery.update(file.recoveryBranches().filter(({ anchor }) => !anchor || anchor.kind !== "markdown-text" ||
      !keys.has(markdownAnchorKey(anchor) ?? "")));
  }
  refreshRecovery();
  const toolbar = mountFluentSurface(get("md-toolbar-host"), "db-reader-controls");
  function renderToolbar() {
    const inPreview = Boolean(preview.article());
    const split = !secondaryPane.hidden;
    toolbar.render(createElement("div", { className: "db-reader-controls", role: "group", "aria-label": "Markdown actions" },
      createElement(ReaderAction, { label: "Ask about this document", icon: createElement(ChatRegular), onClick: () => ask() }),
      !inPreview && createElement(ReaderAction, {
        label: split ? "Close second view" : "Split editor", shortcut: "markdownSplit", checked: split,
        icon: createElement(split ? DismissRegular : SplitVerticalRegular), onClick: toggleSplit,
      }),
      !inPreview && createElement(ReaderAction, {
        label: "Suggest", shortcut: "markdownSuggest", tooltip: "Suggest a continuation", icon: createElement(WandRegular), onClick: suggest,
      }),
      createElement(ReaderAction, {
        label: "Preview", shortcut: "markdownPreview", tooltip: inPreview ? "Return to editor" : "Preview", checked: inPreview,
        icon: createElement(inPreview ? EditRegular : EyeRegular), onClick: togglePreview,
      }),
      createElement(ReaderAction, { label: "Debug", icon: createElement(BugRegular), onClick: file.openModelCalls }),
    ));
  }
  renderToolbar();
  const ownerEvents = watchPanelDocument(root, owner => {
    toolbar.refresh();
    recovery.refresh();
    for (const view of editors.views()) view.setRoot(owner);
    return () => {};
  });
  async function syncExternalText() {
    if (disposed) return false;
    const view = editors.current();
    const before = view.state.doc;
    const disk = await file.externalText();
    if (disposed || view.state.doc !== before || !disk?.accept()) return false;
    syncing = true;
    try { editors.reload(disk.text); }
    finally { syncing = false; }
    preview.updateText(disk.text);
    return true;
  }
  return {
    refreshDocument: ownerEvents.refresh,
    relocate: setTitle,
    focus() {
      const article = preview.article();
      if (article) article.focus();
      else editors.focus();
    },
    refreshRecovery,
    selectRecovery(id: string) {
      refreshRecovery();
      recovery.select(id);
    },
    syncExternalText,
    jump: createMarkdownAnchorNavigation({
      editor: editors.current,
      syncExternalText,
      closed: () => disposed,
      preview: preview.article,
      closePreview: togglePreview,
      sameRevision: file.isCurrentRevision,
      reportLocation(message) { currentStatus().textContent = message ?? (preview.article() ? previewHint : editHint); },
    }),
    dispose() {
      disposed = true;
      releaseShortcuts();
      releaseShortcutHints();
      ownerEvents.dispose();
      toolbar.dispose();
      recovery.dispose();
      preview.hide();
      for (const view of editors.views()) view.destroy();
    },
  };
}
