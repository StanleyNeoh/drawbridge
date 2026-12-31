import { GFM, parser } from "@lezer/markdown";
import katex from "katex";
import { normalizeMathDelimiters } from "@assistant-ui/react-markdown/preprocess";
import { diffChars } from "diff";
import type { QuotedRange } from "../../shared/forest-contracts";
import { markdownAnchorTag, markdownAnchorLinks, type MarkdownAnchorLink } from "../../shared/markdown-anchors";

// Parse math before Markdown escapes, but let a code span or fenced block consume its contents.
const formulas = /(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\((.+?)\\\)|\$(?!\s)((?:\\.|[^$\n\\])+?)(?<!\s)\$(?!\d))/y;
const markdown = parser.configure([GFM, {
  defineNodes: ["Formula"],
  parseInline: [{
    name: "Formula", before: "Escape",
    parse(context, char, pos) {
      if (char !== 36 && char !== 92) return -1;
      formulas.lastIndex = pos - context.offset;
      const match = formulas.exec(context.text);
      return match ? context.addElement(context.elt("Formula", pos, pos + match[0].length)) : -1;
    },
  }],
}]);
type Token = ReturnType<typeof markdown.parse>["topNode"];
type Run = { node: Node; from: number; to: number };
const markdownSources = new WeakMap<HTMLElement, { text: string; starts?: Map<number, number>; ends?: Map<number, number> }>();
export function trackMarkdownPreview(article: HTMLElement, text: string) {
  const normalized = normalizeMathDelimiters(text);
  if (normalized === text) {
    markdownSources.set(article, { text });
    return;
  }
  const starts = new Map<number, number>();
  const ends = new Map<number, number>();
  let original = 0;
  let rendered = 0;
  let removedAt: number | undefined;
  for (const part of diffChars(text, normalized)) {
    const length = part.value.length;
    if (part.removed) {
      removedAt ??= original;
    } else if (part.added) {
      starts.set(rendered, removedAt ?? original);
      ends.set(rendered + length, original);
      removedAt = undefined;
    } else {
      removedAt = undefined;
      for (let offset = 0; offset < length; offset++) {
        starts.set(rendered + offset, original + offset);
        ends.set(rendered + offset + 1, original + offset + 1);
      }
    }
    if (!part.added) original += length;
    if (!part.removed) rendered += length;
  }
  markdownSources.set(article, { text, starts, ends });
}

function mapping(article: HTMLElement) {
  const source = markdownSources.get(article);
  if (!source) return mappings.get(article);
  const { text, starts, ends } = source;
  const runs: Run[] = [];
  for (const element of article.querySelectorAll<HTMLElement>("[data-source-range]")) {
    const [start, end] = element.dataset.sourceRange!.split(":").map(Number);
    const from = starts ? starts.get(start) : start;
    const to = ends ? ends.get(end) : end;
    if (from === undefined || to === undefined) continue;
    const node = element.childNodes.length === 1 && element.firstChild?.nodeType === Node.TEXT_NODE &&
      element.textContent === text.slice(from, to) ? element.firstChild : element;
    if (node && Number.isSafeInteger(from) && Number.isSafeInteger(to) && from >= 0 && from < to && to <= text.length) {
      runs.push({ node, from, to });
    }
  }
  return { text, runs };
}

const mappings = new WeakMap<HTMLElement, { text: string; runs: Run[] }>();
const tags: Record<string, string> = {
  Paragraph: "p", StrongEmphasis: "strong", Emphasis: "em", Strikethrough: "s", Blockquote: "blockquote",
  BulletList: "ul", OrderedList: "ol", ListItem: "li", InlineCode: "code", Table: "table",
  TableHeader: "tr", TableRow: "tr", Superscript: "sup", Subscript: "sub",
};

export function researchPreview(text: string, followAnchor?: (path: string) => void, openLink?: (href: string) => void) {
  const article = document.createElement("article");
  article.className = "md-preview";
  renderResearchPreview(article, text, followAnchor, openLink);
  return article;
}

