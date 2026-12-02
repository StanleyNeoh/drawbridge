import { parseForestRelativePath, type EvidenceHistory, type EvidenceSource, type ForestSettings, type ResearchDecision, type ResearchPrompt, type ResearchScope, type TreeRecordV1 } from "../shared/forest-contracts";
import { button, element } from "../workbench/elements";
import type { ForestSession, ForestWorkbenchApi } from "../workbench/conversation";
import { eligible, policy } from "./research";
import "./controls.css";

export interface ResearchControls {
  sourcePath?(): string | undefined;
  session(): ForestSession;
  tree(): TreeRecordV1 | undefined;
  api: Pick<ForestWorkbenchApi, "researchSettings" | "decide" | "openWebEvidence">;
  refresh(): Promise<unknown>;
  openSource(source: EvidenceSource, chat: string, attempt: string): Promise<void>;
}

function label(name: string, control: HTMLElement) {
  const label = element("label"); label.append(control, document.createTextNode(" " + name)); return label;
}
function select(name: string, values: string[], initial: string) {
  const field = element("select"); field.setAttribute("aria-label", name);
  for (const value of values) field.add(new Option(value, value));
  field.value = initial;
  return field;
}

export function scopeControls(research: ResearchControls, report: (reason: unknown) => void) {
  const details = element("details", "wb-research wb-scope");
  const summary = element("summary", undefined, "Research scope");
  const scope = select("Source context", ["passage", "paragraph", "section", "resource"], "paragraph");
  const web = element("input"); web.type = "checkbox";
  const sourceName = element("span","wb-scope-source");
  const sourceField = element("label", "wb-scope-field", "Source context");
  sourceField.append(scope);
  const sourceGroup = element("section","wb-scope-section");
  sourceGroup.append(sourceName,sourceField);
  const resources = element("div","wb-scope-files");
  const other = element("section","wb-scope-section");
  other.append(element("strong",undefined,"Additional files"),resources);
  const webGroup = element("section","wb-scope-section");
  webGroup.append(label("Search the web (Wikipedia)", web),
    button("Search permissions", () => settingsDialog(research, rebuild, report)));
  const body = element("div","wb-scope-body");
  body.append(sourceGroup,other,webGroup);
  const selections = new Set<ResearchScope["resourceIds"][number]>();
  function rebuild() {
    const { forest, availableResourceIds } = research.session();
    const tree = research.tree();
    const rules = policy(forest.settings, tree);
    const path = research.sourcePath?.() ?? (tree?.root.kind !== "chat" ? tree?.root.relativePath : undefined);
    sourceName.textContent = path ?? "Standalone conversation";
    sourceName.title = path ?? "";
    resources.replaceChildren();
    for (const file of forest.resources) {
      if (file.relativePath === path) continue;
      if (!availableResourceIds.includes(file.resourceId) || !eligible(file, rules) || rules.otherResources === "deny") { selections.delete(file.resourceId); continue; }
      const box = element("input"); box.type = "checkbox"; box.checked = selections.has(file.resourceId);
      box.addEventListener("change", () => { if (box.checked) selections.add(file.resourceId); else selections.delete(file.resourceId); });
      resources.append(label(file.relativePath, box));
    }
    if (!resources.childElementCount)
      resources.append(element("small",undefined,rules.otherResources === "deny" ? "Additional files are disabled in permissions." : "No other eligible files."));
  }
  details.addEventListener("toggle", () => { if (details.open) rebuild(); });
  details.append(summary, body);
  return { element: details, value: (): ResearchScope => ({ maximumSourceContext: scope.value as ResearchScope["maximumSourceContext"], resourceIds: [...selections], requestWebSearch: web.checked }) };
}

