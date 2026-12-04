import guide from "../../../README.md" with { type: "text" };
import { toolDefinitions, toolDocumentation, type ToolName } from "../../shared/tools";
import { mountJsonViewer } from "../chat/raw-text";
import { renderResearchPreview } from "../markdown/preview";
import { button, element } from "../workbench/elements";
import { workbenchPanel } from "../workbench/workbench-panel";
import "./documentation.css";

type Page = { id: string; title: string; searchText: string; render(article: HTMLElement): void | (() => void) };
const windows = new WeakMap<HTMLElement, ReturnType<typeof mountDocumentation>>();

const guidePages: Page[] = [];
for (const chapter of guide.split(/^## /m).slice(1)) {
  const breakAt = chapter.indexOf("\n");
  const title = chapter.slice(0, breakAt).trim();
  if (title === "Source layout") break;
  const text = chapter.slice(breakAt).trim().replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, "$1 ($2)");
  guidePages.push({
    id: `guide-${guidePages.length}`, title, searchText: `${title} ${text}`,
    render(article) {
      const body = element("div", "md-preview");
      renderResearchPreview(body, text);
      article.replaceChildren(element("h3", undefined, title), body);
    },
  });
}

const toolPages: Page[] = (Object.keys(toolDefinitions) as ToolName[]).filter(name => name !== "expand_source_context").map(name => {
  const { label, description, instructions, schema } = toolDocumentation(name);
  const schemaSource = JSON.stringify(schema, null, 2);
  return {
    id: name, title: label, searchText: `${label} ${name} ${description} ${instructions} ${schemaSource}`,
    render(article) {
      const viewer = element("div");
      article.replaceChildren(element("h3", undefined, label), element("code", undefined, name), element("p", undefined, description),
        element("h4", undefined, "How it is called"), element("p", undefined, instructions),
        element("h4", undefined, "Schema"), viewer);
      return mountJsonViewer(viewer, schema, schemaSource);
    },
  };
});

function mountDocumentation(workspace: HTMLElement) {
  let releasePage: (() => void) | void;
  const panel = workbenchPanel(workspace, { title: "Documentation", className: "wb-documentation", placement: "right",
    onClose: () => { releasePage?.(); windows.delete(workspace); } });
  const frame = element("div", "wb-documentation-frame");
  const navigation = element("nav", "wb-documentation-navigation");
  navigation.setAttribute("aria-label", "Documentation pages");
  const search = element("input");
  search.type = "search";
  search.placeholder = "Search pages";
  search.setAttribute("aria-label", "Search documentation");
  const list = element("div", "wb-documentation-list");
  navigation.append(search, list);
  const article = element("article", "wb-documentation-page");
  frame.append(navigation, article);
  panel.content.append(frame);
  let current = guidePages[0] ?? toolPages[0];

  function updateNavigation() {
    const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const groups = [["User guide", guidePages], ["Tools", toolPages]] as const;
    list.replaceChildren();
    for (const [title, pages] of groups) {
      const matches = pages.filter(page => terms.every(term => page.searchText.toLowerCase().includes(term)));
      if (!matches.length) continue;
      const group = element("section");
      const heading = element("h3", undefined, title);
      heading.id = `documentation-${title === "Tools" ? "tools" : "guide"}`;
      group.setAttribute("aria-labelledby", heading.id);
      group.append(heading);
      for (const page of matches) {
        const control = button(page.title, () => {
          display(page);
          for (const entry of list.querySelectorAll("button")) entry.removeAttribute("aria-current");
          control.setAttribute("aria-current", "page");
        }, "wb-documentation-link");
        if (page === current) control.setAttribute("aria-current", "page");
        group.append(control);
      }
      list.append(group);
    }
    if (!list.childElementCount) {
      const empty = element("p", undefined, "No matching pages.");
      empty.setAttribute("role", "status");
      list.append(empty);
    }
  }

  function display(page: Page) {
    current = page;
    releasePage?.();
    releasePage = page.render(article);
    article.scrollTop = 0;
  }

  search.addEventListener("input", updateNavigation);
  display(current);
  updateNavigation();
  return {
    show(name?: ToolName) {
      const tool = name && toolPages.find(page => page.id === name);
      if (tool) { search.value = ""; display(tool); updateNavigation(); }
      panel.show();
    },
    close: panel.close,
  };
}

export function openDocumentation(workspace: HTMLElement, name?: ToolName) {
  let documentation = windows.get(workspace);
  if (!documentation) {
    documentation = mountDocumentation(workspace);
    windows.set(workspace, documentation);
  }
  documentation.show(name);
}

export function closeDocumentation(workspace: HTMLElement) {
  windows.get(workspace)?.close();
}
