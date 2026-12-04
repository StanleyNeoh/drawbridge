import { useLayoutEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { JsonView, darkStyles, defaultStyles } from "react-json-view-lite";
import { element } from "../workbench/elements";
import { workbenchPanel } from "../workbench/workbench-panel";
import { jsonFragments } from "./text-fragments";
import "./raw-text.css";

const inlineLimit = 160;
const stringClass = "wb-raw-string";
const collapseAll = () => false;

function theme(owner: Document) {
  return owner.documentElement.dataset.theme === "dark" ? darkStyles : defaultStyles;
}

function inspectable(text: string) {
  return text.length > inlineLimit || jsonFragments(text).length > 0;
}

function preview(text: string) {
  return "Inspect text: " + text.slice(0, 72).replace(/\s+/g, " ") + (text.length > 72 ? "…" : "");
}

function TextContents({ text, owner }: { text: string; owner: Document }) {
  const parts = jsonFragments(text);
  if (!parts.length) return <pre>{text}</pre>;
  let offset = 0;
  return <>
    {parts.map(({ from, to, value }, index) => {
      const context = text.slice(offset, from);
      offset = to;
      return <section className="wb-text-fragment" key={from}>
        {context && <pre>{context}</pre>}
        <JsonView data={value} style={theme(owner)} shouldExpandNode={collapseAll} aria-label={"Embedded JSON " + (index + 1)} />
      </section>;
    })}
    {offset < text.length && <pre>{text.slice(offset)}</pre>}
    <details><summary>Original text</summary><pre>{text}</pre></details>
  </>;
}

function inspectText(trigger: HTMLElement, text: string) {
  const panel = workbenchPanel(trigger, { title: "Text viewer", className: "wb-text-viewer", onClose: () => viewer.unmount() });
  const content = element("div", "wb-text-contents");
  const viewer = createRoot(content);
  panel.content.append(content);
  viewer.render(<TextContents text={text} owner={trigger.ownerDocument} />);
  panel.show();
}

export function RawText({ text, source = text }: { text: string; source?: string }) {
  return <pre>{inspectable(text)
    ? <button type="button" className="wb-raw-inspect" aria-label={preview(text)} aria-haspopup="dialog"
      onClick={event => inspectText(event.currentTarget, text)}>{source}</button>
    : source}</pre>;
}

export function InspectableJson({ data, shouldExpandNode }: {
  data: object;
  shouldExpandNode: (level: number) => boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = container.current!;
    const selector = "." + stringClass;
    const values = new WeakMap<Element, string>();

    // JsonView exposes string styling. Add actions to those exact nodes so
    // the library retains ownership of the displayed value and tree controls.
    function enhance(node: Element) {
      const value: unknown = JSON.parse(node.textContent ?? '""');
      if (typeof value === "string" && inspectable(value)) {
        values.set(node, value);
        node.classList.add("wb-raw-inspect");
        node.setAttribute("role", "link");
        node.setAttribute("tabindex", "0");
        node.setAttribute("aria-haspopup", "dialog");
        node.setAttribute("aria-label", preview(value));
      } else if (values.delete(node)) {
        node.classList.remove("wb-raw-inspect");
        for (const attribute of ["role", "tabindex", "aria-haspopup", "aria-label"]) node.removeAttribute(attribute);
      }
    }

    function scan(node: Element) {
      if (node.matches(selector)) enhance(node);
      else node.querySelectorAll(selector).forEach(enhance);
    }

    function open(event: Event) {
      const trigger = (event.target as HTMLElement).closest<HTMLElement>(selector);
      if (!trigger) return;
      const value = values.get(trigger);
      if (value === undefined) return;
      event.preventDefault();
      inspectText(trigger, value);
    }

    function keyboard(event: KeyboardEvent) {
      if ((event.key === "Enter" || event.key === " ") && !event.repeat) open(event);
    }

    const observer = new MutationObserver(records => {
      for (const record of records) {
        const target = record.type === "characterData" ? record.target.parentElement : record.target as Element;
        if (target?.matches(selector)) { enhance(target); continue; }
        for (const node of record.addedNodes) if (node.nodeType === Node.ELEMENT_NODE) scan(node as Element);
      }
    });
    scan(root);
    observer.observe(root, { childList: true, characterData: true, subtree: true });
    root.addEventListener("click", open);
    root.addEventListener("keydown", keyboard);
    return () => {
      observer.disconnect();
      root.removeEventListener("click", open);
      root.removeEventListener("keydown", keyboard);
    };
  }, []);

  const style = theme(document);
  return <div ref={container}>
    <JsonView data={data} style={{ ...style, stringValue: style.stringValue + " " + stringClass, stringifyStringValues: true }}
      shouldExpandNode={shouldExpandNode} aria-label="Payload JSON" />
  </div>;
}