/** Provider content stays inert; documents can opt into their validated link handler. */
export function renderResearchPreview(article: HTMLElement, text: string, followAnchor?: (path: string) => void, openLink?: (href: string) => void) {
  article.replaceChildren();
  const runs: Run[] = [];
  const anchorLinks = followAnchor ? markdownAnchorLinks(text) : [];
  const links = new Map(anchorLinks.map(link => [link.from, link]));
  // Mask link syntax for the Markdown parser while retaining the original offsets.
  let input = "";
  let last = 0;
  for (const link of links.values()) {
    input += text.slice(last, link.from) + "x".repeat(link.to - link.from);
    last = link.to;
  }
  input += text.slice(last);
  const previewParser = links.size ? markdown.configure({
    defineNodes: ["AnchorLink"],
    parseInline: [{
      name: "AnchorLink", before: "Escape",
      parse(context, _char, position) {
        const link = links.get(position);
        return link ? context.addElement(context.elt("AnchorLink", link.from, link.to)) : -1;
      },
    }],
  }) : markdown;
  function literal(parent: HTMLElement, from: number, to: number) {
    if (from >= to) return;
    const node = document.createTextNode(text.slice(from, to));
    parent.append(node);
    runs.push({ node, from, to });
  }
  function renderFormula(parent: HTMLElement, formula: string) {
    const displayMode = formula.startsWith("$$") || formula.startsWith("\\[");
    const delimiterLength = formula.startsWith("$") && !displayMode ? 1 : 2;
    const math = article.ownerDocument.createElement("span");
    katex.render(formula.slice(delimiterLength, -delimiterLength), math, {
      displayMode, output: "htmlAndMathml", throwOnError: false, trust: false, maxExpand: 200,
    });
    parent.append(math);
    return math;
  }
  function renderAnchor(parent: HTMLElement, link: MarkdownAnchorLink) {
    const element = document.createElement("a");
    element.className = "md-anchor-link";
    element.dataset.anchorKey = link.path;
    element.setAttribute("aria-label", "Open anchored branch");
    element.href = "#";
    element.textContent = markdownAnchorTag;
    element.addEventListener("click", event => {
      event.preventDefault();
      if (link.href) openLink?.(link.href);
      else followAnchor?.(link.path);
    });
    parent.append(element);
    runs.push({ node: element.firstChild!, from: link.labelFrom, to: link.labelTo });
  }
  let nextCodeLink = 0;
  function codeLiteral(parent: HTMLElement, from: number, to: number) {
    // The Markdown parser emits code content as literal text, without inline tokens.
    while (nextCodeLink < anchorLinks.length) {
      const link = anchorLinks[nextCodeLink];
      if (link.to > to) break;
      nextCodeLink++;
      if (link.from < from) continue;
      literal(parent, from, link.from);
      renderAnchor(parent, link);
      from = link.to;
    }
    literal(parent, from, to);
  }
  function render(token: Token, parent: HTMLElement) {
    const { name, from, to } = token;
    if (name.endsWith("Mark") || name === "TableDelimiter" || name === "CodeInfo") return;
    if (name === "Link" && openLink) {
      const url = token.getChild("URL");
      const marks = token.getChildren("LinkMark");
      if (url && marks.length >= 2) {
        const link = document.createElement("a");
        const href = text.slice(url.from, url.to).replace(/^<|>$/g, "");
        link.href = href;
        link.addEventListener("click", event => { event.preventDefault(); openLink(href); });
        parent.append(link);
        let end = marks[0].to;
        const labelEnd = marks[1].from;
        for (let child = token.firstChild; child; child = child.nextSibling) {
          if (child.from < end || child.to > labelEnd) continue;
          literal(link, end, child.from);
          render(child, link);
          end = child.to;
        }
        literal(link, end, labelEnd);
        return;
      }
    }
    if (name === "AnchorLink") {
      renderAnchor(parent, links.get(from)!);
      return;
    }
    if (name === "Formula") {
      const math = renderFormula(parent, text.slice(from, to));
      runs.push({node: math, from, to});
      return;
    }
    if (name === "FencedCode" || name === "CodeBlock") {
      const pre = document.createElement("pre");
      const code = document.createElement("code");
      pre.append(code);
      parent.append(pre);
      const lines = token.getChildren("CodeText");
      for (const [i, line] of lines.entries()) {
        if (i) code.append("\n");
        codeLiteral(code, line.from, line.to);
      }
      return;
    }
    if (name === "HardBreak" || name === "HorizontalRule") {
      parent.append(document.createElement(name === "HardBreak" ? "br" : "hr"));
      return;
    }
    if (name === "Escape") { literal(parent, from + 1, to); return; }
    const heading = /^(?:ATX|Setext)Heading([1-6])$/.exec(name);
    const tag = heading ? "h" + heading[1] : name === "TableCell"
      ? (token.parent?.name === "TableHeader" ? "th" : "td") : tags[name];
    const block = tag ? document.createElement(tag) : parent;
    if (tag) parent.append(block);
    if (name === "OrderedList") (block as HTMLOListElement).start = parseInt(text.slice(from, to), 10) || 1;
    const structural = ["Document", "OrderedList", "BulletList", "ListItem", "Blockquote", "Table", "TableHeader", "TableRow"].includes(name);
    const renderLiteral = name === "InlineCode" ? codeLiteral : literal;
    let end = from;
    for (let child = token.firstChild; child; child = child.nextSibling) {
      if (!structural) renderLiteral(block, end, child.from);
      render(child, block);
      end = child.to;
    }
    if (!structural) renderLiteral(block, end, to);
  }
  render(previewParser.parse(input).topNode, article);
  mappings.set(article, { text, runs });
}

