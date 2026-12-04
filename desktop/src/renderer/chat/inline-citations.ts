import { diffChars } from "diff";
import type { Element, Root, Text } from "hast";
import type { VFile } from "vfile";

export interface InlineCitations {
  original: string;
  ends: number[];
  destinations: Array<{ kind: "local" | "web" | "mixed"; tooltip?: string; dialog?: boolean }>;
}

export function inlineCitationMarkers({ original, ends, destinations }: InlineCitations) {
  return (root: Root, file: VFile) => {
    const rendered = String(file.value);
    const boundaries = new Map<number, number>();
    let from = 0, to = 0;
    if (original !== rendered) for (const part of diffChars(original, rendered)) {
      if (!part.added) {
        for (const end of ends) if (end >= from && end <= from + part.value.length) {
          boundaries.set(end, to + (part.removed ? 0 : end - from));
        }
        from += part.value.length;
      }
      if (!part.removed) to += part.value.length;
    }
    const placements = ends.map((end, index) => ({ offset: boundaries.get(end) ?? end, index })).sort((a, b) => a.offset - b.offset);
    let cursor = 0;
    const marker = (index: number): Element => {
      const destination = destinations[index];
      const kind = destination?.kind ?? "local";
      const children: Element["children"] = [{ type: "text", value: String(index + 1) }];
      if (kind !== "local") children.push({ type: "element", tagName: "span", properties: { ariaHidden: "true" },
        children: [{ type: "text", value: "↗" }] });
      return { type: "element", tagName: "button", properties: {
        type: "button", className: ["wb-inline-citation"], dataCitationIndex: index, dataCitationKind: kind,
        ariaLabel: `Citation ${index + 1}`, ariaDescription: { local: "Local source", web: "Web source", mixed: "Local and web sources" }[kind],
        ariaHasPopup: destination?.dialog ? "dialog" : undefined, dataIconTooltip: destination?.tooltip,
      }, children };
    };
    const take = (offset: number) => {
      const result: Element[] = [];
      while (cursor < placements.length && placements[cursor].offset <= offset) result.push(marker(placements[cursor++].index));
      return result;
    };
    const segment = (node: Text, start: number, finish: number): Text => ({ type: "text",
      value: node.value.slice(start - node.position!.start.offset!, finish - node.position!.start.offset!),
      position: { start: { ...node.position!.start, offset: start }, end: { ...node.position!.end, offset: finish } },
    });

    function walk(parent: Root | Element) {
      const children: Element["children"] = [];
      for (const node of parent.children as Element["children"]) {
        const end = node.position?.end.offset;
        const start = node.position?.start.offset;
        if (node.type === "element" && /^h[1-6]$/.test(node.tagName) && end !== undefined) {
          const citations = take(end);
          children.push(citations.length ? { type: "element", tagName: "div", properties: { className: ["wb-cited-heading"] },
            children: [node, ...citations] } : node);
          continue;
        }
        if (node.type === "text" && start !== undefined && end !== undefined && node.value.length === end - start) {
          let used = start;
          while (cursor < placements.length && placements[cursor].offset <= end) {
            const offset = Math.max(used, placements[cursor].offset);
            if (offset > used) children.push(segment(node, used, offset));
            children.push(marker(placements[cursor++].index));
            used = offset;
          }
          if (used < end) children.push(segment(node, used, end));
          continue;
        }
        if (node.type === "element" && !["a", "code", "pre", "img"].includes(node.tagName)) walk(node);
        children.push(node);
        if (end !== undefined) children.push(...take(end));
      }
      parent.children = children;
    }

    walk(root);
    root.children.push(...take(Number.POSITIVE_INFINITY));
  };
}