function settingsDialog(research: ResearchControls, changed: () => void, report: (reason: unknown) => void) {
  const dialog = element("dialog", "wb-note-dialog"); dialog.setAttribute("aria-label", "Search permissions");
  const tree = research.tree();
  const level = select("Settings apply to", tree ? ["Forest", "Tree"] : ["Forest"], tree ? "Tree" : "Forest");
  const body = element("div", "wb-research-fields");
  const status = element("output"); status.setAttribute("role", "alert");
  function draw() {
    const forest = research.session().forest;
    const scoped = level.value === "Tree" && !!tree;
    const base = scoped ? tree!.overrides : forest.settings;
    const options = scoped ? ["inherit"] : [];
    const resources = select("Other resources", [...options, "ask", "allow", "deny"], base.otherResources ?? "inherit");
    const web = select("Web search", [...options, "ask", "automatic"], base.webSearch ?? "inherit");
    const excluded = element("textarea"); excluded.rows = 3; excluded.value = (base.exclusions?.directories ?? []).join("\n");
    const files = element("details"); files.append(element("summary", undefined, "Exclude files"));
    const excludedIds = new Set(base.exclusions?.resourceIds ?? []);
    for (const file of forest.resources) {
      const box = element("input"); box.type = "checkbox"; box.checked = excludedIds.has(file.resourceId);
      box.addEventListener("change", () => { if (box.checked) excludedIds.add(file.resourceId); else excludedIds.delete(file.resourceId); });
      files.append(label(file.relativePath, box));
    }
    const revoke = element("input"); revoke.type = "checkbox";
    const save = button("Save permissions", async () => {
      save.disabled = true;
      try {
        const patch = { webSearch: web.value === "inherit" ? null : web.value, otherResources: resources.value === "inherit" ? null : resources.value,
          exclusions: { directories: excluded.value.split("\n").map(x => x.trim()).filter(Boolean).map(parseForestRelativePath), resourceIds: [...excludedIds] } };
        await research.api.researchSettings(scoped ? tree!.id : null, patch as Partial<ForestSettings>, revoke.checked);
        await research.refresh(); changed(); dialog.close();
      } catch (reason) { status.value = String(reason); save.disabled = false; }
    });
    body.replaceChildren(label("Other resources", resources), label("Web search", web), label("Excluded folders (one relative path per line)", excluded), files);
    if (scoped && tree?.carriedApproval?.resourceIds.length) body.append(label("Revoke carried resource grants", revoke));
    body.append(save, button("Close", () => dialog.close()), status);
  }
  level.addEventListener("change", draw); draw();
  dialog.append(element("h3", undefined, "Search permissions"), level, body); document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  try { dialog.showModal(); } catch (error) { dialog.remove(); report(error); }
}

export function permissionControls(prompt: ResearchPrompt, research: ResearchControls, report: (reason: unknown) => void) {
  const box = element("fieldset", "wb-research-prompt");
  const decision = async (value: ResearchDecision) => {
    box.disabled = true;
    try { await research.api.decide(prompt.id, value); await research.refresh(); }
    catch (error) { box.disabled = false; report(error); }
  };
  if (prompt.request.kind === "web") {
    const input = element("input"); input.value = prompt.request.query; input.maxLength = 500; input.setAttribute("aria-label", "Search query");
    box.append(element("legend", undefined, "Send this query to Wikipedia?"), input, button("Search", () => void decision({ kind: "web", query: input.value })));
  } else {
    box.append(element("legend", undefined, "Use these resources?"), element("p", undefined, prompt.request.paths.join("\n")),
      button("This question", () => void decision({ kind: "once" })), button("This tree", () => void decision({ kind: "tree" })));
  }
  box.append(button("Deny", () => void decision({ kind: "deny" })));
  return box;
}

export function evidenceView(history: EvidenceHistory, answer: string, open: (source: EvidenceSource) => void) {
  const detail = element("details", "wb-research");
  detail.append(element("summary", undefined, "Evidence and search history"));
  const title = (source: EvidenceSource) => source.kind === "web" ? source.title : source.anchor.source.relativePath +
    (source.anchor.kind === "markdown-text" ? source.lines ? " · lines " + source.lines.join("–") : "" : " · p. " + (source.anchor.pageIndex + 1));
  const sources = Array.isArray(history.sources) ? history.sources.filter(s => s && (s.kind === "web" || s.kind === "local" && s.anchor?.source)) : [];
  for (const citation of Array.isArray(history.citations) ? history.citations : []) {
    if (!citation?.claim || !Array.isArray(citation.evidenceIds) || citation.claim.from < 0 || citation.claim.to > answer.length || citation.claim.to <= citation.claim.from) continue;
    const matches = citation.evidenceIds.map(id => sources.find(source => source.id === id));
    if (!matches.length || matches.some(source => !source)) continue;
    const claim = element("p", undefined, "“" + answer.slice(citation.claim.from, citation.claim.to) + "” ");
    for (const source of matches) claim.append(button(title(source!), () => open(source!)));
    detail.append(claim);
  }
  for (const source of sources) {
    detail.append(button(title(source), () => open(source)));
    if (source.kind === "local" && source.excerpt) detail.append(element("blockquote", "wb-chat-excerpt", source.excerpt));
  }
  for (const search of Array.isArray(history.searches) ? history.searches : []) detail.append(element("p", undefined, search.status + " · " + search.query));
  for (const skipped of Array.isArray(history.skipped) ? history.skipped : []) detail.append(element("p", undefined, "Skipped · " + skipped));
  return detail;
}