/** Stored chat offsets refer to the original assistant message, including Markdown delimiters. */
export function selectedPreviewQuote(article: HTMLElement): QuotedRange | undefined {
  const selection = article.ownerDocument.getSelection();
  const map = mapping(article);
  if (!map || !selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  if (!article.contains(range.startContainer) || !article.contains(range.endContainer)) return;
  const selected = map.runs.filter(run => range.intersectsNode(run.node));
  const first = selected[0], last = selected.at(-1);
  if (!first || !last) return;
  const from = first.node.nodeType === Node.TEXT_NODE && first.node === range.startContainer
    ? first.from + range.startOffset : first.from;
  const to = last.node.nodeType === Node.TEXT_NODE && last.node === range.endContainer
    ? last.from + range.endOffset : last.to;
  const quote = map.text.slice(from, to);
  if (!quote.trim()) return;
  const visible = selection.toString();
  const visibleQuote = visible && visible !== quote && selected.every(run => run.node.nodeType === Node.TEXT_NODE) ? visible : undefined;
  return { from, to, quote, ...(visibleQuote ? {visibleQuote} : {}), prefix: map.text.slice(Math.max(0, from-32), from), suffix: map.text.slice(to, to+32) };
}

export function previewRange(article: HTMLElement, saved: QuotedRange) {
  const map = mapping(article);
  if (!map || !saved.quote || map.text.slice(saved.from, saved.to) !== saved.quote) return;
  const runs = map.runs.filter(run => run.to > saved.from && run.from < saved.to);
  const first = runs[0], last = runs.at(-1);
  if (!first || !last) return;
  const range = article.ownerDocument.createRange();
  if (first.node.nodeType === Node.TEXT_NODE) range.setStart(first.node, Math.max(0, saved.from - first.from));
  else range.setStartBefore(first.node);
  if (last.node.nodeType === Node.TEXT_NODE) range.setEnd(last.node, Math.min(saved.to, last.to) - last.from);
  else range.setEndAfter(last.node);
  return range;
}
