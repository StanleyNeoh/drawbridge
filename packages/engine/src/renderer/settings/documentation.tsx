import { Button, Input } from "@fluentui/react-components";
import { SearchRegular } from "@fluentui/react-icons";
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import guide from "../../../README.md";
import { installedConversationTools, toolDocumentation, type ToolName } from "../../shared/tool-contracts";
import { JsonViewer } from "../chat/raw-text";
import { renderResearchPreview } from "../markdown/preview";
import { mountFluentSurface } from "../components/fluent/theme";
import { workbenchPanel } from "../workbench/workbench-panel";
import "./documentation.css";
import { restartGuidedTutorial } from "../tutorial";

type Page = { id: string; title: string; searchText: string; content: ReactNode };
const windows = new WeakMap<HTMLElement, ReturnType<typeof mountDocumentation>>();

const guidePages: Page[] = [];
for (const chapter of guide.split(/^## /m).slice(1)) {
  const breakAt = chapter.indexOf("\n");
  const title = chapter.slice(0, breakAt).trim();
  if (title === "Source layout") break;
  const text = chapter.slice(breakAt).trim().replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, "$1 ($2)");
  guidePages.push({
    id: `guide-${guidePages.length}`, title, searchText: `${title} ${text}`,
    content: <GuideContent text={text} />,
  });
}

const toolPages: Page[] = installedConversationTools.map(({ name }) => {
  const { label, description, instructions, schema } = toolDocumentation(name);
  const schemaSource = JSON.stringify(schema, null, 2);
  return {
    id: name, title: label, searchText: `${label} ${name} ${description} ${instructions} ${schemaSource}`,
    content: <>
      <code>{name}</code>
      <p>{description}</p>
      <h4>How it is called</h4>
      <p>{instructions}</p>
      <h4>Schema</h4>
      <JsonViewer data={schema} source={schemaSource} />
    </>,
  };
});

const sections = [["User guide", guidePages], ["Tools", toolPages]] as const;

function DocumentationNavigation({ current, display }: { current: Page; display(page: Page): void }) {
  const [query, setQuery] = useState("");
  const sectionId = useId();
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = sections.map(([title, pages]) => ({
    title, pages: pages.filter(page => terms.every(term => page.searchText.toLowerCase().includes(term))),
  }));

  return <nav className="wb-documentation-navigation" aria-label="Documentation pages">
    <Input className="wb-documentation-search" size="small" type="search" aria-label="Search documentation" placeholder="Search pages"
      contentBefore={<SearchRegular />} value={query} onChange={(_, data) => setQuery(data.value)} />
    <div className="wb-documentation-list">
      {matches.map(({ title, pages }, index) => {
        if (!pages.length) return null;
        const heading = sectionId + "-" + index;
        return <section key={title} aria-labelledby={heading}>
          <h3 id={heading}>{title}</h3>
          {pages.map(page => <Button key={page.id} size="small" appearance="subtle" className="wb-documentation-link"
            aria-current={page === current ? "page" : undefined} onClick={() => display(page)}>{page.title}</Button>)}
        </section>;
      })}
      {!matches.some(({ pages }) => pages.length) &&
        <p className="wb-documentation-empty" role="status">No matching pages.</p>}
    </div>
  </nav>;
}

function GuideContent({ text }: { text: string }) {
  const preview = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { renderResearchPreview(preview.current!, text); }, [text]);
  return <div className="md-preview" ref={preview} />;
}

function mountDocumentation(workspace: HTMLElement) {
  const panel = workbenchPanel(workspace, {
    title: "Documentation", className: "wb-documentation",
    onShow() { surface.refresh(); },
    onClose() { surface.dispose(); windows.delete(workspace); },
  });
  const surface = mountFluentSurface(panel.content, "wb-documentation-frame");
  let current = guidePages[0] ?? toolPages[0];
  let selection = 0;
  let resetSearch = 0;

  function display(page: Page) {
    current = page;
    selection++;
    render();
  }
  function render() {
    surface.render(<>
      <div className="wb-documentation-sidebar">
        <Button size="small" onClick={() => { panel.close(); restartGuidedTutorial(); }}>Restart guided tutorial</Button>
        <DocumentationNavigation key={resetSearch} current={current} display={display} />
      </div>
      <article className="wb-documentation-page" key={selection} aria-label={current.title} tabIndex={0}>
        <h3>{current.title}</h3>
        {current.content}
      </article>
    </>);
  }
  render();

  return {
    show(name?: ToolName) {
      const tool = name && toolPages.find(page => page.id === name);
      if (tool) { resetSearch++; display(tool); }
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
